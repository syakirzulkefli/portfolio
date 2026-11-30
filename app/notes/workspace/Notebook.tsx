"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useNotebook } from "./useNotebook";
import { type Entry, META, filterEntries, folderPath, insertNoteLink, isHtmlNote, isInFolder, localDate, notePreview, randomEntry, searchableText } from "./model";
import type { LegacyEditorHandle } from "./LegacyEditor";
import NoteReader from "./NoteReader";
import ChapterDialog, { type ChapterAction } from "./ChapterDialog";
import { sectionLabelForId } from "../data";
import styles from "./notebook.module.css";
import { NoteNavigation, noteRouteUrl, type NoteRoute } from "./navigation";
import { useNoteFind } from "./useNoteFind";
import { NOTE_FIND_STYLES } from "./find-in-note";
import { continueMarkdownList, formatMarkdown, type TextEdit, type WritingAction } from "./writing";

function EditorUnavailable() {
  return <p role="alert">The editor could not load. Your note is unchanged. Refresh the page to try again.</p>;
}
function TrashUnavailable({ onClose }: { onClose: () => void }) {
  return <div className={styles.loadError} role="alert"><p>Trash could not load. Refresh the page to try again.</p><button onClick={onClose}>Close</button></div>;
}
const LegacyEditor = dynamic(() => import("./LegacyEditor").catch(() => ({ default: EditorUnavailable })), { ssr: false, loading: () => <p>Opening editor…</p> });
const TrashDrawer = dynamic(() => import("../TrashDrawer").catch(() => ({ default: TrashUnavailable })));

