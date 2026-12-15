import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  EscrowDeposit,
  EscrowDocument,
  EscrowLifecycleStatus,
  EscrowRefund,
  EscrowReleaseRequest,
  EscrowStatusHistory,
  User,
} from '../types.js';
import {
  adjustWalletBalance,
  appendAuditLog,
  getEscrowById,
  getOrgById,
  getVendorById,
  getWalletPaiseBalance,
} from '../db/repository.js';
import { postJournal } from './ledgerService.js';

export const ESCROW_STATUSES: EscrowLifecycleStatus[] = [
  'DRAFT',
  'PENDING_VENDOR_ACCEPTANCE',
  'ACCEPTED',
  'AWAITING_DEPOSIT',
  'DEPOSIT_PENDING',
  'FUNDED',
  'IN_PROGRESS',
  'MILESTONE_SUBMITTED',
  'UNDER_REVIEW',
  'RELEASE_PENDING',
  'PARTIALLY_RELEASED',
  'COMPLETED',
  'DISPUTED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
  'CANCELLED',
  'EXPIRED',
  'PAYMENT_FAILED',
];

const TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['PENDING_VENDOR_ACCEPTANCE', 'CANCELLED'],
  PENDING_VENDOR_ACCEPTANCE: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['AWAITING_DEPOSIT', 'CANCELLED'],
  AWAITING_DEPOSIT: ['DEPOSIT_PENDING', 'FUNDED', 'CANCELLED', 'PAYMENT_FAILED'],
  DEPOSIT_PENDING: ['FUNDED', 'PAYMENT_FAILED', 'CANCELLED'],
  FUNDED: ['IN_PROGRESS', 'MILESTONE_SUBMITTED', 'RELEASE_PENDING', 'DISPUTED', 'REFUND_PENDING', 'EXPIRED'],
  IN_PROGRESS: ['MILESTONE_SUBMITTED', 'UNDER_REVIEW', 'RELEASE_PENDING', 'DISPUTED', 'REFUND_PENDING', 'EXPIRED'],
  MILESTONE_SUBMITTED: ['UNDER_REVIEW', 'RELEASE_PENDING', 'DISPUTED', 'IN_PROGRESS'],
  UNDER_REVIEW: ['RELEASE_PENDING', 'IN_PROGRESS', 'DISPUTED'],
  RELEASE_PENDING: ['PARTIALLY_RELEASED', 'COMPLETED', 'PAYMENT_FAILED', 'DISPUTED', 'IN_PROGRESS'],
  PARTIALLY_RELEASED: ['IN_PROGRESS', 'MILESTONE_SUBMITTED', 'RELEASE_PENDING', 'COMPLETED', 'DISPUTED', 'REFUND_PENDING'],
  DISPUTED: ['IN_PROGRESS', 'FUNDED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'COMPLETED'],
  REFUND_PENDING: ['PARTIALLY_REFUNDED', 'REFUNDED', 'PAYMENT_FAILED', 'DISPUTED'],
  PARTIALLY_REFUNDED: ['REFUNDED', 'REFUND_PENDING'],
  PAYMENT_FAILED: ['AWAITING_DEPOSIT', 'REFUND_PENDING', 'CANCELLED'],
};

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function nowIso(): string {
  return new Date().toISOString();
}

function legacyStatusFor(lifecycle: string, releasedInr: number): 'locked' | 'partially_released' | 'released' | 'disputed' {
  if (lifecycle === 'DISPUTED') return 'disputed';
  if (lifecycle === 'COMPLETED' || lifecycle === 'REFUNDED') return 'released';
  if (lifecycle === 'PARTIALLY_RELEASED' || lifecycle === 'PARTIALLY_REFUNDED' || releasedInr > 0) return 'partially_released';
  return 'locked';
}

export function getEscrowRow(db: Database.Database, id: string): any {
  return db.prepare('SELECT * FROM escrows WHERE id = ?').get(id);
}

