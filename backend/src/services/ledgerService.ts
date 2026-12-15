import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ReasonCode, RuleCheckResult } from '../types.js';
import { applyAccountDeltas, getAccountNamesMap } from '../db/repository.js';

export interface JournalLineInput {
  accountCode: string;
  accountName?: string;
  debitInr?: number;
  creditInr?: number;
}

export interface PostJournalInput {
  id?: string;
  orgId: string;
  voucherNo?: string;
  type: 'spend' | 'escrow_release' | 'allocation' | 'clawback' | 'bill_payment' | 'TREASURY_TOPUP';
  actorId: string;
  actorName: string;
  allocationId?: string | null;
  counterpartyName: string;
  mcc: string;
  mccLabel: string;
  location: string;
  amountInr: number;
  gstInr?: number;
  decision: 'passed' | 'declined' | 'refunded';
  reasonCode: ReasonCode;
  reasonExplanation: string;
  failedRule?: 'WHO' | 'WHERE' | 'WHEN' | 'TRIGGER' | null;
  ruleResults: RuleCheckResult[];
  erpSyncStatus?: 'synced' | 'pending' | 'failed';
  idempotencyKey: string;
  timestamp?: string;
  proofUploaded?: boolean;
  lines: JournalLineInput[];
}

export interface PostedJournal {
  transactionId: string;
  voucherNo: string;
  lines: Array<{ id: string; accountCode: string; accountName: string; debitInr: number; creditInr: number }>;
}

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function validateJournalLines(lines: JournalLineInput[]): {
  debitTotal: number;
  creditTotal: number;
} {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new Error('A journal must contain at least two lines.');
  }
  let debitTotal = 0;
  let creditTotal = 0;
  for (const line of lines) {
    const debit = round2(line.debitInr || 0);
    const credit = round2(line.creditInr || 0);
    if (debit < 0 || credit < 0) throw new Error('Journal amounts cannot be negative.');
    if (debit > 0 && credit > 0) throw new Error('A journal line cannot have both debit and credit.');
    if (debit === 0 && credit === 0) throw new Error('A journal line must have a debit or credit amount.');
    debitTotal += debit;
    creditTotal += credit;
  }
  debitTotal = round2(debitTotal);
  creditTotal = round2(creditTotal);
  if (Math.abs(debitTotal - creditTotal) > 0.005) {
    throw new Error(`Unbalanced journal: debits ${debitTotal} != credits ${creditTotal}.`);
  }
  return { debitTotal, creditTotal };
}

export function nextVoucherNumber(db: Database.Database): string {
  const count = (db.prepare('SELECT COUNT(*) AS cnt FROM transactions').get() as { cnt: number }).cnt;
  return `RV-${new Date().getFullYear()}-${String(count + 1).padStart(4, '0')}`;
}

/**
 * The single posting path for financial movements. It writes the transaction,
 * immutable journal lines and account totals, and rejects unbalanced journals.
 * Callers must run it inside the same database transaction as the wallet and
 * allocation updates so all effects commit or roll back together.
 */
export function postJournal(db: Database.Database, input: PostJournalInput): PostedJournal {
  const { debitTotal, creditTotal } = validateJournalLines(input.lines);
  if (round2(input.amountInr) !== debitTotal) {
    throw new Error(`Journal amount ${input.amountInr} does not match debit total ${debitTotal}.`);
  }
  if (Math.abs(debitTotal - creditTotal) > 0.005) {
    throw new Error('Unbalanced journal rejected.');
  }
  const duplicate = db.prepare('SELECT id FROM transactions WHERE idempotency_key = ?').get(input.idempotencyKey);
  if (duplicate) {
    throw new Error(`Duplicate journal idempotency key: ${input.idempotencyKey}`);
  }

  const timestamp = input.timestamp || new Date().toISOString();
  const transactionId = input.id || `txn-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const voucherNo = input.voucherNo || nextVoucherNumber(db);
  const accountNames = getAccountNamesMap(db);

  db.prepare(`
    INSERT INTO transactions (
      id, org_id, voucher_no, type, actor_id, actor_name, allocation_id,
      counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr,
      decision, reason_code, reason_explanation, failed_rule, rule_results_json,
      erp_sync_status, idempotency_key, timestamp, proof_uploaded
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    transactionId,
    input.orgId,
    voucherNo,
    input.type,
    input.actorId,
    input.actorName,
    input.allocationId || null,
    input.counterpartyName,
    input.mcc,
    input.mccLabel,
    input.location,
    round2(input.amountInr),
    round2(input.gstInr || 0),
    input.decision,
    input.reasonCode,
    input.reasonExplanation,
    input.failedRule || null,
    JSON.stringify(input.ruleResults),
    input.erpSyncStatus || 'synced',
    input.idempotencyKey,
    timestamp,
    input.proofUploaded ? 1 : 0
  );

  const insertLine = db.prepare(`
    INSERT INTO transaction_ledger_lines (id, transaction_id, account_code, account_name, debit_inr, credit_inr)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const postedLines: PostedJournal['lines'] = [];
  for (const line of input.lines) {
    const id = `ll-${crypto.randomUUID()}`;
    const debit = round2(line.debitInr || 0);
    const credit = round2(line.creditInr || 0);
    const accountName = line.accountName || accountNames[line.accountCode] || `Account ${line.accountCode}`;
    insertLine.run(id, transactionId, line.accountCode, accountName, debit, credit);
    postedLines.push({ id, accountCode: line.accountCode, accountName, debitInr: debit, creditInr: credit });
  }
  applyAccountDeltas(
    db,
    input.lines.map((l) => ({ code: l.accountCode, debitDelta: l.debitInr || 0, creditDelta: l.creditInr || 0 }))
  );

  return { transactionId, voucherNo, lines: postedLines };
}

export function getJournalIntegrity(db: Database.Database, transactionId?: string): {
  transactionId: string;
  debitTotal: number;
  creditTotal: number;
  balanced: boolean;
  lineCount: number;
}[] {
  const rows = db
    .prepare(
      `SELECT transaction_id,
              COALESCE(SUM(debit_inr), 0) AS debit_total,
              COALESCE(SUM(credit_inr), 0) AS credit_total,
              COUNT(*) AS line_count
       FROM transaction_ledger_lines
       ${transactionId ? 'WHERE transaction_id = ?' : ''}
       GROUP BY transaction_id
       ORDER BY transaction_id`
    )
    .all(...(transactionId ? [transactionId] : [])) as any[];
  return rows.map((r) => {
    const debitTotal = round2(r.debit_total);
    const creditTotal = round2(r.credit_total);
    return {
      transactionId: r.transaction_id,
      debitTotal,
      creditTotal,
      balanced: Math.abs(debitTotal - creditTotal) <= 0.005,
      lineCount: r.line_count,
    };
  });
}
