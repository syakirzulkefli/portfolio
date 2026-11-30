import type { AdminNoteRecord } from "../../api/notes/admin/notes/note-shared";

export type Entry = AdminNoteRecord;
export type View = "notes" | "pinned";
export const META = "notebook:";
// Keep previous metadata intact; presentation changes never rewrite stored notes.
export const INBOX = `${META}inbox`;
export const ARCHIVE = `${META}archive`;
export const userTags = (note: Entry) => note.tags.filter((tag) => !tag.startsWith(META));
export const isInbox = (note: Entry) => !note.tags.includes(ARCHIVE) && note.tags.includes(INBOX);
export const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const titleFromContent = (source: string) => source.split("\n").find((line) => line.trim())?.replace(/^\s*[#>*`-]+\s*/, "").trim().slice(0, 100) || "Untitled note";
export const freshEntry = (): Entry => ({
  id: `note-${crypto.randomUUID()}`, kind: "note", domain: "motivation", section: "other",
  parent_id: null, title: "Untitled note", label: "Untitled note", summary: "", level: "intro",
  tags: [`${META}markdown`], pinned: false, sort_order: 0, is_published: false, content: "",
});
export const fingerprint = (note: Entry) => JSON.stringify([
  note.id, note.title, note.content, note.tags, note.pinned, note.parent_id, note.domain, note.section,
]);
export const searchableText = (source: string) => {
  let plain = source.replace(/<[^>]*>/g, " ");
  // Older imported HTML occasionally contains entities encoded twice.
  for (let pass = 0; pass < 3; pass++) {
    plain = plain.replace(/&(?:nbsp|amp|lt|gt|quot|apos|#39|#\d+|#x[0-9a-f]+);/gi, (entity) => {
      const named: Record<string, string> = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'" };
      if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
      const value = parseInt(entity.slice(entity[2].toLowerCase() === "x" ? 3 : 2, -1), entity[2].toLowerCase() === "x" ? 16 : 10);
      return value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : entity;
    });
  }
  return plain.replace(/[#*_`]/g, " ");
};
export const isHtmlNote = (note: Entry) => !note.tags.includes(`${META}markdown`) && /<(p|div|h[1-6]|ul|ol|li|blockquote|pre|code|img|figure|br|strong|em|a|mark|span)(\s|>)/i.test(note.content);

// The opening line can label a title-free note without repeating it in the preview.
// This is presentation only: never remove that line from the saved content.
export function notePreview(note: Entry): string {
  const source = isHtmlNote(note)
    ? note.content.replace(/<br\b[^>]*>|<\/(?:p|div|h[1-6]|li|pre|blockquote)>/gi, "\n")
    : note.content;
  const plain = (text: string) => searchableText(text).replace(/\s+/g, " ").trim();
  const lines = source.split(/\r?\n/).map(plain).filter(Boolean);
  const title = plain(note.title);
  const first = lines[0] ?? "";
  const repeatsTitle = title && (first === title || first.startsWith(`${title} `) ||
    (!isHtmlNote(note) && note.title === titleFromContent(note.content)));
  return (repeatsTitle ? lines.slice(1) : lines).join(" ").slice(0, 135);
}

export function folderPath(note: Entry, folders: Entry[]) {
  const parents = new Map(folders.map((folder) => [folder.id, folder]));
  const visited = new Set<string>();
  const titles: string[] = [];
  let id = note.parent_id;
  while (id && !visited.has(id)) {
    visited.add(id);
    const folder = parents.get(id);
    if (!folder) break;
    titles.unshift(folder.title);
    id = folder.parent_id;
  }
  return titles.join(" / ");
}
export function isInFolder(note: Entry, folderId: string, folders: Entry[]) {
  if (!folderId) return true;
  const parents = new Map(folders.map((folder) => [folder.id, folder.parent_id]));
  const visited = new Set<string>();
  let id = note.parent_id;
  while (id && !visited.has(id)) {
    if (id === folderId) return true;
    visited.add(id); id = parents.get(id) ?? null;
  }
  return false;
}
export function filterEntries(notes: Entry[], view: View, query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return notes.filter((note) => {
    if (note.kind !== "note" || note.deleted_at || (view === "pinned" && !note.pinned)) return false;
    const haystack = `${note.title} ${searchableText(note.content)} ${userTags(note).join(" ")}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  }).sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? "") || a.title.localeCompare(b.title));
}
export function randomEntry(notes: Entry[], pinnedOnly: boolean, currentId?: string, random = Math.random): Entry | null {
  const candidates = notes.filter((note) => note.kind === "note" && !note.deleted_at && (!pinnedOnly || note.pinned));
  const alternatives = candidates.filter((note) => note.id !== currentId);
  const pool = alternatives.length ? alternatives : candidates;
  return pool.length ? pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] : null;
}
export function noteLink(note: Entry) {
  return `[${note.title.replace(/([\\[\]])/g, "\\$1")}](/notes?note=${encodeURIComponent(note.id)})`;
}
export function insertNoteLink(content: string, note: Entry, start: number, end: number) {
  const link = noteLink(note);
  return { content: content.slice(0, start) + link + content.slice(end), cursor: start + link.length };
}
