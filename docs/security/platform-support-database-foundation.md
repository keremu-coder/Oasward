# Platform support database security foundation

Status: migrations 044 and 045 are committed on the isolated support-access branch. Neither migration has been applied to production.

## Confirmed starting point

The live database has 43 migrations, and their records match the repository's ordered `db/core/001_*.sql` through `db/core/043_*.sql` sequence.

The existing customer consent flow remains authoritative:

- Only an active customer owner can grant or revoke support access.
- The grant is limited to `diagnostics` or `read_summary`.
- The grant expires within 24 hours.
- The grant can be revoked.
- The owner must complete fresh authentication to create a grant.

The former `core.record_support_access` function accepted a free-text staff name. It did not prove that the named person was an Oasward employee.

## Migration 044: customer-consent enforcement

Migration 044 adds:

- `core.support_operators`: stable operator UUID, normalized email, display name and active/suspended/revoked state.
- `core.support_operator_sessions`: operator-bound session ID, SHA-256 token hash, authentication time, expiry and revocation.
- `core.authorize_support_access`: one database authorization gate for each support read.

The authorization gate requires an active operator, matching operator/session/token hash, unexpired and unrevoked session, authentication within the last 10 minutes, and an active owner-approved grant for the exact tenant and scope. Only the existing `diagnostics` and `read_summary` scopes are allowed.

The gate records allowed and denied attempts in the tenant audit chain. The caller must stop before reading customer data unless the gate returns true.

The old caller-named `core.record_support_access` function is no longer executable by the ordinary app, customer-auth or support roles.

## Migration 045: separate staff authentication

Migration 045 adds:

- Staff passkey credential storage, separate from customer credentials.
- Single-use, five-minute registration and login challenges.
- Hashed invitation tokens and challenge values.
- Atomic challenge consumption, authenticator counter advancement and session creation.
- Discoverable passkey login, which does not require email lookup.
- Twelve-hour session maximum and session revocation.
- Automatic session closure when an operator is suspended or revoked.
- HMAC-keyed database rate limiting.
- `oasward_support_auth` and `oasward_support_admin` as separate NOLOGIN roles with narrow function grants.

Neither role has direct access to credential, invitation, challenge or rate-limit tables. No login-capable database role or credential is created by the migration.

## Application support authentication

The isolated branch now includes:

- A separate `OASWARD_SUPPORT_AUTH_URL` database connection.
- Server-side WebAuthn registration and discoverable login routes.
- Challenge, origin, RP-ID and user-verification checks.
- Signed five-minute ceremony cookies.
- Secure, HttpOnly, SameSite=Strict session cookies.
- Session inspection, logout and re-authentication rotation.
- Rate limits for login and enrollment.
- A private `/platform-support` workspace.

The workspace does not expose customer records. Customer-data read APIs are not implemented yet.

## Required support request sequence

1. Authenticate the employee through the separate staff passkey service.
2. Resolve operator and session identifiers from verified server-side state, never browser-supplied identity claims.
3. Hash the opaque session token on the server.
4. Resolve the exact customer tenant and owner-approved grant.
5. Call `core.authorize_support_access` through the separately provisioned `oasward_support` connection.
6. Stop immediately unless the function returns true.
7. Perform only the read permitted by that grant.
8. Repeat authorization for every request and every distinct customer-data read.

The future support data-access service must not receive access to customer mutation, payment release, owner impersonation, arbitrary SQL, raw secrets or cross-tenant search.

## Remaining work and production boundary

- Bootstrap the first Oasward platform administrator through a controlled procedure.
- Implement administrator-only invitation issuance and delivery.
- Provision the dedicated support-auth database login and required server secrets only after explicit approval.
- Implement the separate support data-access connection and narrowly scoped customer diagnostics/read-summary handlers.
- Complete the full browser and security tests.

The migrations are not production-ready until the full CI suite passes and the remaining bootstrap and customer-data boundaries are reviewed.

No production SQL, database role, credential, secret, deployment or customer data was changed.
