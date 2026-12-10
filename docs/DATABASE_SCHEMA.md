# Database schema (`core`)

Source: `db/core/001_foundation.sql`. Status: built and proven on a local Postgres 16.15 (see TESTING_AND_ACCEPTANCE.md). Migrations 001 to 063 are applied to production and used by the app.

Principles enforced in the database: UUID keys; every row has a tenant; money is `bigint` minor units with a currency code; timestamps are `timestamptz`; row-level security on every tenant table (forced, deny by default); all writes through functions; append-only tables are protected by triggers.

Tables: `organizations`, `identities`, `legal_entities`, `memberships`, `role_permissions`, `owner_authorities`, `step_up_events`, `critical_holds`, `hold_decisions`, `evidence_objects`, `evidence_custody`, `audit_events`, `audit_checkpoints`, `outbox_events`.

Functions the app may call: `use_tenant`, `establish_organization`, `add_member`, `grant_owner_authority`, `revoke_owner_authority`, `create_hold`, `release_hold`, `submit_evidence`, `advance_evidence`, `record_evidence_access`, `verify_audit_chain`, `chain_matches_checkpoint`, `has_permission`. The auth role alone may call `record_step_up`.

Not yet modelled: suppliers, requisitions, quotations, purchase orders, invoices, payments, bank transactions, reconciliations, inventory, assets, workforce, projects, policies and policy versions, risk signals, relationship edges, investigations, integration connections, background jobs. They follow in Phase 2 onward, in dependency order.

Known limits: the Supabase service key bypasses row-level security, so isolation holds only for a connection made as `oasward_app` (decision D1). The migration file is not idempotent; it is applied once per database.
