import { withSupportAuth } from "@/lib/core.server";
import { UUID, rateAllowed, sessionFromRequest, sha256 } from "@/lib/support-auth.server";

export const READ_SCOPES = ["diagnostics", "read_summary"] as const;
export type ReadScope = (typeof READ_SCOPES)[number];

export type ReadResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: number; error: string };

/** Checks what the staff member typed before the database is touched. */
export function cleanRead(input: { company: unknown; scope: unknown; purpose: unknown }): { company: string; scope: ReadScope; purpose: string } | { error: string } {
  const company = typeof input.company === "string" ? input.company.trim() : "";
  if (!UUID.test(company)) return { error: "Enter the company reference the customer gave you." };
  const scope = READ_SCOPES.find((item) => item === input.scope);
  if (!scope) return { error: "Choose what you need to look at." };
  const purpose = typeof input.purpose === "string" ? input.purpose.trim() : "";
  if (purpose.length < 5 || purpose.length > 300) return { error: "Write why you need this, in 5 to 300 characters." };
  return { company: company.toLowerCase(), scope, purpose };
}

// One answer for every refusal, so the reply does not tell staff whether a company exists or whether it gave permission.
const REFUSED = "Not allowed. The company must have given permission for this, and you must have confirmed with your passkey in the last 10 minutes.";

/** The only staff read of customer data. The database calls the access gate and returns counts only, or nothing. */
export async function readCompany(request: Request, input: { company: unknown; scope: unknown; purpose: unknown }): Promise<ReadResult> {
  const session = sessionFromRequest(request);
  if (!session) return { ok: false, status: 401, error: "Sign in to the Oasward support workspace." };
  const clean = cleanRead(input);
  if ("error" in clean) return { ok: false, status: 400, error: clean.error };
  try {
    // Every attempt, allowed or not, writes to the company's audit trail, so attempts are limited per staff session.
    if (!(await rateAllowed(request, "staff-read", session.id))) return { ok: false, status: 429, error: "Too many attempts. Try again later." };
    const result = await withSupportAuth((db) =>
      db.query("select core.support_company_summary($1::uuid,$2::uuid,$3::bytea,$4::text,$5::text,$6::text) as summary", [clean.company, session.id, sha256(session.token), clean.scope, clean.purpose, "support-console"]),
    );
    const summary = result.rows[0]?.summary;
    if (!summary || typeof summary !== "object") return { ok: false, status: 403, error: REFUSED };
    return { ok: true, value: summary as Record<string, unknown> };
  } catch {
    return { ok: false, status: 503, error: "The staff service could not do that. Nothing was changed." };
  }
}
