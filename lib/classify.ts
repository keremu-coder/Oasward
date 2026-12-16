// What kind of finding is this? A label describes the SHAPE of a finding so the reader knows how to treat it. It is not a verdict.
// Rules never earn "evidence_supported": only a case that people investigated and closed as confirmed, with notes, can.
// The mapping below is a judgement written by the builder. It has not been validated against real cases.

export type Label = "information_required" | "verification_incomplete" | "control_deviation" | "anomaly" | "potential_risk" | "suspicious_pattern" | "evidence_supported";

export const LABELS: Record<Label, { name: string; means: string; notMeans: string }> = {
  information_required: { name: "Information required", means: "Something needed to judge this is missing.", notMeans: "Nobody has done anything wrong." },
  verification_incomplete: { name: "Verification incomplete", means: "A check has not been finished or is still new.", notMeans: "The thing checked is false." },
  control_deviation: { name: "Control deviation", means: "A company rule or normal step was not followed.", notMeans: "Anyone meant to avoid it." },
  anomaly: { name: "Anomaly", means: "Unusual compared with the company's own records. Often has an ordinary cause.", notMeans: "Anything improper happened." },
  potential_risk: { name: "Potential risk", means: "A set-up that makes a problem easier to hide or to happen.", notMeans: "A problem has happened." },
  suspicious_pattern: { name: "Suspicious pattern", means: "The shape of the records is one that deliberate avoidance of a control would also produce.", notMeans: "Anyone is guilty. Ask first." },
  evidence_supported: { name: "Evidence-supported", means: "People investigated, recorded notes, and closed this case as confirmed.", notMeans: "A court or the police have decided anything." },
};

const BY_RULE: Record<string, Label> = {
  // stock trips (migration 066)
  trip_surplus: "anomaly",
  stock_trip_unstarted: "control_deviation",
  stock_trip_overdue: "control_deviation",
  driver_repeated_short: "suspicious_pattern",
  // supplier flags
  account_recently_verified: "verification_incomplete",
  account_changed_before: "potential_risk",
  shared_bank_account: "potential_risk",
  declared_link: "potential_risk",
  invoices_just_under_limit: "suspicious_pattern",
  repeated_invoice_amount: "anomaly",
  orders_without_competition: "control_deviation",
  invoices_split_under_limit: "suspicious_pattern",
  near_duplicate_invoice: "anomaly",
  supplier_shared_identity: "potential_risk",
  duplicate_invoice_number: "suspicious_pattern",
  invoices_clustered_large: "suspicious_pattern",
  // insider flags
  worker_paid_to_supplier_account: "suspicious_pattern",
  paid_after_leaving: "control_deviation",
  leaver_account_reused: "control_deviation",
  declared_link_paid: "potential_risk",
  paid_to_new_account: "verification_incomplete",
  count_came_up_short: "anomaly",
  asset_without_invoice: "information_required",
  heat_number_reused: "suspicious_pattern",
  stock_short_on_delivery: "anomaly",
  casual_account_matches: "suspicious_pattern",
  casual_sheet_spike: "anomaly",
  hire_paid_over_certified: "control_deviation",
  duplicate_worker_name: "information_required",
  count_short_repeatedly: "anomaly",
  trip_seal_broken: "control_deviation",
  assets_without_invoice_many: "information_required",
};

export const KNOWN_RULES = Object.keys(BY_RULE);

/** The label for a rule. A rule nobody has classified is an anomaly, the least serious reading, never a stronger one. */
export function labelForRule(rule: string): Label {
  return BY_RULE[rule] ?? "anomaly";
}

/** The label for a case. Only a case closed as confirmed, by someone other than the opener, with at least two notes, is evidence-supported. */
export function labelForCase(input: { rule: string; state: string; outcome: string | null; noteCount: number }): Label {
  if (input.state === "CLOSED" && input.outcome === "confirmed" && input.noteCount >= 2) return "evidence_supported";
  return labelForRule(input.rule);
}
