# Evidence integrity report (2026-12-09)

| Property | How | Proven by |
|---|---|---|
| Evidence fingerprinted at upload | sha256 stored; custody events append-only | `03_evidence.sql` |
| Files quarantined until scanned | only `record_scan` can mark clean; failed is never clean; infected stays infected | `42_evidence_scanning.sql` |
| Gate photo required for deliveries | `gateEntry` refuses without a photo | `58_gate_photo.sql`, `lib/orders.server.ts` |
| Audit log tamper-evident | per-company hash chain, `core.verify_audit_chain`, append-only | `04_audit_chain.sql` |
| History checkable offline | `GET /api/core/audit-pack` + `lib/auditpack.ts` match the database hash | `lib/auditpack.test.ts` (two database-built chains, tamper cases) |
| Anchored outside the database | Ed25519 signed receipts (`lib/checkpoint.ts`, `lib/anchor.server.ts`) | `lib/checkpoint.test.ts`, `lib/anchor.server.test.ts` |
| Owner overrides watched | outside witness links | `63_outside_witness.sql` |

## Not true yet
- The signing key (`OASWARD_AUDIT_ANCHOR_KEY`) is not set and no off-database copy location exists, so a person with full database control could rewrite history without an outside trace.
- No malware engine is configured (`OASWARD_CLAMD_HOST` or `OASWARD_SCAN_URL`), so real files stay pending.
- Stored files themselves are not content-verified on read beyond the stored fingerprint.