export function addStatusHistory(
  db: Database.Database,
  escrowId: string,
  fromStatus: string | null,
  toStatus: string,
  actor: Pick<User, 'id' | 'name'>,
  reason?: string
): void {
  db.prepare(
    `INSERT INTO escrow_status_history (id, escrow_id, from_status, to_status, actor_id, actor_name, reason, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(`esh-${crypto.randomUUID()}`, escrowId, fromStatus, toStatus, actor.id, actor.name, reason || null, nowIso());
}

export function transitionEscrow(
  db: Database.Database,
  escrowId: string,
  toStatus: EscrowLifecycleStatus,
  actor: Pick<User, 'id' | 'name'>,
  reason?: string
): any {
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow not found.');
  const fromStatus = row.lifecycle_status || 'FUNDED';
  if (fromStatus === toStatus) return row;
  const allowed = TRANSITIONS[fromStatus] || [];
  if (!allowed.includes(toStatus)) {
    throw new Error(`Invalid escrow status transition ${fromStatus} -> ${toStatus}.`);
  }
  const now = nowIso();
  db.prepare(
    `UPDATE escrows SET lifecycle_status = ?, status = ?, updated_at = ? WHERE id = ?`
  ).run(toStatus, legacyStatusFor(toStatus, Number(row.released_amount_inr) || 0), now, escrowId);
  addStatusHistory(db, escrowId, fromStatus, toStatus, actor, reason);
  return getEscrowRow(db, escrowId);
}

export function ensureEscrowWallet(db: Database.Database, orgId: string): any {
  let wallet = db
    .prepare("SELECT * FROM wallets WHERE owner_type = 'escrow' AND org_id = ? ORDER BY rowid ASC LIMIT 1")
    .get(orgId) as any;
  if (wallet) return wallet;
  const id = `wal-esc-${orgId.replace(/[^a-z0-9]/gi, '').slice(-8)}-${crypto.randomBytes(2).toString('hex')}`;
  const now = nowIso();
  db.prepare(
    `INSERT INTO wallets (id, org_id, owner_type, owner_id, owner_name, rail, balance_inr, balance_paise,
       wallet_type, parent_wallet_id, token_rail, rules_json, created_at, frozen, external_ref)
     VALUES (?, ?, 'escrow', ?, 'Escrow Holding Wallet', 'e₹-W', 0, 0, 'ESCROW_POOL', NULL, 'e₹-W', '{}', ?, 0, ?)`
  ).run(id, orgId, orgId, now, `ESCROW-${orgId}`);
  return db.prepare('SELECT * FROM wallets WHERE id = ?').get(id);
}

export function ensureVendorWallet(db: Database.Database, escrowRow: any): any {
  let wallet = db
    .prepare("SELECT * FROM wallets WHERE owner_type = 'vendor' AND owner_id = ? ORDER BY rowid ASC LIMIT 1")
    .get(escrowRow.vendor_id) as any;
  if (wallet) return wallet;
  const id = `wal-ven-${escrowRow.vendor_id.toLowerCase().replace(/[^a-z0-9]/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
  const now = nowIso();
  db.prepare(
    `INSERT INTO wallets (id, org_id, owner_type, owner_id, owner_name, rail, balance_inr, balance_paise,
       wallet_type, parent_wallet_id, token_rail, rules_json, created_at, frozen, external_ref)
     VALUES (?, ?, 'vendor', ?, ?, 'e₹-R', 0, 0, 'VENDOR_ESCROW', NULL, 'e₹-R', '{}', ?, 0, ?)`
  ).run(id, escrowRow.org_id, escrowRow.vendor_id, escrowRow.vendor_name, now, `CBDC-V-${escrowRow.vendor_id}`);
  return db.prepare('SELECT * FROM wallets WHERE id = ?').get(id);
}

export interface CreateEscrowInput {
  orgId?: string;
  title: string;
  description?: string;
  projectDetails?: string;
  vendorId: string;
  fundingTreasuryWalletId?: string;
  draft?: boolean;
  startDate?: string;
  completionDate?: string;
  depositDeadline?: string;
  expiryDate?: string;
  paymentConditions?: string;
  disputeResolutionConditions?: string;
  milestones: Array<{
    title: string;
    amountInr: number;
    percentage?: number;
    dueDate?: string;
    completionRequirements?: string;
    requiredDocuments?: string;
  }>;
}

export function createEscrowAgreement(
  db: Database.Database,
  input: CreateEscrowInput,
  actor: User
): any {
  const orgId = input.orgId || actor.orgId;
  if (actor.role !== 'super_admin' && orgId !== actor.orgId) throw new Error('Cannot create escrow for another organisation.');
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can create escrow agreements.');
  }
  if (!input.title?.trim()) throw new Error('Escrow title is required.');
  if (!input.vendorId) throw new Error('Vendor selection is required.');
  if (!Array.isArray(input.milestones) || input.milestones.length === 0) throw new Error('At least one milestone is required.');

  const vendor = getVendorById(db, input.vendorId);
  if (!vendor || vendor.orgId !== orgId) throw new Error('Selected vendor is invalid for this organisation.');

  const total = round2(input.milestones.reduce((s, m) => s + Number(m.amountInr || 0), 0));
  if (total <= 0) throw new Error('Agreement amount must be greater than ₹0.');
  const start = input.startDate ? new Date(input.startDate) : null;
  const completion = input.completionDate ? new Date(input.completionDate) : null;
  if (start && Number.isNaN(start.getTime())) throw new Error('Invalid start date.');
  if (completion && Number.isNaN(completion.getTime())) throw new Error('Invalid completion date.');
  if (start && completion && completion < start) throw new Error('Completion date cannot be before start date.');
  const expiry = input.expiryDate ? new Date(input.expiryDate) : completion || new Date(Date.now() + 60 * 86400000);
  if (Number.isNaN(expiry.getTime())) throw new Error('Invalid expiry date.');
  for (const [i, m] of input.milestones.entries()) {
    if (!m.title?.trim()) throw new Error(`Milestone ${i + 1} title is required.`);
    if (!Number.isFinite(Number(m.amountInr)) || Number(m.amountInr) <= 0) {
      throw new Error(`Milestone ${i + 1} amount must be greater than ₹0.`);
    }
    if (m.dueDate && Number.isNaN(new Date(m.dueDate).getTime())) {
      throw new Error(`Milestone ${i + 1} has an invalid due date.`);
    }
  }

  let fundingTreasuryWalletId = input.fundingTreasuryWalletId?.trim() || null;
  if (fundingTreasuryWalletId) {
    const valid = db.prepare('SELECT id FROM wallets WHERE id = ? AND org_id = ?').get(fundingTreasuryWalletId, orgId);
    if (!valid) throw new Error('Selected funding Treasury wallet is invalid for this organisation.');
  } else {
    const treasuries = db
      .prepare("SELECT id FROM wallets WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury')")
      .all(orgId) as Array<{ id: string }>;
    if (treasuries.length === 1) fundingTreasuryWalletId = treasuries[0].id;
  }

  const now = nowIso();
  const escrowId = `esc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO escrows (
         id, org_id, title, vendor_id, vendor_name, total_amount_inr, released_amount_inr, locked_amount_inr,
         expiry_date, status, description, project_details, start_date, completion_date, deposit_deadline,
         payment_conditions, dispute_resolution_conditions, lifecycle_status, agreement_version,
         deposited_amount_inr, refunded_amount_inr, funding_treasury_wallet_id, funding_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 'locked', ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, 'UNFUNDED', ?, ?)`
    ).run(
      escrowId,
      orgId,
      input.title.trim(),
      vendor.id,
      vendor.name,
      total,
      expiry.toISOString(),
      (input.description || '').trim(),
      (input.projectDetails || '').trim(),
      start ? start.toISOString() : '',
      completion ? completion.toISOString() : '',
      input.depositDeadline || '',
      (input.paymentConditions || '').trim(),
      (input.disputeResolutionConditions || '').trim(),
      input.draft ? 'DRAFT' : 'PENDING_VENDOR_ACCEPTANCE',
      fundingTreasuryWalletId,
      now,
      now
    );
    const insertMs = db.prepare(
      `INSERT INTO escrow_milestones (
         id, escrow_id, sort_order, title, amount_inr, gst_inr, due_date, status, percentage,
         completion_requirements, required_documents, updated_at
       ) VALUES (?, ?, ?, ?, ?, 0, ?, 'pending', ?, ?, ?, ?)`
    );
    input.milestones.forEach((m, idx) => {
      insertMs.run(
        `ms-${Date.now()}-${idx}-${crypto.randomBytes(2).toString('hex')}`,
        escrowId,
        idx,
        m.title.trim(),
        round2(Number(m.amountInr)),
        m.dueDate || expiry.toISOString(),
        round2(Number(m.percentage) || (Number(m.amountInr) / total) * 100),
        (m.completionRequirements || '').trim(),
        (m.requiredDocuments || '').trim(),
        now
      );
    });
    addStatusHistory(
      db,
      escrowId,
      null,
      input.draft ? 'DRAFT' : 'PENDING_VENDOR_ACCEPTANCE',
      actor,
      input.draft ? 'Agreement saved as draft.' : 'Agreement created and submitted to vendor.'
    );
    appendAuditLog(db, actor, 'ESCROW_AGREEMENT_CREATED', `${input.title.trim()} • ₹${total} • ${vendor.name}`);
  })();
  return getEscrowById(db, escrowId);
}

