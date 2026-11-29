"use client";

import Link from "next/link";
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

  if (done)
    return (
      <section className="reg-done" role="status">
        <p className="reg-done-title">Registration received</p>
        <p>{message}</p>
        <p className="reg-hint">The owner will check your company. Keep your sign-in code safe. It cannot be read back.</p>
        <p className="reg-hint">While you wait, <Link href="/practice">try the book on sample bills</Link>. Nothing there is saved.</p>
      </section>
    );

  const ready = values.code && values.company && values.ceoName && values.contact && values.rc && values.ceoCode.length >= 8;

  function field(key: keyof typeof values, label: string, hint: string, extra: { type?: string; autoComplete?: string; inputMode?: "text" | "tel" | "email"; placeholder?: string } = {}) {
    const id = `reg-${key}`;
    return (
      <div className="reg-field">
        <label htmlFor={id}>{label}</label>
        <input id={id} value={values[key]} onChange={(event) => set(key, event.target.value)} type={extra.type ?? "text"} autoComplete={extra.autoComplete ?? "off"} inputMode={extra.inputMode} placeholder={extra.placeholder} autoCapitalize="off" spellCheck={false} />
        <small>{hint}</small>
      </div>
    );
  }

  return (
    <form className="reg-card" onSubmit={(event) => void submit(event)} noValidate>
      <fieldset>
        <legend>Your invitation</legend>
        {field("code", "Invitation key", "The 15-character key you were sent, for example ABCDE-FGHJK-MNPQR.", { placeholder: "XXXXX-XXXXX-XXXXX" })}
        {field("contact", "Email or phone", "The one the invitation was sent to.", { inputMode: "text", autoComplete: "email" })}
      </fieldset>
      <fieldset>
        <legend>Your company</legend>
        {field("company", "Company name", "Exactly as it appears on your invitation.", { autoComplete: "organization" })}
        {field("rc", "CAC registration number", "For example RC 1234567.", { placeholder: "RC 1234567" })}
        {field("ceoName", "Your full name", "The chief executive named on the invitation.", { autoComplete: "name" })}
      </fieldset>
      <fieldset>
        <legend>Your sign-in code</legend>
        {field("ceoCode", "Choose a sign-in code", "At least 8 characters. Only you will know it. Nobody at Oasward, and nobody who invited you, can see it or read it back.", { type: "password", autoComplete: "new-password" })}
      </fieldset>
      <button type="submit" className="primary" disabled={busy || !ready}>
        {busy ? "Sending…" : "Send my registration"}
      </button>
      {message ? <p className="reg-error" role="alert">{message}</p> : null}
    </form>
  );
}
