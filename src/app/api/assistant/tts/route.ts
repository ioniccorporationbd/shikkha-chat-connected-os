import { type NextRequest } from "next/server";

/**
 * Keyless Bangla (and English) text-to-speech fallback for the AI assistant.
 *
 * Why this exists: the browser's `speechSynthesis` only speaks a language if
 * the OS/browser has a voice for it installed. Windows Chrome ships NO Bangla
 * voice, so a Bangla answer would otherwise be read aloud by the default
 * English voice (or not at all) — the reported "asks in Bangla, answers in
 * English by voice" bug. This route proxies Google's public translate_tts
 * audio so the answer can be spoken in Bangla on any machine, with no API key.
 *
 * It is a FALLBACK only: the client uses the native voice when one exists and
 * calls this route only when it does not. Requests are constrained (fixed
 * upstream, text capped, language whitelisted) so it cannot be abused as an
 * open proxy.
 */

export const runtime = "nodejs";

const MAX_TEXT = 200; // Google translate_tts query cap
const LANG_MAP: Record<string, string> = {
  bn: "bn",
  "bn-bd": "bn",
  "bn-in": "bn",
  en: "en",
  "en-us": "en",
  "en-gb": "en",
};

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const text = (searchParams.get("text") || "").trim();
  const rawLang = (searchParams.get("lang") || "bn").toLowerCase();
  const tl = LANG_MAP[rawLang] || "bn";

  if (!text) {
    return new Response("Missing text", { status: 400 });
  }
  if (text.length > MAX_TEXT) {
    return new Response("Text too long", { status: 413 });
  }

  const upstream =
    "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob" +
    "&ttsspeed=1&tl=" +
    encodeURIComponent(tl) +
    "&q=" +
    encodeURIComponent(text);

  try {
    const res = await fetch(upstream, {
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

    return new Response(audio, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "public, max-age=86400, immutable",
      },
    });
  } catch {
    return new Response("TTS upstream error", { status: 502 });
  }
}