export function updateEscrowAgreement(
  db: Database.Database,
  escrowId: string,
  actor: User,
  input: Partial<CreateEscrowInput>
): any {
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can edit escrow agreements.');
  }
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Escrow agreement not found.');
  if (!['DRAFT', 'PENDING_VENDOR_ACCEPTANCE'].includes(row.lifecycle_status)) {
    throw new Error('Agreement can only be edited before vendor acceptance.');
  }
  if (Number(row.deposited_amount_inr) > 0 || Number(row.released_amount_inr) > 0 || Number(row.refunded_amount_inr) > 0) {
    throw new Error('Funded or settled agreements cannot be edited.');
  }
  if (input.vendorId && input.vendorId !== row.vendor_id) {
    const vendor = getVendorById(db, input.vendorId);
    if (!vendor || vendor.orgId !== row.org_id) throw new Error('Selected vendor is invalid for this organisation.');
  }

  const nextStart = input.startDate !== undefined ? input.startDate : row.start_date;
  const nextCompletion = input.completionDate !== undefined ? input.completionDate : row.completion_date;
  if (nextStart && nextCompletion && new Date(nextCompletion) < new Date(nextStart)) {
    throw new Error('Completion date cannot be before start date.');
  }
  const nextExpiry = input.expiryDate ? new Date(input.expiryDate) : new Date(row.expiry_date);
  if (Number.isNaN(nextExpiry.getTime())) throw new Error('Invalid expiry date.');

  const now = nowIso();
  db.transaction(() => {
    db.prepare(
      `UPDATE escrows SET
         title = COALESCE(?, title),
         description = COALESCE(?, description),
         project_details = COALESCE(?, project_details),
         start_date = COALESCE(?, start_date),
         completion_date = COALESCE(?, completion_date),
         deposit_deadline = COALESCE(?, deposit_deadline),
         payment_conditions = COALESCE(?, payment_conditions),
         dispute_resolution_conditions = COALESCE(?, dispute_resolution_conditions),
         expiry_date = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      input.title?.trim() || null,
      input.description !== undefined ? input.description.trim() : null,
      input.projectDetails !== undefined ? input.projectDetails.trim() : null,
      input.startDate !== undefined ? input.startDate : null,
      input.completionDate !== undefined ? input.completionDate : null,
      input.depositDeadline !== undefined ? input.depositDeadline : null,
      input.paymentConditions !== undefined ? input.paymentConditions.trim() : null,
      input.disputeResolutionConditions !== undefined ? input.disputeResolutionConditions.trim() : null,
      nextExpiry.toISOString(),
      now,
      escrowId
    );

    if (input.milestones) {
      if (!Array.isArray(input.milestones) || input.milestones.length === 0) throw new Error('At least one milestone is required.');
      const total = round2(input.milestones.reduce((s, m) => s + Number(m.amountInr || 0), 0));
      if (total <= 0) throw new Error('Milestone total must be greater than ₹0.');
      db.prepare('DELETE FROM escrow_milestones WHERE escrow_id = ?').run(escrowId);
      const insertMs = db.prepare(
        `INSERT INTO escrow_milestones (
           id, escrow_id, sort_order, title, amount_inr, gst_inr, due_date, status, percentage,
           completion_requirements, required_documents, updated_at
         ) VALUES (?, ?, ?, ?, ?, 0, ?, 'pending', ?, ?, ?, ?)`
      );
      input.milestones.forEach((m, idx) => {
        if (!m.title?.trim()) throw new Error(`Milestone ${idx + 1} title is required.`);
        if (!Number.isFinite(Number(m.amountInr)) || Number(m.amountInr) <= 0) {
          throw new Error(`Milestone ${idx + 1} amount must be greater than ₹0.`);
        }
        insertMs.run(
          `ms-${Date.now()}-${idx}-${crypto.randomBytes(2).toString('hex')}`,
          escrowId,
          idx,
          m.title.trim(),
          round2(Number(m.amountInr)),
          m.dueDate || nextExpiry.toISOString(),
          round2(Number(m.percentage) || (Number(m.amountInr) / total) * 100),
          (m.completionRequirements || '').trim(),
          (m.requiredDocuments || '').trim(),
          now
        );
      });
      db.prepare('UPDATE escrows SET total_amount_inr = ?, updated_at = ? WHERE id = ?').run(total, now, escrowId);
    }
    appendAuditLog(db, actor, 'ESCROW_AGREEMENT_UPDATED', escrowId);
  })();
  return getEscrowById(db, escrowId);
}

export function submitEscrowAgreement(db: Database.Database, escrowId: string, actor: User): any {
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Escrow agreement not found.');
  if (row.lifecycle_status === 'PENDING_VENDOR_ACCEPTANCE') return getEscrowById(db, escrowId);
  if (row.lifecycle_status !== 'DRAFT') throw new Error('Only draft agreements can be submitted.');
  transitionEscrow(db, escrowId, 'PENDING_VENDOR_ACCEPTANCE', actor, 'Agreement submitted to vendor.');
  appendAuditLog(db, actor, 'ESCROW_AGREEMENT_SUBMITTED', escrowId);
  return getEscrowById(db, escrowId);
}

export function cancelEscrowAgreement(
  db: Database.Database,
  escrowId: string,
  actor: User,
  reason: string
): any {
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can cancel an escrow agreement.');
  }
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Escrow agreement not found.');
  if (Number(row.deposited_amount_inr) > 0 || Number(row.released_amount_inr) > 0) {
    throw new Error('Funded agreements must be refunded, not cancelled.');
  }
  if (!reason?.trim()) throw new Error('Cancellation reason is required.');
  transitionEscrow(db, escrowId, 'CANCELLED', actor, reason.trim());
  appendAuditLog(db, actor, 'ESCROW_AGREEMENT_CANCELLED', `${escrowId} • ${reason.trim()}`);
  return getEscrowById(db, escrowId);
}

export function listEscrowReleaseRequests(db: Database.Database, escrowId: string): EscrowReleaseRequest[] {
  return (db.prepare('SELECT * FROM escrow_release_requests WHERE escrow_id = ? ORDER BY created_at DESC').all(escrowId) as any[]).map(
    mapReleaseRequestRow
  );
}

export function listEscrowRefunds(db: Database.Database, escrowId: string): EscrowRefund[] {
  return (db.prepare('SELECT * FROM escrow_refunds WHERE escrow_id = ? ORDER BY created_at DESC').all(escrowId) as any[]).map(
    mapRefundRow
  );
}

export function vendorRespondToAgreement(
  db: Database.Database,
  escrowId: string,
  actor: User,
  accept: boolean,
  reason?: string
): any {
  if (actor.role !== 'vendor' || !actor.vendorId) throw new Error('Only the assigned vendor can respond to this agreement.');
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow agreement not found.');
  if (row.vendor_id !== actor.vendorId) throw new Error('Escrow agreement not found.');
  if (row.lifecycle_status !== 'PENDING_VENDOR_ACCEPTANCE') throw new Error('Agreement is not awaiting vendor acceptance.');
  if (!accept && !reason?.trim()) throw new Error('A rejection reason is required.');

  const now = nowIso();
  db.transaction(() => {
    if (accept) {
      db.prepare(
        `UPDATE escrows SET lifecycle_status = 'ACCEPTED', vendor_accepted_at = ?, vendor_accepted_by = ?, updated_at = ? WHERE id = ?`
      ).run(now, actor.id, now, escrowId);
      addStatusHistory(db, escrowId, 'PENDING_VENDOR_ACCEPTANCE', 'ACCEPTED', actor, 'Vendor accepted the agreement.');
      transitionEscrow(db, escrowId, 'AWAITING_DEPOSIT', actor, 'Awaiting Treasury deposit.');
    } else {
      db.prepare(
        `UPDATE escrows SET lifecycle_status = 'CANCELLED', vendor_rejected_at = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`
      ).run(now, reason!.trim(), now, escrowId);
      addStatusHistory(db, escrowId, 'PENDING_VENDOR_ACCEPTANCE', 'CANCELLED', actor, `Vendor rejected: ${reason!.trim()}`);
    }
    appendAuditLog(db, actor, accept ? 'ESCROW_VENDOR_ACCEPTED' : 'ESCROW_VENDOR_REJECTED', `${escrowId}${reason ? ` (${reason})` : ''}`);
  })();
  return getEscrowById(db, escrowId);
}

export interface EscrowFundingProvider {
  id: string;
  simulated: boolean;
  initiateDeposit(input: { escrowId: string; amountInr: number }): Promise<{ providerReference: string; status: 'PENDING' | 'SUCCESS' }>;
  getDepositStatus(providerReference: string): Promise<'PENDING' | 'SUCCESS' | 'FAILED'>;
  initiateRelease(input: { escrowId: string; amountInr: number }): Promise<{ providerReference: string; status: 'PENDING' | 'SUCCESS' }>;
  initiateRefund(input: { escrowId: string; amountInr: number }): Promise<{ providerReference: string; status: 'PENDING' | 'SUCCESS' }>;
}

export const simulatedEscrowProvider: EscrowFundingProvider = {
  id: 'INTERNAL_SIMULATION',
  simulated: true,
  async initiateDeposit() {
    return { providerReference: `SIM-DEP-${crypto.randomUUID()}`, status: 'SUCCESS' };
  },
  async getDepositStatus() {
    return 'SUCCESS';
  },
  async initiateRelease() {
    return { providerReference: `SIM-REL-${crypto.randomUUID()}`, status: 'SUCCESS' };
  },
  async initiateRefund() {
    return { providerReference: `SIM-REF-${crypto.randomUUID()}`, status: 'SUCCESS' };
  },
};

export function fundEscrow(
  db: Database.Database,
  escrowId: string,
  actor: User,
  options: { mode?: 'SIMULATED' | 'EXTERNAL'; idempotencyKey?: string; provider?: EscrowFundingProvider } = {}
): any {
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can fund escrow.');
  }
  const mode = options.mode || 'SIMULATED';
  const provider = options.provider || simulatedEscrowProvider;
  if (mode === 'EXTERNAL' && provider.simulated) {
    throw new Error('No authorised external escrow custody provider is configured.');
  }
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Escrow agreement not found.');
  if (!['ACCEPTED', 'AWAITING_DEPOSIT', 'DEPOSIT_PENDING'].includes(row.lifecycle_status)) {
    throw new Error(`Escrow cannot be funded from status ${row.lifecycle_status}.`);
  }
  const treasuryWalletId = row.funding_treasury_wallet_id as string | null;
  if (!treasuryWalletId) throw new Error('Original Treasury wallet is unknown; reconciliation is required.');
  const treasury = db.prepare('SELECT * FROM wallets WHERE id = ? AND org_id = ?').get(treasuryWalletId, row.org_id) as any;
  if (!treasury || treasury.frozen) throw new Error('Original Treasury wallet is unavailable or frozen.');

  const amount = round2(row.total_amount_inr);
  const idempotencyKey = options.idempotencyKey || `escrow-fund-${escrowId}`;
  const existing = db.prepare('SELECT * FROM escrow_deposits WHERE idempotency_key = ?').get(idempotencyKey) as any;
  if (existing) {
    if (existing.status === 'SUCCESS') return { deposit: existing, escrow: getEscrowById(db, escrowId), alreadyProcessed: true };
    throw new Error(`Deposit already exists in status ${existing.status}.`);
  }
  const treasuryPaise = getWalletPaiseBalance(treasury);
  if (treasuryPaise < Math.round(amount * 100)) throw new Error('Insufficient Master Treasury e₹ balance to fund escrow.');

  const now = nowIso();
  const depositId = `dep-${crypto.randomUUID()}`;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO escrow_deposits (id, escrow_id, amount_inr, mode, provider, provider_reference, status,
         idempotency_key, treasury_wallet_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, 'PROCESSING', ?, ?, ?, ?, ?)`
    ).run(depositId, escrowId, amount, mode, provider.id, idempotencyKey, treasuryWalletId, actor.id, now, now);

    const escrowWallet = ensureEscrowWallet(db, row.org_id);
    adjustWalletBalance(db, treasuryWalletId, -amount);
    adjustWalletBalance(db, escrowWallet.id, amount);

    const org = getOrgById(db, row.org_id);
    postJournal(db, {
      orgId: row.org_id,
      type: 'allocation',
      actorId: actor.id,
      actorName: actor.name,
      counterpartyName: row.vendor_name,
      mcc: '6012',
      mccLabel: 'Escrow Funding',
      location: org?.city || 'Pan-India',
      amountInr: amount,
      decision: 'passed',
      reasonCode: 'NONE',
      reasonExplanation: `Funded escrow ${escrowId} from Treasury ${treasuryWalletId}.`,
      ruleResults: [
        { rule: 'WHO', passed: true, detail: `${actor.name} (${actor.role})` },
        { rule: 'WHERE', passed: true, detail: `Escrow ${escrowId} • ${row.vendor_name}` },
        { rule: 'WHEN', passed: true, detail: `Deposit ${now}` },
        { rule: 'TRIGGER', passed: true, detail: `Treasury ${treasuryWalletId} funded ₹${amount}` },
      ],
      idempotencyKey: `idem-${idempotencyKey}`,
      timestamp: now,
      lines: [
        { accountCode: '1103', debitInr: amount },
        { accountCode: '1101', creditInr: amount },
      ],
    });

    db.prepare(
      `UPDATE escrow_deposits SET status = 'SUCCESS', provider_reference = ?, completed_at = ?, updated_at = ? WHERE id = ?`
    ).run(`${provider.id}-${depositId}`, now, now, depositId);
    db.prepare(
      `UPDATE escrows SET deposited_amount_inr = deposited_amount_inr + ?, locked_amount_inr = locked_amount_inr + ?,
         funding_status = 'FUNDED', lifecycle_status = 'FUNDED', status = 'locked', updated_at = ? WHERE id = ?`
    ).run(amount, amount, now, escrowId);
    addStatusHistory(db, escrowId, row.lifecycle_status, 'FUNDED', actor, `Deposit ${depositId} succeeded (${mode}).`);
    appendAuditLog(db, actor, 'ESCROW_FUNDED', `${escrowId} • ₹${amount} • ${mode}`);
  })();
  return {
    deposit: db.prepare('SELECT * FROM escrow_deposits WHERE id = ?').get(depositId),
    escrow: getEscrowById(db, escrowId),
  };
}

