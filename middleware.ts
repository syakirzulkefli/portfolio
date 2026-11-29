import { NextResponse, type NextRequest } from "next/server";

export function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const privatePath = /^\/(?:notes|login|auth)(?:\/|$)/.test(path) || /^\/api\/(?:notes|auth)(?:\/|$)/.test(path);
  const origin = request.headers.get("origin");
  const crossSiteWrite = path.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
    ((origin !== null && origin !== request.nextUrl.origin) || request.headers.get("sec-fetch-site") === "cross-site");
  const response = crossSiteWrite ? NextResponse.json({ ok: false, error: "forbidden_origin" }, { status: 403 }) : NextResponse.next();
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", privatePath ? "no-referrer" : "strict-origin-when-cross-origin");
  response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (request.nextUrl.protocol === "https:") response.headers.set("Strict-Transport-Security", "max-age=31536000");
  if (privatePath || crossSiteWrite) response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
