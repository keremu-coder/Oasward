"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BRAND } from "@/lib/brand";
import { LegalLinks } from "../legal";

type Door = { person?: { id: string; name: string; role: string } | null };

export default function DeleteAccount() {
  const [door, setDoor] = useState<Door | null>(null);
  const [word, setWord] = useState("");
  const [book, setBook] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    void fetch("/api/enter")
      .then((res) => res.json())
      .then((data: Door) => setDoor(data))
      .catch(() => setDoor({}));
  }, []);

  const person = door?.person;

  async function remove() {
    if (word.trim().toUpperCase() !== "DELETE" || busy) return;
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/account", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ word, book: person?.role === "chairman" && book }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(data.error ?? "The seat was not deleted.");
      return;
    }
    setDone(data.kept ?? "The seat is deleted.");
  }

  return (
    <main className="paper-page">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/" className="reg-back">Back</Link>
      </header>
      <h1>Delete this seat</h1>
      <p>This removes your sign-in: the code, the six-number key, and the device registered to this seat. It cannot be undone. The company's payment record stays, because a decision cannot be wiped from this door.</p>
      {done ? (
        <p className="notice">{done}</p>
      ) : door === null ? (
        <p className="muted">Checking this device.</p>
      ) : !person ? (
        <p>Sign in on the <Link href="/">book</Link> first, then come back to this page. If you cannot sign in, use the address on the <Link href="/support">support</Link> page.</p>
      ) : (
        <form
          className="reg-card"
          onSubmit={(event) => {
            event.preventDefault();
            void remove();
          }}
        >
          <p className="reg-hint">Signed in as <strong>{person.name}</strong>.</p>
          {person.role === "chairman" ? (
            <label className="reg-check">
              <input type="checkbox" checked={book} onChange={(event) => setBook(event.target.checked)} />
              <span>Also erase the company names and bills I typed. The record of decisions stays.</span>
            </label>
          ) : null}
          <div className="reg-field">
            <label htmlFor="del-word">Type DELETE to confirm</label>
            <input id="del-word" value={word} onChange={(event) => setWord(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
            <small>This cannot be undone.</small>
          </div>
          <button type="submit" className="danger" disabled={busy || word.trim().toUpperCase() !== "DELETE"}>{busy ? "Deleting…" : "Delete this seat"}</button>
          {msg ? <p className="reg-error" role="alert">{msg}</p> : null}
        </form>
      )}
      <LegalLinks />
    </main>
  );
}