export function mapDepositRow(row: any): EscrowDeposit {
  return {
    id: row.id,
    escrowId: row.escrow_id,
    amountInr: Number(row.amount_inr),
    mode: row.mode,
    provider: row.provider,
    providerReference: row.provider_reference || null,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    treasuryWalletId: row.treasury_wallet_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || null,
    failureReason: row.failure_reason || null,
  };
}

export function mapReleaseRequestRow(row: any): EscrowReleaseRequest {
  return {
    id: row.id,
    escrowId: row.escrow_id,
    milestoneId: row.milestone_id,
    amountInr: Number(row.amount_inr),
    status: row.status,
    requestedById: row.requested_by_id,
    requestedByName: row.requested_by_name,
    requestedAt: row.requested_at,
    makerId: row.maker_id,
    checkerId: row.checker_id || null,
    checkerName: row.checker_name || null,
    approvedAt: row.approved_at || null,
    rejectedAt: row.rejected_at || null,
    rejectionReason: row.rejection_reason || null,
    idempotencyKey: row.idempotency_key,
    transactionId: row.transaction_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function requestMilestoneRelease(
  db: Database.Database,
  milestoneId: string,
  actor: User
): EscrowReleaseRequest {
  const ms = db.prepare('SELECT * FROM escrow_milestones WHERE id = ?').get(milestoneId) as any;
  if (!ms) throw new Error('Milestone not found.');
  const row = getEscrowRow(db, ms.escrow_id);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role === 'vendor' && row.vendor_id !== actor.vendorId) throw new Error('Milestone not found.');
  if (actor.role !== 'vendor' && actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Not authorised to request a release.');
  }
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Milestone not found.');
  if (ms.status === 'released' || ms.release_status === 'SUCCESS') throw new Error('Milestone already released.');
  if (!['submitted', 'disputed'].includes(ms.status) && ms.status !== 'pending') {
    throw new Error('Milestone is not ready for a release request.');
  }
  if (row.lifecycle_status === 'DISPUTED') throw new Error('Escrow is frozen by an active dispute.');
  if (Number(row.locked_amount_inr) < Number(ms.amount_inr)) throw new Error('Insufficient escrow balance for this release.');

  const existing = db
    .prepare("SELECT * FROM escrow_release_requests WHERE milestone_id = ? AND status IN ('PENDING_APPROVAL','APPROVED','PROCESSING','SUCCESS') ORDER BY created_at DESC LIMIT 1")
    .get(milestoneId) as any;
  if (existing) return mapReleaseRequestRow(existing);

  const now = nowIso();
  const id = `rel-${crypto.randomUUID()}`;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO escrow_release_requests (id, escrow_id, milestone_id, amount_inr, status, requested_by_id,
         requested_by_name, requested_at, maker_id, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, row.id, milestoneId, ms.amount_inr, actor.id, actor.name, now, actor.id, `escrow-release-${milestoneId}-${crypto.randomBytes(3).toString('hex')}`, now, now);
    db.prepare("UPDATE escrow_milestones SET release_status = 'PENDING_APPROVAL', updated_at = ? WHERE id = ?").run(now, milestoneId);
    transitionEscrow(db, row.id, 'RELEASE_PENDING', actor, `Release requested for milestone ${ms.title}.`);
    appendAuditLog(db, actor, 'ESCROW_RELEASE_REQUESTED', `${row.id} • ${ms.title} • ₹${ms.amount_inr}`);
  })();
  return mapReleaseRequestRow(db.prepare('SELECT * FROM escrow_release_requests WHERE id = ?').get(id));
}

