# Owner authority model

Implemented in the database (`core.owner_authorities`, `core.release_hold`); the sign-in side is still the legacy `door.server`.

- Owner authority is a record with a legal basis (a document reference), a validity period, an optional legal-entity scope, and who granted it. A role name never creates authority.
- Only an active owner authority can grant another. Nobody can grant it to themselves. An administrator cannot grant it. The last company-wide authority cannot be revoked.
- A critical hold is released or rejected only by an active authority, using one fresh authentication that is recorded by the auth service, used once, and valid for five minutes, with a written reason. Missing required evidence blocks release unless the owner overrides on purpose; an override is recorded as such.
- Critical holds do not expire. Recovery must not create a hidden bypass: recovery will mint a step-up event of method `recovery` and nothing else; it does not touch holds.

Not yet built: the bridge from passkey verification to `record_step_up`; session revocation in `core`; recovery credentials; legal-representative onboarding workflow; independent verification of the owner's identity.
