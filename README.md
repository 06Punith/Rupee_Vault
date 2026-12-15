# Rupee Vault — Programmable e₹ (CBDC) Enterprise Spend & Treasury Platform

Full-stack TypeScript web application (`React + Vite + Zustand` frontend, `Express + better-sqlite3` backend) for programmable e₹ wallets, deterministic 4-Rule spending controls (`WHO`, `WHERE`, `WHEN`, `TRIGGER`), multi-milestone vendor escrows, SAP-style receipt capture, double-entry accounting, and Super Admin SaaS governance & ticket tracking.

---

## 1. Local Setup & Running

### Prerequisites
- **Node.js** 18+ (tested with Node 20+)
- **npm** 9+

### Environment Variables (`.env` in project root)
```env
PORT=4000
CORS_ORIGIN=http://localhost:5173
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
SUPER_ADMIN_USERNAME=superadmin
SUPER_ADMIN_PASSWORD=your_super_admin_password
```

### Start Backend & Frontend Simultaneously
```powershell
# Terminal 1 — Backend API (http://localhost:4000)
cd backend
npm install
npm run dev

# Terminal 2 — Frontend UI (http://localhost:5173, proxies /api -> http://localhost:4000)
cd frontend
npm install
npm run dev
```

### Build & Typecheck
```powershell
cd backend; npm run typecheck; npm run build
cd frontend; npm run typecheck; npm run build
```

---

## 2. API Authentication & Testing Guide

- **Base URL (Direct Backend):** `http://localhost:4000`
- **Base URL (Via Vite Dev Proxy):** `http://localhost:5173/api`
- **Auth Header:** All protected routes require:
  ```http
  Authorization: Bearer <token>
  Content-Type: application/json
  ```
- **SQLite Database:** `database/rupee-vault.db` (seeded automatically on first run)

### Quick Token Setup in PowerShell (for simultaneous CLI testing)
```powershell
$BASE = "http://localhost:4000/api"

# 1. Request OTP for any seeded/registered user
$otpRes = Invoke-RestMethod -Method Post "$BASE/auth/request-otp" -ContentType "application/json" `
  -Body '{"email":"rajesh.cfo@acmeindustries.in","password":"Demo@1234"}'

# 2. Complete login with OTP returned in sandbox mode
$loginRes = Invoke-RestMethod -Method Post "$BASE/auth/login" -ContentType "application/json" `
  -Body (@{ email="rajesh.cfo@acmeindustries.in"; password="Demo@1234"; otp=$otpRes.data.simulatedOtp; challengeId=$otpRes.data.challengeId } | ConvertTo-Json)

$TOKEN = $loginRes.data.token
$HEADERS = @{ Authorization = "Bearer $TOKEN" }

# 3. Call any authenticated endpoint
Invoke-RestMethod -Method Get "$BASE/bootstrap" -Headers $HEADERS
```

---

## 3. Complete API Reference

Every route below is implemented in `backend/src/index.ts` and `backend/src/routes/*.ts`.

### A. System, Bootstrap & Sandbox

| Method | Endpoint | Auth | Description / Payload |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | Public | Service info (`service`, `status`, `health`, `database` path) |
| `GET` | `/api/health` | Public | SQLite health check + row counts (`orgs`, `users`, `policies`, `transactions`) |
| `GET` | `/api/bootstrap` | Bearer | Full org-scoped (or platform-wide for `super_admin`) database snapshot for UI hydration |
| `POST` | `/api/demo/reset` | Bearer | Resets SQLite DB to seed state and issues a refreshed session token |

---

### B. Public Endpoints (No Auth Required)

| Method | Endpoint | Description / Payload |
| :--- | :--- | :--- |
| `GET` | `/api/public/landing` | Plans, ERP integrations, role definitions, QR merchants, deployment tiers, marketing copy, and sample rule previews |
| `POST` | `/api/public/preview-rule-check` | Simulates the 4-rule engine on the landing page. Body: `{ "merchantId": "qr-1", "mode": "valid" \| "blocked" }` |
| `GET` | `/api/public/auth-options` | Returns active `orgs`, `plans`, `deploymentTiers`, `settings`, and `roleDefinitions` for auth forms |

---

### C. Authentication & Sessions (`/api/auth`)

