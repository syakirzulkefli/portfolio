import { NextResponse } from "next/server";
import { getAdminSession, supabaseAdminRestRequest } from "../../../notes/admin/supabase.server";
import { fetchNoteIndex, validateParentSelection } from "../admin/notes/tree-shared";
import { isValidNoteId, type AdminNoteRecord } from "../admin/notes/note-shared";

export const runtime = "edge";
export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session.ok) return NextResponse.json({ok:false,error:session.reason},{status:session.reason === "unauthenticated" ? 401 : session.reason === "forbidden" ? 403 : 500});
  let body: { action?: string; ids?: string[]; title?: string; parentId?: string | null };
  try { body = await request.json(); } catch { return NextResponse.json({ok:false,error:"invalid_json"},{status:400}); }
  if (!body || !["create","rename","move"].includes(body.action ?? "")) return NextResponse.json({ok:false,error:"invalid_action"},{status:400});
  const result = await fetchNoteIndex(session);
  if (!result.ok) return NextResponse.json({ok:false,error:"Could not load chapters."},{status:result.status});
  const rows = result.data;
  const parentId = typeof body.parentId === "string" && body.parentId ? body.parentId : null;
  if (body.parentId != null && typeof body.parentId !== "string") return NextResponse.json({ok:false,error:"Invalid destination."},{status:400});
  const parent = rows.find(row => row.id === parentId);
  if (parentId && (!parent || parent.kind !== "folder" || parent.deleted_at)) return NextResponse.json({ok:false,error:"Destination chapter is unavailable."},{status:400});
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if ((body.action === "create" || body.action === "rename") && (!title || title.length > 160)) return NextResponse.json({ok:false,error:"Enter a chapter name (up to 160 characters)."},{status:400});
  let method: "POST" | "PATCH" = "PATCH";
  let query: URLSearchParams | undefined;
  let payload: Record<string, unknown>;
  if (body.action === "create") {
    method = "POST";
    payload = { id:`chapter-${crypto.randomUUID()}`,kind:"folder",title,label:title,parent_id:parentId,domain:parent?.domain ?? "motivation",section:parent?.section ?? "other",level:"intro",content:"",summary:"",tags:[],pinned:false,sort_order:0,is_published:false };
  } else {
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids)] : [];
    if (!ids.length || ids.length > 200 || !ids.every(id => typeof id === "string" && isValidNoteId(id))) return NextResponse.json({ok:false,error:"Select between 1 and 200 items."},{status:400});
    const targets = ids.map(id => rows.find(row => row.id === id && !row.deleted_at));
    if (targets.some(row => !row)) return NextResponse.json({ok:false,error:"An item was removed. Refresh and try again."},{status:409});
    if (body.action === "rename") {
      if (ids.length !== 1 || targets[0]?.kind !== "folder") return NextResponse.json({ok:false,error:"Select one chapter."},{status:400});
      payload = {title,label:title};
    } else {
      for (const row of targets) {
        if (!row) continue;
        if (validateParentSelection({ rows,parentId,domain:row.domain,section:row.section,selfId:row.id })) return NextResponse.json({ok:false,error:"A chapter cannot be moved inside itself or its subchapters."},{status:400});
      }
      payload = {parent_id:parentId};
    }
    query = new URLSearchParams({id:`in.(${ids.map(id=>`"${id}"`).join(",")})`,deleted_at:"is.null"});
  }
  const saved = await supabaseAdminRestRequest<AdminNoteRecord[]>(session,"notes",{method,query,body:payload});
  if (!saved.ok) return NextResponse.json({ok:false,error:"Could not save chapter changes. Please retry."},{status:saved.status});
  return NextResponse.json({ok:true,records:saved.data});
}
