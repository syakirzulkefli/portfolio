import { NextResponse } from "next/server";
import { safeAuthNext } from "../redirect";

export function isPasswordForm(request: Request) {
  return /application\/x-www-form-urlencoded|multipart\/form-data/i.test(request.headers.get("content-type") ?? "");
}
export async function readPasswordBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = isPasswordForm(request) ? Object.fromEntries(await request.formData()) : await request.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid_body");
  return body as Record<string, unknown>;
}
export function passwordReply(request: Request, next: string, error?: string, status = 400, mode: "signin" | "password" = "signin") {
  if (!isPasswordForm(request)) return NextResponse.json(error ? { ok: false, error } : { ok: true, next: safeAuthNext(next) }, { status: error ? status : 200 });
  const destination = new URL(error || mode === "password" ? "/login" : safeAuthNext(next), request.url);
  if (error || mode === "password") {
    destination.searchParams.set("next", safeAuthNext(next));
    if (error) { destination.searchParams.set("error", error); if (mode === "password") destination.searchParams.set("mode", "password"); }
    else destination.searchParams.set("password", "updated");
  }
  return NextResponse.redirect(destination, 303);
}
