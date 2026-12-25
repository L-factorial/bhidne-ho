# Email verification and password recovery

Recovery is opt-in at deployment and requires PostgreSQL. Migration 30 adds only
queue/rate-limit tables; it does not erase accounts, sessions, games or chat.
Run the normal migration/bootstrap before deploying gateways. Players can sign up
and sign in without email. They can enroll later from Profile → Recovery email
using their current password. There is no recovery path for an account without a
verified email, and no ownership inference or account merge from a claimed address.
Social-only accounts continue using their identity provider.

When enabled, password signup with an email saves the address and queues verification
atomically. Both client runtime entrypoints show a Check your email screen with the
address, inbox/spam instructions, a resend countdown, Change email, and Continue to
app. Resend uses the existing account's pending address and authenticated session;
changing the address requires the current password. Existing verified addresses
remain active until the replacement is confirmed. The verification screen refreshes
pending status every five seconds while open, then shows success without another
login. After Continue, a pending-email reminder lets the user reopen verification.
Profile supports status, resend/replacement with password proof, and confirmed
removal. Verification does not prevent username sign-in or ordinary gameplay.
Only verified, uniquely associated email addresses enable email/password sign-in. Forgot password
uses the username; only the verified mailbox receives a reset. Reset revokes every
server session and requires a fresh sign-in. Existing verified addresses remain
active until a replacement is confirmed. Confirmation also invalidates old resets.

## Deployment settings

Use `deploy/recovery.env.example`. Required with `BHIDNE_HO_RECOVERY_ENABLED=1`:

- `BHIDNE_HO_RECOVERY_PUBLIC_ORIGIN`: frontend HTTPS origin, without path/query.
- `BHIDNE_HO_RECOVERY_FROM`: provider-verified sender mailbox.
- `BHIDNE_HO_RECOVERY_SMTP_HOST`, `SMTP_PORT` (same prefix): SMTP endpoint.
- `BHIDNE_HO_RECOVERY_SMTP_TLS`: `starttls` (default, port 587) or `ssl` (465).
- `BHIDNE_HO_RECOVERY_SMTP_USERNAME` and `SMTP_PASSWORD`: provider credentials,
  where required. Supply through the existing secret manager/private runtime env.
- `BHIDNE_HO_RECOVERY_KEYS`: comma-separated Fernet keys, newest first. Generate
  with `python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'`
  in a secure administrative shell. All gateways must use the same keys.

The Compose backend workflow accepts optional `BHIDNE_HO_RECOVERY_CONFIG` as a
JSON secret containing the allowlisted environment names and string values; it is
written into the private generated env file without printing values. An absent
secret leaves recovery disabled. For the distributed production rollout, add these
settings to the existing root-owned runtime environment on **each** gateway through
your secret-management process. The provisioning runtime template preserves installed recovery settings on
reruns; an explicit `recovery_environment` mapping can update them. The release process fingerprints that environment and passes it
to the new container. No live settings are created by this change.

Verify the sender domain's SPF/DKIM/DMARC with the chosen provider. Confirm inbox
and spam-folder delivery before enabling publicly. Live provider delivery and
physical iOS/Android testing remain deployment acceptance work. The local SMTP
mode `local` is allowed only for loopback hosts, and HTTP public origins only for
loopback testing. Production SMTP always verifies TLS certificates.

Rate limits use the ASGI client address, never an arbitrary forwarded header.
Configure Uvicorn's trusted proxy allowlist to **only** your reverse proxy addresses;
otherwise proxies share an IP budget, or untrusted forwarding can defeat it.
Retain ingress request/body limits and never log request bodies on recovery routes.

## Delivery and privacy

The challenge table stores SHA-256 token hashes. A separate transactional outbox
stores only encrypted mail envelopes, with a 30-minute verification or 15-minute
reset expiry. Workers claim with a two-minute lease and `SKIP LOCKED`, send outside
SQL transactions in a background thread, then delete envelopes. SMTP errors retry
with capped exponential delays, at most five attempts. Expired/stale/exhausted
payloads and rate buckets are purged in bounded worker batches. After an ambiguous
SMTP timeout or worker crash, duplicate delivery is possible; the link still works
only once. A message already in flight can arrive after removal/replacement, but
its invalidated token cannot change the account.