export function decideReleaseRequest(
  db: Database.Database,
  requestId: string,
  actor: User,
  decision: 'APPROVED' | 'REJECTED',
  reason?: string
): EscrowReleaseRequest {
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can approve escrow releases.');
  }
  const request = db.prepare('SELECT * FROM escrow_release_requests WHERE id = ?').get(requestId) as any;
  if (!request) throw new Error('Release request not found.');
  const row = getEscrowRow(db, request.escrow_id);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Release request not found.');
  if (request.status !== 'PENDING_APPROVAL') throw new Error(`Release request is already ${request.status}.`);
  if (request.maker_id === actor.id) throw new Error('Maker-checker: the requester cannot approve their own release.');
  if (decision === 'REJECTED' && !reason?.trim()) throw new Error('A rejection reason is required.');

  const now = nowIso();
  db.transaction(() => {
    db.prepare(
      `UPDATE escrow_release_requests SET status = ?, checker_id = ?, checker_name = ?, approved_at = ?,
         rejected_at = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`
    ).run(
      decision,
      actor.id,
      actor.name,
      decision === 'APPROVED' ? now : null,
      decision === 'REJECTED' ? now : null,
      reason || null,
      now,
      requestId
    );
    db.prepare("UPDATE escrow_milestones SET release_status = ?, rejection_reason = ?, updated_at = ? WHERE id = ?").run(
      decision,
      decision === 'REJECTED' ? reason || null : null,
      now,
      request.milestone_id
    );
    if (decision === 'REJECTED') {
      transitionEscrow(db, row.id, 'IN_PROGRESS', actor, `Release rejected: ${reason}`);
    }
    appendAuditLog(db, actor, decision === 'APPROVED' ? 'ESCROW_RELEASE_APPROVED' : 'ESCROW_RELEASE_REJECTED', `${request.id} (${reason || 'no reason'})`);
  })();
  return mapReleaseRequestRow(db.prepare('SELECT * FROM escrow_release_requests WHERE id = ?').get(requestId));
}

