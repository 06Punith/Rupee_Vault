# Rupee Vault – Escrow Module Implementation Status

Last updated: 2026-12-11

## Implemented

### Agreement lifecycle
- Escrow agreements can be saved as `DRAFT`, edited before vendor acceptance, submitted to the vendor, or cancelled before funding.
- Agreements are created in `PENDING_VENDOR_ACCEPTANCE` without moving money when submitted.
- Lifecycle status service with validated transitions and `escrow_status_history` (actor, reason, timestamp).
- Agreement fields for description, project details, start/completion dates, deposit deadline, payment conditions and dispute-resolution conditions.
- Unique escrow IDs and backend validation of vendor ownership, dates, amounts and milestones.

### Vendor acceptance
- Vendor Dashboard/Escrows page shows pending agreements and supports Accept / Reject.
- Rejection requires a reason.
- Vendor ownership is enforced on the backend.
- Funding is blocked until acceptance.

### Funding
- `POST /api/escrows/:id/fund` funds an accepted agreement from its recorded original Treasury wallet.
- Internal simulation mode is explicitly labelled `SIMULATED`.
- External mode is refused unless a non-simulated authorised provider is configured.
- Escrow deposit records (`escrow_deposits`) track provider reference and idempotency.
- Treasury debit and escrow-wallet credit are atomic with a balanced journal (Dr 1103 Escrow / Cr 1101 Treasury).
- Insufficient Treasury or escrow balances reject the operation; no balance clamping.

### Milestones and releases
- Milestone records include percentage, completion requirements, required documents, submission count, rejection reason and release status.
- Vendors can submit GRN/invoice evidence and request release.
- Release requests use maker-checker: the requester cannot approve their own release.
- Separate `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `PROCESSING`, `SUCCESS`, `FAILED` statuses.
- Release execution posts a balanced journal (Dr 5204 Vendor Services / Cr 1103 Escrow) and credits the vendor wallet only after approval.
- Duplicate release is prevented by milestone status and release-request idempotency.

### Disputes
- Company or vendor can raise a dispute with category and description.
- Disputes freeze the remaining escrow amount and block releases.
- Replies and resolution history are stored.
- Resolution requires an authorised Finance/Org Admin and records resolution and reason.
- Previously released money is not represented as frozen escrow.

### Refunds
- Full or partial refund requests with maker-checker approval.
- Refund execution posts a balanced journal (Dr 1101 Treasury / Cr 1103 Escrow).
- Refunds return to the original funding Treasury wallet.
- Duplicate refund idempotency and insufficient-balance rejection.

### Documents
- `escrow_documents` stores metadata and file content in SQLite.
- MIME allow-list, 2 MB limit, safe filename normalisation and access checks.
- Upload/list/download endpoints, plus an upload/list console on the Finance escrow detail page.

### Finance workflow console
- Escrow detail shows release requests with approve/reject/execute actions.
- Refund request, approval and execution controls.
- Document upload by category with the attached document list.
- Vendor page supports Accept/Reject and milestone release requests.

### Accounting
- Uses the existing `postJournal` ledger service.
- Every successful escrow funding, release and refund is balanced.
- Transaction, journal and wallet updates share one SQLite transaction.

## Verified

- Backend TypeScript check passes.
- Frontend production build passes.
- Automated escrow lifecycle test passes:
  - agreement → vendor acceptance → simulated funding
  - maker-checker release
  - dispute freeze and resolution
  - partial release
  - refund of remaining balance
  - balanced journals and final wallet totals.

## Remaining limitations

- External escrow custody is not implemented because no authorised provider/credentials are configured. External mode fails closed.
- The existing Razorpay integration is a treasury top-up flow, not an escrow custody provider.
- Document storage is in SQLite (2 MB per file), suitable for development, not large-scale production object storage.
- The legacy escrow release endpoint is retained for compatibility but routes through the maker-checker release service.
- Some legacy escrow UI still displays the legacy `locked/partially_released/released/disputed` badge while the full lifecycle status is shown as text.