| Method | Endpoint | Auth | Request Body / Params | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/request-otp` | Public | `{ "email": "...", "password": "...", "orgId": "..." }` (`email` accepts email, username, or user ID) | Validates credentials and returns `{ challengeId, simulatedOtp, expiresInSeconds }` |
| `POST` | `/api/auth/login` | Public | `{ "email": "...", "password": "...", "orgId": "...", "otp": "123456", "challengeId": "..." }` | Verifies OTP and creates a session `{ user, orgId, token }` |
| `POST` | `/api/auth/super-admin/login` | Public | `{ "username": "...", "password": "..." }` | Authenticates `.env` `SUPER_ADMIN_USERNAME` / `SUPER_ADMIN_PASSWORD` and creates a `super_admin` session |
| `POST` | `/api/auth/signup` | Public | `{ "orgName", "gstin", "city", "industry", "planId", "adminName", "adminEmail", "adminPassword", "inviteEmails": [] }` | Provisions a new tenant org, `ORG_POOL` wallet, admin user, and session token |
| `POST` | `/api/auth/forgot-password` | Public | `{ "email": "..." }` | Logs password reset request and returns reset confirmation |
| `GET` | `/api/auth/me` | Bearer | — | Validates current Bearer token and returns `{ user, orgId }` |
| `POST` | `/api/auth/logout` | Bearer | — | Revokes the active Bearer token from `sessions` |

---

### D. Organisation Onboarding — Razorpay (`/api/onboarding`)

| Method | Endpoint | Auth | Request Body |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/onboarding/create-order` | Public | `{ "planId", "billingCycle": "monthly" \| "annual", "deployment": "shared" \| "dedicated", "companyName", "industry", "gstin", "city", "adminName", "adminEmail", "adminPassword" }` |
| `POST` | `/api/onboarding/verify-payment` | Public | `{ "razorpay_order_id", "razorpay_payment_id", "razorpay_signature" }` — Verifies HMAC signature, activates org/admin/wallet, and returns auth session |

---

### E. Platform & Super Admin (`/api/platform`)

| Method | Endpoint | Auth | Request Body / Query Params |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/platform/orgs` | Bearer | List all tenant organisations |
| `GET` | `/api/platform/orgs/:id` | Bearer | Single organisation detail |
| `PATCH` | `/api/platform/orgs/:id/status` | Bearer | `{ "status": "active" \| "suspended" }` |
| `PATCH` | `/api/platform/orgs/:id/plan` | Bearer | `{ "planId": "plan-growth" }` |
| `GET` | `/api/platform/plans` | Bearer | List SaaS subscription plans |
| `POST` | `/api/platform/plans` | Bearer | `{ "name", "monthlyPriceInr", "annualPriceInr", "maxUsers", "perTxnFeeInr", "features": string[] }` |
| `PUT` | `/api/platform/plans/:id` | Bearer | `{ "name", "monthlyPriceInr", "annualPriceInr", "maxUsers", "perTxnFeeInr", "features": string[] }` |
| `GET` | `/api/platform/billing` | Bearer | Platform invoices, fee settings, and subscription orders |
| `GET` | `/api/platform/subscriptions` | Bearer | Razorpay onboarding subscription orders |
| `GET` | `/api/platform/audit-logs` | Bearer | Query: `?scope=platform \| org` |
| `PUT` | `/api/platform/settings` | Bearer | Numeric settings (`defaultPerTxnFeeInr`, `defaultSpendGstRate`, `defaultEscrowGstRate`, `minTopupInr`, `maxTestTopupInr`, etc.) and boolean `testMode` |
| `GET` | `/api/platform/tickets` | `super_admin` | Lists all incoming support tickets across every organisation & user role |
| `PATCH` | `/api/platform/tickets/:id` | `super_admin` | `{ "status": "open" \| "in_progress" \| "resolved" \| "closed", "resolutionNote": "..." }` (note required for `resolved`/`closed`; notifies reporter) |

---

### F. Treasury & Razorpay Top-Ups (`/api/treasury`, `/api/wallets`)

| Method | Endpoint | Auth | Request Body / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/wallets` | Bearer | Org-scoped wallets (`ORG_POOL`, `EMPLOYEE_SUB`, `VENDOR_ESCROW`, `ESCROW_POOL`) |
| `POST` | `/api/wallets/treasury/topup` | Bearer | Direct sandbox top-up: `{ "orgId": "...", "amountInr": 50000 }` |
| `POST` | `/api/treasury/topup/create-order` | `org_admin` / `finance` / `super_admin` | `{ "amountInRupees": 25000, "orgId": "..." }` — Creates Razorpay order |
| `POST` | `/api/treasury/topup/verify` | `org_admin` / `finance` / `super_admin` | `{ "razorpay_order_id", "razorpay_payment_id", "razorpay_signature", "orgId", "amountPaise" }` — Credits Master Treasury + posts ledger |

