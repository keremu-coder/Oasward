# Platform support identity boundary

## Database foundation

Migration 044 establishes the separate Oasward platform-support identity boundary.

- Operators have a stable UUID, normalized email, display name and active/suspended/revoked state.
- Staff sessions store only a SHA-256 token hash, authentication time, expiry and revocation time.
- Sessions last no more than 12 hours. Customer-data authorization requires authentication within the last 10 minutes.
- Every customer-data access must use the exact customer grant ID and one of the owner's approved scopes: `diagnostics` or `read_summary`.
- Successful and denied authorization attempts enter the tenant audit chain.
- The ordinary application role cannot use the legacy function that accepted a caller-supplied staff name.
- The dedicated `oasward_support` NOLOGIN role can call only the support authorization gate.

Migration 045 adds the separate staff authentication data model and restricted database interface.

- Passkey public keys and authenticator counters are stored separately from customer credentials.
- Staff login uses discoverable passkeys. It does not ask for an email address or reveal whether an account exists.
- Enrollment requires a resident credential and user verification.
- Registration requires an unexpired, single-use invitation.
- Registration and login challenges expire after five minutes and can be consumed only once.
- Challenge values and session tokens are stored only as SHA-256 hashes.
- Passkey verification must happen in the trusted server before the completion function is called.
- Successful registration or login creates a server-side session with a maximum 12-hour lifetime.
- Operator suspension or revocation closes all active sessions.
- Credential, invitation and challenge records cannot be deleted or rewritten.
- `oasward_support_auth` is a NOLOGIN group role with access only to authentication functions.
- `oasward_support_admin` is a separate NOLOGIN group role that can issue invitations.
- A database-backed rate limiter accepts only HMAC-derived keys. The database never stores raw email addresses or IP addresses for rate limiting.
- Neither role has direct table access. Neither is granted to the ordinary app, customer auth, or support data-access roles.

## Implemented staff authentication

The isolated staff authentication service now includes:

- Passkey registration options and verification routes.
- Discoverable passkey login options and verification routes.
- Server-signed, five-minute ceremony cookies.
- Secure, HttpOnly, SameSite=Strict session cookies.
- High-entropy opaque session tokens, with only token hashes stored in PostgreSQL.
- Session inspection and logout/revocation routes.
- Session rotation when an operator re-authenticates.
- Rate limits on login and enrollment ceremonies.
- A separate `/platform-support` workspace for sign-in, invite-only enrollment, session status and re-authentication.

The workspace does not display customer records. It is not a customer-data support console yet.

## Runtime contract and required configuration

The support authentication runtime uses a separate database connection. It must be a login role that is a member only of `oasward_support_auth`. It must not inherit `oasward_app`, `oasward_auth`, `oasward_core`, or `oasward_support` privileges.

Required server configuration before staff authentication can run:

- `OASWARD_SUPPORT_AUTH_URL`: the separately provisioned support-auth database connection string.
- `OASWARD_SUPPORT_AUTH_PEPPER`: a base64url-encoded 32-byte secret used only to sign ceremony cookies.
- `OASWARD_SUPPORT_AUTH_RATE_KEY`: a separate base64url-encoded 32-byte secret used to HMAC rate-limit keys. The runtime trusts only a validated platform-provided `x-real-ip` address and never stores the raw address.
- `OASWARD_CORE_CA`: the database provider's CA certificate where required by the existing verified database TLS policy.
- `MAVREN_ORIGIN`: the pinned HTTPS site origin used for WebAuthn origin and RP-ID validation.

These settings have not been added to production. No login-capable database role or credential has been created.

The runtime must continue to:

1. Verify the exact expected challenge, configured origin, RP ID and user verification on the server.
2. Resolve operator and session identity from the server-side session, never from browser-supplied IDs.
3. Use a separate `oasward_support` database connection for customer-data authorization.
4. Call `core.authorize_support_access` for every individual customer-data read, using the exact owner-approved grant ID.
5. Stop before reading customer data unless that authorization returns true.

The support runtime must never reuse customer login cookies, customer passkeys, customer identities, or customer authorization.

## Remaining work

- Controlled bootstrap of the first Oasward platform administrator.
- An administrator-only invitation issuance and delivery workflow.
- Provisioning of the dedicated support-auth database login and server secrets, after explicit approval.
- A separate support data-access connection and narrowly scoped customer diagnostics/read-summary handlers.
- Fresh owner-grant authorization before each individual customer-data read.
- Audit, abuse, recovery and end-to-end browser tests for the complete staff workflow.

No public staff registration is allowed. Do not expose support customer-data APIs until every read is bound to the exact active owner grant and the separate support database role.

## Production boundary

No production migration was applied. No production database role, password, secret, deployment, environment setting or customer data was changed. PR #139 remains unchanged.

## Verification

The repository's isolated database suite is `bash db/test.sh`. Migration 045 and test 45 are included in its ordered migration/test run. The new SQL test covers invite-only enrollment, one-time challenge consumption, discoverable credential lookup, authenticator counter advancement, session token matching, rate limits, session revocation, operator suspension, append-only records and role separation.

Do not treat the staff authentication system as production-ready until the full database and application CI, the controlled bootstrap process, and the remaining customer-data access boundary are complete and reviewed.