Reset requests are encrypted and queued for at most ten minutes without looking up
the account on the HTTP path. Unknown, unverified and throttled usernames receive
the same `202 {accepted:true}`. Budgets: 20 reset requests/IP/10 minutes,
5 requests/username/hour, 10 messages/recipient/hour across signups, plus existing
one link/account/purpose/minute and five/hour. Enrollment/consumption endpoints
have 30 requests/IP/10 minutes, and email password proofs allow 10 attempts/account/hour. Rate identities are hashed; verified and pending
emails remain private account data. Tokens, mail bodies, SMTP errors and credentials
are never included in application logs or public issuance responses.

Links carry tokens in URL fragments, which the client removes from browser history
on opening and keeps only in component memory. GET/page loading never consumes a
link: the user presses Verify or submits matching new passwords. Refreshing after
the fragment is removed requires reopening the original email. New verification emails use the
`/verify-email/` path for signup, resends and profile email changes. Existing
root links and password reset links still work in the browser.

### Activate installed-app verification

1. Serve the web client at `/verify-email/` before switching mail delivery.
   Production Nginx already falls back to the frontend index. For other static
   hosts, copy the index to `verify-email/index.html`. Disable email provider
   click tracking so the first tap goes directly to the production domain.
2. Set the public identifiers in the production Ansible inventory and apply
   `deploy/provision/apps.yml` to both hosts. Use the prefix from the signed iOS
   application-identifier for `apple_app_id_prefix`. On Android, set
   `android_application_id` to match the build's `BHIDNE_ANDROID_APPLICATION_ID`
   and `android_signing_sha256` to the uppercase colon-separated SHA-256
   fingerprint of the installed app's signing certificate (Play App Signing
   for Play builds). Missing platform settings leave its association URL at 404.
3. Check HTTPS GET on `prod.bhidne-ho.lfactorial.com` for
   `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`.
   Each configured platform must return 200 and application/json without redirects.
4. Build new native binaries with the production EAS profile. Confirm Associated
   Domains is enabled in the Apple provisioning profile. Test fresh emails on
   physical devices with the app closed, running, and uninstalled. Verify that
   the app or browser shows Verify email before submitting the token and that
   a second submission is rejected. Mail clients using embedded browsers may
   keep the flow on the web.

Rotate keys by first distributing `[new, old]` to all gateways, then waiting for all
old encrypted requests/outbox records to expire and be cleaned before removing the
old key. A lost key cannot recover its queued envelopes; retain it until cleanup or
explicitly discard those requests and ask users to request new links. Disabling
recovery pauses delivery and maintenance; expired envelopes remain encrypted until
workers resume. Database backup expiry must include these private records.

Monitor the generic `Recovery delivery failed`/`Recovery worker cycle failed` logs
and counts/oldest age in queue tables without selecting envelopes into logs. There
is no SMTP receipt/delivery webhook or dedicated queue dashboard in this increment.


## Local verification

Run the SQL/API tests with `PGLITE_MODULE` configured:
`python -m pytest -q tests/test_account_recovery.py tests/test_signup_email.py tests/test_recovery_delivery.py tests/test_distributed_platform.py`.
Independent connection tests use `POSTGRES_TEST_BIN` pointing at a local PostgreSQL
bin directory: `python -m pytest -q tests/test_account_recovery_concurrency.py tests/test_recovery_delivery_concurrency.py`.

For browser acceptance, export the frontend with
`EXPO_PUBLIC_API_URL=http://127.0.0.1:8197 EXPO_PUBLIC_RUNTIME_MODE=legacy npm --prefix client run build:web`.
Then set `RECOVERY_BROWSER=1`, `POSTGRES_TEST_BIN` and `PLAYWRIGHT_MODULE` and run
`python -m pytest -q -s tests/test_recovery_browser.py`. This launcher starts and
stops disposable PostgreSQL and a local server, captures mail in a private temporary
file, and deletes captured credentials afterwards. No external SMTP is contacted.

## Production key preparation for the current branch

