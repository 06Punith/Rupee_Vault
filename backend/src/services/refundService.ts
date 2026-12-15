import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AllocationRefund, RefundStatus, RuleCheckResult, User } from '../types.js';
import {
  adjustWalletBalance,
  appendAuditLog,
  getOrgById,
  getPolicyById,
  getWalletPaiseBalance,
} from '../db/repository.js';
import { getEffectiveExpiryMs } from '../utils/rulesEngine.js';
import { postJournal } from './ledgerService.js';

const EPSILON = 0.005;
const STALE_PROCESSING_MS = 5 * 60 * 1000;

export interface RefundActor {
  id: string;
  name: string;
}

export interface RefundPreview {
  allocationId: string;
  orgId: string;
  employeeId: string;
  employeeName: string;
  policyId: string;
  policyName: string;
  employeeWalletId: string;
  treasuryWalletId: string | null;
  allocatedInr: number;
  spentInr: number;
  reservedInr: number;
  refundedInr: number;
  remainingInr: number;
  refundableInr: number;
  allocationExpiry: string;
  policyExpiry: string;
  effectiveExpiry: string | null;
  expired: boolean;
  refundStatus: RefundStatus | null;
}

export interface RefundSummary {
  totalAllocatedInr: number;
  totalSpentInr: number;
  totalRecoveredInr: number;
  pendingRefunds: number;
  failedRefunds: number;
  awaitingExpiryProcessing: number;
  reconciliationRequired: number;
  completedRefunds: number;
  zeroBalanceRefunds: number;
}

export interface RefundFilters {
  orgId?: string;
  status?: string;
  employeeId?: string;
  policyId?: string;
  treasuryWalletId?: string;
  from?: string;
  to?: string;
}

export interface RefundProcessResult {
  refund: AllocationRefund | null;
  status: RefundStatus;
  refundAmountInr: number;
  transactionId?: string | null;
  journalReference?: string | null;
  alreadyProcessed?: boolean;
  message?: string;
}

class RefundProcessError extends Error {
  status: RefundStatus;
  constructor(message: string, status: RefundStatus = 'RETRY_REQUIRED') {
    super(message);
    this.status = status;
  }
}

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function nowIso(): string {
  return new Date().toISOString();
}