---

### G. Organisation Controls — Users, Rule Engine Policies & ERP (`/api`)

| Method | Endpoint | Auth | Request Body / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/users` | Bearer | Org-scoped users list |
| `GET` | `/api/users/:id` | Bearer | Full user detail, linked wallet (or linked vendor for `vendor` role), allocations, recent transactions |
| `POST` | `/api/users` | `org_admin` / `finance` / `super_admin` | `{ "name", "email", "role", "department", "password", "confirmPassword", "employeeId", "username", "mobileNumber" }` (creates user + wallet / vendor link cleanly) |
| `POST` | `/api/users/bulk` | `org_admin` / `finance` / `super_admin` | `{ "orgId", "users": [{ "name", "email", "role", "department", "password" }] }` |
| `PATCH` | `/api/users/:id` | `org_admin` / `finance` / `super_admin` | `{ "kycStatus": "verified" \| "pending" \| "rejected", "status": "active" \| "inactive", "twoFactorEnabled": true }` |
| `POST` | `/api/users/:id/reset-password` | `org_admin` / `finance` / `super_admin` | `{ "newPassword": "...", "confirmPassword": "..." }` |
| `GET` | `/api/policies` | Bearer | List org budget policies |
| `GET` | `/api/policies/:id` | Bearer | Detailed policy rules, version history, and allocations |
| `POST` | `/api/policies` | `org_admin` / `finance` / `super_admin` | Creates a policy in `pending_approval` status: `{ "orgId", "name", "description", "budgetInr", "rules": { who, where, when, trigger, onExpiry } }` |
| `PATCH` | `/api/policies/:id/suspend` | `org_admin` / `finance` / `super_admin` | `{ "suspended": true \| false }` (only active/suspended policies) |
| `POST` | `/api/policies/:id/submit` | Bearer | Resubmits a rejected policy for independent approval |
| `POST` | `/api/policies/:id/comments` | Bearer | `{ "comment": "..." }` |
| `POST` | `/api/policies/:id/decision` | `org_admin` / `finance` / `super_admin` | `{ "decision": "approved" \| "rejected", "reason": "..." }` — maker-checker enforced; the creator cannot approve their own policy |
| `GET` | `/api/erp/integrations` | Bearer | List ERP connectors (`TallyPrime`, `Zoho Books`, `SAP`, etc.) |
| `GET` | `/api/erp/events` | Bearer | ERP webhook / sync delivery events |
| `PATCH` | `/api/erp/integrations/:id` | Bearer | `{ "endpointUrl": "...", "connected": true \| false }` |
| `POST` | `/api/erp/sync` | Bearer | `{ "orgId", "system": "TallyPrime", "voucherNo": "VCH-..." }` |

---

### H. Finance — Tagged Allocations, Bills, Vendors, Escrows & Accounting (`/api`)

| Method | Endpoint | Auth | Request Body / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/allocations` | Bearer | List tagged e₹ allocations |
| `GET` | `/api/allocations/:id` | Bearer | Single allocation detail |
| `POST` | `/api/allocations` | Bearer | Policy-bound allocation: `{ "orgId", "policyId", "walletId", "amountInr", "expiresAt" }` (`expiresAt` defaults to policy `when.endDate`) |
| `POST` | `/api/allocations/:id/clawback` | Bearer | Sweeps unspent allocation balance back to `ORG_POOL` Master Treasury |
| `GET` | `/api/bills` | Bearer | Company bills list |
| `POST` | `/api/bills/:id/pay` | Bearer | Pays pending company bill from Treasury & creates ledger voucher |
| `GET` | `/api/vendors` | Bearer | Vendors master list |
| `GET` | `/api/vendors/:id` | Bearer | Vendor profile, linked `VENDOR_ESCROW` wallet, and escrows |
| `PATCH` | `/api/vendors/:id/kyc` | Bearer | `{ "kycStatus": "verified" \| "pending" }` |
| `GET` | `/api/escrows` | Bearer | List milestone escrows (supports multi-milestone breakdown) |
| `GET` | `/api/escrows/:id` | Bearer | Detailed escrow, milestones, and disputes |
| `POST` | `/api/escrows` | Bearer | `{ "orgId", "title", "vendorId", "expiryDate", "milestones": [{ "title", "amountInr", "dueDate" }] }` |
| `POST` | `/api/escrows/:id/dispute/freeze` | Bearer | Freezes escrow milestones (`status = 'disputed'`) |
| `POST` | `/api/escrows/:id/dispute/resolve` | Bearer | Resolves active dispute and restores escrow state |
| `POST` | `/api/escrows/milestones/:milestoneId/verify` | `org_admin` / `finance` / `super_admin` | Segregation-of-duties milestone verification & e₹ release to Vendor wallet |
| `GET` | `/api/transactions` | Bearer | Org transactions day book with rule results & double-entry ledger lines |
| `GET` | `/api/accounts` | Bearer | Chart of Accounts (`Asset`, `Liability`, `Expense`, `Equity`, `Revenue`) |
| `GET` | `/api/reconciliation` | Bearer | Reconciliation lines across `TallyPrime`, `Zoho Books`, `RBI e₹ Sandbox` |
| `GET` | `/api/reconciliation/summary` | Bearer | Matched/unmatched/variance reconciliation summary |
| `PATCH` | `/api/reconciliation/:id/toggle` | Bearer | Toggles reconciliation item status (`matched` <-> `unmatched`) |
| `GET` | `/api/reports/gst` | Bearer | GST input tax credit & spend summary (`policyUtilization`, settled tax breakdown) |
| `GET` | `/api/reports/summary` | Bearer | Analytics & executive audit summary for Reports Hub |

