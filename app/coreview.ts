"use client";

import { useEffect, useState } from "react";
import type { Morning } from "@/lib/morning.server";
import type { CoreView, FreezeView } from "@/lib/ownerhome";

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

/** What the server says the payment freeze covers. null until it answers or when it cannot be asked; the screen then claims no more than the bill book. */
export function useFreezeView(company: string, frozen: boolean): FreezeView {
  const [view, setView] = useState<{ company: string; frozen: boolean; freeze: FreezeView }>({ company, frozen, freeze: null });
  useEffect(() => {
    let live = true;
    fetch("/api/freeze", { cache: "no-store" })
      .then(async (res) => {
        if (!live) return;
        const data = res.ok ? ((await res.json()) as { status?: string; coverage?: string }) : null;
        const ok = data && ["on", "off", "mismatch", "unknown"].includes(String(data.status)) && ["database", "bill_book_only", "unknown"].includes(String(data.coverage));
        setView({ company, frozen, freeze: ok ? ({ status: data.status, coverage: data.coverage } as FreezeView) : null });
      })
      .catch(() => { if (live) setView({ company, frozen, freeze: null }); });
    return () => { live = false; };
  }, [company, frozen]);
  return view.company === company && view.frozen === frozen ? view.freeze : null;
}