export function executeReleaseRequest(
  db: Database.Database,
  requestId: string,
  actor: User
): { releasedInr: number; transactionId: string; voucherNo: string } {
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can execute escrow releases.');
  }
  const request = db.prepare('SELECT * FROM escrow_release_requests WHERE id = ?').get(requestId) as any;
  if (!request) throw new Error('Release request not found.');
  if (request.status === 'SUCCESS') {
    const txn = db.prepare('SELECT id, voucher_no, amount_inr FROM transactions WHERE id = ?').get(request.transaction_id) as any;
    return { releasedInr: txn?.amount_inr || request.amount_inr, transactionId: txn?.id || '', voucherNo: txn?.voucher_no || '' };
  }
  if (request.status !== 'APPROVED') throw new Error('Release request must be approved before execution.');
  const row = getEscrowRow(db, request.escrow_id);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Release request not found.');
  if (row.lifecycle_status === 'DISPUTED') throw new Error('Escrow is frozen by an active dispute.');
  const ms = db.prepare('SELECT * FROM escrow_milestones WHERE id = ?').get(request.milestone_id) as any;
  if (!ms) throw new Error('Milestone not found.');
  if (ms.status === 'released') throw new Error('Milestone already released.');

  const escrowWallet = ensureEscrowWallet(db, row.org_id);
  const amount = round2(request.amount_inr);
  if (round2(escrowWallet.balance_inr) < amount) throw new Error('Insufficient escrow held balance for this release.');
  const vendorWallet = ensureVendorWallet(db, row);
  const org = getOrgById(db, row.org_id);
  const now = nowIso();

  return db.transaction(() => {
    adjustWalletBalance(db, escrowWallet.id, -amount);
    adjustWalletBalance(db, vendorWallet.id, amount);
    const posted = postJournal(db, {
      orgId: row.org_id,
      type: 'escrow_release',
      actorId: actor.id,
      actorName: actor.name,
      counterpartyName: row.vendor_name,
      mcc: '7372',
      mccLabel: 'Vendor Escrow Milestone',
      location: org?.city || 'Pan-India',
      amountInr: amount,
      decision: 'passed',
      reasonCode: 'NONE',
      reasonExplanation: `Escrow milestone "${ms.title}" released to ${row.vendor_name}.`,
      ruleResults: [
        { rule: 'WHO', passed: true, detail: `${row.vendor_name} • KYC verified` },
        { rule: 'WHERE', passed: true, detail: `Escrow ${row.id} • ${ms.id}` },
        { rule: 'WHEN', passed: true, detail: `Release approved ${request.approved_at}` },
        { rule: 'TRIGGER', passed: true, detail: `Maker ${request.maker_id} / Checker ${request.checker_id}` },
      ],
      idempotencyKey: `idem-${request.idempotency_key}`,
      timestamp: now,
      lines: [
        { accountCode: '5204', debitInr: amount },
        { accountCode: '1103', creditInr: amount },
      ],
    });
    db.prepare("UPDATE escrow_milestones SET status = 'released', release_status = 'SUCCESS', released_at = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(
      now,
      request.checker_id,
      now,
      now,
      request.milestone_id
    );
    const newReleased = round2(Number(row.released_amount_inr) + amount);
    const newLocked = round2(Math.max(0, Number(row.total_amount_inr) - newReleased));
    const nextLifecycle = newLocked <= 0.005 ? 'COMPLETED' : 'PARTIALLY_RELEASED';
    db.prepare(
      `UPDATE escrows SET released_amount_inr = ?, locked_amount_inr = ?, lifecycle_status = ?, status = ?, updated_at = ? WHERE id = ?`
    ).run(newReleased, newLocked, nextLifecycle, legacyStatusFor(nextLifecycle, newReleased), now, row.id);
    db.prepare('UPDATE vendors SET total_received_inr = total_received_inr + ? WHERE id = ?').run(amount, row.vendor_id);
    db.prepare("UPDATE escrow_release_requests SET status = 'SUCCESS', transaction_id = ?, updated_at = ? WHERE id = ?").run(
      posted.transactionId,
      now,
      requestId
    );
    addStatusHistory(db, row.id, row.lifecycle_status, nextLifecycle, actor, `Milestone ${ms.title} released.`);
    appendAuditLog(db, actor, 'ESCROW_MILESTONE_RELEASED', `${row.id} • ${ms.title} • ₹${amount} • ${posted.voucherNo}`);
    return { releasedInr: amount, transactionId: posted.transactionId, voucherNo: posted.voucherNo };
  }).immediate();
}