---

### I. Employee, Vendor, Expense Receipts & Support Tickets (`/api`)

| Method | Endpoint | Auth | Request Body / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/reference-data` | Bearer | MCC catalog, geofence locations, demo QR merchants, reason code docs, nav items, shortcuts |
| `POST` | `/api/payments/authorize` | Bearer | Executes 4-rule engine check (`WHO`, `WHERE`, `WHEN`, `TRIGGER`) & settles/declines idempotently.<br>Body: `{ "allocationId", "merchantName", "mcc", "location", "amountInr", "idempotencyKey" }` |
| `POST` | `/api/transactions/:id/proof` | Bearer | Direct transaction proof upload: `{ "proofFileName": "invoice.pdf", "proofNotes": "..." }` |
| `GET` | `/api/employee/receipts` | Bearer | Lists employee's Receipt Vault entries (or org-wide for Finance/Admin) |
| `POST` | `/api/employee/receipts` | Bearer | Saves standalone Available Receipt OR links to settled e₹ txn.<br>Body: `{ "transactionId"?: string \| null, "expenseType", "merchantName", "receiptDate", "amountInr", "gstInr", "invoiceNumber"?, "paymentMethod": "programmable_erupee" \| "out_of_pocket", "fileName", "fileSizeBytes"?, "mimeType"?, "previewDataUrl"?, "notes"?, "submitImmediately"?: boolean }` |
| `POST` | `/api/employee/receipts/:id/link` | Bearer | Links an `available` receipt to a settled e₹ transaction: `{ "transactionId": "..." }` |
| `POST` | `/api/employee/receipts/:id/submit` | Bearer | Submits receipt as an Expense Report (`status = 'submitted'`) and notifies Finance/Org Admin |
| `POST` | `/api/employee/receipts/:id/decision` | `org_admin` / `finance` / `super_admin` | Verifies a submitted expense report: `{ "decision": "approved" \| "rejected", "note"?: "..." }` — rejection requires a note; records reviewer |
| `DELETE` | `/api/employee/receipts/:id` | Bearer | Deletes an unsubmitted (`available` / `attached`) receipt |
| `POST` | `/api/escrows/milestones/:milestoneId/submit` | Bearer | Vendor submits GRN & invoice proof for milestone: `{ "invoiceNumber", "grnFileName" }` |
| `POST` | `/api/escrows/disputes/:disputeId/reply` | Bearer | Appends reply message to escrow dispute thread: `{ "text": "..." }` |
| `GET` | `/api/support/tickets` | Bearer | Lists support tickets scoped to actor (`reporter_id` for employee/vendor, `org_id` for org_admin/finance, all for `super_admin`) |
| `POST` | `/api/support/tickets` | Bearer | Raises a support issue to Super Admin Queue: `{ "category", "priority": "low" \| "medium" \| "high" \| "critical", "subject", "description" }` |

---

### J. Notifications, Audit Chain & User Preferences (`/api`)

| Method | Endpoint | Auth | Request Body / Query Params |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/notifications` | Bearer | Query: `?role=finance` (defaults to actor role) |
| `PATCH` | `/api/notifications/:id/read` | Bearer | `{ "read": true \| false }` |
| `POST` | `/api/notifications/mark-all-read` | Bearer | `{ "role": "finance" }` (marks all notifications for role as read) |
| `GET` | `/api/audit-logs` | Bearer | Query: `?scope=org \| platform` |
| `GET` | `/api/audit-logs/verify` | Bearer | Recomputes SHA-256 hash chain across `audit_logs` and returns `{ valid, checkedCount, brokenAtId? }` |
| `GET` | `/api/preferences` | Bearer | Returns `{ preferences, savedViews }` for authenticated user |
| `PUT` | `/api/preferences` | Bearer | `{ "theme": "light" \| "dark", "orgTagline", "notifyPolicyApprovals", "notifyEscrowUpdates", "notifyExpiryAlerts" }` |
| `GET` | `/api/preferences/views` | Bearer | Query: `?tableKey=...` |
| `POST` | `/api/preferences/views` | Bearer | `{ "tableKey", "name", "tabIndex", "searchQuery" }` |
| `DELETE` | `/api/preferences/views/:id` | Bearer | Deletes saved table view for authenticated user |

