import { NextResponse } from "next/server";
import { safeAuthNext } from "../redirect";

export const runtime = "edge";

const allowedProviders = new Set(["github", "google"]);

const normalizeEnvValue = (value: string | undefined) => {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (
    (trimmed.startsWith("\"") && trimmed.endsWith("\"")) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    const unwrapped = trimmed.slice(1, -1).trim();
    return unwrapped || null;
  }
  return trimmed;
};

const firstEnvValue = (...keys: string[]) => {
  for (const key of keys) {
    const value = normalizeEnvValue(process.env[key]);
    if (value) return value;
  }
  return null;
};

const firstHeaderValue = (value: string | null) => {
  if (!value) return null;
  const first = value
    .split(",")
    .map((part) => part.trim())
    .find(Boolean);
  return first || null;
};

const isLocalHostname = (hostname: string) =>
  hostname === "localhost" ||
  hostname === "127.0.0.1" ||
  hostname === "0.0.0.0" ||
  hostname === "::1";

const hostnameFromHost = (host: string | null) => {
  if (!host) return null;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
};

const getRequestOrigin = (request: Request) => {
  const requestUrl = new URL(request.url);
  if (isLocalHostname(requestUrl.hostname)) {
    return requestUrl.origin;
  }

  const hostHeader = firstHeaderValue(request.headers.get("host"));
  if (isLocalHostname(hostnameFromHost(hostHeader) ?? "")) {
    return `${requestUrl.protocol}//${hostHeader}`;
  }

  const forwardedProto = firstHeaderValue(
    request.headers.get("x-forwarded-proto")
  );
  const forwardedHost = firstHeaderValue(request.headers.get("x-forwarded-host"));
  const host = forwardedHost || hostHeader;

  if (host) {
    const protocol = forwardedProto || requestUrl.protocol.replace(/:$/, "");
    return `${protocol}://${host}`;
  }

  return requestUrl.origin;
};

const getAppOrigin = (request: Request) => {
  const requestOrigin = getRequestOrigin(request);
  const requestHostname = new URL(requestOrigin).hostname;

  // Never force local development auth flows onto the production site URL.
  if (isLocalHostname(requestHostname)) {
    return requestOrigin;
  }

  const configuredOrigin = firstEnvValue(
    "SITE_URL",
    "NEXT_PUBLIC_SITE_URL",
    "NEXT_PUBLIC_APP_URL"
  );
  if (configuredOrigin) {
    try {
      return new URL(configuredOrigin).origin;
    } catch {
      // Ignore invalid config and fall back to request-derived origin.
    }
  }

  return requestOrigin;
};

const canReachSupabaseAuth = async (supabaseUrl: string) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);

  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/health`, {
      cache: "no-store",
      signal: controller.signal,
    });
    return response.status > 0 && response.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
};

export async function GET(request: Request) {
  const url = new URL(request.url);
  const appOrigin = getAppOrigin(request);
  const provider = url.searchParams.get("provider") || "";
  const next = safeAuthNext(url.searchParams.get("next"));

  if (!allowedProviders.has(provider)) {
    return NextResponse.redirect(new URL("/login?error=provider", url));
  }

  const supabaseUrl = firstEnvValue(
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_URL"
  );
  if (!supabaseUrl) {
    return NextResponse.redirect(new URL("/login?error=config", url));
  }

  if (!(await canReachSupabaseAuth(supabaseUrl))) {
    const loginUrl = new URL("/login", url);
    loginUrl.searchParams.set("error", "provider_unavailable");
    loginUrl.searchParams.set("next", next);
    return NextResponse.redirect(loginUrl);
  }

  const redirectTo = `${appOrigin}/auth/callback?next=${encodeURIComponent(next)}`;
  const signInUrl = new URL(`${supabaseUrl}/auth/v1/authorize`);
  signInUrl.searchParams.set("provider", provider);
  signInUrl.searchParams.set("redirect_to", redirectTo);

  return NextResponse.redirect(signInUrl.toString());
}
