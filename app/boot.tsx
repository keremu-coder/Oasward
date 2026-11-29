"use client";

import { useEffect, useState } from "react";
import { flush, keep, queueable, refusedList, waiting, whoIs, REFUSED, WHO, type Refused } from "@/lib/outbox";

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export default function Boot() {
  const [offline, setOffline] = useState(false);
  const [update, setUpdate] = useState(false);
  const [waitingCount, setWaitingCount] = useState(0);
  const [refused, setRefused] = useState<Refused[]>([]);
  const [saved, setSaved] = useState(false);

  // Facts recorded at the yard with no signal wait on the phone and are sent when it is back. Decisions never wait: they have to reach the server.
  useEffect(() => {
    const keepers = store();
    if (!keepers) return;
    const real = window.fetch.bind(window);
    const show = () => {
      setWaitingCount(waiting(keepers).length);
      setRefused(refusedList(keepers));
    };
    const send = async (url: string, body: string) => {
      const res = await real(url, { method: "POST", headers: { "content-type": "application/json" }, body });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, error: typeof data.error === "string" ? data.error : undefined };
    };
    const refreshWho = async () => {
      try {
        const res = await real("/api/enter", { cache: "no-store" });
        const door = await res.json();
        if (door?.person?.id) keepers.setItem(WHO, JSON.stringify({ id: door.person.id, company: door.person.company ?? "" }));
        else keepers.removeItem(WHO);
      } catch {
        /* offline: the last known person stays */
      }
    };
    let flushing = false;
    const sendWaiting = async () => {
      if (flushing || !navigator.onLine || waiting(keepers).length === 0) return;
      flushing = true;
      try {
        await refreshWho();
        await flush(keepers, send, whoIs(keepers));
      } finally {
        flushing = false;
        show();
      }
    };
    window.fetch = async (input, init) => {
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, window.location.origin).pathname;
      try {
        const res = await real(input, init);
        if (path.startsWith("/api/enter") && method.toUpperCase() !== "GET" && res.ok) void refreshWho().then(sendWaiting);
        return res;
      } catch (error) {
        const body = typeof init?.body === "string" ? init.body : null;
        if (body && queueable(path, method, body) && keep(keepers, path, body)) {
          show();
          setSaved(true);
          window.setTimeout(() => setSaved(false), 8000);
          return new Response(JSON.stringify({ ok: true, queued: true }), { status: 202, headers: { "content-type": "application/json" } });
        }
        throw error;
      }
    };
    show();
    void refreshWho().then(sendWaiting);
    const timer = window.setInterval(() => void sendWaiting(), 30000);
    window.addEventListener("online", sendWaiting);
    return () => {
      window.fetch = real;
      window.clearInterval(timer);
      window.removeEventListener("online", sendWaiting);
    };
  }, []);

  function dismiss() {
    const keepers = store();
    keepers?.removeItem(REFUSED);
    setRefused([]);
  }

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const had = Boolean(navigator.serviceWorker.controller);
    // A new version took over. Say so, and let the person reload when their form is safe.
    const changed = () => {
      if (had) setUpdate(true);
    };
    navigator.serviceWorker.addEventListener("controllerchange", changed);
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    return () => navigator.serviceWorker.removeEventListener("controllerchange", changed);
  }, []);

  return (
    <>
      {offline ? (
        <div className="net-pill" role="status">
          Offline · showing what is saved on this device
        </div>
      ) : null}
      {saved ? (
        <div className="net-update" role="status">
          <span>Saved on this phone. It is not recorded yet. It is sent when the signal is back.</span>
        </div>
      ) : null}
      {waitingCount > 0 && !saved ? (
        <div className="net-pill net-wait" role="status">
          {waitingCount} {waitingCount === 1 ? "change" : "changes"} waiting on this phone
        </div>
      ) : null}
      {refused.length > 0 ? (
        <div className="net-update" role="alert">
          <span>
            {refused.length === 1 ? "A change was not accepted: " : `${refused.length} changes were not accepted. The last: `}
            {refused[refused.length - 1].label}. {refused[refused.length - 1].reason}
          </span>
          <button type="button" onClick={dismiss}>OK</button>
        </div>
      ) : null}
      {update ? (
        <div className="net-update" role="status">
          <span>A new version is ready.</span>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      ) : null}
    </>
  );
}
