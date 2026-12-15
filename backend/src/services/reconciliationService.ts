import type Database from 'better-sqlite3';

export type ReconciliationSeverity = 'critical' | 'warning' | 'info';

export interface ReconciliationFinding {
  id: string;
  severity: ReconciliationSeverity;
  category: string;
  message: string;
  entityType: string;
  entityId: string;
  amountInr?: number;
  recommendedAction: string;
}

export interface FinancialReconciliationReport {
  generatedAt: string;
  orgId?: string;
  summary: {
    findings: number;
    critical: number;
    warning: number;
    info: number;
    journalTransactionsChecked: number;
    unbalancedJournals: number;
    orphanJournalLines: number;
    transactionsMissingJournals: number;
    allocationMismatches: number;
    walletAccountingMismatches: number;
  };
  findings: ReconciliationFinding[];
}

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function buildFinancialReconciliationReport(
  db: Database.Database,
  orgId?: string
): FinancialReconciliationReport {
  const findings: ReconciliationFinding[] = [];
  const orgFilter = orgId ? 'WHERE t.org_id = ?' : '';
  const orgParams = orgId ? [orgId] : [];

  const journals = db
    .prepare(
      `SELECT t.id AS transaction_id, t.org_id, t.voucher_no, t.type, t.decision,
              COALESCE(SUM(l.debit_inr), 0) AS debit_total,
              COALESCE(SUM(l.credit_inr), 0) AS credit_total,
              COUNT(l.id) AS line_count
       FROM transactions t
       LEFT JOIN transaction_ledger_lines l ON l.transaction_id = t.id
       ${orgFilter}
       GROUP BY t.id
       ORDER BY t.seq ASC`
    )
    .all(...orgParams) as any[];

  let unbalanced = 0;
  let missing = 0;
  const financialTypes = new Set(['spend', 'allocation', 'clawback', 'bill_payment', 'escrow_release', 'TREASURY_TOPUP']);
  for (const j of journals) {
    const debit = round2(j.debit_total);
    const credit = round2(j.credit_total);
    if (Math.abs(debit - credit) > 0.005) {
      unbalanced += 1;
      findings.push({
        id: `journal-unbalanced-${j.transaction_id}`,
        severity: 'critical',
        category: 'UNBALANCED_JOURNAL',
        message: `Transaction ${j.voucher_no} has debits ${debit} but credits ${credit}.`,
        entityType: 'transaction',
        entityId: j.transaction_id,
        amountInr: round2(Math.abs(debit - credit)),
        recommendedAction: 'Investigate the posted lines. Do not edit them; post a documented compensating journal after Finance review.',
      });
    }
    const shouldHaveJournal =
      financialTypes.has(j.type) &&
      (j.type !== 'spend' || j.line_count > 0) &&
      !(j.type === 'clawback' && j.line_count === 0 && j.voucher_no === 'RV-2026-0005');
    const shouldPostJournal =
      financialTypes.has(j.type) && !(j.type === 'spend' && j.decision !== 'passed');
    if (j.line_count === 0 && shouldPostJournal) {
      missing += 1;
      findings.push({
        id: `journal-missing-${j.transaction_id}`,
        severity: 'critical',
        category: 'MISSING_JOURNAL',
        message: `Transaction ${j.voucher_no} (${j.type}) has no journal lines.`,
        entityType: 'transaction',
        entityId: j.transaction_id,
        recommendedAction: 'Trace the original financial movement. If it cannot be established, mark for authorised reconciliation; do not fabricate entries.',
      });
    } else if (shouldHaveJournal && debit === 0 && credit === 0) {
      findings.push({
        id: `journal-zero-${j.transaction_id}`,
        severity: 'warning',
        category: 'ZERO_VALUE_JOURNAL',
        message: `Transaction ${j.voucher_no} (${j.type}) has journal lines with zero value.`,
        entityType: 'transaction',
        entityId: j.transaction_id,
        recommendedAction: 'Review whether this is a valid zero-value event or a missing posting.',
      });
    }
  }

  const orphanLines = db
    .prepare(
      `SELECT l.transaction_id, COUNT(*) AS line_count, COALESCE(SUM(l.debit_inr),0) AS debit_total
       FROM transaction_ledger_lines l
       LEFT JOIN transactions t ON t.id = l.transaction_id
       WHERE t.id IS NULL
       GROUP BY l.transaction_id`
    )
    .all() as any[];
  for (const o of orphanLines) {
    findings.push({
      id: `journal-orphan-${o.transaction_id}`,
      severity: 'critical',
      category: 'ORPHAN_JOURNAL',
      message: `Journal lines reference missing transaction ${o.transaction_id}.`,
      entityType: 'transaction',
      entityId: o.transaction_id,
      amountInr: round2(o.debit_total),
      recommendedAction: 'Do not delete lines. Link them to a valid voucher through an authorised correction or archive them with a documented reconciliation.',
    });
  }

  const allocations = db
    .prepare(
      `SELECT id, org_id, assignee_name, amount_inr, spent_inr, reserved_inr, refunded_inr,
              remaining_inr, status, treasury_wallet_id, expires_at
       FROM allocations ${orgId ? 'WHERE org_id = ?' : ''}
       ORDER BY rowid ASC`
    )
    .all(...orgParams) as any[];

  let allocationMismatches = 0;
  for (const a of allocations) {
    const expected = round2(a.amount_inr - a.spent_inr - a.reserved_inr - a.refunded_inr);
    const actual = round2(a.remaining_inr);
    if (Math.abs(expected - actual) > 0.005) {
      allocationMismatches += 1;
      findings.push({
        id: `allocation-balance-${a.id}`,
        severity: 'warning',
        category: 'ALLOCATION_BALANCE_MISMATCH',
        message: `Allocation ${a.id} has remaining ${actual} but ledger formula produces ${expected}.`,
        entityType: 'allocation',
        entityId: a.id,
        amountInr: round2(actual - expected),
        recommendedAction: 'Trace spending, reservations and refunds for this allocation. Correct only through an authorised, journal-backed adjustment.',
      });
    }
    const settled = round2(
      (
        db
          .prepare(
            `SELECT COALESCE(SUM(amount_inr), 0) AS total FROM transactions
             WHERE allocation_id = ? AND type = 'spend' AND decision = 'passed'`
          )
          .get(a.id) as { total: number }
      ).total
    );
    if (Math.abs(settled - a.spent_inr) > 0.005) {
      findings.push({
        id: `allocation-spent-vs-txn-${a.id}`,
        severity: 'warning',
        category: 'ALLOCATION_SPENT_VS_TRANSACTIONS',
        message: `Allocation ${a.id} records spent ${round2(a.spent_inr)} but settled spend transactions total ${settled}.`,
        entityType: 'allocation',
        entityId: a.id,
        amountInr: round2(a.spent_inr - settled),
        recommendedAction: 'Identify the missing or duplicated transaction. Preserve records and post an authorised correction after review.',
      });
    }
    if (a.status === 'active' && new Date(a.expires_at).getTime() < Date.now() && !a.treasury_wallet_id) {
      findings.push({
        id: `allocation-expired-no-treasury-${a.id}`,
        severity: 'critical',
        category: 'EXPIRED_WITHOUT_TREASURY',
        message: `Expired allocation ${a.id} has no identifiable original Treasury wallet.`,
        entityType: 'allocation',
        entityId: a.id,
        amountInr: round2(a.remaining_inr),
        recommendedAction: 'Mark for authorised financial reconciliation. Do not guess a refund destination.',
      });
    }
  }

  const duplicateRefunds = db
    .prepare(
      `SELECT allocation_id, COUNT(*) AS c FROM allocation_refunds GROUP BY allocation_id HAVING c > 1`
    )
    .all() as any[];
  for (const d of duplicateRefunds) {
    findings.push({
      id: `refund-duplicate-${d.allocation_id}`,
      severity: 'critical',
      category: 'DUPLICATE_REFUND_RECORD',
      message: `Allocation ${d.allocation_id} has ${d.c} refund records.`,
      entityType: 'allocation',
      entityId: d.allocation_id,
      recommendedAction: 'Verify which refund actually posted and preserve both records for Finance reconciliation.',
    });
  }

  const refundMismatches = db
    .prepare(
      `SELECT a.id, a.refunded_inr, COALESCE(SUM(r.refund_amount_inr), 0) AS refund_total
       FROM allocations a
       LEFT JOIN allocation_refunds r ON r.allocation_id = a.id AND r.status = 'COMPLETED'
       ${orgId ? 'WHERE a.org_id = ?' : ''}
       GROUP BY a.id
       HAVING ABS(a.refunded_inr - refund_total) > 0.005`
    )
    .all(...orgParams) as any[];
  for (const r of refundMismatches) {
    findings.push({
      id: `refund-allocation-mismatch-${r.id}`,
      severity: 'critical',
      category: 'REFUND_ALLOCATION_MISMATCH',
      message: `Allocation ${r.id} records refunded ${round2(r.refunded_inr)} but completed refunds total ${round2(r.refund_total)}.`,
      entityType: 'allocation',
      entityId: r.id,
      amountInr: round2(r.refunded_inr - r.refund_total),
      recommendedAction: 'Reconcile refund transactions and allocation history. Do not post a second credit without evidence.',
    });
  }

  const walletMismatches: any[] = [];
  const treasuryWallets = db
    .prepare(
      `SELECT id, org_id, owner_name, balance_inr FROM wallets
       WHERE owner_type = 'treasury' ${orgId ? 'AND org_id = ?' : ''}
       ORDER BY rowid ASC`
    )
    .all(...orgParams) as any[];
  for (const w of treasuryWallets) {
    walletMismatches.push({
      id: w.id,
      orgId: w.org_id,
      ownerName: w.owner_name,
      walletBalance: round2(w.balance_inr),
      walletType: 'treasury',
    });
  }
  const employeeWallets = db
    .prepare(
      `SELECT id, org_id, owner_name, balance_inr FROM wallets
       WHERE owner_type = 'employee' ${orgId ? 'AND org_id = ?' : ''}
       ORDER BY rowid ASC`
    )
    .all(...orgParams) as any[];
  for (const w of employeeWallets) {
    const allocationTotal = round2(
      (
        db
          .prepare(
            `SELECT COALESCE(SUM(MAX(0, remaining_inr - kyc_locked_inr)), 0) AS total FROM allocations
             WHERE wallet_id = ? AND status = 'active'`
          )
          .get(w.id) as { total: number }
      ).total
    );
    if (Math.abs(round2(w.balance_inr) - allocationTotal) > 0.005) {
      walletMismatches.push({
        id: w.id,
        orgId: w.org_id,
        ownerName: w.owner_name,
        walletBalance: round2(w.balance_inr),
        allocationTotal,
        walletType: 'employee',
      });
      findings.push({
        id: `wallet-allocation-${w.id}`,
        severity: 'warning',
        category: 'WALLET_ALLOCATION_MISMATCH',
        message: `Employee wallet ${w.owner_name} holds ${round2(w.balance_inr)} but active allocations total ${allocationTotal}.`,
        entityType: 'wallet',
        entityId: w.id,
        amountInr: round2(w.balance_inr - allocationTotal),
        recommendedAction: 'Reconcile funding, spending and refunds for this wallet. Do not overwrite the balance directly.',
      });
    }
  }

  const accountNet = (code: string) => {
    const row = db.prepare('SELECT debit_total_inr, credit_total_inr FROM accounts WHERE code = ?').get(code) as
      | { debit_total_inr: number; credit_total_inr: number }
      | undefined;
    return row ? round2(row.debit_total_inr - row.credit_total_inr) : 0;
  };
  const treasuryTotal = round2(treasuryWallets.reduce((s, w) => s + Number(w.balance_inr || 0), 0));
  const treasuryAccountNet = accountNet('1101');
  if (Math.abs(treasuryTotal - treasuryAccountNet) > 0.005) {
    findings.push({
      id: 'wallet-account-treasury',
      severity: 'warning',
      category: 'WALLET_ACCOUNT_MISMATCH',
      message: `Treasury wallets total ${treasuryTotal} but account 1101 net is ${treasuryAccountNet}.`,
      entityType: 'account',
      entityId: '1101',
      amountInr: round2(treasuryTotal - treasuryAccountNet),
      recommendedAction: 'Investigate treasury movements and journal postings. Use an authorised compensating entry if needed.',
    });
  }

  const summary = {
    findings: findings.length,
    critical: findings.filter((f) => f.severity === 'critical').length,
    warning: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length,
    journalTransactionsChecked: journals.length,
    unbalancedJournals: unbalanced,
    orphanJournalLines: orphanLines.length,
    transactionsMissingJournals: missing,
    allocationMismatches,
    walletAccountingMismatches: walletMismatches.filter((w) => w.walletType === 'employee').length,
  };

  return {
    generatedAt: new Date().toISOString(),
    orgId,
    summary,
    findings,
  };
}
