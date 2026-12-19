// The only door from the running app into the `core` database schema.
// It connects as the restricted role (oasward_app), never with the Supabase service key,
// so the database's row-level security is the real wall between companies.
// Off unless OASWARD_CORE_URL is set, so nothing existing changes until it is switched on.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The small part of a database client this module uses. Tests give it a fake. */
export interface Query {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}
export interface Pool extends Query {
  connect(): Promise<Query & { release(): void }>;
}

// Separate logins, separate powers. The app login handles customer work. The customer-auth login records
// customer step-up proof. The support-auth login can use only the platform staff authentication RPCs.
type Login = "app" | "auth" | "supportAuth";
const ENV: Record<Login, string> = { app: "OASWARD_CORE_URL", auth: "OASWARD_CORE_AUTH_URL", supportAuth: "OASWARD_SUPPORT_AUTH_URL" };
const pools: Partial<Record<Login, Pool>> = {};

export function coreEnabled(): boolean {
  return Boolean(process.env.OASWARD_CORE_URL);
}

/** For tests. */
export function useCorePool(next: Pool | null, login: Login = "app"): void {
  if (next) pools[login] = next;
  else delete pools[login];
}

/**
 * How the link to a non-local database is secured. Exported for tests.
 * - With OASWARD_CORE_CA (the provider's PEM certificate) the server certificate is verified.
 * - In production without it, the connection is refused: an encrypted link to an unverified server can be read by whoever sits in the middle.
 * - Outside production without it, the link is encrypted but not verified (previews, development).
 * - OASWARD_CORE_ALLOW_UNVERIFIED=yes is a deliberate, named exception for production. It is never the default and should be a temporary, recorded decision.
 */
export function sslFor(env: Record<string, string | undefined> = process.env) {
  const ca = env.OASWARD_CORE_CA;
  if (ca) return { ca: ca.replace(/\\n/g, "\n"), rejectUnauthorized: true };
  if (env.NODE_ENV === "production" && env.OASWARD_CORE_ALLOW_UNVERIFIED !== "yes") {
    throw new Error("OASWARD_CORE_CA is not set. In production the database certificate must be verified, so the connection was refused. Set the provider's CA certificate.");
  }
  return { rejectUnauthorized: false };
}

/** Driver URL options must not override the explicit certificate policy. */
export function databaseOptions(connectionString: string, env: Record<string, string | undefined> = process.env) {
  const url = new URL(connectionString);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") throw new Error("The database URL must use postgres or postgresql.");
  for (const key of [...url.searchParams.keys()]) {
    if (/^ssl/i.test(key) || ["uselibpqcompat", "host", "hostaddr"].includes(key.toLowerCase())) url.searchParams.delete(key);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return { connectionString: url.toString(), ssl: local ? false as const : sslFor(env) };
}

async function database(login: Login): Promise<Pool> {
  const have = pools[login];
  if (have) return have;
  const url = process.env[ENV[login]];
  if (!url) throw new Error(`${ENV[login]} is not set. The core database is switched off.`);
  const { default: pg } = await import("pg");
  const made = new pg.Pool({ ...databaseOptions(url), max: 5 }) as unknown as Pool;
  pools[login] = made;
  return made;
}

/**
 * Runs one transaction for one company. The company comes from the signed-in session on the server,
 * never from the request body. The tenant is set for this transaction only, so a pooled connection
 * can never carry one company's context into the next request.
 * The transaction is pinned to READ COMMITTED: the payment-freeze guard (migration 071) refuses any other level, so a server,
 * role or connection-URL default of REPEATABLE READ/SERIALIZABLE cannot silently change how guarded writes are checked.
 */
export async function withTenant<T>(tenantId: string, job: (db: Query) => Promise<T>, login: Login = "app"): Promise<T> {
  if (!UUID.test(tenantId)) throw new Error("A company id is required before the core database is used.");
  const client = await (await database(login)).connect();
  let discard = false;
  try {
    await client.query("begin isolation level read committed");
    await client.query("select core.use_tenant($1::uuid)", [tenantId]);
    const result = await job(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => { discard = true; });
    throw error;
  } finally {
    // A connection whose rollback failed may still be inside a transaction: destroy it instead of returning it to the pool.
    (client as { release(destroy?: boolean): void }).release(discard);
  }
}

/** Call only after the passkey was verified. The database cannot check a passkey itself. */
export async function recordStepUp(tenantId: string, identityId: string, method: string): Promise<string> {
  return withTenant(tenantId, async (db) => {
    const out = await db.query("select core.record_step_up($1::uuid,$2::uuid,$3) as id", [tenantId, identityId, method]);
    return String(out.rows[0].id);
  }, "auth");
}

export type ReleaseInput = {
  tenantId: string; hold: string; actor: string; decision: string; reason: string;
  stepUp: string; idempotencyKey: string; override?: boolean; correlation: string;
};

/** The owner's decision on a critical hold. The database decides whether it is allowed. */
export async function releaseHold(input: ReleaseInput): Promise<unknown> {
  return withTenant(input.tenantId, async (db) => {
    const out = await db.query(
      "select core.release_hold($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::uuid,$7,$8,$9) as result",
      [input.tenantId, input.hold, input.actor, input.decision, input.reason, input.stepUp, input.idempotencyKey, input.override ?? false, input.correlation],
    );
    return out.rows[0].result;
  });
}

/** The first broken audit entry for this company, or null when the chain is whole. */
export async function verifyChain(tenantId: string): Promise<number | null> {
  return withTenant(tenantId, async (db) => {
    const out = await db.query("select core.verify_audit_chain($1::uuid) as broken", [tenantId]);
    const broken = out.rows[0].broken;
    return broken === null || broken === undefined ? null : Number(broken);
  });
}

/** Proves both logins connect and are who they should be. Returns names and yes/no only, never a password or a row. */
export async function coreHealth(): Promise<{ app: string; auth: string }> {
  const who = async (login: Login): Promise<string> => {
    try {
      const client = await (await database(login)).connect();
      try {
        const row = (await client.query("select current_user as me")).rows[0];
        // The auth login reads no tables. The app login, with no company named, must see nothing.
        if (login === "auth") return String(row.me);
        const seen = (await client.query("select count(*) as seen from core.organizations")).rows[0];
        return Number(seen.seen) === 0 ? String(row.me) : "ROW_SECURITY_NOT_ENFORCED";
      } finally {
        client.release();
      }
    } catch {
      return "unreachable";
    }
  };
  return { app: await who("app"), auth: await who("auth") };
}

/** The isolated platform-support authentication connection. It has no customer-data table access. */
export async function withSupportAuth<T>(job: (db: Query) => Promise<T>): Promise<T> {
  return withoutTenant(job, "supportAuth");
}

/** For the few calls made before a company is known (finding the core company for a live-book company). */
export async function withoutTenant<T>(job: (db: Query) => Promise<T>, login: Login = "app"): Promise<T> {
  const client = await (await database(login)).connect();
  let discard = false;
  try {
    await client.query("begin isolation level read committed");
    const result = await job(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => { discard = true; });
    throw error;
  } finally {
    // A connection whose rollback failed may still be inside a transaction: destroy it instead of returning it to the pool.
    (client as { release(destroy?: boolean): void }).release(discard);
  }
}
