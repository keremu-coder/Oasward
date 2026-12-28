# Review pack: migrations 074, 075, 076

**Status: DOCUMENTATION ONLY. These migrations are NOT applied to production and this pack does not ask for approval to apply them.** It is the evidence for a later decision. Cost: none.

Kept separate from 077/078 (see `RUNBOOK_077_078.md`). Production's migration history currently ends at `073_freeze_step_up`.

## 1. Files and full SHA-256 (from `origin/main`)

| Migration | File | Lines | SHA-256 |
|---|---|---|---|
| 074 up | `db/core/074_freeze_hire_claims.sql` | 41 | `5eafe7e821fbdf0532b85a4442b75903cfaeea9e55f63b6181b81b23b5dc239e` |
| 074 down | `db/core/rollback/074_freeze_hire_claims.down.sql` | 9 | `c8b4baa78d8d261d899096e9603f3577c6acafd1183881e608dfbacde590ea0b` |
| 075 up | `db/core/075_freeze_lock_secret.sql` | 47 | `81fffc86b9688ffc35ad3e508e036f2d227760a3cc14fe9fd97b047f935f9f86` |
| 075 down | `db/core/rollback/075_freeze_lock_secret.down.sql` | 10 | `c533e91308ee5720212fcb8e2e2e7d282b09f08a61aa0c79a4201cbf5ac35ce4` |
| 076 up | `db/core/076_freeze_notification_token.sql` | 82 | `5de7ebcbc4fd36c49c6df42430a8714c00c818f7fd1ef6b61f24b82abfe05af5` |
| 076 down | `db/core/rollback/076_freeze_notification_token.down.sql` | 49 | `76b2a3cf500f629c2c6593847d6fd803ef18024b6daa7dc222975258a98b144b` |

Recompute with `sha256sum` before any use; if one differs, the file is not the one reviewed.

## 2. Fingerprint evidence (disposable PostgreSQL, built to production's state through 073)

Before 074 the fingerprints equal the values read from production (read-only) earlier:

| Object | Production (read-only) | Fresh DB at 073 | After 074+075+076 | After rollback (reverse order) |
|---|---|---|---|---|
| `core.freeze_lock_key` md5 | `4262f4591c046fae128b24ed8e91459f` | same | `421292019206d4acf108b80b16c32402` | same as before |
| `core.set_payment_freeze` md5 | `16ac431d170727c449aebdce119210f6` | same | `9f96923e44c30113c8ea9975bb9258d5` | same as before |
| `core.assert_not_frozen` md5 | `8d8f7f8fd0beede0ed63eb15dbfb03fb` | same | (unchanged) | same |
| functions / tables / triggers | 271 / 97 / 69 | 271 / 97 / 69 | 272 / 99 / 72 | 271 / 97 / 69 |

A valid control was run (an earlier comparison errored on a wrong function signature and was discarded and redone).

## 3. Timing
Each apply took about 0.02-0.03 s on the disposable database. Production's database is 18 MB, so the same order of magnitude is expected; production timing was not measured, because nothing was run there.

## 4. Tests (disposable PostgreSQL 17.11 and 16.15, subset runs)
Tests 74, 83, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98: all ok on both versions. The full database suite passed 99/0 on both versions with 077 and 078 included.

## 5. What is NOT established
- Not run by an independent runner (GitHub Actions cannot start: the account's payment/spending-limit notice). One machine, run by Claude.
- Reviewed by Claude only; no independent reviewer yet.
- Two test-reliability issues are tracked separately and are not resolved by this pack: test 80 case D failed once under heavy load on PostgreSQL 16 (cause unknown, still open); `owner.firstkey.test.ts` race (cause established, fix in PR #249, unreviewed).
- The effect of 076 on notification delivery to real owner devices was not tested on a real device.
- No mutation testing exists for SQL functions.

## 6. Decision still needed from the owner (not now)
Whether to review these three at all before 077/078, and who reads the SQL. Applying any of them needs a separate, explicit, written approval; this pack is not that approval.
