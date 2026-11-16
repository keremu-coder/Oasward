import { sameLegalName } from "./world";

/** What the Corporate Affairs Commission public search actually returned. A silence is not a pass. */
export type NgHit = {
  state: "active" | "inactive" | "absent" | "unreachable";
  name?: string;
  rc?: string;
  status?: string;
  opened?: string;
  tin?: string;
  note: string;
};

type CacRow = {
  approvedName?: string;
  rcNumber?: string;
  status?: string;
  companyRegistrationDate?: string;
  companyId?: string | number;
  classificationName?: string;
  active?: boolean;
  registrationApproved?: boolean;
};

const CAC_SEARCH = "https://icrp.cac.gov.ng/name_similarity_app/api/public_search/search";

function rowsOf(body: unknown): CacRow[] | null {
  if (!body || typeof body !== "object") return null;
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  return data.filter((row) => row && typeof row === "object") as CacRow[];
}

function activeRow(row: CacRow): boolean {
  if (row.active === false || row.registrationApproved === false) return false;
  const status = String(row.status ?? "").toLowerCase();
  if (/inactive|not active|struck|dissolv|liquidat|delist/.test(status)) return false;
  if (row.active === true || row.registrationApproved === true) return true;
  return status.length > 0 && /active/.test(status);
}

function openedOn(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const day = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
}

/**
 * Reads one answer from the public search. A similar name is not this company.
 * An empty list is "not found", not "cleared".
 */
export function readCac(name: string, body: unknown): NgHit & { companyId?: string; kind?: string } {
  const rows = rowsOf(body);
  if (!rows) {
    return { state: "unreachable", note: "The Corporate Affairs Commission public search did not return a list. Nothing was assumed." };
  }
  const exact = rows.filter((row) => typeof row.approvedName === "string" && sameLegalName(name, row.approvedName));
  if (exact.length === 0) {
    return {
      state: "absent",
      note: `No company of this exact name is on the Corporate Affairs Commission public search. A similar name was not counted.`,
    };
  }
  const row = exact.find(activeRow) ?? exact[0];
  const rc = typeof row.rcNumber === "string" ? row.rcNumber.replace(/\s+/g, "") : undefined;
  const opened = openedOn(row.companyRegistrationDate);
  const companyId = row.companyId != null ? String(row.companyId) : undefined;
  const kind = typeof row.classificationName === "string" ? row.classificationName : undefined;
  if (!activeRow(row)) {
    return {
      state: "inactive",
      name: row.approvedName,
      rc,
      status: row.status,
      opened,
      companyId,
      kind,
      note: `${row.approvedName} is on the Corporate Affairs Commission register${rc ? `, RC ${rc}` : ""}, and the record is not active${row.status ? ` (${row.status})` : ""}.`,
    };
  }
  return {
    state: "active",
    name: row.approvedName,
    rc,
    status: row.status || "Active",
    opened,
    companyId,
    kind,
    note: `${row.approvedName} is active on the Corporate Affairs Commission public search${rc ? `, RC ${rc}` : ""}${opened ? `, opened ${opened}` : ""}. That confirms the name on the register, not that this invoice is theirs.`,
  };
}

async function taxNumber(rc: string, companyId: string, kind: string): Promise<string | null> {
  const type = /business/i.test(kind) ? "BUSINESS_NAME" : "COMPANY";
  const url = `https://icrp.cac.gov.ng/tin_service/api/v1/public/tin/generate-tax-id/${encodeURIComponent(companyId)}?rc=${encodeURIComponent(rc)}&type=${type}`;
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) return null;
  const body = (await res.json()) as { data?: { tax_id?: string } };
  const tin = String(body?.data?.tax_id ?? "").trim();
  return /\d{6,}/.test(tin) ? tin : null;
}

/** One live call to the public register. If it does not answer, the result is unreachable, never a pass. */
export async function lookupNigeria(name: string): Promise<NgHit> {
  const term = name.replace(/\s+/g, " ").trim().slice(0, 80);
  if (term.length < 2) {
    return { state: "unreachable", note: "The name is too short to search. Nothing was assumed." };
  }
  try {
    const res = await fetch(CAC_SEARCH, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        origin: "https://icrp.cac.gov.ng",
        referer: "https://icrp.cac.gov.ng/public-search/",
      },
      body: JSON.stringify({ SearchType: "ALL", searchTerm: term }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return { state: "unreachable", note: `The Corporate Affairs Commission public search answered ${res.status}. Nothing was assumed.` };
    }
    const hit = readCac(term, await res.json());
    if (hit.state === "active" && hit.rc && hit.companyId) {
      try {
        const tin = await taxNumber(hit.rc, hit.companyId, hit.kind ?? "");
        if (tin) {
          const { companyId: _id, kind: _kind, ...kept } = hit;
          return { ...kept, tin, note: `${hit.note} The tax number the register holds for this RC is ${tin}.` };
        }
      } catch {
        /* the company record stands; the tax number was not returned */
      }
    }
    const { companyId: _id, kind: _kind, ...kept } = hit;
    return kept;
  } catch {
    return { state: "unreachable", note: "The Corporate Affairs Commission public search did not answer. Nothing was assumed." };
  }
}