export function createDispute(
  db: Database.Database,
  escrowId: string,
  actor: User,
  input: { category?: string; description?: string; reason?: string }
): any {
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role === 'vendor' && row.vendor_id !== actor.vendorId) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'vendor' && actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Not authorised to raise a dispute.');
  }
  if (actor.role !== 'vendor' && actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Escrow agreement not found.');
  if (['REFUNDED', 'COMPLETED', 'CANCELLED'].includes(row.lifecycle_status)) throw new Error('Closed agreements cannot be disputed.');

  const now = nowIso();
  const id = `disp-${crypto.randomUUID()}`;
  const frozen = round2(row.locked_amount_inr);
  db.transaction(() => {
    db.prepare(
      `INSERT INTO escrow_disputes (id, escrow_id, reason, status, category, description, raised_by_id, raised_by_name,
         raised_by_role, created_at, frozen_amount_inr)
       VALUES (?, ?, ?, 'disputed', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      escrowId,
      (input.reason || input.description || 'Escrow dispute').trim(),
      (input.category || 'GENERAL').trim(),
      (input.description || '').trim(),
      actor.id,
      actor.name,
      actor.role,
      now,
      frozen
    );
    db.prepare("UPDATE escrows SET lifecycle_status = 'DISPUTED', status = 'disputed', updated_at = ? WHERE id = ?").run(now, escrowId);
    addStatusHistory(db, escrowId, row.lifecycle_status, 'DISPUTED', actor, input.description || input.reason || 'Dispute raised.');
    appendAuditLog(db, actor, 'ESCROW_DISPUTE_OPENED', `${escrowId} • ₹${frozen} frozen`);
  })();
  return getEscrowById(db, escrowId);
}

export function replyToDispute(db: Database.Database, disputeId: string, actor: User, text: string): any {
  if (!text?.trim()) throw new Error('Reply text is required.');
  const dispute = db.prepare('SELECT * FROM escrow_disputes WHERE id = ?').get(disputeId) as any;
  if (!dispute) throw new Error('Dispute not found.');
  const row = getEscrowRow(db, dispute.escrow_id);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role === 'vendor' && row.vendor_id !== actor.vendorId) throw new Error('Dispute not found.');
  if (actor.role !== 'vendor' && actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Dispute not found.');
  db.transaction(() => {
    db.prepare('INSERT INTO escrow_dispute_messages (dispute_id, sender, role, text, timestamp) VALUES (?, ?, ?, ?, ?)').run(
      disputeId,
      actor.name,
      actor.role,
      text.trim(),
      nowIso()
    );
    appendAuditLog(db, actor, 'ESCROW_DISPUTE_REPLY', `${disputeId}`);
  })();
  return getEscrowById(db, dispute.escrow_id);
}

export function resolveDispute(
  db: Database.Database,
  disputeId: string,
  actor: User,
  input: { resolution: string; reason: string; nextStatus?: EscrowLifecycleStatus }
): any {
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can resolve escrow disputes.');
  }
  const dispute = db.prepare('SELECT * FROM escrow_disputes WHERE id = ?').get(disputeId) as any;
  if (!dispute) throw new Error('Dispute not found.');
  const row = getEscrowRow(db, dispute.escrow_id);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Dispute not found.');
  if (!input.resolution?.trim() || !input.reason?.trim()) throw new Error('Resolution and reason are required.');
  const next = input.nextStatus || (Number(row.released_amount_inr) > 0 ? 'PARTIALLY_RELEASED' : 'IN_PROGRESS');

  const now = nowIso();
  db.transaction(() => {
    db.prepare(
      `UPDATE escrow_disputes SET status = 'resolved', resolved_at = ?, resolution = ?, resolution_reason = ? WHERE id = ?`
    ).run(now, input.resolution.trim(), input.reason.trim(), disputeId);
    db.prepare('UPDATE escrows SET lifecycle_status = ?, status = ?, updated_at = ? WHERE id = ?').run(
      next,
      legacyStatusFor(next, Number(row.released_amount_inr) || 0),
      now,
      row.id
    );
    addStatusHistory(db, row.id, 'DISPUTED', next, actor, `Dispute resolved: ${input.resolution}`);
    appendAuditLog(db, actor, 'ESCROW_DISPUTE_RESOLVED', `${disputeId} • ${input.resolution}`);
  })();
  return getEscrowById(db, row.id);
}

export function requestEscrowRefund(
  db: Database.Database,
  escrowId: string,
  actor: User,
  amountInr: number,
  reason: string
): EscrowRefund {
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can request an escrow refund.');
  }
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Escrow agreement not found.');
  const refundable = round2(Number(row.locked_amount_inr) || 0);
  const amount = round2(amountInr);
  if (amount <= 0 || amount > refundable) throw new Error(`Refund amount must be between ₹1 and ₹${refundable}.`);
  if (!reason?.trim()) throw new Error('Refund reason is required.');
  const idempotencyKey = `escrow-refund-${escrowId}-${amount}`;
  const existing = db.prepare('SELECT * FROM escrow_refunds WHERE idempotency_key = ?').get(idempotencyKey) as any;
  if (existing) return mapRefundRow(existing);

  const now = nowIso();
  const id = `eref-${crypto.randomUUID()}`;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO escrow_refunds (id, escrow_id, amount_inr, status, requested_by_id, reason, idempotency_key,
         treasury_wallet_id, created_at)
       VALUES (?, ?, ?, 'PENDING_APPROVAL', ?, ?, ?, ?, ?)`
    ).run(id, escrowId, amount, actor.id, reason.trim(), idempotencyKey, row.funding_treasury_wallet_id || null, now);
    transitionEscrow(db, escrowId, 'REFUND_PENDING', actor, reason.trim());
    appendAuditLog(db, actor, 'ESCROW_REFUND_REQUESTED', `${escrowId} • ₹${amount}`);
  })();
  return mapRefundRow(db.prepare('SELECT * FROM escrow_refunds WHERE id = ?').get(id));
}

export function approveEscrowRefund(db: Database.Database, refundId: string, actor: User): EscrowRefund {
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can approve escrow refunds.');
  }
  const refund = db.prepare('SELECT * FROM escrow_refunds WHERE id = ?').get(refundId) as any;
  if (!refund) throw new Error('Refund not found.');
  const row = getEscrowRow(db, refund.escrow_id);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Refund not found.');
  if (refund.status !== 'PENDING_APPROVAL') throw new Error(`Refund is already ${refund.status}.`);
  if (refund.requested_by_id === actor.id) throw new Error('Maker-checker: the requester cannot approve their own refund.');
  const now = nowIso();
  db.transaction(() => {
    db.prepare("UPDATE escrow_refunds SET status = 'APPROVED', approved_by_id = ? WHERE id = ?").run(actor.id, refundId);
    appendAuditLog(db, actor, 'ESCROW_REFUND_APPROVED', `${refundId} • ₹${refund.amount_inr}`);
  })();
  return mapRefundRow(db.prepare('SELECT * FROM escrow_refunds WHERE id = ?').get(refundId));
}

