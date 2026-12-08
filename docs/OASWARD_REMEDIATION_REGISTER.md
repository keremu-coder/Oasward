# Oasward remediation register (started 2026-12-08)

Status of each finding from the investor-readiness audit, checked against live state on 2026-12-08. "Verified" means I looked at the live system, not only the source. Nothing here is independently audited.

| ID | Finding | Severity | Verified on 2026-12-08 | Action | Status |
|----|---------|----------|------------------------|--------|--------|
| R-01 | Production database stops at migration 053; repo has 054-062 | High | Yes: live migration list ends at `053_send_separation_and_links` | Compatibility review per migration; apply only with founder approval | Open, needs founder approval |
| R-02 | MAVREN_DEVICE_CHECK is `relaxed` (production and preview) | High | Yes (Vercel env, value `relaxed`, comment says temporary) | Founder must first test Face ID and recovery, then set `strict` | Open, founder action |
| R-03 | MAVREN_OWNER_CONSENT absent | High | Yes: not in the production env list | Founder decision: set only once unrelated customers share the install | Open, founder decision |
| R-04 | Delivery arrival could be recorded without a photo while the database lacks 057 | High | Yes: app fell back to the old five-argument function | App now refuses an arrival without a photo filed against that delivery, even on the older database; orders screen has a photo step. Test in `lib/orders.server.test.ts` | Fixed in code (PR for branch `fix/gate-photo-required`); migration 057 still not applied |
| R-05 | Bank-letter name match enforced only by the app (055 not applied) | Medium | Yes: 055 not in live list | App check stays; apply 055 after approval | Open, needs founder approval |
| R-06 | Legacy store reached by broad service-role key (MAVREN_DB_KEY) | Medium | Yes: key present in production | Move remaining data to the restricted core database | Open |
| R-07 | No malware scanner configured; real documents stay quarantined | Medium | Yes: no scanner variable in production | Choose and test a scanning engine | Open, founder/vendor decision |
| R-08 | `main` has no branch protection | Medium | Yes: `protected: false`; the protection API answers "Upgrade to GitHub Pro or make this repository public" | Founder: upgrade the plan or accept the risk; CI still runs on every PR | Open, founder action |
| R-09 | Three hard evasion scenarios undetected; 5 of 9 look-alikes flagged | Medium | Recorded synthetic results only | Measure on real data; no claim of zero false positives | Open |
| R-10 | Audit chain not anchored outside the database | Medium | Chain exists; no external anchor found | `lib/checkpoint.ts`: Ed25519 signed statements (company, record number, fingerprint, time, key id) and a check against the live chain; `lib/checkpoint.test.ts` (4 pass). The private key must live outside the database and this repository; copies must be kept outside the database. Nothing creates or stores checkpoints yet | Partly done: signing and checking only; **not a control until a key exists and copies are kept elsewhere** |
| R-11 | No restore drill into a separate project | Medium | Not done | Restore test needs a second Supabase project | Open, founder action |
| R-12 | No automated dependency scan in CI | Low | Not in workflow | `audit` job in CI runs `npm audit --omit=dev --audit-level=high` | Added; first result recorded in the PR |
| R-13 | Four core tables without RLS (role_permissions, legacy_orgs, bank_reference_index, bank_callbacks) | Medium | Reported by the audit; grants showed no anon/authenticated access | Grants checked live 2026-12-08: only oasward_core (non-login owner) has privileges; anon/authenticated none, so no exposure shown. Migration 063 turns RLS on (not forced, because definer functions run as owner). Test 64 | Fixed in code (migration 063 NOT applied) |

Production auto-deploys from `main`, so any code merged to main runs live while its migration may not be applied. Every feature merged since `6169b93` that needs an unapplied migration fails safely (a plain error) but does not work until applied.
