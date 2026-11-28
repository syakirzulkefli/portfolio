"use client";
import { useEffect, useRef, useState } from "react";
import { type Entry, folderPath, isInFolder } from "./model";
import styles from "./notebook.module.css";

export type ChapterAction = { action:"create" | "rename" | "move" | "remove"; ids:string[]; title?:string; parentId:string | null };
export default function ChapterDialog({ operation, folders, notes, beforeSave, onDone, onClose }: {
  operation:ChapterAction; folders:Entry[]; notes:Entry[]; beforeSave:()=>Promise<boolean>;
  onDone:(chapterId:string | null)=>Promise<void>; onClose:()=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title,setTitle] = useState(operation.title ?? "");
  const [parentId,setParentId] = useState(operation.parentId ?? "");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  useEffect(()=>{dialog.current?.showModal();},[]);
  const target = folders.find(folder=>folder.id === operation.ids[0]);
  const choices = folders.filter(folder=>!operation.ids.some(id=>folder.id===id || isInFolder(folder,id,folders)))
    .map(folder=>({id:folder.id,title:[folderPath(folder,folders),folder.title].filter(Boolean).join(" / ")})).sort((a,b)=>a.title.localeCompare(b.title));
  const labels = {create:"New folder",rename:"Rename folder",move:operation.ids.length>1?`Move ${operation.ids.length} notes`:"Move to folder",remove:"Remove folder"};
  return <dialog ref={dialog} className={styles.chapterDialog} onCancel={event=>{event.preventDefault();if(!busy)onClose();}} aria-labelledby="chapter-dialog-title">
    <form onSubmit={async event=>{
      event.preventDefault();setBusy(true);setError("");
      try {
        if(!await beforeSave())throw new Error("Your note could not be saved. Retry saving before changing folders.");
        const response = operation.action === "remove"
          ? await fetch(`/api/notes/admin/notes/${operation.ids[0]}`,{method:"DELETE"})
          : await fetch("/api/notes/chapters",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:operation.action,ids:operation.ids,title,parentId:parentId || null})});
        const data = await response.json();
        if(!response.ok || !data.ok)throw new Error(data.error || "Could not save changes. Please retry.");
        const destination = operation.action === "create" ? data.records?.[0]?.id : operation.action === "remove" ? target?.parent_id ?? null : operation.action === "rename" ? target?.id ?? null : parentId || null;
        await onDone(destination);onClose();
      } catch(cause){setError((cause as Error).message);}finally{setBusy(false);}
    }}>
      <h2 id="chapter-dialog-title">{labels[operation.action]}</h2>
      {operation.action === "remove" ? <p>Remove “{target?.title}”? Its notes and subfolders will stay available in {target?.parent_id ? "the parent folder" : "All notes"}. The removed folder can be restored from Trash.</p> : <>
        {(operation.action === "create" || operation.action === "rename") && <label>Folder name<input autoFocus required maxLength={160} value={title} onChange={event=>setTitle(event.target.value)} placeholder="e.g. Java" disabled={busy}/></label>}
        {operation.action !== "rename" && <label>{operation.action === "create" ? "Inside folder" : "Destination"}<select autoFocus={operation.action === "move"} value={parentId} onChange={event=>setParentId(event.target.value)} disabled={busy}><option value="">{operation.action === "create" ? "Top level" : "No folder (All notes)"}</option>{choices.map(folder=><option key={folder.id} value={folder.id}>{folder.title}</option>)}</select></label>}
        {operation.action === "move" && <p>{operation.ids.filter(id=>notes.some(note=>note.id===id)).length || "Selected"} item(s). Contents, links and pins stay unchanged.</p>}
      </>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <footer><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className={styles.primary} type="submit" disabled={busy || (operation.action !== "move" && operation.action !== "remove" && !title.trim())}>{busy?"Saving…":operation.action==="remove"?"Remove folder":operation.action==="move"?"Move":"Save folder"}</button></footer>
    </form>
  </dialog>;
}