type IconName = "notes" | "pinned" | "plus" | "search" | "back" | "random" | "link";
const paths: Record<IconName, string> = {
  notes: "M4 3h12l4 4v14H4V3Zm11 0v5h5M8 12h8m-8 4h6",
  pinned: "m16 3 5 5-4 1-4 5v4l-7-7h4l5-4 1-4ZM2 22l6-6",
  plus: "M12 5v14M5 12h14",
  search: "M21 21l-5-5m2-6a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  back: "m14 5-7 7 7 7",
  random: "M3 5h3l12 14h3m-4-4 4 4-4 4M3 19h3l4-5m4-4 4-5h3m-4-4 4 4-4 4",
  link: "m10 13 4-4m-6 7-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 1 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0",
};
function Icon({ name }: { name: IconName }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const names = { notes: "All notes", pinned: "Pinned" };

export default function Notebook({ userId, initialNoteId }: { userId: string; initialNoteId: string | null }) {
  const book = useNotebook(userId, initialNoteId);
  const [view, setView] = useState<"notes" | "pinned">("notes");
  const [query, setQuery] = useState("");
  const [noteQuery, setNoteQuery] = useState("");
  const [folderId, setFolderId] = useState("");
  const [folderMenu,setFolderMenu] = useState(false);
  const [chapterOperation,setChapterOperation] = useState<ChapterAction | null>(null);
  const [selectMode,setSelectMode] = useState(false);
  const [selectedIds,setSelectedIds] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(100);
  const contentPanel = useRef<HTMLDivElement>(null);
  const navigation = useRef<NoteNavigation | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const draftNotes = useRef(new Map<string, Entry>());
  const [routeReady, setRouteReady] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [noteMenuOpen, setNoteMenuOpen] = useState(false);
  const [preview, setPreview] = useState(true);
  const [trashOpen, setTrashOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkQuery, setLinkQuery] = useState("");
  const [message, setMessage] = useState("");
  const [dark, setDark] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const legacyEditor = useRef<LegacyEditorHandle>(null);
  const search = useRef<HTMLInputElement>(null);
  const reader = useRef<HTMLElement>(null);
  const linkButton = useRef<HTMLButtonElement>(null);
  const selection = useRef({ start: 0, end: 0 });
  const active = book.active;
  const html = !!active && isHtmlNote(active);
  const find = useNoteFind(reader, active && preview ? noteQuery : "", `${active?.id ?? ""}:${preview}:${active?.content ?? ""}`);
  useEffect(() => { setNoteQuery(""); }, [active?.id]);
  const folders = book.folders;
  const visible = useMemo(() => filterEntries(book.notes, view, query)
    .filter((note) => isInFolder(note, folderId, folders)), [book.notes, view, query, folderId, folders]);
  const pinned = useMemo(() => filterEntries(book.notes, "pinned", ""), [book.notes]);
  const linkResults = useMemo(() => filterEntries(book.notes, "notes", linkQuery).filter((note) => note.id !== active?.id).slice(0, 30), [book.notes, linkQuery, active?.id]);

  useEffect(() => {
    try { setDark(localStorage.getItem("notebook-theme") === "dark"); } catch { /* Light appearance by default. */ }
  }, []);
  const route = { view, query, folderId, noteId: active?.id ?? null };
  const latest = useRef({ book, route });
  latest.current = { book, route };
  if (active && !book.notes.some((note) => note.id === active.id)) draftNotes.current.set(active.id, active);
  else if (active) draftNotes.current.delete(active.id);
  useEffect(() => {
    if (book.loading || book.loadError || navigation.current) return;
    const controller = new NoteNavigation({
      url: () => window.location.href, state: () => window.history.state,
      replace: (state, url) => window.history.replaceState(state, "", url),
      push: (state, url) => window.history.pushState(state, "", url),
      go: (delta) => window.history.go(delta),
    }, async (target) => {
      const current = latest.current.book;
      const selected = target.noteId ? current.notes.find((note) => note.id === target.noteId) ?? draftNotes.current.get(target.noteId) : null;
      if (target.noteId && !selected) setMessage("This note is unavailable. It may have been moved to Trash.");
      if (current.active?.id === selected?.id) return true;
      return current.select(selected ?? null);
    }, (location) => {
      setFolderMenu(false); setSelectMode(false); setSelectedIds(new Set()); setView(location.route.view); setQuery(location.route.query); setFolderId(location.route.folderId);
      setPreview(true); setLinkOpen(false); setMenuOpen(false); setNoteMenuOpen(false); setRouteReady(true);
      // Restore the rendered list before restoring its position (including pages revealed by Show more).
      if (!location.route.noteId) setLimit(Math.max(100, latest.current.book.notes.length));
      requestAnimationFrame(() => requestAnimationFrame(() => contentPanel.current?.scrollTo({ top: location.scroll, behavior: "instant" })));
    }, () => contentPanel.current?.scrollTop ?? 0);
    navigation.current = controller;
    void controller.start();
  }, [book.loading, book.loadError]);
  useEffect(() => {
    const pop = (event: PopStateEvent) => { void navigation.current?.pop(event.state); };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  const visit = (target: NoteRoute, replace = false) => navigation.current?.visit(target, replace) ?? Promise.resolve(false);
  const newNote = async () => {
    if (book.loading || book.loadError || !routeReady) return;
    navigation.current?.rememberScroll();
    const created = await book.create(active?.parent_id ?? (folderId || null));
    if (created) {
      draftNotes.current.set(created.id, created);
      navigation.current?.commit({ ...route, noteId: created.id });
      setPreview(false); setLinkOpen(false); setNoteMenuOpen(false); setMessage("");
      setTimeout(() => editor.current?.focus(), 0);
    }
  };
  const actions = useRef({ newNote, save: book.save });
  actions.current = { newNote, save: book.save };
  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() === "k") { event.preventDefault(); search.current?.focus(); }
      if (event.key.toLowerCase() === "j") { event.preventDefault(); void actions.current.newNote(); }
      if (event.key.toLowerCase() === "s") { event.preventDefault(); void actions.current.save(); }
    };
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, []);

  const navigate = async (next: "notes" | "pinned") => {
    if (await visit({ view: next, query: "", folderId: "", noteId: null })) setMessage("");
  };
  const open = async (note: Entry) => {
    if (await visit({ ...route, noteId: note.id })) setMessage("");
  };
  const random = async (pinnedOnly = view === "pinned") => {
    // Flush a pending edit first so a newly pinned/current note is eligible immediately.
    if (!await book.save()) return;
    const allRows = active ? [active, ...book.notes.filter((note) => note.id !== active.id)] : book.notes;
    const rows = allRows.filter(note=>isInFolder(note,folderId,folders));
    const note = randomEntry(rows.filter((note) => note.content.trim() || note.title !== "Untitled note"), pinnedOnly, active?.id);
    if (note) await open(note);
    else setMessage(pinnedOnly ? "No pinned notes in this folder." : "No notes in this folder yet.");
  };
  const toggleTheme = () => {
    setDark(!dark);
    try { localStorage.setItem("notebook-theme", dark ? "light" : "dark"); } catch { /* Optional preference. */ }
  };
  const exportBackup = async () => {
    if (!await book.save()) return;
    try {
      const response = await fetch("/api/notes/admin/notes", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error();
      download(`syakir-notes-${localDate()}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), notes: data.notes }, null, 2), "application/json");
      setMessage("Backup exported, including folders and archived notes.");
    } catch { setMessage("Could not download backup. Please try again."); }
    setMenuOpen(false);
  };
  const exportNote = () => {
    if (!active) return;
    download(`${active.title.replace(/[^a-z0-9 -]/gi, "").slice(0, 70) || "note"}.${html ? "html" : "md"}`, active.content, html ? "text/html" : "text/markdown");
    setNoteMenuOpen(false);
  };
  const signOut = async () => {
    if (!await book.select(null)) return;
    try {
      const response = await fetch("/api/auth/signout", { method: "POST" });
      if (!response.ok) throw new Error();
      window.location.href = "/notes";
    } catch { setMessage("Could not sign out. Please try again."); }
  };
  const insertLink = (target: Entry) => {
    if (!active) return;
    if (html) legacyEditor.current?.insertLink(`/notes?note=${encodeURIComponent(target.id)}`, target.title);
    else {
      const result = insertNoteLink(active.content, target, selection.current.start, selection.current.end);
      book.edit({ content: result.content });
      requestAnimationFrame(() => { editor.current?.focus(); editor.current?.setSelectionRange(result.cursor, result.cursor); });
    }
    setLinkOpen(false); setLinkQuery("");
  };
  const showLinks = () => {
    if (!active) return;
    if (editor.current) selection.current = { start: editor.current.selectionStart, end: editor.current.selectionEnd };
    else selection.current = { start: active.content.length, end: active.content.length };
    setLinkQuery(""); setLinkOpen(!linkOpen);
  };
  const applyTextEdit = (change: TextEdit) => {
    book.edit({ content: change.content });
    requestAnimationFrame(() => { editor.current?.focus(); editor.current?.setSelectionRange(change.start, change.end); });
  };
  const format = (action: WritingAction) => {
    if (!active) return;
    if (html) { legacyEditor.current?.format(action); return; }
    if (action === "remove-highlight") return;
    applyTextEdit(formatMarkdown(active.content, editor.current?.selectionStart ?? active.content.length, editor.current?.selectionEnd ?? active.content.length, action));
  };
  const followNoteLink = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    const url = new URL(anchor.href, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname !== "/notes" || !url.searchParams.has("note")) return;
    event.preventDefault();
    const note = book.notes.find((item) => item.id === url.searchParams.get("note"));
    if (note) void open(note); else setMessage("This linked note is unavailable. Check Trash if it was deleted.");
  };
  const chapter = folders.find(folder=>folder.id===folderId);
  const chooseChapter = async (id:string) => {
    if(await visit({...route,folderId:id,query:"",noteId:null})){setSelectedIds(new Set());setMessage("");}
  };
  const organise = async (operation:ChapterAction) => {
    if(await book.save() && await book.save())setChapterOperation(operation);
  };
  const renderFolder = (folder:Entry,depth=0):React.ReactNode => {
    if(depth>12)return null;
    const children=folders.filter(child=>child.parent_id===folder.id).sort((a,b)=>a.title.localeCompare(b.title));
    const button=<button className={folderId===folder.id?styles.chapterActive:""} onClick={()=>void chooseChapter(folder.id)}><span>{folder.title}</span><small>{book.notes.filter(note=>isInFolder(note,folder.id,folders)).length}</small></button>;
    return children.length ? <details key={folder.id} className={styles.folderBranch}><summary>{folder.title}</summary>{button}<div>{children.map(child=>renderFolder(child,depth+1))}</div></details> : <div key={folder.id} className={styles.folderLeaf}>{button}</div>;
  };
  const roots=folders.filter(folder=>!folder.parent_id || !folders.some(parent=>parent.id===folder.parent_id));
  const subjects=[...new Set(roots.filter(folder=>folder.section!=="other").map(folder=>folder.section))].sort();
  const chapters = <div className={styles.chapterBrowser}>
    <div className={styles.chapterLabel}><strong>Folders</strong><button aria-label="New folder" onClick={()=>void organise({action:"create",ids:[],parentId:null})}>+</button></div>
    {roots.filter(folder=>folder.section==="other").map(folder=>renderFolder(folder))}
    {subjects.map(subject=><details key={subject} className={styles.folderBranch}><summary>{sectionLabelForId(subject)}</summary><div>{roots.filter(folder=>folder.section===subject).map(folder=>renderFolder(folder))}</div></details>)}
    {!folders.length && <p>No folders yet.</p>}
  </div>;
  const renderList = (notes: Entry[], empty: string) => notes.length ? <div className={styles.noteList}>
    {notes.map((note) => { const excerpt = notePreview(note); return <div className={styles.selectableRow} key={note.id}>{selectMode && <input type="checkbox" aria-label={`Select ${note.title}`} checked={selectedIds.has(note.id)} onChange={event=>setSelectedIds(previous=>{const next=new Set(previous);if(event.target.checked)next.add(note.id);else next.delete(note.id);return next;})}/>}<button className={styles.noteRow} key={note.id} onClick={() => void open(note)}>
      <span className={styles.noteRowIcon}><Icon name={note.pinned ? "pinned" : "notes"} /></span>
      <span className={styles.noteRowBody}><strong>{note.title}</strong>{excerpt && <span>{excerpt}</span>}{note.parent_id && <small>{folderPath(note, folders)}</small>}</span>
      <span className={styles.noteDate}>{note.updated_at ? new Date(note.updated_at).toLocaleDateString("en-MY", { day: "numeric", month: "short" }) : ""}</span>
    </button></div>; })}
  </div> : <div className={styles.empty}><Icon name={query ? "search" : "notes"} /><h3>{empty}</h3></div>;

  return <div className={styles.notebook} data-theme={dark ? "dark" : "light"}>
    <style>{NOTE_FIND_STYLES}</style>
    <aside className={styles.sidebar} aria-label="Notes navigation">
      <Link href="/" prefetch={false} className={styles.brand} onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        void book.select(null).then((ok) => { if (ok) window.location.href = "/"; });
      }}><span>syakir</span></Link>
      <nav className={styles.navigation}>{(Object.keys(names) as Array<"notes" | "pinned">).map((item) => <button key={item} className={`${styles.navItem} ${view === item ? styles.navActive : ""}`} onClick={() => void navigate(item)} aria-current={view === item ? "page" : undefined}><Icon name={item} /><span>{names[item]}</span>{item === "pinned" && pinned.length > 0 && <span className={styles.count}>{pinned.length}</span>}</button>)}</nav>
      <div className={styles.chapterSidebar}>{chapters}</div>
      <div className={styles.sidebarBottom}><button onClick={toggleTheme}>{dark ? "Light appearance" : "Dark appearance"}</button><button onClick={() => setTrashOpen(true)}>Trash</button></div>
    </aside>

    <main className={styles.main}>
      <header className={styles.topbar}>
        <span className={styles.breadcrumb}>Notes <span>/</span> {chapter?.title ?? names[view]}</span>
        <div className={styles.search}><Icon name="search" /><input ref={search} type="search" aria-label={active ? "Find in this note" : `Search ${chapter?.title ?? names[view]}`} placeholder={active ? "Find in this note…" : view === "pinned" ? "Search pinned notes…" : chapter ? `Search ${chapter.title}…` : "Search notes…"} value={active ? noteQuery : query} onKeyDown={event => {
          if (!active) return;
          if (event.key === "Enter") { event.preventDefault(); find.move(event.shiftKey ? -1 : 1); }
          if (event.key === "Escape") { event.preventDefault(); setNoteQuery(""); }
        }} onChange={(event) => {
          const value = event.target.value;
          if (active) { setNoteQuery(value); if (value.trim()) setPreview(true); return; }
          setQuery(value); setLimit(100);
          void visit({ ...route, query: value, noteId: null }, true);
        }} />{active && noteQuery.trim() ? <div className={styles.findControls}>
          <span role="status" aria-live="polite">{find.total ? `${find.current}/${find.total}` : "No matches"}</span>
          <button aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!find.total} onClick={()=>find.move(-1)}>↑</button>
          <button aria-label="Next match" title="Next match (Enter)" disabled={!find.total} onClick={()=>find.move(1)}>↓</button>
          <button aria-label="Clear find" title="Clear find (Escape)" onClick={()=>{setNoteQuery("");search.current?.focus();}}>×</button>
        </div> : <kbd>⌘ K</kbd>}</div>
        <button className={styles.randomButton} onClick={() => void random()} disabled={book.loading || !!book.loadError}><Icon name="random" /><span>{view === "pinned" ? "Random pinned" : "Random note"}</span></button>
        <button className={styles.primary} onClick={() => void newNote()} disabled={book.loading || !!book.loadError || !routeReady}><Icon name="plus" /><span>New note</span></button>
        <button className={styles.menuToggle} aria-label="Workspace options" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>•••</button>
      </header>
      {menuOpen && <div className={styles.workspaceMenu}>
        <button onClick={toggleTheme}>{dark ? "Light appearance" : "Dark appearance"}</button>
        <button onClick={() => { setTrashOpen(true); setMenuOpen(false); }}>Trash</button>
        <button onClick={() => void exportBackup()}>Export backup</button>
        <button onClick={async()=>{if(await book.select(null))window.location.href=`/login?mode=password&next=${encodeURIComponent(noteRouteUrl(route))}`;}}>Set password</button>
        <button onClick={() => void signOut()}>Sign out</button>
      </div>}
      <div ref={contentPanel} className={styles.content} onScroll={() => {
        if (scrollFrame.current === null) scrollFrame.current = requestAnimationFrame(() => { scrollFrame.current = null; navigation.current?.rememberScroll(); });
      }}><div className={styles.pageContent}>
        {book.storageWarning && <p className={styles.notice} role="status">{book.storageWarning}</p>}
        {book.error && <div role="alert" className={styles.error}>{book.error}<button onClick={() => void book.save()}>Retry save</button>{active && <button onClick={exportNote}>Export draft</button>}</div>}
        {message && <p className={styles.notice} role="status">{message}</p>}
        {book.loading ? <div className={styles.empty}><p>Loading notes…</p></div> : book.loadError ? <div className={styles.error} role="alert"><p>{book.loadError}</p><button onClick={() => void book.load()}>Retry</button><Link href="/login?next=%2Fnotes" prefetch={false}>Sign in</Link></div> : active ? <section className={styles.editorPanel} aria-label="Note editor">
          <div className={styles.editorToolbar}>
            <button className={styles.back} onClick={() => navigation.current?.back()}><Icon name="back" /> Back</button>
            <span className={styles.saveStatus} role="status">{book.state === "saved" ? "Saved" : book.state === "saving" ? "Saving…" : book.state === "failed" ? "Not saved" : "Unsaved changes"}</span>
            <button aria-pressed={active.pinned} onClick={() => book.edit({ pinned: !active.pinned })}><Icon name="pinned" />{active.pinned ? "Pinned" : "Pin"}</button>
            <button className={styles.saveButton} onClick={() => void book.save()} disabled={book.state === "saved" || book.state === "saving"}>{book.state === "saving" ? "Saving…" : "Save"}</button>
            <button onClick={()=>void organise({action:"move",ids:[active.id],parentId:active.parent_id})}>Move to folder</button>
            <button aria-label="Note options" aria-expanded={noteMenuOpen} onClick={() => setNoteMenuOpen(!noteMenuOpen)}>•••</button>
          </div>
          {noteMenuOpen && <div className={styles.noteActions}><button onClick={exportNote}>Export note</button><button onClick={async () => { if (await book.trash()) { draftNotes.current.delete(active.id); void visit({ ...route, noteId: null }); } setNoteMenuOpen(false); }}>Move to trash</button></div>}
          <div className={styles.editorHeading}>
            {active.parent_id && <p className={styles.folderBreadcrumb}>{folderPath(active, folders)}</p>}
            <input aria-label="Note title" className={styles.titleInput} value={active.title === "Untitled note" ? "" : active.title} placeholder="Untitled note" onChange={(event) => book.edit({ title: event.target.value || "Untitled note", label: event.target.value || "Untitled note" })} />
          </div>
          <div className={styles.editorTabs}>
            <div><button aria-pressed={!preview} onClick={() => { setNoteQuery(""); setPreview(false); }}>Write</button><button aria-pressed={preview} onClick={() => setPreview(true)}>Read</button></div>
            {!preview && <button ref={linkButton} aria-expanded={linkOpen} onMouseDown={(event) => event.preventDefault()} onClick={showLinks}><Icon name="link" /> Insert note link</button>}
            {active.pinned && <button onClick={() => void random(true)}><Icon name="random" /> Random pinned</button>}
          </div>
          {!preview && <div className={styles.writingTools} role="group" aria-label="Writing tools">
            <button onMouseDown={event=>event.preventDefault()} onClick={()=>format("bullet")} title="Turn the current line or selected lines into a bullet list">• Bullets</button>
            <button onMouseDown={event=>event.preventDefault()} onClick={()=>format("numbered")} title="Turn the current line or selected lines into a numbered list">1. Numbered</button>
            <button onMouseDown={event=>event.preventDefault()} onClick={()=>format("code")} title="Insert a code block or format selected code">Code block</button>
            {html && <button onMouseDown={event=>event.preventDefault()} onClick={()=>format("remove-highlight")} title="Select highlighted text, or place the cursor inside it, to remove its highlight">Remove highlight</button>}
            <details className={styles.writingHelp}><summary>Formatting guide</summary><div>
              <p>Lists: start a line with <code>- </code> or <code>1. </code>. Enter continues the list; Enter on an empty item ends it.</p>
              <p>{html ? "Code: use Code block, or type three backticks followed by Space. Use the Code block button again to return to normal text." : "Code: use Code block, or put three backticks on a line before and after your code. Add a language after the opening backticks for syntax colours."}</p>
              {!html && <pre>{"```sql\nSELECT * FROM customers;\n```"}</pre>}
              {html && <p>Highlight: select the text or click inside its colour, then choose Remove highlight.</p>}
            </div></details>
          </div>}
          {linkOpen && <div className={styles.linkPicker} role="dialog" aria-label="Insert note link" onKeyDown={(event) => {
            if (event.key === "Escape") { setLinkOpen(false); linkButton.current?.focus(); }
          }}>
            <div className={styles.linkSearch}><input autoFocus type="search" aria-label="Find a note to link" placeholder="Search by title or content…" value={linkQuery} onChange={(event) => setLinkQuery(event.target.value)} /><button onClick={() => { setLinkOpen(false); linkButton.current?.focus(); }}>Cancel</button></div>
            {linkResults.length ? linkResults.map((note) => <button key={note.id} onClick={() => insertLink(note)}>{note.title}</button>) : <p>No matching notes.</p>}
          </div>}
          {preview ? <article ref={reader} className={styles.prose} onClick={followNoteLink}>
            {active.content ? <NoteReader source={active.content} html={html} /> : <p>No content yet.</p>}
          </article> : html ? <div className={`${styles.prose} ${styles.legacyEditor}`}><LegacyEditor key={active.id} source={active.content} editorRef={legacyEditor} onChange={(content) => book.edit({ content })} /></div> : <textarea ref={editor} className={styles.editor} aria-label="Markdown note content" placeholder="Start writing…" value={active.content} onKeyDown={event=>{
            if(event.key!=="Enter" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing)return;
            const change=continueMarkdownList(active.content,event.currentTarget.selectionStart,event.currentTarget.selectionEnd);
            if(change){event.preventDefault();applyTextEdit(change);}
          }} onChange={(event) => {
            const content = event.target.value;
            book.edit({ content, tags: active.tags.includes(`${META}markdown`) ? active.tags : [...active.tags, `${META}markdown`] });
            const cursor = event.target.selectionStart;
            if (content.slice(cursor - 2, cursor) === "[[") {
              selection.current = { start: cursor - 2, end: cursor }; setLinkQuery(""); setLinkOpen(true);
            }
          }} />}
        </section> : <>
          <details className={styles.mobileFolders}><summary>Folders</summary>{chapters}</details>
          <div className={styles.pageHeading}><h1>{query ? `Search${chapter ? ` in ${chapter.title}` : " results"}` : chapter?.title ?? names[view]}</h1><div className={styles.chapterActions}>
            <button onClick={()=>{setSelectMode(!selectMode);setSelectedIds(new Set());}}>{selectMode?"Done selecting":"Select notes"}</button>
            {view === "pinned" && <button onClick={()=>void random(true)} disabled={!pinned.length}>Random pinned</button>}
            {chapter && <button aria-label="Folder options" aria-expanded={folderMenu} onClick={()=>setFolderMenu(!folderMenu)}>•••</button>}
          </div></div>
          {chapter && folderMenu && <div className={styles.chapterActions}>
            <button onClick={()=>void organise({action:"create",ids:[],parentId:chapter.id})}>New folder inside {chapter.title}</button>
            <button onClick={()=>void organise({action:"rename",ids:[chapter.id],title:chapter.title,parentId:chapter.parent_id})}>Rename folder</button>
            <button onClick={()=>void organise({action:"move",ids:[chapter.id],parentId:chapter.parent_id})}>Move folder</button>
            <button onClick={()=>void organise({action:"remove",ids:[chapter.id],parentId:chapter.parent_id})}>Remove folder</button>
          </div>}
          {selectedIds.size>0 && <div className={styles.bulkActions}><strong>{selectedIds.size} selected</strong><button onClick={()=>void organise({action:"move",ids:[...selectedIds],parentId:folderId || null})}>Move to folder</button><button onClick={()=>setSelectedIds(new Set())}>Clear selection</button></div>}
          {selectMode && visible.length>0 && <label className={styles.selectAll}><input type="checkbox" checked={visible.slice(0,limit).every(note=>selectedIds.has(note.id))} onChange={event=>setSelectedIds(event.target.checked?new Set(visible.slice(0,Math.min(limit,200)).map(note=>note.id)):new Set())}/>Select visible notes (up to 200)</label>}
          {renderList(visible.slice(0, limit), query ? "No matching notes" : view === "pinned" ? "No pinned notes" : "No notes in this folder")}
          {visible.length > limit && <button className={styles.loadMore} onClick={() => setLimit(limit + 100)}>Show more notes ({visible.length - limit} remaining)</button>}
        </>}
      </div></div>
    </main>
    {chapterOperation && <ChapterDialog operation={chapterOperation} folders={folders} notes={book.notes} beforeSave={()=>active ? book.select(null) : Promise.resolve(true)} onClose={()=>setChapterOperation(null)} onDone={async id=>{await book.load();setSelectedIds(new Set());await visit({...route,folderId:id ?? "",query:"",noteId:null});setMessage("Folder saved.");}}/>}
    {trashOpen && <TrashDrawer open isDark={dark} onClose={() => setTrashOpen(false)} onRestored={() => { void book.load(); setMessage("Note restored."); }} onHardDeleted={() => {}} />}
  </div>;
}
