export type RegisterRecord = {
  legalName: string;
  lei: string;
  country: string;
  registration: string;
  entity: string;
};

export type WorldHit = {
  state: "active" | "inactive" | "absent" | "different" | "unreachable";
  lei?: string;
  country?: string;
  legalName?: string;
  note: string;
};

const TRAILING = /^(limited|ltd|plc|llc|inc|incorporated|gmbh|bv|nig|nigeria|enterprises|enterprise|company|co|the)$/;

/** Drops legal endings so "Ltd" and "Limited" are the same name, and nothing else is. */
export function legalKey(name: string): string {
  const parts = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  while (parts.length > 1 && TRAILING.test(parts[parts.length - 1])) parts.pop();
  return parts.join("");
}

export function sameLegalName(a: string, b: string): boolean {
  const left = legalKey(a);
  const right = legalKey(b);
  return left.length > 0 && left === right;
}

/**
 * One exact active name in one country is a confirmation of the name, not of the invoice.
 * Two countries, a similar name, or no record is not a finding of fraud.
 */
export function readRegister(name: string, records: RegisterRecord[]): WorldHit {
  const key = legalKey(name);
  const exact = key ? records.filter((record) => legalKey(record.legalName) === key) : [];
  const active = exact.filter((record) => record.entity === "ACTIVE" && record.registration === "ISSUED");
  const countries = new Set(active.map((record) => record.country));
  if (active.length === 1 || (active.length > 1 && countries.size === 1)) {
    const hit = active[0];
    return {
      state: "active",
      lei: hit.lei,
      country: hit.country,
      legalName: hit.legalName,
      note: `${hit.legalName} is active on the global legal-entity register, in ${hit.country}, number ${hit.lei}. That confirms the name, not that this invoice is theirs.`,
    };
  }
  if (active.length > 1) {
    return {
      state: "different",
      note: `More than one active company on the global register uses this name (${[...countries].join(", ")}). The register does not say which one sent the invoice.`,
    };
  }
  if (exact.length > 0) {
    const hit = exact[0];
    return {
      state: "inactive",
      lei: hit.lei,
      country: hit.country,
      legalName: hit.legalName,
      note: `${hit.legalName} is on the global register in ${hit.country}, and the record is not active. That is not proof this vendor is fake.`,
    };
  }
  const nearest = records.find((record) => record.legalName.trim());
  if (nearest) {
    return {
      state: "different",
      legalName: nearest.legalName,
      country: nearest.country,
      note: `The closest name on the global register is ${nearest.legalName} in ${nearest.country}. It is not this company.`,
    };
  }
  return {
    state: "absent",
    note: "This name is not on the global legal-entity register. A local company often has no number there. That is not a finding of fraud.",
  };
}

export function parseRegister(payload: unknown): RegisterRecord[] {
  if (!payload || typeof payload !== "object") return [];
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  const rows: RegisterRecord[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const attributes = (item as { attributes?: unknown }).attributes;
    if (!attributes || typeof attributes !== "object") continue;
    const box = attributes as {
      lei?: unknown;
      entity?: { legalName?: { name?: unknown }; status?: unknown; legalAddress?: { country?: unknown } };
      registration?: { status?: unknown };
    };
    const legalName = box.entity?.legalName?.name;
    const lei = typeof box.lei === "string" ? box.lei : "";
    if (typeof legalName !== "string" || !lei) continue;
    rows.push({
      legalName,
      lei,
      country: typeof box.entity?.legalAddress?.country === "string" ? box.entity.legalAddress.country : "",
      registration: typeof box.registration?.status === "string" ? box.registration.status : "",
      entity: typeof box.entity?.status === "string" ? box.entity.status : "",
    });
  }
  return rows;
}

/** A unit price is a leak only when two earlier quantities exist and this one is more than double the highest. */
export function unitLeak(now: number, earlier: number[]): { last: number; now: number } | null {
  const prior = earlier.filter((price) => price > 0);
  if (!(now > 0) || prior.length < 2) return null;
  const last = Math.max(...prior);
  if (now <= last * 2) return null;
  return { last, now };
}

/** Three rises in a row, ending at least half again above the first of the three. One jump is not this. */
export function priceCreep(units: number[]): { from: number; to: number } | null {
  if (units.length < 3) return null;
  const [from, mid, to] = units.slice(-3);
  if (!(from > 0 && mid > from && to > mid)) return null;
  if (to < from * 1.5) return null;
  return { from, to };
}

export function registerNote(hit: WorldHit | undefined): string {
  return hit?.note ?? "This name has not been checked against the global legal-entity register. An unchecked name is not a fake company.";
}

export async function lookupLegalEntity(name: string): Promise<WorldHit> {
  const query = name.trim();
  if (query.length < 2) {
    return { state: "absent", note: "Write the company's name before it can be checked." };
  }
  try {
    const exact = await askRegister(`filter[entity.legalName]=${encodeURIComponent(query)}`);
    const read = readRegister(query, exact);
    if (read.state !== "absent") return read;
  } catch {
    return { state: "unreachable", note: "The global register did not answer. Nothing was assumed." };
  }
  try {
    const wide = await askRegister(`filter[fulltext]=${encodeURIComponent(query)}`);
    return readRegister(query, wide);
  } catch {
    return {
      state: "absent",
      note: "This name is not on the global legal-entity register. A local company often has no number there. That is not a finding of fraud.",
    };
  }
}

async function askRegister(filter: string): Promise<RegisterRecord[]> {
  const response = await fetch(`https://api.gleif.org/api/v1/lei-records?page[size]=8&${filter}`, {
    headers: { accept: "application/vnd.api+json" },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(String(response.status));
  return parseRegister(await response.json());
}
