import { type NextRequest } from "next/server";

import { callFrappe } from "@/lib/api/frappe";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";

/**
 * Text-to-speech for the AI assistant ("neural" voice quality).
 *
 * Why this exists: the browser's `speechSynthesis` only speaks a language if
 * the OS/browser has a voice for it installed. Windows Chrome ships NO Bangla
 * voice, so a Bangla answer would otherwise be read aloud by the default
 * English voice (or not at all) — the reported "asks in Bangla, answers in
 * English by voice" bug. This route proxies Google's public translate_tts
 * audio so the answer can be spoken in Bangla on any machine, with no API key.
 *
 * Security & privacy (this is the ONLY place assistant text leaves the app):
 *   - Signed-in only: the request must carry the normal portal session cookie
 *     (`shikkha_os_sid`) AND that session is verified against the ERP, exactly
 *     like `/api/assistant/chat`. Guests get 401 — this is NOT an open proxy.
 *   - POST is the preferred method: the answer text travels in the JSON body,
 *     never in a URL (no query strings in access logs, history or referrers).
 *     GET is kept only for older cached clients; it enforces the same auth.
 *   - Text is stripped of control characters and capped (200 chars — the
 *     upstream query cap). Language is whitelisted to bn/en.
 *   - Responses are `private, no-store`: nothing about a spoken answer is
 *     cached by browsers or shared proxies.
 *   - Rate-limited per session (bursts of sentence chunks are fine, scraping is
 *     not). Session checks are cached in-process for 60s so a streamed answer
 *     doesn't hit the ERP once per sentence.
 *   - The answer text is never logged and never stored.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_TEXT = 200; // Google translate_tts query cap
const LANG_MAP: Record<string, string> = {
  bn: "bn",
  "bn-bd": "bn",
  "bn-in": "bn",
  en: "en",
  "en-us": "en",
  "en-gb": "en",
};

/* ---------------------------- auth + limits ---------------------------- */

const SESSION_TTL_MS = 60_000;
const MEMO_MAX = 500;
/** sid → epoch ms until which a verified session is trusted. */
const sessionCache = new Map<string, number>();

async function hasLiveSession(sid: string): Promise<boolean> {
  const now = Date.now();
  const cached = sessionCache.get(sid);
  if (cached && cached > now) return true;

  const session = await callFrappe<{ user?: unknown }>("shikkha_os.api.v1.dashboard.overview", {
    sid,
    timeoutMs: 8_000,
  });
  if (!session.ok) return false;

  if (sessionCache.size >= MEMO_MAX) sessionCache.clear();
  sessionCache.set(sid, now + SESSION_TTL_MS);
  return true;
}

const RATE_MAX = 90; // chunks per minute per session (a normal answer uses ~5–20)
const RATE_WINDOW_MS = 60_000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function allowRate(sid: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(sid);
  if (!bucket || now >= bucket.resetAt) {
    if (rateBuckets.size >= MEMO_MAX) rateBuckets.clear();
    rateBuckets.set(sid, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_MAX) return false;
  bucket.count += 1;
  return true;
}

function cleanIncomingText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const AUDIO_HEADERS = {
  "Content-Type": "audio/mpeg",
  // Spoken answers are private user content — never cache them anywhere.
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

async function authorize(request: Request): Promise<Response | null> {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) {
    return new Response("Not signed in", { status: 401 });
  }
  if (!(await hasLiveSession(sid))) {
    return new Response("Not signed in", { status: 401 });
  }
  if (!allowRate(sid)) {
    return new Response("Too many requests", { status: 429 });
  }
  return null;
}

async function synthesize(text: string, tl: string): Promise<Response> {
  const upstream =
    "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob" +
    "&ttsspeed=1&tl=" +
    encodeURIComponent(tl) +
    "&q=" +
    encodeURIComponent(text);

  try {
    const res = await fetch(upstream, {
      cache: "no-store",
      headers: {
        // A desktop UA is required; Google rejects default fetch agents.
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
          "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Referer: "https://translate.google.com/",
        Accept: "audio/mpeg,*/*",
      },
    });

    if (!res.ok) {
      return new Response("TTS upstream failed", { status: 502 });
    }

    const audio = await res.arrayBuffer();
    if (!audio.byteLength) {
      return new Response("TTS upstream empty", { status: 502 });
    }

    return new Response(audio, { status: 200, headers: AUDIO_HEADERS });
  } catch {
    return new Response("TTS upstream error", { status: 502 });
  }
}

function validate(text: string, rawLang: string): { tl: string } | Response {
  if (!text) return new Response("Missing text", { status: 400 });
  if (text.length > MAX_TEXT) return new Response("Text too long", { status: 413 });
  const tl = LANG_MAP[rawLang.toLowerCase()] || "bn";
  return { tl };
}

/** Preferred path: answer text in the JSON body, never in a URL. */
export async function POST(request: NextRequest) {
  const denied = await authorize(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as { text?: unknown; lang?: unknown } | null;
  const text = cleanIncomingText(typeof body?.text === "string" ? body.text : "");
  const rawLang = typeof body?.lang === "string" ? body.lang : "bn";

  const checked = validate(text, rawLang);
  if (checked instanceof Response) return checked;
  return synthesize(text, checked.tl);
}

/**
 * Legacy compatibility for already-cached clients. Same auth + limits + text
 * cap; kept because the previous build spoke through `new Audio(url)`.
 */
export async function GET(request: NextRequest) {
  const denied = await authorize(request);
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const text = cleanIncomingText(searchParams.get("text") || "");
  const rawLang = searchParams.get("lang") || "bn";

  const checked = validate(text, rawLang);
  if (checked instanceof Response) return checked;
  return synthesize(text, checked.tl);
}
