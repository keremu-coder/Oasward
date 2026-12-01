import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// A fresh random value for every request. Only scripts carrying it may run under the stricter policy below.
function makeNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

// The stricter policy, sent in report-only mode: the browser tells us what it would block and blocks nothing.
// The enforced policy stays in next.config.ts until a browser check has shown this one breaks nothing.
const strict = (nonce: string) =>
  `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`;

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
  headers.set("content-security-policy-report-only", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy-report-only", policy);
  return response;
}

export const config = { matcher: "/:path*" };
