# Rupee Vault – External Integration Limitations

Rupee Vault currently runs on a simulated internal e₹ ledger backed by SQLite. The following integrations are either simulated, require external authorisation, or are not present.

| Area | Current state | What is required for production |
|---|---|---|
| e₹ / CBDC transfer | Simulated wallet and allocation ledger | Authorised bank or RBI CBDC transfer/redemption APIs and token custody |
| Merchant verification | Development mock registry (`merchant_registry`) | Acquiring-bank or payment-provider verification API, credentials and signed merchant data |
| UPI QR validation | UPI URI parser (`pa`, `pn`, `mc`, `am`, `cu`) | NPCI/PSP-verified QR data and merchant MCC lookup |
| MCC catalogue | 981-record public ISO 18245-style reference | Licensed Visa/Mastercard/RuPay/network MCC file |
| Razorpay treasury top-up | Existing order + HMAC verification flow | Live Razorpay keys, webhook configuration and reconciliation with bank statements |
| Merchant UPI payments | Not implemented | PSP/acquirer integration; the current QR flow is a development simulation |
| KYC / bank verification | Platform fields only | Authorised KYC provider or bank integration |
| ERP connectors | Configured endpoints, no live credentials | Customer ERP endpoints and credentials |

## Explicit statements

- The merchant registry is a **development mock**. It does not claim to be live NPCI, RBI or acquiring-bank verification.
- Internal SQLite balance updates are **not** real RBI e₹ transfers.
- The MCC catalogue is a public ISO-style reference, **not** an official payment-network publication.
- Razorpay functionality is preserved, but live merchant UPI settlement is not claimed.
- No external bank, RBI or NPCI endpoint was invented.

## Configuration

External credentials belong in `.env` and must never be committed. See `README.md` for the existing environment variables and `docs/CORE_IMPLEMENTATION_STATUS.md` for the current implementation status.
