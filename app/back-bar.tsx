"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

// Pages that draw their own header with a Back link, and the home screen, which has nowhere to go back to.
const OWN_HEADER = ["/", "/register", "/practice", "/privacy", "/terms", "/support", "/security", "/delete-account"];

/** One way back on every screen. It goes to the screen before this one, or home when there was none (for example when the app was opened straight on this screen). */
export default function BackBar() {
  const path = usePathname() ?? "/";
  const router = useRouter();
  if (OWN_HEADER.includes(path)) return null;
  return (
    <nav className="backbar" aria-label="Go back">
      <button
        type="button"
        onClick={() => {
          if (typeof window !== "undefined" && window.history.length > 1) router.back();
          else router.push("/");
        }}
      >
        ‹ Back
      </button>
      <Link href="/">Home</Link>
    </nav>
  );
}
