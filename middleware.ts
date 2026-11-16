import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function middleware(request: NextRequest) {
  const host = request.headers.get("host")?.split(":")[0]?.toLowerCase() ?? "";
  if (host !== "oasward.vercel.app" && host !== "www.oasward.com") return NextResponse.next();
  const url = request.nextUrl.clone();
  url.protocol = "https:";
  url.hostname = "oasward.com";
  url.port = "";
  return NextResponse.redirect(url, 308);
}

export const config = { matcher: "/:path*" };
