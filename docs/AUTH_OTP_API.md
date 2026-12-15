# Email OTP Authentication API

## Configuration

Set the following in `.env` (never commit real values):

- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USERNAME`
- `SMTP_PASSWORD`
- `SMTP_USE_TLS`
- `SMTP_USE_SSL`
- `MAIL_FROM`

OTP behaviour is configurable through `platform_settings`:

- `otpLength` (4-8, default 6)
- `otpExpirySeconds` (default 300)
- `otpResendCooldownSeconds` (default 30)
- `otpMaxAttempts` (default 5)

## Employee / Organisation Login

### `POST /api/auth/request-otp`

Request:

```json
{ "email": "user@company.in", "password": "..." }
```

`email` may be an email address or username. `orgId` remains optional for API clients but is not used by the login UI.

Response:

```json
{
  "data": {
    "challengeId": "otp-...",
    "expiresInSeconds": 300,
    "resendAfterSeconds": 30,
    "maskedEmail": "us***@company.in",
    "otpLength": 6
  }
}
```

The OTP is delivered only to the account email address. It is never returned to the browser or displayed in the UI, regardless of test mode.

### `POST /api/auth/login`

Request:

```json
{
  "email": "user@company.in",
  "password": "...",
  "otp": "123456",
  "challengeId": "otp-..."
}
```

Creates a session only after the challenge ID and OTP verify successfully. Challenges are single-use and invalidated when a newer OTP is issued.

## Super Admin Login

### `POST /api/auth/super-admin/request-otp`

```json
{ "username": "...", "password": "..." }
```

### `POST /api/auth/super-admin/login`

```json
{ "username": "...", "password": "...", "otp": "123456", "challengeId": "otp-..." }
```

## Security Behaviour

- OTPs are generated with `crypto.randomInt`.
- Only a salted scrypt hash is stored in `login_otps.code_hash`; the plaintext OTP is never stored.
- Older active challenges for the same user are marked used before a new one is issued.
- Expiry, resend cooldown and maximum attempts are enforced by the backend.
- If SMTP is not configured or sending fails, the request fails safely and no session is created.
- The challenge is marked used after successful sign-in.
