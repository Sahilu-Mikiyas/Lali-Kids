import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import path from "node:path";

import made from "./kokoro-paid.json";
import type { StoryNarration } from "./shared";

/*
  English narration of the paid library stories, made with Kokoro (video/narrate-kokoro.py).
  The files are not public: they live in apps/web/narration-private/en/<story>/<page>.mp3 and are
  served by /api/narration/clip only with a signed link, which narrationForFamily (and the app's
  API) hand out to families whose plan includes narration, the same rule as recorded narration.
  A recording made in Admin → narration replaces these page by page.
*/

type Made = Record<string, Record<string, { durationMs: number; wordTimes: number[] | null }>>;
const MADE = made as Made;
const LINK_SECONDS = 60 * 60;

function secret(): string | null {
  const base = process.env.PAGE_TOKEN_SECRET || process.env.SUPABASE_SECRET_KEY;
  return base ? createHash("sha256").update(`lali-kokoro-clip:${base}`).digest("base64url") : null;
}

const mac = (key: string, story: string, page: number, exp: number) => createHmac("sha256", key).update(`clip.${story}.${page}.${exp}`).digest("base64url");

/** Whether a story has Kokoro narration of its own (paid library stories). */
export const hasKokoro = (storyId: string) => Boolean(MADE[storyId]);

/** A story's Kokoro narration with links that work for an hour. Callers check access first. */
export function kokoroNarration(storyId: string, now = Date.now()): StoryNarration {
  const pages = MADE[storyId];
  const key = secret();
  if (!pages || !key) return {};
  const exp = Math.floor(now / 1000) + LINK_SECONDS;
  const out: StoryNarration = {};
  for (const [p, clip] of Object.entries(pages)) {
    const page = Number(p);
    const q = new URLSearchParams({ s: storyId, p: String(page), e: String(exp), k: mac(key, storyId, page, exp) });
    out[page] = { en: { url: `/api/narration/clip?${q}`, narrator: "", durationMs: clip.durationMs, wordTimes: clip.wordTimes ?? [] } };
  }
  return out;
}

/** The file a signed link points to, or null when the link is wrong or expired. */
export function clipFile(params: URLSearchParams, now = Date.now()): string | null {
  const key = secret();
  const story = params.get("s") ?? "";
  const page = Number(params.get("p"));
  const exp = Number(params.get("e"));
  const given = Buffer.from(params.get("k") ?? "");
  if (!key || !MADE[story]?.[String(page)] || !Number.isInteger(page) || !(exp * 1000 > now)) return null;
  const want = Buffer.from(mac(key, story, page, exp));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  return path.join(process.cwd(), "narration-private", "en", story, `${page}.mp3`);
}
