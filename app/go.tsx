"use client";

import Link from "next/link";
import type { AnchorHTMLAttributes } from "react";

/**
 * A link to another screen of this app. It moves between screens without reloading the page, so the device PIN that is held in memory
 * is still there when the person comes back. A plain <a href> reloads the page and the PIN is asked for again.
 * Anything that is not a path inside this app (a web address, mailto:, #, a new tab) stays an ordinary link.
 */
export function isInsidePath(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

export default function Go({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  if (isInsidePath(href) && !rest.target && rest.download === undefined) return <Link href={href} {...rest} />;
  return <a href={href} {...rest} />;
}
