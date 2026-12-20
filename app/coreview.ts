"use client";

import { useEffect, useState } from "react";
import type { Morning } from "@/lib/morning.server";
import type { CoreView } from "@/lib/ownerhome";

export function useCoreView(company: string): CoreView {
  const [view, setView] = useState<{ company: string; core: CoreView }>({ company, core: { state: "loading" } });
  useEffect(() => {
    let live = true;
    fetch("/api/core/morning", { cache: "no-store" })
      .then(async (res) => {
        if (!live) return;
        if (res.status === 401 || res.status === 403 || res.status === 404) return setView({ company, core: { state: "not_configured" } });
        if (!res.ok) return setView({ company, core: { state: "unavailable" } });
        const morning = (await res.json()) as Morning;
        setView({ company, core: { state: "ok", morning } });
      })
      .catch(() => { if (live) setView({ company, core: { state: "unavailable" } }); });
    return () => { live = false; };
  }, [company]);
  // never show another company's figures while this one loads
  return view.company === company ? view.core : { state: "loading" };
}