---

## 4. End-to-End Simultaneous API Test Script (PowerShell)

Run this script against a live backend (`http://localhost:4000`) to test **Auth -> Receipt Upload -> Support Ticket -> Super Admin Ticket Solve** in one shot:

```powershell
$BASE = "http://localhost:4000/api"

# 1. Health check
Invoke-RestMethod -Method Get "$BASE/health"

# 2. Employee Login (OTP flow)
$otp = (Invoke-RestMethod -Method Post "$BASE/auth/request-otp" -ContentType "application/json" `
  -Body '{"email":"vikram.sales@acmeindustries.in","password":"Demo@1234"}').data
$empAuth = (Invoke-RestMethod -Method Post "$BASE/auth/login" -ContentType "application/json" `
  -Body (@{ email="vikram.sales@acmeindustries.in"; password="Demo@1234"; otp=$otp.simulatedOtp; challengeId=$otp.challengeId } | ConvertTo-Json)).data
$empHeaders = @{ Authorization = "Bearer $($empAuth.token)" }

# 3. Upload standalone receipt (works even with 0 settled transactions)
$receipt = (Invoke-RestMethod -Method Post "$BASE/employee/receipts" -Headers $empHeaders -ContentType "application/json" `
  -Body '{"expenseType":"Airfare / Travel","merchantName":"IndiGo Airlines","receiptDate":"2026-12-08","amountInr":6450,"gstInr":322.5,"invoiceNumber":"INV-IND-991","paymentMethod":"out_of_pocket","fileName":"indigo-boarding.pdf","notes":"Client travel","submitImmediately":false}').data
$receipt

# 4. Raise a High-priority Support Ticket
$ticket = (Invoke-RestMethod -Method Post "$BASE/support/tickets" -Headers $empHeaders -ContentType "application/json" `
  -Body '{"category":"Payment / Settlement","priority":"high","subject":"QR payment blocked on MCC 4511","description":"Need verification of location allowlist on Q4 Travel tag."}').data
$ticket

# 5. Super Admin Login (.env credentials) & Solve Ticket
$saAuth = (Invoke-RestMethod -Method Post "$BASE/auth/super-admin/login" -ContentType "application/json" `
  -Body '{"username":"superadmin","password":"<SUPER_ADMIN_PASSWORD_FROM_ENV>"}').data
$saHeaders = @{ Authorization = "Bearer $($saAuth.token)" }

