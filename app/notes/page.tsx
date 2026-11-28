import type { Metadata } from "next";
import Notebook from "./workspace/Notebook";
import NotebookGate from "./workspace/NotebookGate";
import { getAdminSession } from "./admin/supabase.server";

export const runtime = "edge";
export const metadata: Metadata = {
  title: "Syakir | Notes",
  robots: { index: false, follow: false },
};

type SearchParams = Record<string, string | string[] | undefined>;

export default async function NotesPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const session = await getAdminSession();
  if (!session.ok) return <NotebookGate reason={session.reason} />;
  const params = (await searchParams) ?? {};
  // Old ?view=classic links open the same notes in the only remaining workspace.
  return <Notebook userId={session.user.id} initialNoteId={typeof params.note === "string" ? params.note : null} />;
}
