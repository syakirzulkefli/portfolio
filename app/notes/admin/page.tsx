import { redirect } from "next/navigation";

export const runtime = "edge";

export default async function NotesAdminPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  redirect(typeof params.note === "string" ? `/notes?note=${encodeURIComponent(params.note)}` : "/notes");
}
