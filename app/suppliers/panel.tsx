"use client";
import ScanNote from "../scan-note";
import { useCallback, useEffect, useRef, useState } from "react";

type Doc = { id: string; state: string; scan?: string; by: string; mine: boolean };
type Account = { id: string; bank: string; last4: string; name: string; status: string; mine: boolean; docs: Doc[] };
type Supplier = { id: string; name: string; registration: string | null; status: string; proposedBy: string; mine: boolean; accounts: Account[]; myDeclaration: string | null };

const STATUS: Record<string, string> = { pending_verification: "Waiting for a different person to verify", verified: "Verified", blocked: "Blocked" };
const DOC: Record<string, string> = { SUBMITTED: "waiting to be checked", VALIDATED: "being checked", INDEPENDENTLY_VERIFIED: "checked", ACCEPTED: "accepted", REJECTED: "rejected" };
const ACCOUNT: Record<string, string> = { proposed: "Waiting for verification with bank proof", verified: "Verified" };
const LINKS: [string, string][] = [["none", "No link"], ["family", "Family"], ["ownership", "I own part of it"], ["employment", "I work or worked for it"], ["financial", "Money between us"], ["other", "Other link"]];

export default function Panel() {
  const [list, setList] = useState<Supplier[] | null>(null);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [name, setName] = useState("");
  const [registration, setRegistration] = useState("");
  const [tax, setTax] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [bank, setBank] = useState("");
  const [accountNo, setAccountNo] = useState("");
  const [accountName, setAccountName] = useState("");
  const [relationship, setRelationship] = useState("none");
  const [note, setNote] = useState("");
  const [letterName, setLetterName] = useState("");
  const [nameReason, setNameReason] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/suppliers", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setList([]);
        return;
      }
      setList(data.suppliers);
      setCan(data.permissions);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function send(body: Record<string, unknown>, done: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/core/suppliers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice(done);
      setName(""); setRegistration(""); setTax(""); setBank(""); setAccountNo(""); setAccountName(""); setNote(""); setRelationship("none"); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function upload(account: string, file: File | undefined) {
    if (!file || busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("type", "bank_confirmation");
      form.set("subjectType", "supplier_bank_account");
      form.set("subjectRef", account);
      const response = await fetch("/api/core/evidence", { method: "POST", body: form });
      const data = await response.json();
      setNotice(response.ok ? "Bank proof uploaded. A different person must check it." : (data.error ?? "That did not work. Nothing was changed."));
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function put(body: Record<string, unknown>, done: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/core/evidence", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      setNotice(response.ok ? done : (data.error ?? "That did not work. Nothing was changed."));
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;

  return (
    <div>
      {can.includes("supplier.propose") ? (
        <form onSubmit={(event) => { event.preventDefault(); void send({ action: "propose", name, registration, tax }, "Supplier added. A different person must verify it."); }}>
          <h2 style={{ fontSize: 18 }}>Add a supplier</h2>
          <label>Name<input style={field} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} /></label>
          <label>Company registration number<input style={field} value={registration} onChange={(event) => setRegistration(event.target.value)} maxLength={60} /></label>
          <label>Tax number (if you have it)<input style={field} value={tax} onChange={(event) => setTax(event.target.value)} maxLength={60} /></label>
          <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Add supplier"}</button>
        </form>
      ) : null}
      {notice ? <p role="status"><b>{notice}</b></p> : null}
      <h2 style={{ fontSize: 18 }}>Suppliers</h2>
      {list === null ? <p>Loading...</p> : list.length === 0 ? <p>None yet.</p> : list.map((s) => (
        <div key={s.id} style={{ border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" }}>
          <div><b>{s.name}</b></div>
          <div>{STATUS[s.status] ?? s.status}. Added by {s.mine ? "you" : s.proposedBy}.{s.registration ? ` Registration ${s.registration}.` : " No registration number yet."}</div>
          {s.accounts.map((a) => (
            <div key={a.id} style={{ margin: "8px 0", paddingLeft: 8, borderLeft: "2px solid currentColor" }}>
              <div>{a.bank} ending {a.last4}, {a.name}: {ACCOUNT[a.status] ?? a.status}</div>
              {a.status === "proposed" ? (
                <div>
                  {a.docs.map((d) => (
                    <div key={d.id}>
                      Bank proof from {d.mine ? "you" : d.by}: {DOC[d.state] ?? d.state}
                    <ScanNote scan={d.scan} />
                      {can.includes("evidence.verify") ? <> <a href={`/api/core/evidence?file=${d.id}`} target="_blank" rel="noreferrer">open</a></> : null}
                      {can.includes("evidence.accept") && !d.mine && (d.state === "SUBMITTED" || d.state === "VALIDATED" || d.state === "INDEPENDENTLY_VERIFIED") ? (
                        <span>
                          <button style={button} type="button" disabled={sending} onClick={() => void put({ id: d.id, decision: "accept" }, "Bank proof accepted.")}>Check and accept this proof</button>
                          <button style={button} type="button" disabled={sending} onClick={() => { const why = window.prompt("Why do you reject it?"); if (why) void put({ id: d.id, decision: "reject", note: why }, "Bank proof rejected."); }}>Reject this proof</button>
                        </span>
                      ) : null}
                    </div>
                  ))}
                  {can.includes("evidence.submit") ? (
                    <label style={{ display: "block", margin: "8px 0" }}>Upload bank proof (PDF, JPG or PNG, under 2.5 MB)
                      <input style={field} type="file" accept="application/pdf,image/jpeg,image/png" disabled={sending} onChange={(event) => { void upload(a.id, event.target.files?.[0]); event.target.value = ""; }} />
                    </label>
                  ) : null}
                  {can.includes("supplier.verify") && !a.mine && a.docs.some((d) => d.state === "ACCEPTED") ? (
                    <div>
                      <label style={{ display: "block", margin: "8px 0" }}>Name printed on the bank letter
                        <input style={field} value={letterName} maxLength={120} onChange={(event) => setLetterName(event.target.value)} />
                      </label>
                      <label style={{ display: "block", margin: "8px 0" }}>Only if the name differs from the account and the supplier: why (at least 20 characters)
                        <input style={field} value={nameReason} maxLength={300} onChange={(event) => setNameReason(event.target.value)} />
                      </label>
                      <button style={button} type="button" disabled={sending || !letterName.trim()} onClick={() => void put({ action: "verifyAccount", account: a.id, letterName, exception: nameReason }, "Account verified.")}>Verify this account</button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
          <div>Your link to this supplier: {s.myDeclaration ? (LINKS.find(([k]) => k === s.myDeclaration)?.[1] ?? s.myDeclaration) : "not declared yet"}</div>
          {open === s.id ? (
            <div>
              <h3 style={{ fontSize: 16 }}>Declare your link</h3>
              <select style={field} value={relationship} onChange={(event) => setRelationship(event.target.value)}>{LINKS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              {relationship !== "none" ? <input style={field} placeholder="In a few words, what is the link?" value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} /> : null}
              <button style={button} type="button" disabled={sending} onClick={() => void send({ action: "declare", supplier: s.id, relationship, note }, "Your declaration is recorded.")}>Record my declaration</button>
              {can.includes("supplier.propose") ? (
                <div>
                  <h3 style={{ fontSize: 16 }}>Add a bank account</h3>
                  <input style={field} placeholder="Bank" value={bank} onChange={(event) => setBank(event.target.value)} maxLength={80} />
                  <input style={field} placeholder="Account number (10 digits)" inputMode="numeric" value={accountNo} onChange={(event) => setAccountNo(event.target.value)} maxLength={20} />
                  <input style={field} placeholder="Account name" value={accountName} onChange={(event) => setAccountName(event.target.value)} maxLength={120} />
                  <button style={button} type="button" disabled={sending} onClick={() => void send({ action: "account", supplier: s.id, bank, accountNo, accountName }, "Account added. It cannot be used until a different person verifies it with bank proof.")}>Add account</button>
                </div>
              ) : null}
              <button style={button} type="button" onClick={() => setOpen(null)}>Close</button>
            </div>
          ) : <button style={button} type="button" onClick={() => setOpen(s.id)}>Declare a link{can.includes("supplier.propose") ? " or add an account" : ""}</button>}
          {s.status === "pending_verification" && can.includes("supplier.verify") && !s.mine ? (
            <button style={button} type="button" disabled={sending} onClick={() => void send({ action: "verify", supplier: s.id }, "Supplier verified.")}>Verify this supplier</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
