import {
  ensureOwnerAccess,
  getSupabaseConfig,
  setSessionCookies,
} from "../../shared";
import { isNotesOwnerEmail } from "../../owner";
import { safeAuthNext } from "../../redirect";
import { passwordReply, readPasswordBody } from "../request";

export const runtime = "edge";

type SignInBody = {
  email?: string;
  password?: string;
  next?: string;
};

const asNonEmpty = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : "";

export async function POST(request: Request) {
  let next = "/notes";
  const fail = (error: string, status: number) => passwordReply(request, next, error, status);
  const config = getSupabaseConfig();
  if (!config) {
    return fail("config", 500);
  }

  let body: SignInBody;
  try {
    body = await readPasswordBody(request) as SignInBody;
  } catch {
    return fail("invalid_json", 400);
  }

  const email = asNonEmpty(body.email).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  next = safeAuthNext(body.next);

  if (!email || !password) {
    return fail("missing_email_or_password", 400);
  }

  if (!isNotesOwnerEmail(email)) {
    return fail("owner_only", 403);
  }

  let payload: unknown;
  try {
    const response = await fetch(
      `${config.supabaseUrl}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          apikey: config.anonKey,
          authorization: `Bearer ${config.anonKey}`,
        },
        body: JSON.stringify({ email, password }),
        cache: "no-store",
      }
    );

    payload = await response.json();
    if (!response.ok) {
      const details = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      const message = String(details.msg ?? details.message ?? details.error_description ?? "").toLowerCase();
      if (message.includes("email not confirmed") || details.code === "email_not_confirmed" || details.error_code === "email_not_confirmed") {
        return fail("email_not_verified", 403);
      }
      if (response.status >= 500) return fail("provider_unavailable", 503);
      return fail(response.status === 429 ? "rate_limited" : "invalid_credentials", response.status === 429 ? 429 : 401);
    }
  } catch {
    return fail("provider_unavailable", 503);
  }

  const accessToken =
    typeof payload === "object" &&
    payload !== null &&
    typeof (payload as { access_token?: unknown }).access_token === "string"
      ? (payload as { access_token: string }).access_token
      : "";
  const refreshToken =
    typeof payload === "object" &&
    payload !== null &&
    typeof (payload as { refresh_token?: unknown }).refresh_token === "string"
      ? (payload as { refresh_token: string }).refresh_token
      : "";

  if (!accessToken || !refreshToken) {
    return fail("invalid_session", 500);
  }

  const access = await ensureOwnerAccess(config, accessToken);
  if (!access.ok) {
    const status = access.error === "unauthenticated" ? 401 : 403;
    return fail(access.error, status);
  }

  const response = passwordReply(request, next);
  setSessionCookies(response, accessToken, refreshToken);
  return response;
}
