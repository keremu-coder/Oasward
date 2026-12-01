"use client";
import ScanNote from "../scan-note";
import { useCallback, useEffect, useRef, useState } from "react";

type Doc = { id: string; state: string; scan?: string; by: string; mine: boolean };
type Asset = { id: string; tag: string; description: string; category: string; costMinor: number; location: string; custodian: string; mine: boolean; state: string; verifiedAt: string | null; offeredTo: string | null; offerId: string | null; offerToMe: boolean; disposalId: string | null; disposalMine: boolean; disposalReason: string | null; docs: Doc[] };
type Person = { id: string; name: string; role: string };
type InvoiceLeft = { id: string; no: string; supplier: string; leftMinor: number; mine: boolean };

const STATE: Record<string, string> = { IN_USE: "In use", DISPOSAL_PENDING: "Waiting for a write-off decision", DISPOSED: "Written off" };
const DOC: Record<string, string> = { SUBMITTED: "waiting to be checked", VALIDATED: "being checked", INDEPENDENTLY_VERIFIED: "checked", ACCEPTED: "accepted", REJECTED: "rejected" };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

export default function Panel() {
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [invoices, setInvoices] = useState<InvoiceLeft[]>([]);
  const [inv, setInv] = useState("");
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [tag, setTag] = useState("");
  const [desc, setDesc] = useState("");
  const [cost, setCost] = useState("");
  const [where, setWhere] = useState("");
  const [who, setWho] = useState("");
  const [why, setWhy] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/assets", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setAssets([]);
        return;
      }
      setAssets(data.assets); setPeople(data.people); setInvoices(data.invoices ?? []); setCan(data.permissions);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function run(job: () => Promise<Response>, done: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await job();
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice(done);
      setTag(""); setDesc(""); setCost(""); setWhere(""); setWho(""); setWhy(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/assets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const put = (body: Record<string, unknown>) => fetch("/api/core/evidence", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  function upload(asset: string, file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file); form.set("type", "inspection"); form.set("subjectType", "asset"); form.set("subjectRef", asset);
    void run(() => fetch("/api/core/evidence", { method: "POST", body: form }), "Photo or sheet uploaded. A different person must check it.");
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;
  const choose = (first: string) => who || first;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      <h2 style={{ fontSize: 18 }}>Register</h2>
      {assets === null ? <p>Loading...</p> : assets.length === 0 ? <p>None yet.</p> : assets.map((a) => {
        const accepted = a.docs.some((x) => x.state === "ACCEPTED" && !x.mine);
        const live = a.state === "IN_USE";
        return (
          <div key={a.id} style={card}>
            <b>{a.tag}: {a.description}</b>
            <div>{STATE[a.state] ?? a.state}. Held by {a.mine ? "you" : a.custodian}. At {a.location}.{a.costMinor > 0 ? ` Cost ${naira(a.costMinor)}.` : ""}</div>
            <div>{a.verifiedAt ? `Last checked in person on ${a.verifiedAt}.` : "Never checked in person."}</div>
            {a.disposalReason ? <div>Write-off asked for: {a.disposalReason}</div> : null}

            {a.offeredTo ? <div>Being handed to {a.offerToMe ? "you" : a.offeredTo}, waiting for the answer.</div> : null}
            {a.offerToMe && a.offerId ? (
              <div>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "respond", id: a.offerId, accept: true }), "You now hold it.")}>Accept it</button>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "respond", id: a.offerId, accept: false }), "Declined. It stays with the giver.")}>Decline</button>
              </div>
            ) : null}

            {live && a.mine && !a.offeredTo && can.includes("asset.handover") ? (
              open === "give:" + a.id ? (
                <div>
                  <select style={field} value={choose(people[0]?.id ?? "")} onChange={(event) => setWho(event.target.value)}>
                    {people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.role})</option>)}
                  </select>
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "offer", asset: a.id, to: choose(people[0]?.id ?? "") }), "Offered. They must accept it.")}>Hand it over</button>
                </div>
              ) : <button style={button} type="button" onClick={() => setOpen("give:" + a.id)}>Hand it to someone</button>
            ) : null}

            {a.state !== "DISPOSED" && (can.includes("asset.verify") || can.includes("evidence.submit")) ? (
              <div>
                {a.docs.map((x) => (
                  <div key={x.id}>
                    Photo or sheet from {x.mine ? "you" : x.by}: {DOC[x.state] ?? x.state}
                    <ScanNote scan={x.scan} />
                    {can.includes("evidence.verify") ? <> <a href={`/api/core/evidence?file=${x.id}`} target="_blank" rel="noreferrer">open</a></> : null}
                    {can.includes("evidence.accept") && !x.mine && ["SUBMITTED", "VALIDATED", "INDEPENDENTLY_VERIFIED"].includes(x.state) ? (
                      <button style={button} type="button" disabled={sending} onClick={() => void run(() => put({ id: x.id, decision: "accept" }), "Accepted.")}>Check and accept this</button>
                    ) : null}
                  </div>
                ))}
                {can.includes("evidence.submit") ? (
                  <label style={{ display: "block", margin: "8px 0" }}>Upload a photo of the asset or an inspection sheet (PDF, JPG or PNG, under 2.5 MB)
                    <input style={field} type="file" accept="application/pdf,image/jpeg,image/png" disabled={sending} onChange={(event) => { upload(a.id, event.target.files?.[0]); event.target.value = ""; }} />
                  </label>
                ) : null}
                {can.includes("asset.verify") && !a.mine && accepted ? (
                  open === "chk:" + a.id ? (
                    <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "verify", asset: a.id, location: where }), "Checked in person."); }}>
                      <input style={field} placeholder="Where you found it" value={where} onChange={(event) => setWhere(event.target.value)} maxLength={80} />
                      <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record the check"}</button>
                    </form>
                  ) : <button style={button} type="button" onClick={() => setOpen("chk:" + a.id)}>Record a check in person</button>
                ) : null}
              </div>
            ) : null}

            {live && can.includes("asset.dispose_request") && accepted ? (
              open === "dis:" + a.id ? (
                <div>
                  <input style={field} placeholder="Why it should be written off (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "dispose", asset: a.id, reason: why }), "Asked. Someone else must decide.")}>Ask to write it off</button>
                </div>
              ) : <button style={button} type="button" onClick={() => setOpen("dis:" + a.id)}>Ask to write it off</button>
            ) : null}

            {a.state === "DISPOSAL_PENDING" && a.disposalId && can.includes("asset.dispose_decide") && !a.disposalMine && !a.mine ? (
              open === "dec:" + a.id ? (
                <div>
                  <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: a.disposalId, decision: "approve", reason: why }), "Written off.")}>Approve the write-off</button>
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: a.disposalId, decision: "reject", reason: why }), "Rejected. It stays in use.")}>Reject</button>
                </div>
              ) : <button style={button} type="button" onClick={() => setOpen("dec:" + a.id)}>Decide the write-off</button>
            ) : null}
          </div>
        );
      })}

      {can.includes("asset.register") ? (
        open === "new" ? (
          <form style={card} onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "register", tag, description: desc, naira: cost, location: where, custodian: choose(people[0]?.id ?? "") }), "Asset registered."); }}>
            <input style={field} placeholder="Asset tag, for example GEN-001" value={tag} onChange={(event) => setTag(event.target.value)} maxLength={40} />
            <input style={field} placeholder="What it is" value={desc} onChange={(event) => setDesc(event.target.value)} maxLength={120} />
            <input style={field} placeholder="Cost in naira (optional)" inputMode="decimal" value={cost} onChange={(event) => setCost(event.target.value)} />
            <input style={field} placeholder="Where it is kept" value={where} onChange={(event) => setWhere(event.target.value)} maxLength={80} />
            <label>Who holds it
              <select style={field} value={choose(people[0]?.id ?? "")} onChange={(event) => setWho(event.target.value)}>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.role})</option>)}
              </select>
            </label>
            <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Register the asset"}</button>
          </form>
        ) : <button style={button} type="button" onClick={() => setOpen("new")}>Register an asset</button>
      ) : null}

      {can.includes("asset.register") && invoices.length > 0 ? (
        open === "inv" ? (
          <form style={card} onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "register_invoice", invoice: inv || invoices[0].id, tag, description: desc, naira: cost, location: where, custodian: choose(people[0]?.id ?? "") }), "Asset registered from the invoice."); }}>
            <label>Invoice it was bought on
              <select style={field} value={inv || invoices[0].id} onChange={(event) => setInv(event.target.value)}>
                {invoices.map((v) => <option key={v.id} value={v.id}>{v.no} from {v.supplier}: ₦{(v.leftMinor / 100).toLocaleString("en-NG")} left{v.mine ? " (you submitted it, so you cannot use it)" : ""}</option>)}
              </select>
            </label>
            <input style={field} placeholder="Asset tag, for example GEN-001" value={tag} onChange={(event) => setTag(event.target.value)} maxLength={40} />
            <input style={field} placeholder="What it is" value={desc} onChange={(event) => setDesc(event.target.value)} maxLength={120} />
            <input style={field} placeholder="Its cost in naira (within what is left on the invoice)" inputMode="decimal" value={cost} onChange={(event) => setCost(event.target.value)} />
            <input style={field} placeholder="Where it is kept" value={where} onChange={(event) => setWhere(event.target.value)} maxLength={80} />
            <label>Who holds it
              <select style={field} value={choose(people[0]?.id ?? "")} onChange={(event) => setWho(event.target.value)}>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.role})</option>)}
              </select>
            </label>
            <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Register from the invoice"}</button>
          </form>
        ) : <button style={button} type="button" onClick={() => setOpen("inv")}>Register an asset from an invoice</button>
      ) : null}
    </div>
  );
}