function addSecondsIso(seconds: number): string {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

export function getRefundRow(db: Database.Database, id: string): any {
  return db.prepare('SELECT * FROM allocation_refunds WHERE id = ?').get(id);
}

export function getRefundByAllocationId(db: Database.Database, allocationId: string): any {
  return db.prepare('SELECT * FROM allocation_refunds WHERE allocation_id = ?').get(allocationId);
}

export function mapRefundRow(row: any, db?: Database.Database): AllocationRefund {
  let policyName: string | undefined;
  let employeeName: string | undefined;
  let department: string | undefined;
  let treasuryWalletName: string | undefined;
  if (db && row) {
    policyName = (db.prepare('SELECT name FROM policies WHERE id = ?').get(row.policy_id) as { name?: string } | undefined)?.name;
    const employee = db.prepare('SELECT name, department FROM users WHERE id = ?').get(row.employee_id) as
      | { name?: string; department?: string }
      | undefined;
    employeeName = employee?.name;
    department = employee?.department;
    if (row.treasury_wallet_id) {
      treasuryWalletName = (
        db.prepare('SELECT owner_name FROM wallets WHERE id = ?').get(row.treasury_wallet_id) as
          | { owner_name?: string }
          | undefined
      )?.owner_name;
    }
  }
  return {
    id: row.id,
    allocationId: row.allocation_id,
    policyId: row.policy_id,
    policyName,
    orgId: row.org_id,
    employeeId: row.employee_id,
    employeeName,
    department,
    employeeWalletId: row.employee_wallet_id,
    treasuryWalletId: row.treasury_wallet_id || null,
    treasuryWalletName,
    refundAmountInr: Number(row.refund_amount_inr) || 0,
    ...(row.alloc_amount_inr !== undefined
      ? {
          allocatedInr: Number(row.alloc_amount_inr) || 0,
          spentInr: Number(row.alloc_spent_inr) || 0,
          reservedInr: Number(row.alloc_reserved_inr) || 0,
          remainingInr: Number(row.alloc_remaining_inr) || 0,
          allocationExpiry: row.alloc_expires_at || '',
          policyExpiry: row.policy_expires_at || '',
        }
      : {}),
    status: row.status,
    transactionId: row.transaction_id || null,
    journalReference: row.journal_reference || null,
    failureReason: row.failure_reason || null,
    attempts: Number(row.attempts) || 0,
    nextRetryAt: row.next_retry_at || null,
    processingReference: row.processing_reference || null,
    lastProcessingAttempt: row.last_processing_attempt || null,
    initiatedAt: row.initiated_at,
    completedAt: row.completed_at || null,
  };
}

export function ensureRefundRecord(db: Database.Database, allocationId: string): any {
  const existing = getRefundByAllocationId(db, allocationId);
  if (existing) return existing;
  const alloc = db.prepare('SELECT * FROM allocations WHERE id = ?').get(allocationId) as any;
  if (!alloc) throw new Error(`Allocation not found: ${allocationId}`);
  const now = nowIso();
  db.prepare(
    `INSERT OR IGNORE INTO allocation_refunds (
       id, allocation_id, policy_id, org_id, employee_id, employee_wallet_id, treasury_wallet_id,
       refund_amount_inr, status, initiated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'PENDING', ?)`
  ).run(
    `refund-${crypto.randomUUID()}`,
    alloc.id,
    alloc.policy_id,
    alloc.org_id,
    alloc.assignee_id,
    alloc.wallet_id,
    alloc.treasury_wallet_id || null,
    now
  );
  return getRefundByAllocationId(db, allocationId);
}

function claimRefund(db: Database.Database, refundId: string, workerId: string): boolean {
  const now = nowIso();
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
  const result = db
    .prepare(
      `UPDATE allocation_refunds
       SET status = 'PROCESSING', processing_reference = ?, last_processing_attempt = ?, attempts = attempts + 1
       WHERE id = ?
         AND (
           status IN ('PENDING', 'RETRY_REQUIRED')
           OR (status IN ('WAITING_FOR_PENDING_TRANSACTIONS', 'FAILED')
               AND (next_retry_at IS NULL OR next_retry_at <= ?))
           OR (status = 'PROCESSING'
               AND (last_processing_attempt IS NULL OR last_processing_attempt < ?))
         )`
    )
    .run(workerId, now, refundId, now, staleBefore);
  if (result.changes === 1) {
    db.prepare(
      `UPDATE allocations SET refund_status = 'PROCESSING', processing_reference = ?, last_processing_attempt = ?, updated_at = ?
       WHERE id = (SELECT allocation_id FROM allocation_refunds WHERE id = ?)`
    ).run(workerId, now, now, refundId);
  }
  return result.changes === 1;
}

function settleRefund(
  db: Database.Database,
  allocationId: string,
  refundId: string,
  workerId: string,
  options: { actor?: RefundActor; manual?: boolean }
): RefundProcessResult {
  const allocation = db.prepare('SELECT * FROM allocations WHERE id = ?').get(allocationId) as any;
  if (!allocation) throw new RefundProcessError('Allocation not found.', 'RECONCILIATION_REQUIRED');
  const policy = getPolicyById(db, allocation.policy_id);
  const refund = getRefundRow(db, refundId);
  if (!refund || refund.processing_reference !== workerId) {
    return {
      refund: refund ? mapRefundRow(refund, db) : null,
      status: refund?.status || 'PENDING',
      refundAmountInr: Number(refund?.refund_amount_inr) || 0,
      alreadyProcessed: true,
      message: 'Refund claim was lost or already processed.',
    };
  }

  const manual = Boolean(options.manual);
  const actor: RefundActor = options.actor || { id: 'SYSTEM', name: 'System Expiry Scheduler' };
  const effectiveExpiryMs = getEffectiveExpiryMs(allocation.expires_at, policy?.rules?.when?.endDate);
  const effectiveExpiry = effectiveExpiryMs ? new Date(effectiveExpiryMs).toISOString() : null;

  if (!manual && effectiveExpiryMs && Date.now() < effectiveExpiryMs) {
    db.prepare(
      `UPDATE allocation_refunds
       SET status = 'PENDING', processing_reference = NULL, next_retry_at = ?
       WHERE id = ?`
    ).run(effectiveExpiry, refundId);
    db.prepare(
      `UPDATE allocations SET refund_status = 'PENDING', processing_reference = NULL, updated_at = ? WHERE id = ?`
    ).run(nowIso(), allocationId);
    return {
      refund: mapRefundRow(getRefundRow(db, refundId), db),
      status: 'PENDING',
      refundAmountInr: 0,
      message: `Expiry was extended to ${effectiveExpiry}. No refund processed.`,
    };
  }

  const reserved = round2(allocation.reserved_inr);
  if (reserved > EPSILON) {
    db.prepare(
      `UPDATE allocation_refunds
       SET status = 'WAITING_FOR_PENDING_TRANSACTIONS', processing_reference = NULL, next_retry_at = ?
       WHERE id = ?`
    ).run(addSecondsIso(300), refundId);
    db.prepare(
      `UPDATE allocations SET refund_status = 'WAITING_FOR_PENDING_TRANSACTIONS', processing_reference = NULL, updated_at = ? WHERE id = ?`
    ).run(nowIso(), allocationId);
    return {
      refund: mapRefundRow(getRefundRow(db, refundId), db),
      status: 'WAITING_FOR_PENDING_TRANSACTIONS',
      refundAmountInr: 0,
      message: `₹${reserved} is reserved by pending payment(s). Refund deferred.`,
    };
  }

  const treasuryWalletId = allocation.treasury_wallet_id as string | null;
  if (!treasuryWalletId) {
    db.prepare(
      `UPDATE allocation_refunds
       SET status = 'RECONCILIATION_REQUIRED', processing_reference = NULL,
           failure_reason = 'Original Treasury Wallet is unknown for this historical allocation.'
       WHERE id = ?`
    ).run(refundId);
    db.prepare(
      `UPDATE allocations SET refund_status = 'RECONCILIATION_REQUIRED', processing_reference = NULL,
         failure_reason = 'Original Treasury Wallet is unknown for this historical allocation.', updated_at = ?
       WHERE id = ?`
    ).run(nowIso(), allocationId);
    return {
      refund: mapRefundRow(getRefundRow(db, refundId), db),
      status: 'RECONCILIATION_REQUIRED',
      refundAmountInr: 0,
      message: 'Original Treasury Wallet is unknown; authorised financial reconciliation is required.',
    };
  }

  const treasury = db
    .prepare("SELECT * FROM wallets WHERE id = ? AND org_id = ? AND owner_type IN ('treasury','escrow')")
    .get(treasuryWalletId, allocation.org_id) as any;
  if (!treasury) {
    throw new RefundProcessError(`Original Treasury Wallet ${treasuryWalletId} is unavailable.`, 'RETRY_REQUIRED');
  }
  if (treasury.frozen) {
    throw new RefundProcessError(`Original Treasury Wallet ${treasuryWalletId} is frozen.`, 'RETRY_REQUIRED');
  }
  const employeeWallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(allocation.wallet_id) as any;
  if (!employeeWallet) {
    throw new RefundProcessError(`Employee wallet ${allocation.wallet_id} is unavailable.`, 'RECONCILIATION_REQUIRED');
  }

  const allocated = round2(allocation.amount_inr);
  const spent = round2(allocation.spent_inr);
  const refundedBefore = round2(allocation.refunded_inr);
  const remaining = round2(allocation.remaining_inr);
  const formulaAvailable = round2(allocated - spent - reserved - refundedBefore);
  const refundable = round2(Math.max(0, Math.min(remaining, Math.max(0, formulaAvailable))));
  const kycHeld = round2(Math.min(Number(allocation.kyc_locked_inr) || 0, refundable));
  const walletPortion = round2(refundable - kycHeld);

  if (refundable <= EPSILON) {
    const now = nowIso();
    const allocStatus = manual ? 'clawed_back' : 'expired_refunded';
    db.prepare(
      `UPDATE allocations
       SET status = ?, auto_refund_scheduled = 0, refund_status = 'ZERO_BALANCE', refunded_at = ?,
           processing_reference = NULL, failure_reason = NULL, updated_at = ?
       WHERE id = ?`
    ).run(allocStatus, now, now, allocationId);
    db.prepare(
      `UPDATE allocation_refunds
       SET status = 'ZERO_BALANCE', refund_amount_inr = 0, processing_reference = NULL,
           failure_reason = NULL, completed_at = ?
       WHERE id = ?`
    ).run(now, refundId);
    appendAuditLog(db, actor, 'ALLOCATION_REFUND_ZERO_BALANCE', `${allocation.id} (${allocation.assignee_name})`);
    return {
      refund: mapRefundRow(getRefundRow(db, refundId), db),
      status: 'ZERO_BALANCE',
      refundAmountInr: 0,
      message: 'No refundable balance. No monetary transfer was created.',
    };
  }

  const employeePaise = getWalletPaiseBalance(employeeWallet);
  const walletPaise = Math.round(walletPortion * 100);
  if (employeePaise < walletPaise) {
    throw new RefundProcessError(
      `Employee wallet balance ${employeePaise / 100} is lower than wallet refund portion ${walletPortion}.`,
      'RECONCILIATION_REQUIRED'
    );
  }

  const idempotencyKey = `idem-refund-${allocation.id}`;
  const existingTxn = db.prepare('SELECT id, voucher_no FROM transactions WHERE idempotency_key = ?').get(idempotencyKey) as
    | { id: string; voucher_no: string }
    | undefined;
  if (existingTxn) {
    const now = nowIso();
    db.prepare(
      `UPDATE allocation_refunds
       SET status = 'COMPLETED', processing_reference = NULL, transaction_id = ?, journal_reference = ?, completed_at = ?
       WHERE id = ?`
    ).run(existingTxn.id, existingTxn.voucher_no, now, refundId);
    return {
      refund: mapRefundRow(getRefundRow(db, refundId), db),
      status: 'COMPLETED',
      refundAmountInr: refundable,
      transactionId: existingTxn.id,
      journalReference: existingTxn.voucher_no,
      alreadyProcessed: true,
      message: 'Refund transaction already exists; no additional credit was posted.',
    };
  }

  const now = nowIso();
  const org = getOrgById(db, allocation.org_id);

  adjustWalletBalance(db, treasury.id, refundable);
  if (walletPortion > EPSILON) {
    adjustWalletBalance(db, allocation.wallet_id, -walletPortion);
  }

  const ruleResults: RuleCheckResult[] = [
    { rule: 'WHO', passed: true, detail: `${allocation.assignee_name} (${allocation.assignee_id})` },
    { rule: 'WHERE', passed: true, detail: `${allocation.policy_name} • ${allocation.id}` },
    {
      rule: 'WHEN',
      passed: true,
      detail: effectiveExpiry ? `Effective expiry ${effectiveExpiry}` : 'No expiry configured',
    },
    { rule: 'TRIGGER', passed: true, detail: `Treasury refund ₹${refundable}` },
  ];

  const posted = postJournal(db, {
    orgId: allocation.org_id,
    type: 'clawback',
    actorId: actor.id,
    actorName: actor.name,
    allocationId: allocation.id,
    counterpartyName: treasury.owner_name || 'Master Treasury',
    mcc: '0000',
    mccLabel: 'Treasury Refund',
    location: org?.city || 'Pan-India',
    amountInr: refundable,
    decision: 'refunded',
    reasonCode: manual ? 'NONE' : 'WHEN_EXPIRED',
    reasonExplanation: manual
      ? `Manual clawback of ₹${refundable} from ${allocation.assignee_name} to ${treasury.owner_name || 'Treasury'}.`
      : `Automatic expiry refund of ₹${refundable} from ${allocation.assignee_name} to ${treasury.owner_name || 'Treasury'}.`,
    ruleResults,
    idempotencyKey,
    timestamp: now,
    lines: [
      { accountCode: '1101', debitInr: refundable },
      ...(walletPortion > EPSILON ? [{ accountCode: '1102', creditInr: walletPortion }] : []),
      ...(kycHeld > EPSILON ? [{ accountCode: '1150', creditInr: kycHeld }] : []),
    ],
  });
  const txnId = posted.transactionId;
  const voucherNo = posted.voucherNo;

  const allocStatus = manual ? 'clawed_back' : 'expired_refunded';
  db.prepare(
    `UPDATE allocations
     SET remaining_inr = MAX(0, remaining_inr - ?), refunded_inr = refunded_inr + ?,
         kyc_locked_inr = MAX(0, kyc_locked_inr - ?),
         status = ?, auto_refund_scheduled = 0, refund_status = 'COMPLETED', refunded_at = ?,
         processing_reference = NULL, failure_reason = NULL, updated_at = ?
     WHERE id = ?`
  ).run(refundable, refundable, kycHeld, allocStatus, now, now, allocationId);

  db.prepare(
    `UPDATE allocation_refunds
     SET status = 'COMPLETED', refund_amount_inr = ?, transaction_id = ?, journal_reference = ?,
         processing_reference = NULL, failure_reason = NULL, completed_at = ?
     WHERE id = ?`
  ).run(refundable, txnId, voucherNo, now, refundId);

  appendAuditLog(
    db,
    actor,
    manual ? 'ALLOCATION_MANUAL_REFUND' : 'ALLOCATION_AUTO_REFUND',
    `${allocation.id} • ${allocation.assignee_name} • ₹${refundable} → ${treasury.id} (${voucherNo})`
  );

  return {
    refund: mapRefundRow(getRefundRow(db, refundId), db),
    status: 'COMPLETED',
    refundAmountInr: refundable,
    transactionId: txnId,
    journalReference: voucherNo,
    message: `Refunded ₹${refundable} to original Treasury Wallet ${treasury.id}.`,
  };
}

export function processAllocationRefund(
  db: Database.Database,
  allocationId: string,
  options: { actor?: RefundActor; manual?: boolean } = {}
): RefundProcessResult {
  const alloc = db.prepare('SELECT id FROM allocations WHERE id = ?').get(allocationId) as { id: string } | undefined;
  if (!alloc) return { refund: null, status: 'RECONCILIATION_REQUIRED', refundAmountInr: 0, message: 'Allocation not found.' };

  const refundRow = ensureRefundRecord(db, allocationId);
  const workerId = `worker-${crypto.randomUUID()}`;

  if (!claimRefund(db, refundRow.id, workerId)) {
    const current = getRefundRow(db, refundRow.id);
    return {
      refund: current ? mapRefundRow(current, db) : null,
      status: current?.status || 'PENDING',
      refundAmountInr: Number(current?.refund_amount_inr) || 0,
      transactionId: current?.transaction_id || null,
      journalReference: current?.journal_reference || null,
      alreadyProcessed: true,
      message: 'Refund is already being processed or has been completed.',
    };
  }

  try {
    const outcome = db
      .transaction(() => settleRefund(db, allocationId, refundRow.id, workerId, options))
      .immediate();
    return outcome;
  } catch (err: any) {
    const message = err?.message || 'Refund processing failed.';
    const current = getRefundRow(db, refundRow.id);
    const attempts = Number(current?.attempts) || 1;
    const maxAttempts = Math.max(1, Number(process.env.REFUND_MAX_ATTEMPTS) || 10);
    const hintedStatus: RefundStatus = err instanceof RefundProcessError ? err.status : 'RETRY_REQUIRED';
    const status: RefundStatus =
      hintedStatus === 'RECONCILIATION_REQUIRED'
        ? 'RECONCILIATION_REQUIRED'
        : attempts >= maxAttempts
          ? 'FAILED'
          : 'RETRY_REQUIRED';
    const backoffSeconds = Math.min(3600, 30 * 2 ** Math.min(attempts, 7));
    const nextRetry = status === 'RETRY_REQUIRED' ? addSecondsIso(backoffSeconds) : null;
    const now = nowIso();

    db.transaction(() => {
      db.prepare(
        `UPDATE allocation_refunds
         SET status = ?, failure_reason = ?, next_retry_at = ?, processing_reference = NULL
         WHERE id = ?`
      ).run(status, message, nextRetry, refundRow.id);
      db.prepare(
        `UPDATE allocations
         SET refund_status = ?, failure_reason = ?, last_processing_attempt = ?, processing_reference = NULL, updated_at = ?
         WHERE id = ?`
      ).run(status, message, now, now, allocationId);
      appendAuditLog(
        db,
        options.actor || { id: 'SYSTEM', name: 'System Expiry Scheduler' },
        'ALLOCATION_REFUND_FAILED',
        `${allocationId} • ${status} • ${message}`
      );
    }).immediate();

    return {
      refund: mapRefundRow(getRefundRow(db, refundRow.id), db),
      status,
      refundAmountInr: 0,
      message,
    };
  }
}

export function listRefunds(db: Database.Database, filters: RefundFilters = {}): AllocationRefund[] {
  const where: string[] = [];
  const params: any[] = [];
  if (filters.orgId) {
    where.push('r.org_id = ?');
    params.push(filters.orgId);
  }
  if (filters.status && filters.status !== 'ALL') {
    where.push('r.status = ?');
    params.push(filters.status);
  }
  if (filters.employeeId) {
    where.push('r.employee_id = ?');
    params.push(filters.employeeId);
  }
  if (filters.policyId) {
    where.push('r.policy_id = ?');
    params.push(filters.policyId);
  }
  if (filters.treasuryWalletId) {
    where.push('r.treasury_wallet_id = ?');
    params.push(filters.treasuryWalletId);
  }
  if (filters.from) {
    where.push('r.initiated_at >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('r.initiated_at <= ?');
    params.push(filters.to);
  }
  const sql = `SELECT r.*,
      a.amount_inr AS alloc_amount_inr, a.spent_inr AS alloc_spent_inr,
      a.reserved_inr AS alloc_reserved_inr, a.remaining_inr AS alloc_remaining_inr,
      a.expires_at AS alloc_expires_at,
      json_extract(p.rules_json, '$.when.endDate') AS policy_expires_at
    FROM allocation_refunds r
    JOIN allocations a ON a.id = r.allocation_id
    JOIN policies p ON p.id = r.policy_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY r.initiated_at DESC LIMIT 500`;
  return (db.prepare(sql).all(...params) as any[]).map((r) => mapRefundRow(r, db));
}

export function getRefundSummary(db: Database.Database, orgId?: string): RefundSummary {
  const scope = orgId ? 'WHERE org_id = ?' : '';
  const params = orgId ? [orgId] : [];
  const refundCounts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status IN ('COMPLETED','ZERO_BALANCE') THEN 1 ELSE 0 END) AS completed,
         SUM(CASE WHEN status IN ('PENDING','PROCESSING','WAITING_FOR_PENDING_TRANSACTIONS') THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status IN ('FAILED','RETRY_REQUIRED') THEN 1 ELSE 0 END) AS failed,
         SUM(CASE WHEN status = 'RECONCILIATION_REQUIRED' THEN 1 ELSE 0 END) AS reconciliation,
         SUM(CASE WHEN status NOT IN ('COMPLETED','ZERO_BALANCE') THEN 1 ELSE 0 END) AS awaiting,
         SUM(CASE WHEN status = 'COMPLETED' THEN refund_amount_inr ELSE 0 END) AS recovered,
         SUM(CASE WHEN status = 'ZERO_BALANCE' THEN 1 ELSE 0 END) AS zeroBalance
       FROM allocation_refunds ${scope}`
    )
    .get(...params) as any;
  const allocationTotals = db
    .prepare(
      `SELECT COALESCE(SUM(amount_inr),0) AS allocated,
              COALESCE(SUM(spent_inr),0) AS spent,
              COALESCE(SUM(refunded_inr),0) AS recovered
       FROM allocations ${scope}`
    )
    .get(...params) as any;
  return {
    totalAllocatedInr: round2(allocationTotals.allocated),
    totalSpentInr: round2(allocationTotals.spent),
    totalRecoveredInr: round2(allocationTotals.recovered),
    pendingRefunds: Number(refundCounts.pending) || 0,
    failedRefunds: Number(refundCounts.failed) || 0,
    awaitingExpiryProcessing: Number(refundCounts.awaiting) || 0,
    reconciliationRequired: Number(refundCounts.reconciliation) || 0,
    completedRefunds: Number(refundCounts.completed) || 0,
    zeroBalanceRefunds: Number(refundCounts.zeroBalance) || 0,
  };
}

export function getRefundPreview(db: Database.Database, allocationId: string): RefundPreview | null {
  const allocation = db.prepare('SELECT * FROM allocations WHERE id = ?').get(allocationId) as any;
  if (!allocation) return null;
  const policy = getPolicyById(db, allocation.policy_id);
  const effectiveExpiryMs = getEffectiveExpiryMs(allocation.expires_at, policy?.rules?.when?.endDate);
  const reserved = round2(allocation.reserved_inr);
  const refundable = round2(
    Math.max(
      0,
      Math.min(
        round2(allocation.remaining_inr),
        Math.max(0, round2(allocation.amount_inr) - round2(allocation.spent_inr) - reserved - round2(allocation.refunded_inr))
      )
    )
  );
  const refund = getRefundByAllocationId(db, allocationId);
  return {
    allocationId: allocation.id,
    orgId: allocation.org_id,
    employeeId: allocation.assignee_id,
    employeeName: allocation.assignee_name,
    policyId: allocation.policy_id,
    policyName: allocation.policy_name,
    employeeWalletId: allocation.wallet_id,
    treasuryWalletId: allocation.treasury_wallet_id || null,
    allocatedInr: round2(allocation.amount_inr),
    spentInr: round2(allocation.spent_inr),
    reservedInr: reserved,
    refundedInr: round2(allocation.refunded_inr),
    remainingInr: round2(allocation.remaining_inr),
    refundableInr: refundable,
    allocationExpiry: allocation.expires_at,
    policyExpiry: policy?.rules?.when?.endDate || '',
    effectiveExpiry: effectiveExpiryMs ? new Date(effectiveExpiryMs).toISOString() : null,
    expired: effectiveExpiryMs ? Date.now() >= effectiveExpiryMs : false,
    refundStatus: refund?.status || null,
  };
}

export function retryRefund(db: Database.Database, refundId: string, actor: RefundActor): RefundProcessResult {
  const refund = getRefundRow(db, refundId);
  if (!refund) return { refund: null, status: 'RECONCILIATION_REQUIRED', refundAmountInr: 0, message: 'Refund not found.' };
  if (refund.status === 'COMPLETED' || refund.status === 'ZERO_BALANCE') {
    return {
      refund: mapRefundRow(refund, db),
      status: refund.status,
      refundAmountInr: Number(refund.refund_amount_inr) || 0,
      transactionId: refund.transaction_id,
      journalReference: refund.journal_reference,
      alreadyProcessed: true,
      message: 'Refund is already completed.',
    };
  }
  const alloc = db.prepare('SELECT treasury_wallet_id FROM allocations WHERE id = ?').get(refund.allocation_id) as
    | { treasury_wallet_id?: string }
    | undefined;
  if (refund.status === 'RECONCILIATION_REQUIRED' && !alloc?.treasury_wallet_id) {
    throw new Error('Original Treasury Wallet is still unknown. Authorised reconciliation is required before retry.');
  }
  db.prepare(
    `UPDATE allocation_refunds SET status = 'RETRY_REQUIRED', next_retry_at = ?, failure_reason = NULL WHERE id = ?`
  ).run(nowIso(), refundId);
  return processAllocationRefund(db, refund.allocation_id, { actor, manual: false });
}

export function runExpirySweep(
  db: Database.Database,
  options: { limit?: number; actor?: RefundActor } = {}
): { scanned: number; processed: number; completed: number; waiting: number; failed: number; zeroBalance: number } {
  const now = nowIso();
  const limit = options.limit || 50;
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
  const rows = db
    .prepare(
      `SELECT a.id
       FROM allocations a
       JOIN policies p ON p.id = a.policy_id
       LEFT JOIN allocation_refunds r ON r.allocation_id = a.id
       WHERE (
         (a.status = 'active' AND (
           a.expires_at <= @now OR
           COALESCE(json_extract(p.rules_json, '$.when.endDate'), a.expires_at) <= @now
         ))
         OR (r.status IN ('PENDING', 'RETRY_REQUIRED', 'WAITING_FOR_PENDING_TRANSACTIONS')
             AND (r.next_retry_at IS NULL OR r.next_retry_at <= @now))
         OR (r.status = 'PROCESSING' AND (r.last_processing_attempt IS NULL OR r.last_processing_attempt < @stale))
       )
       AND (r.status IS NULL OR r.status NOT IN ('COMPLETED', 'ZERO_BALANCE', 'RECONCILIATION_REQUIRED', 'FAILED'))
       ORDER BY a.expires_at ASC
       LIMIT @limit`
    )
    .all({ now, stale: staleBefore, limit }) as Array<{ id: string }>;

  const summary = { scanned: rows.length, processed: 0, completed: 0, waiting: 0, failed: 0, zeroBalance: 0 };
  for (const row of rows) {
    const result = processAllocationRefund(db, row.id, { actor: options.actor });
    summary.processed += 1;
    if (result.status === 'COMPLETED') summary.completed += 1;
    else if (result.status === 'ZERO_BALANCE') summary.zeroBalance += 1;
    else if (result.status === 'WAITING_FOR_PENDING_TRANSACTIONS') summary.waiting += 1;
    else if (result.status === 'FAILED' || result.status === 'RETRY_REQUIRED' || result.status === 'RECONCILIATION_REQUIRED') {
      summary.failed += 1;
    }
  }
  return summary;
}

export function startExpiryScheduler(
  db: Database.Database,
  options: { intervalMs?: number; onError?: (err: unknown) => void } = {}
): { stop: () => void; runNow: () => void } {
  const intervalMs = Math.max(5000, options.intervalMs || Number(process.env.REFUND_SCHEDULER_INTERVAL_MS) || 60000);
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    try {
      runExpirySweep(db);
    } catch (err) {
      if (options.onError) options.onError(err);
      else console.error('[Refund Scheduler]', err);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick();
  return {
    stop: () => clearInterval(timer),
    runNow: tick,
  };
}
