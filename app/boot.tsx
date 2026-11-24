"use client";

import { useEffect, useState } from "react";

export default function Boot() {
  const [offline, setOffline] = useState(false);
  const [update, setUpdate] = useState(false);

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
