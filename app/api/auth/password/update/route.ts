import { getAdminSession } from "../../../../notes/admin/supabase.server";
import { safeAuthNext } from "../../redirect";
import { passwordReply, readPasswordBody } from "../request";

export const runtime = "edge";

export async function POST(request: Request) {
  let next = "/notes";
  const reply = (error?: string, status = 400) => passwordReply(request, next, error, status, "password");
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return reply("forbidden", 403);
  const session = await getAdminSession();
  if (!session.ok) return reply(session.reason, session.reason === "unauthenticated" ? 401 : session.reason === "forbidden" ? 403 : 500);
  let body: Record<string, unknown>;
  try { body = await readPasswordBody(request); } catch { return reply("invalid_json", 400); }
  next = safeAuthNext(body.next);
  const password = typeof body.password === "string" ? body.password : "";
  const confirm = typeof body.confirmPassword === "string" ? body.confirmPassword : "";
  if (password.length < 8) return reply("invalid_password", 400);
  if (password !== confirm) return reply("password_mismatch", 400);
  try {
    // Update the authenticated owner in place. Never create a second account or use a service-role key.
    const response = await fetch(`${session.config.supabaseUrl}/auth/v1/user`, {
      method: "PUT", headers: { "content-type": "application/json", apikey: session.config.anonKey, authorization: `Bearer ${session.accessToken}` },
      body: JSON.stringify({ password }), cache: "no-store",
    });
    const payload = await response.json().catch(() => ({})) as { code?: string; error_code?: string; id?: string };
    if (!response.ok) {
      const code = payload.error_code ?? payload.code;
      if (response.status === 401) return reply("unauthenticated", 401);
      if (response.status === 429) return reply("rate_limited", 429);
      if (code === "weak_password") return reply("invalid_password", 400);
      if (code === "same_password") return reply("same_password", 400);
      if (code === "reauthentication_needed" || code === "reauthentication_not_valid") return reply("reauthentication_needed", 403);
      return reply("password_update_failed", 400);
    }
    if (payload.id !== session.user.id) return reply("password_update_failed", 502);
    return reply();
  } catch { return reply("provider_unavailable", 503); }
}
