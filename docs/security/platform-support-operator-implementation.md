# Platform support identity boundary

## What this change provides

Migration 044 adds a separate Oasward support-operator identity and session store.

- Operators have a stable UUID, normalized email, display name and active/suspended/revoked state.
- A support session stores only a SHA-256 token hash, its authentication time, expiry and revocation time.
- Session lifetime is capped at 12 hours. Sensitive access requires authentication within the last 10 minutes.
- The database authorization gate accepts only the existing customer-approved scopes: `diagnostics` and `read_summary`.
- Every authorization decision records the operator, session, scope, purpose and decision in the tenant audit chain.
- Denied attempts are recorded and return `false`.
- The legacy function that accepted a caller-supplied staff name is no longer executable by the ordinary app role.
- A dedicated `oasward_support` NOLOGIN role receives only the authorization function. It is not granted to `oasward_app` or `oasward_auth`.

## Critical integration contract

A support request must follow this order:

1. Authenticate the employee through the separate Oasward support authentication service.
2. Resolve the employee UUID and active session from the verified server-side session.
3. Hash the opaque session token with SHA-256 on the server.
4. Set the tenant context from the customer tenant resolved by the owner-approved support request.
5. Call `core.authorize_support_access` using the dedicated support database role.
6. Stop immediately unless the function returns `true`.
7. Only then execute the one read operation allowed by the grant scope.
8. Do not reuse the authorization result for another request or another data read.

The support runtime must never accept an operator UUID, session UUID, tenant UUID, role, or scope as proof from browser input. Resolve them from server-verified state.

## Deliberate limits

This migration does not create staff credentials, passkeys, operator accounts, sessions, a support login page, or a staff portal. It does not create a login-capable database role or grant the new role to any existing connection. Those steps require a separately reviewed authentication service and a controlled operator bootstrap process.

The new tables have no direct grants to the ordinary app, auth, or support runtime roles. They are maintained only by a future trusted bootstrap/authentication component under a separately provisioned database identity.

No production migration was applied. No Supabase role, password, secret, deployment, or production setting was changed.

## Verification

Run the repository's isolated database suite with `bash db/test.sh`. Migration 044 and test 44 are included in the existing ordered migration/test paths. The test checks that the ordinary app cannot call either the legacy spoofable function or the new identity gate, verifies active operator/session/customer-consent authorization, and checks denied attempts and append-only records.

The database suite has not yet been executed in this environment. Do not treat this branch as production-ready until the isolated database suite and application CI pass, and the support authentication integration is implemented and reviewed.
