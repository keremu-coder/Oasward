import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { shouldNoindexPath } from "@/lib/seo";

// A fresh random value for every request. Only scripts carrying it may run under the stricter policy below.
function makeNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

// The script policy. Scripts run only if they carry this request's value; inline scripts without it are refused.
// It ran in report-only mode first and a real browser check showed it broke nothing.
const strict = (nonce: string) =>
  `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; upgrade-insecure-requests`;

export function middleware(request: NextRequest) {
  const host = request.headers.get("host")?.split(":")[0]?.toLowerCase() ?? "";
  if (host === "oasward.vercel.app" || host === "www.oasward.com") {
    const url = request.nextUrl.clone();
    url.protocol = "https:";
    url.hostname = "oasward.com";
    url.port = "";
    return NextResponse.redirect(url, 308);
  }
  const nonce = makeNonce();
  const policy = strict(nonce);
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  if (shouldNoindexPath(request.nextUrl.pathname)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = { matcher: "/:path*" };
