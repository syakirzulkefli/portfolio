"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type Entry, fingerprint, freshEntry, titleFromContent, isHtmlNote } from "./model";

import { deviceNotes, clearDeviceNote } from "./device-notes";

type Recovery = { note: Entry; savedAt: string };
export type SaveState = "saved" | "editing" | "saving" | "failed";
const API = "/api/notes/admin/notes";

async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { "Content-Type": "application/json", ...init?.headers } });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    if (response.status === 401 || response.status === 403) throw new Error("Your session expired. Your draft is kept on this device; sign in again to sync.");
    if (response.status === 409) throw new Error("This note changed in another session. Export your draft before refreshing to compare versions.");
    throw new Error("Could not sync. Your draft is kept here; retry when your connection returns.");
  }
  return data;
}

export function useNotebook(userId: string, initialNoteId: string | null) {
  const initialSelection = useRef({ id: initialNoteId, applied: false });
  const [notes, setNotes] = useState<Entry[]>([]);
  const [folders, setFolders] = useState<Entry[]>([]);
  const [active, setActive] = useState<Entry | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [state, setState] = useState<SaveState>("saved");
  const [storageWarning, setStorageWarning] = useState("");
  const current = useRef<Entry | null>(null);
  const persisted = useRef(new Map<string, string>());
  const known = useRef(new Map<string, Entry>());
  const pending = useRef<Promise<boolean> | null>(null);
  const key = `notebook:${userId}:draft`;
  const historyKey = `notebook:${userId}:history`;

  const updateCurrent = (note: Entry | null) => { current.current = note; setActive(note); };
  const stash = useCallback((note: Entry) => {
    try {
      localStorage.setItem(key, JSON.stringify({ note, savedAt: new Date().toISOString() }));
      return true;
    } catch { setStorageWarning("Device recovery is unavailable. Keep this page open until your note syncs, or export a copy."); return false; }
  }, [key]);

  const load = useCallback(async () => {
    setLoading(true); setLoadError("");
    try {
      const data = await request(API);
      const records = (data.notes as Entry[]).filter((note) => !note.deleted_at);
      const rows = records.filter((note) => note.kind === "note");
      setFolders(records.filter((note) => note.kind === "folder"));
      known.current = new Map(rows.map((note) => [note.id, note]));
      persisted.current = new Map(rows.map((note) => [note.id, fingerprint(note)]));
      setNotes(rows);
      if (!initialSelection.current.applied) {
        initialSelection.current.applied = true;
        const selected = rows.find((note) => note.id === initialSelection.current.id);
        if (selected && !current.current) updateCurrent(selected);
      }
      try {
        const recovered = deviceNotes(localStorage,key,rows);
        setNotes([...rows,...recovered]);
      } catch { setStorageWarning("A device backup could not be read. Saved notes are still available."); }
    } catch (cause) { setLoadError((cause as Error).message); }
    finally { setLoading(false); }
  }, [key]);

  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async (): Promise<boolean> => {
    if (pending.current) { const ok = await pending.current; if (!ok) return false; }
    const note = current.current;
    if (!note || persisted.current.get(note.id) === fingerprint(note)) return true;
    if (!known.current.has(note.id) && !note.content.trim() && note.title === "Untitled note" && !note.pinned) { setState("saved"); return true; }
    const snapshot = { ...note };
    const signature = fingerprint(snapshot);
    stash(snapshot);
    setState("saving"); setError("");
    const operation = (async () => {
      try {
        let existing = known.current.get(snapshot.id);
        // A previous POST may have reached Supabase even if its response was lost.
        if (!existing) {
          const response = await fetch(`${API}/${snapshot.id}`, { cache: "no-store" });
          if (response.ok) {
            const data = await response.json();
            existing = data.note as Entry;
            if (fingerprint(existing) !== signature) throw new Error("A saved version of this draft already exists. Export this draft before refreshing to compare versions.");
          } else if (response.status !== 404) throw new Error("Could not check this draft. Retry when your connection returns.");
        }
        const data = existing && fingerprint(existing) === signature ? { note: existing } : await request(existing ? `${API}/${snapshot.id}` : API, {
          method: existing ? "PATCH" : "POST",
          body: JSON.stringify({ ...snapshot, expected_updated_at: existing?.updated_at }),
        });
        const saved = data.note as Entry;
        if (!saved?.id) throw new Error("Save could not be confirmed. Please retry.");
        known.current.set(saved.id, saved);
        persisted.current.set(saved.id, fingerprint(saved));
        setNotes((previous) => [saved, ...previous.filter((item) => item.id !== saved.id)]);
        try {
          const history = JSON.parse(localStorage.getItem(historyKey) || "[]") as Recovery[];
          const previous = existing;
          if (previous && previous.content !== snapshot.content) {
            localStorage.setItem(historyKey, JSON.stringify([{ note: previous, savedAt: new Date().toISOString() }, ...history].slice(0, 20)));
          }
        } catch { /* Cloud save remains valid if local history storage is full. */ }
        if (current.current?.id === snapshot.id) {
          if (fingerprint(current.current) === signature) {
            updateCurrent(saved); setState("saved");
            try { localStorage.removeItem(key); clearDeviceNote(localStorage,key,saved.id); } catch { /* Recovery remains available. */ }
          } else {
            const latest = { ...current.current, updated_at: saved.updated_at };
            updateCurrent(latest); stash(latest); setState("editing");
          }
        }
        return true;
      } catch (cause) { setError((cause as Error).message); setState("failed"); return false; }
    })();
    pending.current = operation;
    try { return await operation; } finally { if (pending.current === operation) pending.current = null; }
  }, [historyKey, key, stash]);

  const edit = useCallback((patch: Partial<Entry>) => {
    const note = current.current;
    if (!note) return;
    const next = { ...note, ...patch };
    if (patch.content !== undefined && !isHtmlNote(note) && (note.title === "Untitled note" || note.title === titleFromContent(note.content))) {
      next.title = titleFromContent(patch.content); next.label = next.title;
    }
    updateCurrent(next); stash(next); setState("editing"); setError("");
  }, [stash]);

  useEffect(() => {
    if (state !== "editing") return;
    const timer = setTimeout(() => { void save(); }, 900);
    return () => clearTimeout(timer);
  }, [active, state, save]);

  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => {
      const note = current.current;
      if (note && fingerprint(note) !== persisted.current.get(note.id) && (note.content.trim() || note.title !== "Untitled note")) {
        stash(note); event.preventDefault(); event.returnValue = "";
      }
    };
    const online = () => { void save(); };
    const visibility = () => { if (document.visibilityState === "hidden") { if (current.current) stash(current.current); void save(); } };
    window.addEventListener("beforeunload", unload); window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("beforeunload", unload); window.removeEventListener("online", online); document.removeEventListener("visibilitychange", visibility); };
  }, [save, stash]);

  const select = async (note: Entry | null) => {
    if (!await save()) return false;
    // Flush edits made while the previous request was in flight before switching.
    if (!await save()) return false;
    updateCurrent(note ? known.current.get(note.id) ?? note : null); setState(note && !known.current.has(note.id) ? "editing" : "saved"); setError("");
    return true;
  };
  const create = async (parentId: string | null = null) => {
    if (!await select(null)) return false;
    const parent = folders.find(folder => folder.id === parentId);
    const draft = { ...freshEntry(), parent_id:parent?.id ?? null, ...(parent ? {domain:parent.domain,section:parent.section} : {}) };
    updateCurrent(draft); setState("saved"); return draft;
  };
  const trash = async () => {
    if (!await save() || !await save() || !current.current) return;
    const id = current.current.id;
    if (!known.current.has(id)) { updateCurrent(null); return true; }
    try {
      await request(`${API}/${id}`, { method: "DELETE" });
      setNotes((previous) => previous.filter((note) => note.id !== id));
      known.current.delete(id); persisted.current.delete(id); updateCurrent(null); return true;
    } catch (cause) { setError((cause as Error).message); }
  };
  return { notes, folders, active, loading, loadError, error, state, storageWarning, historyKey, load, edit, save, select, create, trash };
}
