# Platform support database security foundation

Status: migration 044 is committed on the isolated support-access branch. It has not been applied to production.

## Confirmed starting point

The live database has 43 migrations, and their records match the repository's ordered `db/core/001_*.sql` through `db/core/043_*.sql` sequence.

The existing customer consent flow remains authoritative:

- Only an active customer owner can grant or revoke support access.
- The grant is limited to `diagnostics` or `read_summary`.
- The grant expires within 24 hours.
- The grant can be revoked.
- The owner must complete fresh authentication to create a grant.

The former `core.record_support_access` function accepted a free-text staff name. It did not prove that the named person was an Oasward employee.

## Migration 044

The implementation uses the existing private `core` schema and adds:

- `core.support_operators`: stable operator UUID, normalized email, display name and active/suspended/revoked state.
- `core.support_operator_sessions`: operator-bound session ID, SHA-256 token hash, authentication time, expiry and revocation.
- `core.authorize_support_access`: one database authorization gate for each support read.

The authorization gate requires all of the following:

1. The operator exists and is active.
2. The session belongs to that operator.
3. The presented token hash matches the stored hash.
4. The session is not revoked or expired.
5. The operator authenticated within the last 10 minutes.
6. The customer has an active, unrevoked grant for the exact tenant and requested scope.
7. The requested scope is one of the two existing consent scopes.
8. The request includes a purpose between 5 and 300 characters.

The gate records both allowed and denied attempts in the tenant audit chain. It returns `false` on an authorization denial. The caller must stop before reading customer data unless it receives `true`.

The old caller-named `core.record_support_access` function is no longer executable by the ordinary app, auth or support roles.

## Database role boundary

Migration 044 creates `oasward_support` as a `NOLOGIN` role and grants it only the new authorization function.

- `oasward_app` cannot execute the authorization function.
- `oasward_app` cannot read support operator or session tables.
- `oasward_support` cannot read those tables directly.
- No existing role is made a member of `oasward_support`.
- No login credential or secret is created.

The identity and session tables are reserved for a future trusted authentication/bootstrap service. That service must be separately designed, deployed and provisioned. The current migration intentionally does not create a staff login or pretend that staff authentication is already operational.

## Required support request sequence

1. Authenticate the employee through a separate Oasward support authentication service.
2. Resolve operator and session identifiers from verified server-side state, never browser-supplied identity claims.
3. Hash the opaque session token with SHA-256 on the server.
4. Resolve the exact customer tenant and approved grant.
5. Call `core.authorize_support_access` using a separately provisioned connection that assumes `oasward_support`.
6. Stop immediately unless the function returns `true`.
7. Perform only the read permitted by that scope.
8. Repeat authorization for every request and every distinct customer-data read.

The future service must not receive access to customer mutation, payment release, owner impersonation, arbitrary SQL, raw secrets or cross-tenant search.

## Verification status

The migration and SQL test are included in the repository's ordered `db/core/` and `db/tests/` paths. The repository's isolated database suite is `bash db/test.sh`.

The suite has not been run in this environment. Do not treat the branch as production-ready until the isolated PostgreSQL suite and CI pass, and the separate support authentication/bootstrap service has been implemented and reviewed.

No production SQL, database role, credential, secret, deployment or customer data was changed.
