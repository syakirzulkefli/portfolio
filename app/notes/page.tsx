import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Notebook from "./workspace/Notebook";
import { getAdminSession } from "./admin/supabase.server";

export const runtime = "edge";
export const metadata: Metadata = {
  title: "Syakir | Notes",
  robots: { index: false, follow: false },
};

type SearchParams = Record<string, string | string[] | undefined>;

export default async function NotesPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = (await searchParams) ?? {};
  const session = await getAdminSession();
  if (!session.ok) {
    const query = new URLSearchParams();
    for (const [key,value] of Object.entries(params)) {
      if (typeof value === "string") query.set(key,value);
      else if (Array.isArray(value)) value.forEach(item=>query.append(key,item));
    }
    const destination = `/notes${query.size ? `?${query}` : ""}`;
    const login = new URLSearchParams({ next: destination });
    if (session.reason === "missing_config") login.set("error","config");
    if (session.reason === "forbidden") login.set("error","forbidden");
    redirect(`/login?${login}`);
  }
  // Old ?view=classic links open the same notes in the only remaining workspace.
  return <Notebook userId={session.user.id} initialNoteId={typeof params.note === "string" ? params.note : null} />;
}
