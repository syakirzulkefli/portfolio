import { fingerprint, freshEntry, type Entry } from "./model";
type StoragePort = Pick<Storage,"getItem"|"setItem"|"removeItem">;
type Backup = {note:Entry;savedAt:string};
const meaningful = (note:Entry) => !!note.content.trim() || (!!note.title.trim() && note.title !== "Untitled note") || note.pinned;
// Recover into ordinary notes without blocking unrelated browsing or overwriting cloud records.
export function deviceNotes(storage:StoragePort,key:string,cloud:Entry[]):Entry[] {
  const backupKey=`${key}:recovered`;
  const backups:Backup[]=JSON.parse(storage.getItem(backupKey) || "[]");
  const raw=storage.getItem(key);
  if(raw){
    const candidate=JSON.parse(raw) as Backup;
    const note=candidate.note;
    if(note?.kind === "note" && typeof note.content === "string" && Array.isArray(note.tags)){
      const saved=cloud.find(row=>row.id===note.id);
      if(meaningful(note) && (!saved || fingerprint(saved)!==fingerprint(note))){
        if(!backups.some(item=>item.savedAt===candidate.savedAt && item.note.content===note.content)){
          const title=`Recovered: ${note.title || "note"}`;
          backups.push({savedAt:candidate.savedAt,note:{...note,id:freshEntry().id,title,label:title,deleted_at:null}});
        }
        // The old key is removed only after its replacement has been written successfully.
        storage.setItem(backupKey,JSON.stringify(backups));
      }
      storage.removeItem(key);
    }
  }
  return backups.map(item=>item.note).filter(note=>!cloud.some(saved=>saved.id===note.id));
}
export function clearDeviceNote(storage:StoragePort,key:string,id:string){
  const backupKey=`${key}:recovered`;
  const backups:Backup[]=JSON.parse(storage.getItem(backupKey) || "[]");
  storage.setItem(backupKey,JSON.stringify(backups.filter(item=>item.note.id!==id)));
}
