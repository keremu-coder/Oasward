// Detection quality: how closed cases ended, rule by rule. Read only. Counts people's decisions; it is not a score of Oasward.
import { withTenant } from "./core.server";
import type { Owner } from "./support.server";

export type RuleQuality = { rule: string; opened: number; openNow: number; openOver14Days: number; confirmed: number; explained: number; noAction: number; shareConfirmed: number | null; medianDaysToClose: number | null; note: string };

export async function listQuality(company: Owner, me: string): Promise<RuleQuality[]> {
  return withTenant(company.tenant, async (db) => {
    const r = await db.query("select * from core.detection_quality($1::uuid, $2::uuid)", [company.tenant, me]);
    return r.rows.map((x) => ({
      rule: String(x.rule), opened: Number(x.opened), openNow: Number(x.open_now), openOver14Days: Number(x.open_14_days_or_more),
      confirmed: Number(x.confirmed), explained: Number(x.explained), noAction: Number(x.no_action),
      shareConfirmed: x.share_confirmed === null ? null : Number(x.share_confirmed),
      medianDaysToClose: x.median_days_to_close === null ? null : Number(x.median_days_to_close), note: String(x.note),
    }));
  });
}