export function executeEscrowRefund(
  db: Database.Database,
  refundId: string,
  actor: User
): { refundedInr: number; transactionId: string; voucherNo: string } {
  if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
    throw new Error('Only Org Admin or Finance can execute escrow refunds.');
  }
  const refund = db.prepare('SELECT * FROM escrow_refunds WHERE id = ?').get(refundId) as any;
  if (!refund) throw new Error('Refund not found.');
  if (refund.status === 'SUCCESS') {
    const txn = db.prepare('SELECT id, voucher_no, amount_inr FROM transactions WHERE id = ?').get(refund.transaction_id) as any;
    return { refundedInr: txn?.amount_inr || refund.amount_inr, transactionId: txn?.id || '', voucherNo: txn?.voucher_no || '' };
  }
  if (refund.status !== 'APPROVED') throw new Error('Refund must be approved before execution.');
  const row = getEscrowRow(db, refund.escrow_id);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Refund not found.');
  const treasuryWalletId = refund.treasury_wallet_id || row.funding_treasury_wallet_id;
  if (!treasuryWalletId) throw new Error('Original Treasury wallet is unknown; reconciliation is required.');
  const treasury = db.prepare('SELECT * FROM wallets WHERE id = ? AND org_id = ?').get(treasuryWalletId, row.org_id) as any;
  if (!treasury || treasury.frozen) throw new Error('Original Treasury wallet is unavailable or frozen.');
  const escrowWallet = ensureEscrowWallet(db, row.org_id);
  const amount = round2(refund.amount_inr);
  if (round2(escrowWallet.balance_inr) < amount) throw new Error('Insufficient escrow held balance for this refund.');
  const org = getOrgById(db, row.org_id);
  const now = nowIso();

  return db.transaction(() => {
    adjustWalletBalance(db, escrowWallet.id, -amount);
    adjustWalletBalance(db, treasuryWalletId, amount);
    const posted = postJournal(db, {
      orgId: row.org_id,
      type: 'clawback',
      actorId: actor.id,
      actorName: actor.name,
      counterpartyName: treasury.owner_name,
      mcc: '0000',
      mccLabel: 'Escrow Refund',
      location: org?.city || 'Pan-India',
      amountInr: amount,
      decision: 'refunded',
      reasonCode: 'NONE',
      reasonExplanation: `Escrow refund ${refundId}: ${refund.reason}`,
      ruleResults: [
        { rule: 'WHO', passed: true, detail: `${actor.name} approved refund` },
        { rule: 'WHERE', passed: true, detail: `Escrow ${row.id} -> Treasury ${treasuryWalletId}` },
        { rule: 'WHEN', passed: true, detail: now },
        { rule: 'TRIGGER', passed: true, detail: `Maker-checker refund ${refund.id}` },
      ],
      idempotencyKey: `idem-${refund.idempotency_key}`,
      timestamp: now,
      lines: [
        { accountCode: '1101', debitInr: amount },
        { accountCode: '1103', creditInr: amount },
      ],
    });
    const newLocked = round2(Math.max(0, Number(row.locked_amount_inr) - amount));
    const newRefunded = round2(Number(row.refunded_amount_inr) + amount);
    const nextStatus = newLocked <= 0.005 ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    db.prepare(
      `UPDATE escrows SET locked_amount_inr = ?, refunded_amount_inr = ?, lifecycle_status = ?, status = ?, updated_at = ? WHERE id = ?`
    ).run(newLocked, newRefunded, nextStatus, legacyStatusFor(nextStatus, Number(row.released_amount_inr) || 0), now, row.id);
    db.prepare(
      `UPDATE escrow_refunds SET status = 'SUCCESS', transaction_id = ?, completed_at = ? WHERE id = ?`
    ).run(posted.transactionId, now, refundId);
    addStatusHistory(db, row.id, row.lifecycle_status, nextStatus, actor, `Refund ₹${amount} executed.`);
    appendAuditLog(db, actor, 'ESCROW_REFUND_EXECUTED', `${row.id} • ₹${amount} • ${posted.voucherNo}`);
    return { refundedInr: amount, transactionId: posted.transactionId, voucherNo: posted.voucherNo };
  }).immediate();
}

export function mapRefundRow(row: any): EscrowRefund {
  return {
    id: row.id,
    escrowId: row.escrow_id,
    amountInr: Number(row.amount_inr),
    status: row.status,
    requestedById: row.requested_by_id,
    approvedById: row.approved_by_id || null,
    reason: row.reason,
    idempotencyKey: row.idempotency_key,
    transactionId: row.transaction_id || null,
    treasuryWalletId: row.treasury_wallet_id || null,
    createdAt: row.created_at,
    completedAt: row.completed_at || null,
    failureReason: row.failure_reason || null,
  };
}

export function addEscrowDocument(
  db: Database.Database,
  escrowId: string,
  actor: User,
  input: { category: string; fileName: string; mimeType: string; contentBase64: string }
): EscrowDocument {
  const row = getEscrowRow(db, escrowId);
  if (!row) throw new Error('Escrow agreement not found.');
  if (actor.role === 'vendor' && row.vendor_id !== actor.vendorId) throw new Error('Escrow agreement not found.');
  if (actor.role !== 'vendor' && actor.role !== 'super_admin' && row.org_id !== actor.orgId) throw new Error('Escrow agreement not found.');
  if (!input.fileName?.trim() || !input.mimeType?.trim() || !input.contentBase64) throw new Error('File name, MIME type and content are required.');
  const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'text/plain', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
  if (!allowed.includes(input.mimeType)) throw new Error('Unsupported document MIME type.');
  const safeName = input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '_').slice(0, 120);
  const size = Buffer.from(input.contentBase64, 'base64').length;
  if (size > 2 * 1024 * 1024) throw new Error('Document exceeds the 2 MB limit.');
  const id = `doc-${crypto.randomUUID()}`;
  const now = nowIso();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO escrow_documents (id, escrow_id, category, file_name, mime_type, size_bytes, content_base64,
         uploaded_by_id, uploaded_by_name, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, escrowId, input.category, safeName, input.mimeType, size, input.contentBase64, actor.id, actor.name, now);
    appendAuditLog(db, actor, 'ESCROW_DOCUMENT_UPLOADED', `${escrowId} • ${input.category} • ${safeName}`);
  })();
  return {
    id,
    escrowId,
    category: input.category,
    fileName: safeName,
    mimeType: input.mimeType,
    sizeBytes: size,
    uploadedById: actor.id,
    uploadedByName: actor.name,
    uploadedAt: now,
  };
}

export function listEscrowDocuments(db: Database.Database, escrowId: string): EscrowDocument[] {
  return (db
    .prepare(
      `SELECT id, escrow_id, category, file_name, mime_type, size_bytes, uploaded_by_id, uploaded_by_name, uploaded_at
       FROM escrow_documents WHERE escrow_id = ? ORDER BY uploaded_at DESC`
    )
    .all(escrowId) as any[]).map((d) => ({
    id: d.id,
    escrowId: d.escrow_id,
    category: d.category,
    fileName: d.file_name,
    mimeType: d.mime_type,
    sizeBytes: d.size_bytes,
    uploadedById: d.uploaded_by_id,
    uploadedByName: d.uploaded_by_name,
    uploadedAt: d.uploaded_at,
  }));
}

export function getEscrowDocument(db: Database.Database, documentId: string): any {
  return db.prepare('SELECT * FROM escrow_documents WHERE id = ?').get(documentId);
}

export function getEscrowStatusHistory(db: Database.Database, escrowId: string): EscrowStatusHistory[] {
  return (db.prepare('SELECT * FROM escrow_status_history WHERE escrow_id = ? ORDER BY timestamp ASC').all(escrowId) as any[]).map(
    (h) => ({
      id: h.id,
      escrowId: h.escrow_id,
      fromStatus: h.from_status || null,
      toStatus: h.to_status,
      actorId: h.actor_id,
      actorName: h.actor_name,
      reason: h.reason || null,
      timestamp: h.timestamp,
    })
  );
}