The user selected the current `bhidne-ho-scalability-prod` branch's production
target and created a Resend key named `bhidne-ho-prod`. Domain
`notify.lfactorial.com` is verified (user-confirmed after public DNS checks).
The intended sender is `accounts@notify.lfactorial.com` and frontend origin is
`https://prod.bhidne-ho.lfactorial.com`.

From the repository root, run:

```sh
.venv/bin/python deploy/recovery/configure-secrets.py
```

Paste the key only at the hidden terminal prompt. This creates an owner-readable/
writable, Git-ignored `deploy/provision/recovery.local.yml` containing the Resend
settings and a generated encryption key. Reruns preserve the existing encryption
key. It uses STARTTLS on Resend port 2587; connectivity from both production hosts
still requires verification. Keep this file private and back up the encryption key
securely. This helper does not install settings on hosts, deploy, or send mail.
The production settings have now been installed on both application hosts without
restarting containers. The provisioning template preserves installed recovery
settings; administrators can also supply `-e @deploy/provision/recovery.local.yml`
to apps.yml to update them. The separate test workflow's JSON secret does not
configure this production branch.

## Forgot username

Sign-in now offers **Forgot username?** alongside Forgot password. The email-entry
form calls `POST /auth/recovery/username/request` with `{email}`. Valid known,
unknown, unverified and throttled addresses receive the same `202 {accepted:true}`.
The HTTP handler performs no account lookup; encrypted requests use the existing
background request queue. Only exact normalized verified recovery addresses match
(trim outer spaces/lowercase domain; preserve the mailbox's local-part case).

The worker sends one reminder listing the currently verified password-account
usernames for that email. It rechecks the contact associations immediately before
sending, excludes pending signup/replacement addresses, and never includes a
password, login token or reset link. SMTP already in flight cannot be recalled.
The reminder uses the existing encrypted outbox, leases, five-attempt retry limit
and recipient budget. Request limits are one/minute and five/hour per email,
sharing the 20/IP/10-minute ingress budget with password-reset requests. Reminder
jobs expire after ten minutes. Passwords and sessions are not changed.

Migration 31 extends the mail-purpose constraint, permits tokenless username
reminders and indexes verified email lookup; existing accounts, sessions and queued
verification/reset messages are preserved. Apply migration 31 before the new
backend; complete both gateway upgrades before exposing the updated client, since
old workers do not understand username reminders. No database reset is required.


## Signup uniqueness and migration 41

Migration 41 creates `account_email_claims` and triggers spanning signup addresses
and verified recovery contacts. Email keys are lowercase, while the original mailbox
spelling is preserved for delivery. Pending replacement and current verified emails
are both reserved until verification or removal releases an unused address.
Duplicate signup/replacement returns a readable conflict instead of creating or
merging another account. Verification remains single-use with 30-minute expiry;
resend shares the existing one-per-minute/five-per-hour budgets and invalidates the
previous link. No token is returned from signup or resend.

Before rollout, apply migration 41, then release both gateways and the client.
Backfill keeps all account rows, passwords, sessions, contacts and queued messages.
A previously shared address gets a claim with `user_id=NULL`, deliberately preventing
new signup and email sign-in for that address. Username sign-in remains available.
These legacy conflict claims require a reviewed resolution after affected users
select and verify separate addresses; they are not automatically assigned to one
account. Conflict claims are removed when no account references the address; a
remaining single owner still requires reviewed resolution. A count-only audit is:

```sql
SELECT count(*) AS legacy_email_conflicts FROM account_email_claims WHERE user_id IS NULL;
```

Mail delivery still requires the existing recovery configuration on both gateways.
If disabled, the UI reports that verification delivery is unavailable; it does not
claim that mail was sent. Production acceptance must verify real inbox delivery and
physical-device link handling separately from fixture tests.

Validation: `tests/test_signup_verification.py` covers case-insensitive uniqueness,
rollback, pending/verified reservations, replacement/removal, legacy migration,
authenticated resend limits, invalidated links, and verified-only email sign-in.
`client/tests/browser/signup-verification.cjs` checks signup, resend cooldown, address
correction, automatic success refresh and Continue at 390/1280 pixels using local
API fixtures. Existing SQL recovery/delivery and account/room regression suites
remain applicable. PGlite serializes connections; it does not prove independent
PostgreSQL concurrency or live email delivery.
