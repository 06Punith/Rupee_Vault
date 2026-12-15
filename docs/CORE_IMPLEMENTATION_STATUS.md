# Rupee Vault – Core Implementation Status

Last updated: 2026-12-10

## Existing working functionality (verified)

- Multi-tenant organisation, user and role model with backend tenant scoping.
- Company Treasury wallet (`ORG_POOL`), employee sub-wallets, vendor and escrow wallets.
- Policy creation with WHO / WHERE / WHEN / TRIGGER rules, policy versions and suspension.
- Employee tagged allocations funded from Treasury, with allocation transactions and journal lines.
- Employee payment authorization through `/api/payments/authorize` with idempotency keys.
- Manual clawback endpoint `POST /api/allocations/:id/clawback`.
- Transaction Day Book, Trial Balance, double-entry account totals and hash-chained audit logs.
- Finance and Organisation dashboards, employee wallet and policy views.
- Razorpay treasury top-up (test/live depends on credentials).
- Simulated merchant QR list.
- MCC master catalogue and MCC Management page.
- Automatic expiry refund scheduler with per-allocation refund records.

## Implemented in this pass

### Central ledger posting
- Added `backend/src/services/ledgerService.ts`.
- Every posted journal is validated: at least two lines, non-negative amounts, one side per line, and total debits must equal total credits.
- The service writes the transaction, immutable ledger lines and account totals together.
- Adopted by employee spending, allocation issuance and automatic/manual Treasury refunds.
- Duplicate journal idempotency keys are rejected.

### Merchant and MCC verification
- Added `merchant_registry` (merchant ID, name, VPA, identifier, acquiring provider, verified MCC, verification status, source, timestamp).
- Added a clearly labelled development mock registry seeded from the simulated QR merchants.
- Added provider adapter interface `MerchantVerificationProvider`.
- Added UPI QR parsing for `pa`, `pn`, `mc`, `am`, `cu`.
- `/api/payments/authorize` no longer trusts a client MCC. It resolves the merchant on the backend, uses the trusted MCC, and rejects unverified merchants or QR/trusted MCC mismatches.
- The mock registry is not live NPCI, RBI or acquiring-bank verification.

### Rule Engine extension (same four-rule architecture)
- WHERE now supports allow-list and block-list modes plus restricted MCCs. A restricted MCC wins even if it also appears in the allow-list.
- Added optional per-transaction, daily and monthly spending limits.
- Policy active/suspended status, allocation status and effective expiry are checked consistently in payment and refund paths.
- Existing `allowedMccs` policies remain backward compatible.

### Payment security
- Authentication happens before idempotency lookup.
- Idempotency keys are scoped by organisation, user and operation.
- Allocation organisation ownership and employee ownership are checked.
- Client-provided MCC is ignored as an authoritative input.
- Successful settlement updates `spent_inr` and `remaining_inr` with a conditional update.
- Failed or rejected payments do not change policy funds.

### Reconciliation
- Added `backend/src/services/reconciliationService.ts` and `GET /api/reconciliation/financial`.
- Checks unbalanced journals, orphan lines, missing journals, allocation balance/spent mismatches, duplicate refunds, refund/allocation mismatches, Treasury account mismatch and employee wallet/allocation mismatch.
- Findings are reported, not silently corrected.

### Escrow management
- Full vendor-acceptance, funding, maker-checker release, dispute, refund and document flows added on top of the existing escrow module.
- See `docs/ESCROW_IMPLEMENTATION_STATUS.md`.

### Documentation
- `docs/IMPLEMENTATION_STATUS.md` (refund/MCC work)
- `docs/CORE_IMPLEMENTATION_STATUS.md`
- `docs/FINANCIAL_RECONCILIATION_REPORT.md`
- `docs/TESTING_REPORT.md`
- `docs/EXTERNAL_INTEGRATION_LIMITATIONS.md`

## Remaining / incomplete

- Some legacy financial paths (company bills, escrow release, Razorpay top-up) still write their existing balanced journal lines directly rather than calling `ledgerService`. They are balanced today but should be consolidated in a follow-up.
- The payment authorization route is synchronous. `reserved_inr` is honoured by the refund service, but there is no asynchronous pending-payment queue or callback worker.
- No personal-funds wallet model exists; employee wallets hold tagged company allocations only.
- No foreign-key/tenant constraint exists on `allocation_refunds.employee_id` beyond the existing user reference; route-level checks enforce tenant scope.
- CBDC/e₹ movements are simulated internal ledger transfers, not RBI token transfers.
- Official payment-network MCC files require licensing and are not bundled.

## Financial inconsistencies

See `docs/FINANCIAL_RECONCILIATION_REPORT.md`:
- `RV-2026-0005` (`txn-05`) is a historical clawback with no allocation and no journal lines.
- `alloc-e105-q4` records spent ₹7,950 while its only passed spend transaction is ₹6,450, leaving an unexplained ₹1,500.

Neither record was overwritten or silently corrected.

## Security notes

- MCC and merchant identity were previously client-controlled; this is now resolved through backend registry resolution.
- Cross-organisation allocation access is checked in the payment route.
- The merchant registry is a development mock and must not be treated as production verification.
- Refund retries are restricted to `org_admin` / `finance` roles.
