import type { Metadata } from "next";
import LoginClient from "./LoginClient";
import { getSupabaseConfig } from "../api/auth/shared";
import { safeAuthNext } from "../api/auth/redirect";
import { getAdminSession } from "../notes/admin/supabase.server";

export const runtime = "edge";
export const metadata: Metadata = { title: "Sign in | Syakir Notes", robots: { index: false, follow: false } };
type SearchParams = Record<string, string | string[] | undefined>;

export default async function LoginPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = (await searchParams) ?? {};
  const mode = params.mode === "password" ? "password" : "signin";
  const session = mode === "password" ? await getAdminSession() : null;
  return <LoginClient next={safeAuthNext(params.next)} initialError={typeof params.error === "string" ? params.error : null}
    configured={!!getSupabaseConfig()} mode={mode} ownerEmail={session?.ok ? session.user.email ?? null : null} passwordUpdated={params.password === "updated"} />;
}
