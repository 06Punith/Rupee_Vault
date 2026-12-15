# Rupee Vault – Testing Report

Date: 2026-12-10

## Commands executed

```powershell
cd backend
npx tsc --noEmit
npm test

cd frontend
npm run build
```

## Result

- Backend TypeScript: **PASS**
- Backend automated tests: **34 passed, 0 failed**
- Frontend production build (`tsc && vite build`): **PASS**

## Automated tests

### Refund / allocation tests (`backend/src/services/refundService.test.ts`)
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
11. Frozen Treasury fails safely and retries without duplicate credit.
12. Duplicate processing returns the existing result with no second credit.
13. Expired allocation/inactive policy are rejected by the Rule Engine.
14. Existing valid payment still passes WHO/WHERE/WHEN/TRIGGER.
15. End-to-end: Treasury ₹80,000 after a ₹20,000 allocation; ₹12,000 spent; restricted attempt rejected with no deduction; ₹8,000 automatically refunded; final Treasury ₹88,000; second sweep refunds ₹0.

### Escrow lifecycle test (`backend/src/services/escrowService.test.ts`)
- Agreement creation, vendor acceptance, simulated Treasury funding, maker-checker release approval/execution, dispute freeze/resolution, partial release and final Treasury refund. Wallet totals and every posted journal are asserted to reconcile.

### Subscription receipt tests (`backend/src/services/subscriptionReceipt.test.ts`)
- Successful payment generates one receipt with PDF and correct GST/total.
- Duplicate payment verification does not create a second receipt.
- Annual receipt preserves billing cycle and appears in billing history.

### Merchant / Rule Engine / ledger tests (`backend/src/services/merchantAndRules.test.ts`)
16. Merchant registry supplies the trusted MCC.
17. QR MCC mismatch is rejected.
18. Unverified/unknown merchant is rejected.
19. UPI QR parser extracts `pa`, `pn`, `mc`, `am`, `cu`.
20. Block-list rejects an MCC even when it also appears in the allow-list.
21. Per-transaction, daily and monthly limits are enforced.
22. Invalid expiry date is ignored while a valid policy expiry still applies.
23. Ledger service rejects an unbalanced journal.
24. Ledger service posts a balanced journal with matching account totals.

## Browser verification

- Landing, login and authenticated finance pages were checked in both light and dark themes during the theme work.
- MCC Management and Expiry & Clawback pages were checked in the browser with no console errors.
- The financial integrity card on the Expiry & Clawback page reads the live reconciliation API.

## Not fully covered by automated HTTP tests

- Cross-company HTTP access attempts (route-level checks are implemented but not exercised through a live test server).
- True multi-process concurrency (SQLite conditional claims are exercised sequentially, not with two OS processes).
- Live Razorpay checkout (requires external credentials).
- Real NPCI/UPI or bank merchant verification (external integration).

These are documented as limitations rather than marked as passed.
