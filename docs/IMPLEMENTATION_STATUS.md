# Rupee Vault – Implementation Status

Last updated: 2026-12-10

## Completed

### MCC Master Management (Phase 2 of the MCC/Rule Engine brief)
- Extended `mcc_catalog` with category, description, examples, status, source and last-updated timestamp.
- Seeded 981 MCC records from a comprehensive public ISO 18245-style reference dataset.
- Finance APIs for list/search/filter/pagination, create, update and CSV/Excel import.
- Finance MCC Management page at `/finance/mcc` with search, category/status filters, create/edit and import.
- MCC master edits never modify merchant-specific MCC records (`demo_qr_merchants`).
- The bundled catalogue is a public reference, **not** an official Visa/Mastercard/RBI/NPCI list. Official network files can be imported at runtime.

### Automatic Policy Expiry Clawback and Treasury Refunds
- Added allocation-level fund accounting: original Treasury wallet, spent, reserved, refunded, remaining, refund status, refund timestamps, processing reference and failure reason.
- Added `allocation_refunds` with a unique allocation constraint, status lifecycle, attempts, retry schedule, transaction reference and journal reference.
- Added `backend/src/services/refundService.ts`:
  - Atomic SQLite transactions with conditional claim updates.
  - One refund record per allocation.
  - Idempotent settlement using `idem-refund-<allocationId>`.
  - Refunds to the original Treasury wallet only.
  - Balanced double-entry posting (Dr 1101 Treasury, Cr 1102 Employee tagged ₹ wallet).
  - `PENDING`, `PROCESSING`, `WAITING_FOR_PENDING_TRANSACTIONS`, `COMPLETED`, `FAILED`, `RETRY_REQUIRED`, `ZERO_BALANCE`, `RECONCILIATION_REQUIRED` statuses.
  - Retry backoff and attempt limits.
  - Audit logging.
- Added an expiry scheduler that starts with the backend, runs immediately and then periodically (`REFUND_SCHEDULER_INTERVAL_MS`, default 60s). It does not depend on a user login or browser session.
- Manual clawback now uses the same refund service and posts a transaction plus balanced journal lines.
- Expired/inactive/suspended policies and allocations are rejected by the shared rule engine used by payment authorization.
- Allocation ownership is checked before an employee payment can use a tagged allocation.
- Payment settlement now updates both `remaining_inr` and `spent_inr` with a conditional balance update.
- Added Finance APIs:
  - `GET /api/refunds`
  - `GET /api/refunds/summary`
  - `GET /api/refunds/:id`
  - `POST /api/refunds/:id/retry`
  - `GET /api/allocations/:id/refund-preview`
- Added Finance refund monitoring page at `/finance/refunds` with summary cards, filters, detail view and controlled retry.
- Employee wallet shows refund status and recovered amount for expired allocations.

## Test Results

Command: `npm test` in `backend`

```text
12 tests, 12 passed, 0 failed
```

Covered:
1. Partial-spend expiry refunds only the unused amount.
2. Untouched allocation returns the entire amount.
3. Fully spent allocation returns zero with `ZERO_BALANCE`.
4. Refund returns to the original Treasury, not another Treasury wallet.
5. Reserved pending amount prevents premature refund.
6. Extended expiry prevents premature refund.
7. Unknown historical Treasury is flagged `RECONCILIATION_REQUIRED` without guessing.
8. Only the expired policy allocation is refunded.
9. Manual clawback uses the same service and posts balanced journal lines.
10. Two expired policies are processed independently.
11. Frozen Treasury fails safely and can be retried without duplicate credit.
12. Duplicate processing returns the existing result with no second credit.
13. Expired allocation and inactive policy are rejected by payment rules.
14. Existing valid payment still passes WHO/WHERE/WHEN/TRIGGER.

Also verified:
- `npx tsc --noEmit` passes in `backend`.
- `npm run build` passes in `frontend`.

## Unresolved / Limitations

- The current payment authorization route is synchronous, so `reserved_inr` is supported and honoured by the refund service, but there is no asynchronous pending-payment queue in the existing app. Reserved-amount tests set the reservation directly.
- Policy maker-checker approval was removed from this codebase in an earlier change. The current active/suspend policy lifecycle was preserved; no second approval flow was introduced.
- The app uses a simulated internal e₹ ledger. Refunds are simulated ledger transfers, not real RBI CBDC transfers.
- There is no personal-funds wallet model; employee wallets only hold tagged allocations.
- Merchant verification / trusted MCC registry / UPI QR validation from the broader brief are not implemented yet.
- Policy allow-list/block-list mode and daily/monthly limits from the broader brief are not implemented yet.
- Multi-instance safety relies on SQLite conditional updates and write serialization. There is no external distributed lock.
- An official MCC network catalogue requires a licensed file from the relevant payment network.

## Production Integrations Requiring External Authorisation

- RBI / authorised bank CBDC or e₹ transfer and redemption APIs.
- NPCI / UPI merchant verification.
- Acquiring bank or payment-provider merchant MCC verification.
- Licensed Visa/Mastercard/RuPay MCC catalogue.
- Razorpay or other PSP credentials for subscription billing.

## Running

```powershell
# Backend
cd backend
npm install
npm run dev

# Frontend (another terminal)
cd frontend
npm install
npm run dev
```

Tests:

```powershell
cd backend
npm test
```

Optional scheduler settings:

```powershell
$env:REFUND_SCHEDULER_INTERVAL_MS = "60000"
$env:REFUND_MAX_ATTEMPTS = "10"
```
