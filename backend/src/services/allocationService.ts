import type Database from 'better-sqlite3';

export function getPolicyAllocatedInr(db: Database.Database, policyId: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'active' THEN amount_inr ELSE spent_inr END), 0) AS total
       FROM allocations WHERE policy_id = ?`
    )
    .get(policyId) as { total: number };
  return Math.round((Number(row.total) || 0) * 100) / 100;
}

export function assertPolicyCapacity(
  db: Database.Database,
  policyId: string,
  budgetInr: number,
  amountInr: number
): void {
  const existing = getPolicyAllocatedInr(db, policyId);
  if (existing + amountInr > budgetInr + 0.005) {
    throw new Error(
      `Allocation exceeds policy budget cap. Already allocated ₹${existing.toFixed(2)} of ₹${budgetInr.toFixed(
        2
      )}; requested ₹${amountInr.toFixed(2)}.`
    );
  }
}
