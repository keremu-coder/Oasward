# Running every check on one computer, at no cost

GitHub Actions is blocked while the account's billing is unresolved, and the repository is private, so no outside CI service is used. Everything in
`.github/workflows/check.yml` can be run on one machine with free tools. Results from this are **run by one person on one machine**, not an independent runner.

| What | Command | Needs |
|---|---|---|
| Types, lint, unit tests, production build | `bash scripts/ci-local.sh` | Node 22 |
| + database suite on every local PostgreSQL | `DB=1 bash scripts/ci-local.sh` | local PostgreSQL 16 and 17 servers, `PGHOST` reachable as `postgres` |
| + browser smoke test (5 pages, headers, no script or CSP errors, API closed to strangers) | `E2E=1 bash scripts/ci-local.sh` | Chrome or Chromium; `npm i --no-save playwright-core` |
| Signed-in screens and accessibility scan, and small load check | see below | the above plus a seeded database and a self-signed TLS front |

Logs of every step are kept in `/tmp/ci-local-logs` (override with `CI_LOGS`).

**Signed-in screens test, by hand** (the same steps as the `screens` job):
1. Create a database, apply `db/core/*.sql`, give `oasward_app` and `oasward_auth` passwords.
2. Export `OASWARD_CORE_URL`, `OASWARD_CORE_AUTH_URL`, `MAVREN_STORE=file`, `MAVREN_SESSION_SECRET`, `SCREENS_SEED`, `MAVREN_ORIGIN=https://localhost:3443`, `PW_CHROME`, `SMOKE_URL=https://localhost:3443`.
3. `npx tsx scripts/screens-seed.mts`, `npm run build`, `npm start`, then `TLS_KEY=... TLS_CERT=... node scripts/tls-front.mjs` (self-signed certificate from `openssl`).
4. `node scripts/screens.mjs` (with `SMOKE_URL=https://localhost:3443`), then **unset `SMOKE_URL`** and run `node scripts/load.mjs`: the load script talks to plain `http://localhost:3000`. Pointing it at the self-signed HTTPS port makes every request fail the certificate check and look like 400 server errors; that is a setup mistake, not an application fault.

**What this does not prove:** that CI works on GitHub; any behaviour in real Safari or on a phone; anything about production.
