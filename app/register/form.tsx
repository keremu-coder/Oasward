"use client";

import { useState, type FormEvent } from "react";

/** The chief executive uses the invitation they were given. It opens nothing: it puts the company in front of the owner to check. */
export function RegisterForm() {
  const [values, setValues] = useState({ code: "", company: "", ceoName: "", contact: "", rc: "", ceoCode: "" });
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  function set(key: keyof typeof values, value: string) {
    setValues((now) => ({ ...now, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(values) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? "That did not work.");
        return;
      }
      setDone(true);
      setMessage(data.message ?? "Thank you.");
    } catch {
      setMessage("The server could not be reached. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) return <p className="notice">{message}</p>;

  return (
    <form className="card" onSubmit={(event) => void submit(event)}>
      <input className="counter" value={values.code} onChange={(event) => set("code", event.target.value)} placeholder="Invitation key" aria-label="Invitation key" autoComplete="off" />
      <input className="counter" value={values.company} onChange={(event) => set("company", event.target.value)} placeholder="Company name, as it was given to you" aria-label="Company name" />
      <input className="counter" value={values.ceoName} onChange={(event) => set("ceoName", event.target.value)} placeholder="Your full name" aria-label="Your full name" />
      <input className="counter" value={values.contact} onChange={(event) => set("contact", event.target.value)} placeholder="The email or phone the invitation was made for" aria-label="Your email or phone" />
      <input className="counter" value={values.rc} onChange={(event) => set("rc", event.target.value)} placeholder="Company registration number, for example RC 1234567" aria-label="Company registration number" />
      <input className="counter" type="password" autoComplete="new-password" value={values.ceoCode} onChange={(event) => set("ceoCode", event.target.value)} placeholder="Choose your own sign-in code (at least 8 characters)" aria-label="Your sign-in code" />
      <p className="fine">You choose this code. Nobody at Oasward and nobody who invited you will ever see it. Write it down somewhere safe: it cannot be read back.</p>
      <button type="submit" className="primary" disabled={busy || !values.code || !values.company || !values.ceoName || !values.contact || !values.rc || values.ceoCode.length < 8}>
        Send my registration
      </button>
      {message ? <p className="block-note">{message}</p> : null}
    </form>
  );
}
