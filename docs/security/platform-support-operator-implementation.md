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
- Staff login uses discoverable passkeys, so the login flow does not ask for an email address or reveal whether an account exists. Enrollment must require a resident credential and user verification.
- Login credential lookup is bound to a live, unused challenge.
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

## Runtime contract

The future support-auth service must:

1. Use a separately provisioned database login that is a member only of `oasward_support_auth`.
2. Generate WebAuthn challenges with the server library.
3. Hash challenges before storing them through the database functions.
4. Verify expected challenge, exact configured origin, RP ID and user verification on the server.
5. Store only a hash of a high-entropy opaque session token.
6. Set the token in a Secure, HttpOnly, SameSite cookie with a narrow path and bounded expiry.
7. Resolve operator and session identity from the server-side session, never from browser-supplied IDs.
8. Use a separate `oasward_support` database connection for customer-data authorization.
9. Call `core.authorize_support_access` for every individual customer data read, using the exact owner-approved grant ID.
10. Stop before reading customer data unless that authorization returns true.

The support runtime must never reuse customer login cookies, customer passkeys, customer identities, or customer authorization.

## Deliberate limits

The migrations establish the database boundary and ceremony/session functions. They do not yet implement the HTTP passkey routes, staff login interface, invitation delivery, support workspace, support read APIs, rate limiting, or operational bootstrap of the first platform administrator.

No login-capable database role or credential has been created. The first support administrator must be provisioned through a separately reviewed, controlled bootstrap procedure. No public staff registration is allowed.

No production migration was applied. No production roles, passwords, secrets, deployments, or customer data were changed.

## Verification

The repository's isolated database suite is `bash db/test.sh`. Migration 045 and test 45 are included in its ordered migration/test run. The new SQL test covers invite-only enrollment, one-time challenge consumption, credential counter advancement, session token matching, session revocation, operator suspension, append-only records and role separation.

Do not treat the staff authentication system as production-ready until the migration tests, application checks, and the HTTP WebAuthn implementation all pass review.
