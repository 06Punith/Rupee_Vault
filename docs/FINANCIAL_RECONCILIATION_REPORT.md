# Rupee Vault – Financial Reconciliation Report

Generated from the existing SQLite database on 2026-12-10. No historical record was overwritten.

## Current automated reconciliation summary

| Check | Result |
|---|---|
| Journal transactions checked | 8 |
| Unbalanced journals | 0 |
| Orphan journal lines | 0 |
| Transactions missing journals | 1 |
| Allocation balance mismatches | 0 |
| Employee wallet/accounting mismatches | 0 |
| Critical findings | 1 |
| Warnings | 1 |

Reproduce with:

```powershell
cd backend
npx tsx -e "import { getDb } from './src/db/connection.ts'; import { buildFinancialReconciliationReport } from './src/services/reconciliationService.ts'; console.log(buildFinancialReconciliationReport(getDb()));"
```

The same report is available to `org_admin` / `finance` at `GET /api/reconciliation/financial` and is shown on the Finance Expiry & Clawback page.

## Anomaly 1 - historical clawback without allocation or journal

**Record:** transaction `txn-05` / `RV-2026-0005`

- Type: `clawback`
- Amount: ₹4,200
- Actor: `System Auto-Sweep` (`U-102`)
- Allocation ID: `NULL`
- Journal lines: `0`
- Idempotency key: `idem-seed-0005`
- Explanation stored: “Unspent allocation swept back to Master Treasury on expiry.”

**Finding:** The record is part of the seeded demonstration history. There is no allocation reference and no journal, so the original financial movement cannot be established from the database.

**Action taken:** None. The record is preserved and reported as `MISSING_JOURNAL` (critical). It must be handled by an authorised financial reconciliation process. Do not fabricate journal lines or reverse it automatically.

## Anomaly 2 – allocation spent amount differs from transactions

**Record:** allocation `alloc-e105-q4` (Ananya Iyer)

| Field | Value |
|---|---:|
| Original allocation | ₹10,000.00 |
| Allocation remaining | ₹2,050.00 |
| Employee wallet balance | ₹2,050.00 |
| Recorded `spent_inr` | ₹7,950.00 |
| One passed spend transaction (`RV-2026-0006`) | ₹6,450.00 |
| Difference | ₹1,500.00 |

**Finding:** The allocation’s remaining balance and wallet agree at ₹2,050, but the only passed spend transaction is ₹6,450. The ₹7,950 spent figure was derived from `amount - remaining` during migration, so ₹1,500 has no matching transaction in the current database. This is consistent with a legacy balance adjustment, missing historical transaction or an earlier incorrect update. The database alone cannot determine which.

**Action taken:** None. The reconciliation service reports `ALLOCATION_SPENT_VS_TRANSACTIONS` (warning). The refund calculation uses the ledger-backed remaining balance, so it will not refund the disputed ₹1,500.

## Safe correction procedure

1. Back up the database before any change.
2. Search historical backups, Razorpay/e₹ bank statements, audit logs and Day Book exports for the missing ₹1,500.
3. If a valid transaction is found, restore or import it through the normal posting path; do not edit the allocation directly.
4. If it was an erroneous adjustment, Finance must approve a documented compensating entry.
5. Re-run the reconciliation report and confirm the finding is resolved.
6. Only then allow expiry refund processing for the allocation.

## Migration safety

- Existing tables and records are preserved; new columns are added with defaults.
- Original Treasury references are inferred only when an organisation has exactly one Treasury wallet; otherwise the allocation is left for reconciliation.
- Historical clawed-back allocations are marked with their already-refunded amount so they cannot be refunded twice.
- A database backup should be taken before running migrations in production. The project `.gitignore` excludes real database files from source control.
