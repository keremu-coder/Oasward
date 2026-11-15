"use client";

import { useEffect, useState } from "react";

type Mode = "light" | "dark";

function current(): Mode {
  const chosen = document.documentElement.dataset.theme;
  if (chosen === "dark" || chosen === "light") return chosen;
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** One small switch between the cream day and the dark night. The choice is remembered on this device. */
export default function ThemeToggle() {
  const [mode, setMode] = useState<Mode | null>(null);

  useEffect(() => {
    setMode(current());
  }, []);

  if (!mode) return null;

  function flip() {
    const next: Mode = mode === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", next === "dark" ? "#05080f" : "#f1e9da"));
    try {
      localStorage.setItem("oasward-theme", next);
    } catch {
      /* a private window can refuse storage; the choice then lasts until the page closes */
    }
    setMode(next);
  }

  return (
    <button type="button" className="theme" onClick={flip} aria-label={mode === "dark" ? "Switch to the day look" : "Switch to the night look"}>
      {mode === "dark" ? "Day" : "Night"}
    </button>
  );
}
