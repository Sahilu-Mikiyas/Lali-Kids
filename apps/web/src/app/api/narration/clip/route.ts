import { open, stat } from "node:fs/promises";

import { connection } from "next/server";

import { clipFile } from "@/lib/narration/kokoro";

/*
  GET /api/narration/clip?s=<story>&p=<page>&e=<expires>&k=<signature>
  One page of a paid story's Kokoro narration (src/lib/narration/kokoro.ts). Only signed links
  work, and they are handed out with the same rules as recorded narration. Answers byte ranges,
  which Safari needs to play audio.
*/
export async function GET(request: Request) {
  await connection();
  const file = clipFile(new URL(request.url).searchParams);
  if (!file) return new Response("Not found", { status: 404 });
  const size = await stat(file).then((s) => s.size).catch(() => null);
  if (size === null) return new Response("Not found", { status: 404 });

  const headers: Record<string, string> = { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  let start = 0;
  let end = size - 1;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  const length = end - start + 1;
  const fh = await open(file, "r");
  const buf = Buffer.alloc(length);
  await fh.read(buf, 0, length, start).finally(() => fh.close());
  headers["Content-Length"] = String(length);
  if (range && (range[1] || range[2])) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  return new Response(new Uint8Array(buf), { status: range && (range[1] || range[2]) ? 206 : 200, headers });
}