# Track all platform tickets & mark the raised ticket Resolved
Invoke-RestMethod -Method Get "$BASE/platform/tickets" -Headers $saHeaders
Invoke-RestMethod -Method Patch "$BASE/platform/tickets/$($ticket.id)" -Headers $saHeaders -ContentType "application/json" `
  -Body '{"status":"resolved","resolutionNote":"Verified MCC 4511 rule configuration and synced policy cache."}'

# 6. Employee confirms ticket now shows status = resolved
Invoke-RestMethod -Method Get "$BASE/support/tickets" -Headers $empHeaders
```

## 5. Automatic Policy Expiry Refunds & MCC Management

### Expiry scheduler
The backend starts an expiry sweep on boot and repeats every 60 seconds by default. It processes overdue allocations without any user login.

```powershell
$env:REFUND_SCHEDULER_INTERVAL_MS = "60000"  # optional
$env:REFUND_MAX_ATTEMPTS = "10"              # optional
cd backend
npm run dev
```

Unspent allocation balances are refunded to the **original Treasury wallet** recorded at allocation time. Each refund creates a `clawback` transaction, balanced journal lines (Dr 1101 Treasury / Cr 1102 Employee tagged e?), audit log entries, and an `allocation_refunds` record.

### Refund APIs (org_admin / finance)
- `GET /api/refunds`
- `GET /api/refunds/summary`
- `GET /api/refunds/:id`
- `POST /api/refunds/:id/retry`
- `GET /api/allocations/:id/refund-preview`
- `POST /api/allocations/:id/clawback` (manual clawback, same refund service)

Finance UI: `/finance/refunds` (Expiry & Clawback) and `/finance/mcc` (MCC Management).

### MCC catalogue
`mcc_catalog` contains a comprehensive public ISO 18245-style reference (981 records), not an official Visa/Mastercard/RBI/NPCI list. Finance can search, filter, create, edit, deactivate and import CSV/Excel records. Official network files can be imported when licensed. MCC master edits never change merchant-specific MCC records.

### Tests

```powershell
cd backend
npm test
```

See `docs/IMPLEMENTATION_STATUS.md` for completed work, limitations and test results.

## 6. Merchant Verification, Rule Limits & Financial Reconciliation

- Payment authorization now accepts `merchantId` / `merchantVpa` (or a raw UPI `qrPayload`) instead of trusting a client-supplied MCC. The backend resolves the merchant from `merchant_registry` and uses its verified MCC.
- The bundled merchant registry is a **development mock**; it is not NPCI, RBI or acquiring-bank verification.
- Policy WHERE rules support allow-list and block-list MCC modes. Optional `limits.perTransactionInr`, `limits.dailyInr` and `limits.monthlyInr` are enforced by the existing Rule Engine.
- `GET /api/reconciliation/financial` returns journal, allocation and wallet integrity findings for Finance.
- Finance pages: `/finance/mcc` (MCC Management), `/finance/refunds` (Expiry & Clawback).

See `docs/CORE_IMPLEMENTATION_STATUS.md`, `docs/FINANCIAL_RECONCILIATION_REPORT.md`, `docs/TESTING_REPORT.md` and `docs/EXTERNAL_INTEGRATION_LIMITATIONS.md`.

## 7. Escrow Agreement Lifecycle

Escrow agreements now use a validated lifecycle: vendor acceptance ? Treasury funding ? milestone submission ? maker-checker release ? dispute/refund where needed.

Key endpoints (Org Admin / Finance unless noted):
- `POST /api/escrows` � create agreement (no funds move yet)
- `POST /api/escrows/:id/vendor-response` � vendor accepts/rejects
- `POST /api/escrows/:id/fund` � simulated Treasury funding
- `POST /api/escrows/milestones/:milestoneId/release-request` � vendor/finance requests release
- `POST /api/escrows/release-requests/:id/decision` � approve/reject
- `POST /api/escrows/release-requests/:id/execute` � execute approved release
- `POST /api/escrows/:id/disputes` � raise dispute
- `POST /api/escrows/disputes/:id/resolve` � resolve dispute
- `POST /api/escrows/:id/refunds` � request refund
- `POST /api/escrows/refunds/:id/approve` / `execute`
- `POST /api/escrows/:id/documents` � upload document (base64, max 2 MB)

External escrow custody is fail-closed until an authorised provider is configured. The internal flow is clearly a simulated e? ledger.

See `docs/ESCROW_IMPLEMENTATION_STATUS.md`.
