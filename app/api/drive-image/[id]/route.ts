import { NextResponse } from "next/server";

export const runtime = "edge";

const isValidDriveId = (id: string) => /^[A-Za-z0-9_-]{10,200}$/.test(id);
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const maxBytes = 10 * 1024 * 1024;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isValidDriveId(id)) {
    return new NextResponse("Invalid image id", { status: 400 });
  }

  const upstreamUrl = `https://drive.google.com/uc?export=download&id=${id}`;
  try {
    const upstream = await fetch(upstreamUrl, { redirect: "follow", signal: AbortSignal.timeout(10000) });
    if (!upstream.ok || !upstream.body) return new NextResponse("Failed to fetch image", { status: 502 });
    const contentType = upstream.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    if (!imageTypes.has(contentType)) { await upstream.body.cancel(); return new NextResponse("Unsupported image type", { status: 415 }); }
    if (Number(upstream.headers.get("content-length")) > maxBytes) { await upstream.body.cancel(); return new NextResponse("Image too large", { status: 413 }); }
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); return new NextResponse("Image too large", { status: 413 }); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return new NextResponse(bytes, { headers: {
      "Content-Type": contentType, "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800",
    } });
  } catch { return new NextResponse("Failed to fetch image", { status: 502 }); }
}
