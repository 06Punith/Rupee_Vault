# Razorpay Subscription Receipts

## Workflow

1. An organisation starts a subscription from the plan checkout.
2. `POST /api/onboarding/create-order` creates a Razorpay order and a `PENDING_PAYMENT` onboarding record. The price is recalculated on the server.
3. Razorpay Checkout returns `razorpay_order_id`, `razorpay_payment_id` and `razorpay_signature`.
4. `POST /api/onboarding/verify-payment` verifies the HMAC-SHA256 signature on the backend.
5. Only after verification does the backend activate the organisation, create/activate the admin user and finalise the order.
6. `createSubscriptionReceiptForOrder()` generates the receipt PDF, stores it, and emails it to the registered organisation admin email.
7. Duplicate calls are idempotent by `razorpay_payment_id`: the existing receipt is returned and no second email is sent.

A Razorpay webhook endpoint (`POST /api/onboarding/webhook`) verifies `X-Razorpay-Signature` against `RAZORPAY_WEBHOOK_SECRET` using the raw request body. It records the payment ID idempotently and generates a receipt when the onboarding order has already been verified as `ACTIVE`.

## Receipt contents

- Rupee Vault branding and receipt title
- Unique receipt number (`RVSUB-YYYYMMDD-XXXXXX`)
- Razorpay payment ID and order ID
- Razorpay subscription ID when supplied
- Organisation name and registered email
- Payment date and issue date
- Plan name and billing cycle (monthly/annual)
- Subscription start and renewal/expiry date
- Subscription amount, GST/tax and total paid
- INR currency
- Payment method only when supplied by Razorpay
- Payment status `SUCCESS`
- Support footer from platform settings

The receipt is generated from backend records only. No payment amount or transaction ID is accepted from the browser for receipt generation.

## Email

Subject: **Rupee Vault – Subscription Payment Receipt**

The email thanks the organisation, lists the plan, amount, payment date and receipt number, links to the authenticated billing page, and attaches the PDF.

SMTP uses the shared `backend/src/utils/mailer.ts` configuration:

```env
SMTP_HOST=
SMTP_PORT=
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_USE_TLS=
SMTP_USE_SSL=
MAIL_FROM=
APP_BASE_URL=
```

Secrets stay in `.env` and are never returned by the API, written to logs or committed.

If email delivery fails, the receipt remains stored with `email_status = 'FAILED'` and can be resent by an organisation administrator.

## Database

`subscription_receipts` stores the receipt, PDF (base64 in SQLite), recipient email and delivery status.

Key constraints:

- `receipt_number` unique
- `razorpay_payment_id` unique (duplicate payment receipts prevented)
- indexes on organisation/date and payment ID

The table is created with `CREATE TABLE IF NOT EXISTS`, so existing databases are preserved.

## APIs

| Method | Endpoint | Access |
|---|---|---|
| GET | `/api/subscriptions/billing-history` | org_admin, finance, super_admin |
| GET | `/api/subscriptions/receipts/:receiptId` | org_admin, finance, super_admin |
| GET | `/api/subscriptions/receipts/:receiptId/download` | org_admin, finance, super_admin |
| POST | `/api/subscriptions/receipts/:receiptId/resend` | org_admin, super_admin |

Every receipt lookup is organisation-scoped. Another organisation's receipt returns `404`.

Download responses are `application/pdf` with `Content-Disposition: attachment` and `Cache-Control: private, no-store`. Local filesystem paths are never exposed.

## UI

`/app/subscription` – **Subscription & Billing History**:

- Receipt number, transaction ID, plan, payment date, amount, payment status and email status
- View Receipt
- Download PDF
- Resend Receipt (authorised admins only)
- Receipt detail with Razorpay references, tax breakdown and subscription dates

## New / modified files

New:

- `backend/src/services/subscriptionReceiptService.ts`
- `backend/src/routes/subscriptions.ts`
- `backend/src/services/subscriptionReceipt.test.ts`
- `frontend/src/pages/shared/SubscriptionBillingPage.tsx`
- `docs/SUBSCRIPTION_RECEIPTS.md`

Modified:

- `database/schema.sql`
- `backend/src/db/schema.ts`
- `backend/src/routes/onboarding.ts`
- `backend/src/index.ts`
- `backend/src/utils/mailer.ts`
- `backend/package.json`
- `frontend/src/api/index.ts`
- `frontend/src/types/index.ts`
- `frontend/src/routes/index.tsx`
- `backend/src/db/seed.ts`

## Test results

`npm test` in `backend`:

- 34 tests passed, 0 failed
- Receipt tests cover PDF generation, GST/total calculation, monthly/annual receipts, billing history and duplicate payment idempotency.

`npx tsc --noEmit` passes in both `backend` and `frontend`.

## External requirements

- Live Razorpay keys and webhook secret (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) are required for real payments.
- SMTP credentials are required for real receipt email delivery.
- A live Razorpay subscription/renewal setup is required to generate real recurring renewal receipts; each successful payment ID produces a separate receipt.
