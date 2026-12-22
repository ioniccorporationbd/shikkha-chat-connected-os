"use client";

/**
 * Voice support for the AI Assistant panels.
 *
 * - Voice INPUT  (speech-to-text): the Web Speech API's `SpeechRecognition`
 *   transcribes what the user says into text, which is then sent through the
 *   EXISTING `/api/assistant/chat` endpoint exactly like a typed question.
 * - Voice OUTPUT (text-to-speech): answers are read aloud by a single shared
 *   player — either the session-authenticated `/api/assistant/tts` route
 *   ("neural" voice, text never stored) or the browser's local
 *   `speechSynthesis` ("device" voice, zero network). Answers STREAM into that
 *   player sentence by sentence, and live voice can be interrupted mid-answer.
 *
 * No API keys, no new auth: the TTS request carries the normal session cookie
 * exactly like the chat route, so auth/session/login stay untouched.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

export type AnswerMode = "text" | "voice" | "both";

const ANSWER_MODE_KEY = "shikkha.assistant.answerMode";

export function loadAnswerMode(): AnswerMode {
  if (typeof window === "undefined") return "text";
  try {
    const raw = window.localStorage.getItem(ANSWER_MODE_KEY);
    if (raw === "voice" || raw === "both" || raw === "text") return raw;
  } catch {
    /* storage blocked — fall through */
  }
  return "text";
}

export function saveAnswerMode(mode: AnswerMode) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ANSWER_MODE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export function wantsSpokenAnswer(mode: AnswerMode): boolean {
  return mode === "voice" || mode === "both";
}

export function wantsTextAnswer(mode: AnswerMode): boolean {
  return mode === "text" || mode === "both";
}

export function speechLang(language: string): string {
  return language === "en" ? "en-US" : "bn-BD";
}

/* ------------------------------------------------------------------ */
/* Voice-INPUT language                                                */
/*                                                                     */
/* The Web Speech API locks `recognition.lang` to ONE value per        */
/* recognition session and cannot auto-detect which language is being   */
/* spoken — so to make "speak English → English text / speak Bangla →   */
/* Bangla text" work we resolve the recognizer language right before    */
/* each mic session from the conversation, and let the user override it.*/
/* ------------------------------------------------------------------ */

/** Recognizer language choice for the microphone (voice input). */
export type MicLang = "auto" | "en" | "bn";

const MIC_LANG_KEY = "shikkha.assistant.micLang";

export function loadMicLang(): MicLang {
  // Bangla is the default; only Bangla and English are offered in the UI.
  if (typeof window === "undefined") return "bn";
  try {
    const raw = window.localStorage.getItem(MIC_LANG_KEY);
    if (raw === "en" || raw === "bn") return raw;
  } catch {
    /* storage blocked — fall through */
  }
  return "bn";
}

export function saveMicLang(mode: MicLang) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MIC_LANG_KEY, mode);
  } catch {
    /* ignore */
  }
}

/**
 * Pick the recognition language for the NEXT mic session.
 *
 * - "en" / "bn" force the recognizer (deterministic override).
 * - "auto" follows the language the user is already working in: the text
 *   they've typed in the composer (if any), else the last thing they said,
 *   else the dashboard language. This makes dictation land in the same
 *   script the conversation is already using.
 */
export function resolveMicLang(
  mode: MicLang,
  opts: { draft?: string; lastMessage?: string; uiLanguage?: string } = {},
): string {
  if (mode === "en") return "en-US";
  if (mode === "bn") return "bn-BD";

  const uiLanguage = opts.uiLanguage ?? "bn";
  const draft = (opts.draft ?? "").trim();
  if (draft) return detectSpeechLang(draft, uiLanguage);

  const last = (opts.lastMessage ?? "").trim();
  if (last) return detectSpeechLang(last, uiLanguage);

  return speechLang(uiLanguage);
}

/**
 * Pick the speech language from the TEXT itself, not the UI language. This is
 * what makes a Bangla answer actually spoken in Bangla even when the dashboard
 * is set to English (and vice versa): if the text contains Bangla script we read
 * it with a Bangla voice; if it is Latin text we read it in English.
 */
export function detectSpeechLang(text: string, uiLanguage = "bn"): string {
  if (/[\u0980-\u09FF]/.test(text)) return "bn-BD";
  if (/[A-Za-z]/.test(text)) return "en-US";
  return speechLang(uiLanguage);
}

/* ------------------------------------------------------------------ */
/* SpeechRecognition (voice input)                                     */
/* ------------------------------------------------------------------ */

interface SpeechAlternative {
  transcript: string;
  confidence: number;
}
interface SpeechResult {
  readonly length: number;
  isFinal: boolean;
  [index: number]: SpeechAlternative;
}
interface SpeechResultEvent {
  resultIndex: number;
  results: { readonly length: number; [index: number]: SpeechResult };
}
interface SpeechErrorEvent {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechInputSupported(): boolean {
  return getRecognitionCtor() != null;
}

export function speechOutputSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { speechSynthesis?: unknown; Audio?: unknown };
  return typeof w.speechSynthesis !== "undefined" || typeof w.Audio === "function";
}

/**
 * Split text into small chunks for the network TTS endpoint (which caps the
 * query length). Breaks on sentence boundaries first, then words, never
 * mid-word, so each chunk stays natural.
 */
function chunkForTts(text: string, maxLen: number): string[] {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  const sentences = clean.match(/[^.!?।]+[.!?।]*\s*/g) ?? [clean];
  let current = "";
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };
  for (const sentenceRaw of sentences) {
    const sentence = sentenceRaw.trim();
    if (!sentence) continue;
    if (sentence.length > maxLen) {
      // Sentence too long — break on words.
      flush();
      let line = "";
      for (const word of sentence.split(" ")) {
        if ((line + " " + word).trim().length > maxLen && line) {
          chunks.push(line.trim());
          line = word;
        } else {
          line = (line + " " + word).trim();
        }
      }
      if (line.trim()) chunks.push(line.trim());
      continue;
    }
    if ((current + " " + sentence).trim().length > maxLen) flush();
    current = (current + " " + sentence).trim();
  }
  flush();
  return chunks;
}

export type SpeechInputState = {
  supported: boolean;
  listening: boolean;
  interim: string;
  error: string;
  start: () => void;
  stop: () => void;
  toggle: () => void;
};

/**
 * Continuous dictation: interim words stream into `interim`, and each finalized
 * utterance is handed to `onFinal`. In continuous mode the engine keeps listening
 * until `stop()` is called, so the user can speak a full sentence with pauses.
 */
export function useSpeechInput({
  language,
  resolveLang,
  onFinal,
  onError,
  autoStopAfterFinal = false,
}: {
  language: string;
  resolveLang?: () => string;
  onFinal: (text: string) => void;
  onError?: (message: string) => void;
  autoStopAfterFinal?: boolean;
}): SpeechInputState {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");
  // Speech support can only be detected in the browser. Compute it AFTER mount
  // (not during render) so the server HTML and the first client render agree —
  // otherwise hydration keeps the server's disabled branch and the mic stays
  // dead even in a real Chrome/Edge.
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    setSupported(getRecognitionCtor() != null);
  }, []);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onFinalRef = useRef(onFinal);
  const onErrorRef = useRef(onError);
  onFinalRef.current = onFinal;
  onErrorRef.current = onError;
  const langRef = useRef(language);
  langRef.current = language;
  const resolveLangRef = useRef(resolveLang);
  resolveLangRef.current = resolveLang;

  const stop = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        /* already stopped */
      }
    }
    setListening(false);
    setInterim("");
  }, []);

  const start = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setError("unsupported");
      onErrorRef.current?.("unsupported");
      return;
    }
    // Abort any in-flight session before starting a new one.
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        /* ignore */
      }
    }

    const recognition = new Ctor();
    recognition.lang = resolveLangRef.current ? resolveLangRef.current() : speechLang(langRef.current);
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setListening(true);
      setError("");
      setInterim("");
    };

    recognition.onresult = (event) => {
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) {
          const finalText = transcript.trim();
          if (finalText) onFinalRef.current(finalText);
          if (autoStopAfterFinal) {
            try {
              recognition.stop();
            } catch {
              /* ignore */
            }
          }
        } else {
          interimText += transcript;
        }
      }
      setInterim(interimText.trim());
    };

    recognition.onerror = (event) => {
      // "no-speech" / "aborted" are benign; surface the rest.
      if (event.error === "no-speech" || event.error === "aborted") return;
      setError(event.error || "error");
      onErrorRef.current?.(event.error || "error");
    };

    recognition.onend = () => {
      setListening(false);
      setInterim("");
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setError("start-failed");
      onErrorRef.current?.("start-failed");
    }
  }, [autoStopAfterFinal]);

  const toggle = useCallback(() => {
    if (listening) stop();
    else start();
  }, [listening, start, stop]);

  // Clean up when the surface unmounts.
  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      if (rec) {
        try {
          rec.abort();
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  return { supported, listening, interim, error, start, stop, toggle };
}

/* ------------------------------------------------------------------ */
/* speechSynthesis / TTS (voice output)                                */
/* ------------------------------------------------------------------ */

/**
 * Voice quality preference for the spoken answer:
 *  - "neural" (default): text is converted by the server TTS endpoint
 *    (`/api/assistant/tts`, session-authenticated, never stored) — noticeably
 *    more natural, and the only way Bangla gets a proper voice on browsers
 *    without a Bangla `speechSynthesis` voice.
 *  - "device": strictly local `speechSynthesis` only — nothing ever leaves the
 *    browser (privacy-first / offline). If the device has no matching voice the
 *    chunk is skipped rather than calling the network.
 */
export type VoiceEngine = "neural" | "device";

const VOICE_ENGINE_KEY = "shikkha.assistant.voiceEngine";
let engineCache: VoiceEngine | null = null;

export function loadVoiceEngine(): VoiceEngine {
  if (typeof window === "undefined") return "neural";
  try {
    const raw = window.localStorage.getItem(VOICE_ENGINE_KEY);
    if (raw === "neural" || raw === "device") return raw;
  } catch {
    /* storage blocked — fall through */
  }
  return "neural";
}

export function saveVoiceEngine(engine: VoiceEngine) {
  engineCache = engine;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VOICE_ENGINE_KEY, engine);
  } catch {
    /* ignore */
  }
}

function currentVoiceEngine(): VoiceEngine {
  if (engineCache === null) engineCache = loadVoiceEngine();
  return engineCache;
}

/** Incremental handle for one answer being read aloud as its text arrives. */
export type SpeechStream = {
  /** Feed the next slice of answer text. Sentences are spoken as they complete. */
  push: (delta: string) => void;
  /** Answer complete: flush the remainder and let playback end naturally. */
  finish: () => void;
  /** Barge-in: drop everything buffered and silence playback now. */
  cancel: () => void;
};

export type SpeechProgress = {
  /** Played so far, in milliseconds (real audio clock, not an estimate). */
  elapsedMs: number;
  /** Total length known so far, in milliseconds. */
  totalMs: number;
  /** false while nothing measurable has played yet (caller may estimate). */
  known: boolean;
};

export type SpeechOutputState = {
  supported: boolean;
  speaking: boolean;
  /** id of the source currently being spoken (lets each card light up only its own player). */
  activeId: string | null;
  speak: (text: string, id?: string) => void;
  stop: () => void;
  /** Open a stream so a streaming answer starts speaking on its first sentence. */
  openStream: (id?: string) => SpeechStream;
  /**
   * Real playback timing for a source id, measured from the actual audio
   * (neural TTS clip duration / device-voice spoken time) — lets the voice
   * reply card show the true length instead of a word-count guess.
   */
  progressFor: (id: string) => SpeechProgress | null;
};

function voiceFromList(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const target = lang.toLowerCase();
  const primary = target.split("-")[0];
  return (
    // Exact tag (bn-BD), then any same-language tag (bn-*), then — for Bangla —
    // a voice whose name says Bangla/Bengali even if its lang tag is generic.
    voices.find((voice) => voice.lang?.toLowerCase() === target) ??
    voices.find((voice) => voice.lang?.toLowerCase().startsWith(primary)) ??
    (primary === "bn"
      ? voices.find((voice) => /bangla|bengali/i.test(voice.name))
      : undefined) ??
    null
  );
}

/* ------------------------------------------------------------------ */
/* Voice availability                                                  */
/*                                                                     */
/* `speechSynthesis.getVoices()` is EMPTY until the browser finishes    */
/* loading the voice list, then fires `voiceschanged`. If we speak on   */
/* the first answer before that, no voice matches and Chrome reads the  */
/* text with the DEFAULT (often English) voice — the exact "Bangla      */
/* answer spoken in English" bug. So we cache the voices and wait for   */
/* them before the first utterance.                                     */
/* ------------------------------------------------------------------ */

let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesPromise: Promise<SpeechSynthesisVoice[]> | null = null;

function refreshVoices(): SpeechSynthesisVoice[] {
  if (!("speechSynthesis" in window)) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    if (list && list.length) cachedVoices = list;
  } catch {
    /* ignore */
  }
  return cachedVoices;
}

function ensureVoices(timeoutMs = 2000): Promise<SpeechSynthesisVoice[]> {
  if (!("speechSynthesis" in window)) return Promise.resolve([]);
  refreshVoices();
  if (cachedVoices.length) return Promise.resolve(cachedVoices);
  if (voicesPromise) return voicesPromise;
  voicesPromise = new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      try {
        window.speechSynthesis.removeEventListener("voiceschanged", onChange);
      } catch {
        /* ignore */
      }
      resolve(refreshVoices());
    };
    const onChange = () => {
      if (refreshVoices().length) done();
    };
    try {
      window.speechSynthesis.addEventListener("voiceschanged", onChange);
    } catch {
      /* older browsers — rely on the timeout */
    }
    // Re-read once more in case they loaded synchronously after subscribe.
    if (refreshVoices().length) done();
    else setTimeout(done, timeoutMs);
  });
  return voicesPromise;
}

type UnitResult = "done" | "failed" | "cancelled";

function ttsParamsFor(text: string, uiLanguage: string): { lang: string; tl: "bn" | "en" } {
  const lang = detectSpeechLang(text, uiLanguage);
  const tl: "bn" | "en" = lang.toLowerCase().startsWith("bn") ? "bn" : "en";
  return { lang, tl };
}

/* --------------------------- TTS clip measurements -------------------------- */

/**
 * The player must know how long an answer really lasts (not a word-count
 * guess), so the voice-reply card shows the true time. Each TTS chunk is
 * fetched once (cached by lang + text); its mp3 duration is read from the
 * audio metadata and summed into the answer's total. Playback reuses the very
 * same cached blob, so measuring adds zero extra requests.
 */
const TTS_BLOB_MAX = 24;
const ttsBlobCache = new Map<string, Promise<Blob>>();
const ttsDurationCache = new Map<string, number>();

function ttsKey(tl: "bn" | "en", text: string): string {
  return `${tl}|${text}`;
}

/** Rough read-time guess (used only until real audio timing is measured). */
function estimateSpeechMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(2000, Math.round((words / 2.6) * 1000));
}

function measureAudioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    if (typeof Audio === "undefined") {
      resolve(0);
      return;
    }
    let url = "";
    try {
      url = URL.createObjectURL(blob);
    } catch {
      resolve(0);
      return;
    }
    const audio = new Audio();
    let settled = false;
    const done = (ms: number) => {
      if (settled) return;
      settled = true;
      audio.onloadedmetadata = null;
      audio.ondurationchange = null;
      audio.onerror = null;
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
      resolve(Number.isFinite(ms) && ms > 0 ? ms : 0);
    };
    const read = () => {
      const sec = audio.duration;
      if (Number.isFinite(sec) && sec > 0) done(sec * 1000);
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = read;
    audio.ondurationchange = read;
    audio.onerror = () => done(0);
    audio.src = url;
    // Never hang a measurement forever.
    setTimeout(() => {
      const sec = audio.duration;
      done(Number.isFinite(sec) ? sec * 1000 : 0);
    }, 6000);
  });
}

/**
 * Shared speech player used by BOTH the one-shot `speak()` and the streaming
 * `openStream()` path.
 *
 * Playback order is governed by the user's `VoiceEngine` preference:
 *   - "neural": each chunk is POSTed to the session-authenticated
 *     `/api/assistant/tts` route (returns audio bytes; nothing is logged or
 *     stored), falling back to a local `speechSynthesis` voice if the request
 *     fails. Chunks are prefetched one ahead so sentence gaps stay tiny.
 *   - "device": `speechSynthesis` only — zero network.
 *
 * Auth/session/login are never touched: the POST carries the normal session
 * cookie exactly like the chat route, and a 401 simply degrades to the local
 * voice.
 */
export function useSpeechOutput(language: string): SpeechOutputState {
  const [speaking, setSpeaking] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const langRef = useRef(language);
  langRef.current = language;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** Bumped by cancelAll(); async work captures it and bails when it changed. */
  const genRef = useRef(0);
  /** Resolves the unit currently being spoken as "cancelled". */
  const cancelUnitRef = useRef<(() => void) | null>(null);
  /** Measured total duration (ms) per source id, once a playback completes. */
  const durationsRef = useRef<Map<string, number>>(new Map());
  /** Live timing for the stream that is currently playing. */
  const liveRef = useRef<{
    id: string | null;
    gen: number;
    completedMs: number;
    currentDurationMs: number;
    audio: HTMLAudioElement | null;
    nativeStartedAt: number | null;
    /** Sum of the measured durations of chunks still queued (not yet playing). */
    queuedMs: (() => number) | null;
    /** The stream unit currently being played (used to attach its measurement). */
    playingUnit: { text: string; durMs: number } | null;
  }>({
    id: null,
    gen: -1,
    completedMs: 0,
    currentDurationMs: 0,
    audio: null,
    nativeStartedAt: null,
    queuedMs: null,
    playingUnit: null,
  });
  /** Nudges a re-render when a background duration measurement lands. */
  const [, bumpMeasureRev] = useState(0);

  const setId = useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveId(id);
  }, []);

  const cancelAll = useCallback(() => {
    genRef.current += 1;
    const abortUnit = cancelUnitRef.current;
    cancelUnitRef.current = null;
    if (abortUnit) abortUnit();
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
      } catch {
        /* ignore */
      }
      audioRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    cancelAll();
    setSpeaking(false);
    setId(null);
  }, [cancelAll, setId]);

  /** One TTS chunk → audio blob from the authenticated server route (cached). */
  const fetchBlob = useCallback((text: string, tl: "bn" | "en"): Promise<Blob> => {
    const key = ttsKey(tl, text);
    const cached = ttsBlobCache.get(key);
    if (cached) return cached;
    const request = fetch("/api/assistant/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ lang: tl, text }),
    }).then((res) => {
      if (!res.ok) throw new Error(`tts ${res.status}`);
      return res.blob();
    });
    ttsBlobCache.set(key, request);
    if (ttsBlobCache.size > TTS_BLOB_MAX) {
      const oldest = ttsBlobCache.keys().next().value;
      if (oldest) ttsBlobCache.delete(oldest);
    }
    request.catch(() => {
      if (ttsBlobCache.get(key) === request) ttsBlobCache.delete(key);
    });
    return request;
  }, []);

  const playUnit = useCallback(
    (text: string, gen: number, prefetched?: Promise<Blob> | null): Promise<UnitResult> =>
      new Promise<UnitResult>((resolve) => {
        let settled = false;
        const controller = new AbortController();
        const abort = () => {
          try {
            controller.abort();
          } catch {
            /* ignore */
          }
          finish("cancelled");
        };
        const finish = (result: UnitResult) => {
          if (settled) return;
          settled = true;
          if (cancelUnitRef.current === abort) cancelUnitRef.current = null;
          resolve(result);
        };
        cancelUnitRef.current = abort;

        const { lang, tl } = ttsParamsFor(text, langRef.current);
        const engine = currentVoiceEngine();

        const viaNative = (onFail: () => void) => {
          if (settled) return;
          if (genRef.current !== gen) {
            finish("cancelled");
            return;
          }
          if (!("speechSynthesis" in window)) {
            onFail();
            return;
          }
          try {
            window.speechSynthesis.cancel();
          } catch {
            /* ignore */
          }
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = lang;
          utterance.rate = 1;
          const liveNative = liveRef.current;
          if (liveNative.gen === gen) {
            // Device voices give no duration up-front; use the read-time
            // estimate while it speaks (the real time replaces it on end).
            liveNative.currentDurationMs = estimateSpeechMs(text);
          }
          utterance.onstart = () => {
            if (liveNative.gen === gen) liveNative.nativeStartedAt = performance.now();
          };
          utterance.onend = () => {
            if (liveNative.gen === gen) {
              if (liveNative.nativeStartedAt != null) {
                liveNative.completedMs += performance.now() - liveNative.nativeStartedAt;
              }
              liveNative.nativeStartedAt = null;
              liveNative.currentDurationMs = 0;
            }
            finish("done");
          };
          utterance.onerror = () => onFail();
          void ensureVoices().then((voices) => {
            if (settled) return;
            if (genRef.current !== gen) {
              finish("cancelled");
              return;
            }
            const voice = voiceFromList(voices, lang);
            if (voice) utterance.voice = voice;
            try {
              window.speechSynthesis.speak(utterance);
            } catch {
              onFail();
            }
          });
        };

        const viaNetwork = (onFail: () => void) => {
          if (settled) return;
          if (genRef.current !== gen) {
            finish("cancelled");
            return;
          }
          const blobPromise = prefetched ?? fetchBlob(text, tl);
          blobPromise
            .then((blob) => {
              if (settled) return;
              if (genRef.current !== gen) {
                finish("cancelled");
                return;
              }
              const url = URL.createObjectURL(blob);
              const audio = new Audio(url);
              audio.preload = "auto";
              const liveAudio = liveRef.current;
              const trackCurrent = () => {
                if (liveAudio.gen !== gen) return;
                liveAudio.audio = audio;
                if (Number.isFinite(audio.duration) && audio.duration > 0) {
                  liveAudio.currentDurationMs = audio.duration * 1000;
                }
              };
              audio.onloadedmetadata = trackCurrent;
              audio.ondurationchange = trackCurrent;
              trackCurrent();
              const release = () => {
                if (liveAudio.gen === gen && liveAudio.audio === audio) {
                  const measured =
                    Number.isFinite(audio.duration) && audio.duration > 0
                      ? audio.duration * 1000
                      : liveAudio.currentDurationMs;
                  liveAudio.completedMs += measured;
                  liveAudio.audio = null;
                  liveAudio.currentDurationMs = 0;
                }
                try {
                  URL.revokeObjectURL(url);
                } catch {
                  /* ignore */
                }
                if (audioRef.current === audio) audioRef.current = null;
              };
              audio.onended = () => {
                release();
                finish("done");
              };
              audio.onerror = () => {
                release();
                onFail();
              };
              audioRef.current = audio;
              const played = audio.play();
              if (played && typeof played.catch === "function") {
                played.catch(() => {
                  release();
                  onFail();
                });
              }
            })
            .catch(() => {
              if (!settled) onFail();
            });
        };

        // Network failure fallback: a local voice (if the device has one) keeps
        // the answer audible; otherwise the unit is skipped.
        const fallbackNative = () => {
          if (settled) return;
          void ensureVoices().then((voices) => {
            if (settled) return;
            if (genRef.current !== gen) {
              finish("cancelled");
              return;
            }
            if (voiceFromList(voices, lang)) viaNative(() => finish("failed"));
            else finish("failed");
          });
        };

        if (engine === "device") {
          // Strictly local: never hit the network in this mode.
          void ensureVoices().then((voices) => {
            if (settled) return;
            if (genRef.current !== gen) {
              finish("cancelled");
              return;
            }
            if (voiceFromList(voices, lang)) viaNative(() => finish("failed"));
            else finish("failed");
          });
          return;
        }
        viaNetwork(fallbackNative);
      }),
    [fetchBlob],
  );

  const openStream = useCallback(
    (id?: string): SpeechStream => {
      cancelAll();
      const gen = genRef.current;
      liveRef.current = {
        id: id ?? null,
        gen,
        completedMs: 0,
        currentDurationMs: 0,
        audio: null,
        nativeStartedAt: null,
        queuedMs: null,
        playingUnit: null,
      };
      setId(id ?? null);
      setSpeaking(true);

      let buffer = "";
      let finished = false;
      let aborted = false;
      let pumping = false;
      type StreamUnit = { text: string; durMs: number };
      const queue: StreamUnit[] = [];
      let prefetched: { text: string; blob: Promise<Blob> } | null = null;
      // Exact total = finished chunks + the chunk playing now + the measured
      // length of every chunk still queued. Measuring starts as soon as a chunk
      // is queued and reuses the cached blob the player will fetch anyway.
      liveRef.current.queuedMs = () =>
        queue.reduce(
          (sum, unit) => sum + (unit.durMs > 0 ? unit.durMs : estimateSpeechMs(unit.text)),
          0,
        );

      const makeUnit = (chunk: string): StreamUnit => {
        const unit: StreamUnit = { text: chunk, durMs: 0 };
        if (currentVoiceEngine() === "neural") {
          const { tl } = ttsParamsFor(chunk, langRef.current);
          const key = ttsKey(tl, chunk);
          const known = ttsDurationCache.get(key);
          if (known != null) {
            unit.durMs = known;
          } else {
            fetchBlob(chunk, tl)
              .then((blob) => measureAudioDuration(blob))
              .then((ms) => {
                if (ms > 0) {
                  ttsDurationCache.set(key, ms);
                  unit.durMs = ms;
                  // If this chunk is the one being spoken right now, its true
                  // length becomes the current chunk's duration immediately.
                  const live = liveRef.current;
                  if (live.gen === gen && live.playingUnit === unit) {
                    live.currentDurationMs = ms;
                  }
                  bumpMeasureRev((n) => n + 1);
                }
              })
              .catch(() => {
                /* duration measurement is best-effort */
              });
          }
        }
        return unit;
      };

      const settleIfDone = () => {
        if (aborted || genRef.current !== gen) return;
        if (pumping || !finished || queue.length || buffer.trim()) return;
        const live = liveRef.current;
        if (live.gen === gen && live.id && live.completedMs > 0) {
          durationsRef.current.set(live.id, live.completedMs);
        }
        setId(null);
        setSpeaking(false);
      };

      const enqueue = (piece: string) => {
        const clean = piece.trim();
        if (!clean) return;
        for (const chunk of chunkForTts(clean, 180)) queue.push(makeUnit(chunk));
      };

      /** Cut complete sentences out of the buffer and queue them. */
      const drain = (final: boolean) => {
        for (;;) {
          const match = /[.!?।؟\n]+/.exec(buffer);
          if (!match) break;
          const cut = match.index + match[0].length;
          // Too little text yet: wait for a bit more so the voice sounds natural.
          if (!final && cut < 12 && buffer.length < 120) break;
          enqueue(buffer.slice(0, cut));
          buffer = buffer.slice(cut);
        }
        if (buffer.length > 140) {
          const chunks = chunkForTts(buffer, 140);
          const tail = chunks.pop() ?? "";
          for (const chunk of chunks) queue.push(makeUnit(chunk));
          buffer = tail;
        }
        if (final && buffer.trim()) {
          enqueue(buffer);
          buffer = "";
        }
      };

      /** Keep one chunk rendered ahead so gaps between sentences stay tiny. */
      const nextPrefetch = () => {
        if (currentVoiceEngine() === "device") return;
        const upcoming = queue[0]?.text;
        if (!upcoming) {
          prefetched = null;
          return;
        }
        if (prefetched && prefetched.text === upcoming) return;
        const { tl } = ttsParamsFor(upcoming, langRef.current);
        const blob = fetchBlob(upcoming, tl);
        blob.catch(() => {
          /* the failure is surfaced by playUnit */
        });
        prefetched = { text: upcoming, blob };
      };

      const pump = async () => {
        if (pumping) return;
        pumping = true;
        try {
          while (queue.length && !aborted && genRef.current === gen) {
            const unit = queue.shift() as StreamUnit;
            const next = unit.text;
            const liveNow = liveRef.current;
            if (liveNow.gen === gen) {
              liveNow.playingUnit = unit;
              liveNow.currentDurationMs = unit.durMs;
            }
            const ready = prefetched && prefetched.text === next ? prefetched.blob : null;
            if (ready) prefetched = null;
            nextPrefetch();
            const result = await playUnit(next, gen, ready);
            if (liveRef.current.gen === gen) liveRef.current.playingUnit = null;
            if (result === "cancelled") break;
          }
        } finally {
          pumping = false;
          settleIfDone();
        }
      };

      return {
        push: (delta: string) => {
          if (aborted || !delta) return;
          buffer += delta;
          drain(false);
          void pump();
        },
        finish: () => {
          if (aborted) return;
          finished = true;
          drain(true);
          void pump();
          settleIfDone();
        },
        cancel: () => {
          if (aborted) return;
          aborted = true;
          buffer = "";
          queue.length = 0;
          prefetched = null;
          cancelAll();
          setSpeaking(false);
          setId(null);
        },
      };
    },
    [cancelAll, fetchBlob, playUnit, setId],
  );

  const speak = useCallback(
    (text: string, id?: string) => {
      const clean = (text || "").trim();
      if (!clean) return;
      const stream = openStream(id);
      stream.push(clean);
      stream.finish();
    },
    [openStream],
  );

  const progressFor = useCallback((id: string): SpeechProgress | null => {
    const live = liveRef.current;
    if (
      live.id === id &&
      live.gen === genRef.current &&
      activeIdRef.current === id &&
      (live.audio || live.nativeStartedAt != null || live.completedMs > 0)
    ) {
      const audio = live.audio;
      const curDur =
        audio && Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration * 1000
          : live.currentDurationMs;
      let currentMs = 0;
      if (audio) {
        const raw = audio.currentTime * 1000;
        // Elapsed follows the real audio clock immediately, even before the
        // chunk's duration is known (never waits for a measured total).
        currentMs = curDur > 0 ? Math.min(raw, curDur) : raw;
      } else if (live.nativeStartedAt != null) {
        currentMs = performance.now() - live.nativeStartedAt;
      }
      const queuedMs = live.queuedMs ? live.queuedMs() : 0;
      const elapsedMs = live.completedMs + currentMs;
      const totalMs = live.completedMs + curDur + queuedMs;
      return { elapsedMs, totalMs, known: totalMs > 0 };
    }
    const stored = durationsRef.current.get(id);
    if (stored && stored > 0) return { elapsedMs: 0, totalMs: stored, known: true };
    return null;
  }, []);

  // Warm the voice cache on mount so the first answer already has the right
  // (Bangla) voice available.
  useEffect(() => {
    if ("speechSynthesis" in window) void ensureVoices();
  }, []);

  // Cancel speech on unmount so it doesn't keep reading after navigating away.
  useEffect(() => {
    return () => {
      cancelAll();
    };
  }, [cancelAll]);

  return { supported: speechOutputSupported(), speaking, activeId, speak, stop, openStream, progressFor };
}


/* ------------------------------------------------------------------ */
/* voice NOTEs (audio input)                                           */
/* ------------------------------------------------------------------ */
/*
 * Records a real audio clip with `MediaRecorder` so the composer can show a
 * playable voice note INSTEAD of dumping transcribed words into the textarea.
 * A parallel `SpeechRecognition` session still runs silently to capture the
 * spoken transcript; the transcript is what travels as `text` to the existing
 * `/api/assistant/chat` route, so the records answer stays correct (there is no
 * server-side speech-to-text). The clip itself is a display-only `audio/*` file
 * part that the server strips before the answer path (see attachments.ts).
 *
 * Fully browser-local for the input half — no API keys, no auth changes.
 */

const subscribeNoop = () => () => {};

/** Voice-activity auto-stop tuning (see useVoiceNote). RMS is on a normalised
 *  0-1 scale from the analyser's time-domain samples. */
const VAD_SPEECH_RMS = 0.02;
const VAD_SILENCE_MS = 1800;
const VAD_MAX_MS = 60_000;
const VAD_TICK_MS = 100;

function getRecorderSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined"
  );
}

export type VoiceClip = {
  url: string;
  blob: Blob;
  mimeType: string;
  durationMs: number;
};

export type VoiceNoteState = {
  /** `true` only when this browser can open the mic AND record a clip. */
  supported: boolean;
  recording: boolean;
  elapsedMs: number;
  clip: VoiceClip | null;
  /** Silent speech-to-text of what was said — sent as the turn's `text`. */
  transcript: string;
  /** Not-yet-final spoken words while recording — drives the live captions. */
  interim: string;
  /** Mic level bars (0..1 each, 24 of them) refreshed every VAD tick — real
   *  waveform data for the voice screen (NOT a decorative animation). */
  levels: number[];
  error: string;
  start: () => void;
  stop: () => void;
  /** Finish the recording NOW and auto-submit it (tap while listening). */
  stopAndSubmit: () => void;
  /** Clear a sticky mic error so live voice can retry after a denial/device glitch. */
  resetError: () => void;
  /** Discard the pending clip and REVOKE its URL (the ✕ delete button). */
  clear: () => void;
  /** Hand the pending clip to the caller WITHOUT revoking its URL, so a sent
   *  bubble can keep playing it; resets the composer's clip state. */
  consume: () => void;
};

function pickRecorderMime(): string {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  const anyMR = MediaRecorder as unknown as { isTypeSupported?: (t: string) => boolean };
  for (const mime of candidates) {
    if (typeof anyMR.isTypeSupported !== "function" || anyMR.isTypeSupported(mime)) return mime;
  }
  return "";
}

export function useVoiceNote({
  language,
  resolveLang,
  onAutoSubmit,
  shouldDiscardEmpty,
}: {
  language: string;
  resolveLang?: () => string;
  /** Called when a spoken question auto-finalizes after silence so the surface
   *  can send it as a normal turn (no manual Send tap). */
  onAutoSubmit?: () => void;
  /**
   * Live-voice continuous mode: when a silence auto-stop produced NO words at
   * all (recognition failed), discard the empty recording instead of leaving a
   * pending clip that would stall the hands-free loop.
   */
  shouldDiscardEmpty?: () => boolean;
}): VoiceNoteState {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [clip, setClip] = useState<VoiceClip | null>(null);
  const [transcript, setTranscript] = useState("");
  const [interim, setInterim] = useState("");
  const [levels, setLevels] = useState<number[]>([]);
  const [error, setError] = useState("");
  // Bumped when a VAD auto-stop finalizes a spoken question; the effect below
  // re-runs exactly once per finalized recording to hand the clip to onAutoSubmit.
  const [autoSubmitTick, setAutoSubmitTick] = useState(0);

  // MediaRecorder capability is a client-only fact. `useSyncExternalStore` gives
  // the server a stable `false` snapshot and the client the real value with no
  // setState-in-effect (which would trip react-hooks/set-state-in-effect) and no
  // hydration mismatch.
  const supported = useSyncExternalStore(
    subscribeNoop,
    getRecorderSupported,
    () => false
  );

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const startTsRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const clipRef = useRef<VoiceClip | null>(null);
  const langRef = useRef(language);
  const resolveLangRef = useRef(resolveLang);
  const onAutoSubmitRef = useRef<(() => void) | undefined>(onAutoSubmit);
  const onDiscardRef = useRef(shouldDiscardEmpty);
  // Live speech-recognition session bookkeeping. `startSessionRef` bumps on
  // every start/stop so stale async work (pending getUserMedia, late events)
  // bails out; `recRestartRef` re-opens a recognition session Chrome killed
  // after silence, so a continuous conversation never loses later words.
  const startSessionRef = useRef(0);
  const startingRef = useRef(false);
  const recRestartRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finalTextRef = useRef("");
  const transcriptRef = useRef("");
  const autoSubmitTickRef = useRef(0);
  // Voice-activity detection refs (mic level -> auto-stop on silence).
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speechStartedRef = useRef(false);
  const lastVoiceAtRef = useRef(0);
  const autoSubmitFlagRef = useRef(false);
  const autoSubmitFiredRef = useRef(0);
  // Keep refs in sync AFTER render (ref writes belong in effects, not render).
  useEffect(() => {
    clipRef.current = clip;
  }, [clip]);
  useEffect(() => {
    langRef.current = language;
    resolveLangRef.current = resolveLang;
  }, [language, resolveLang]);
  useEffect(() => {
    onAutoSubmitRef.current = onAutoSubmit;
    onDiscardRef.current = shouldDiscardEmpty;
  }, [onAutoSubmit, shouldDiscardEmpty]);
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);
  useEffect(() => {
    autoSubmitTickRef.current = autoSubmitTick;
  }, [autoSubmitTick]);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    // Tear down voice-activity detection first - it reads the same mic stream.
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    const ctx = audioCtxRef.current;
    if (ctx) {
      try {
        void ctx.close();
      } catch {
        /* ignore */
      }
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      });
      streamRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    startSessionRef.current += 1;
    if (recRestartRef.current) {
      clearTimeout(recRestartRef.current);
      recRestartRef.current = null;
    }
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.abort();
      } catch {
        /* ignore */
      }
      recognitionRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    startSessionRef.current += 1;
    startingRef.current = false;
    stopRecognition();
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      try {
        mr.stop();
      } catch {
        /* ignore */
      }
    }
    stopTimer();
    setElapsedMs(startTsRef.current ? Date.now() - startTsRef.current : 0);
    setRecording(false);
    setLevels([]);
    setInterim("");
    releaseStream();
  }, [stopRecognition, stopTimer, releaseStream]);

  const clear = useCallback(() => {
    const current = clipRef.current;
    if (current) {
      try {
        URL.revokeObjectURL(current.url);
      } catch {
        /* ignore */
      }
    }
    finalTextRef.current = "";
    setClip(null);
    setTranscript("");
    setInterim("");
    setLevels([]);
    setElapsedMs(0);
    setError("");
  }, []);

  const consume = useCallback(() => {
    finalTextRef.current = "";
    setClip(null);
    setTranscript("");
    setInterim("");
    setLevels([]);
    setElapsedMs(0);
    setError("");
    setAutoSubmitTick(0);
  }, []);

  const resetError = useCallback(() => {
    setError("");
  }, []);

  // Tap-to-finish: finalize the in-progress recording and let the standard
  // auto-submit path send it (same path the silence auto-stop uses).
  const stopAndSubmit = useCallback(() => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") autoSubmitFlagRef.current = true;
    stop();
  }, [stop]);

  const start = useCallback(() => {
    setError("");
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError("unsupported");
      return;
    }
    // One live recording session at a time — a second arming tick while the
    // previous getUserMedia is still pending must not open a parallel recorder.
    if (startingRef.current) return;
    const currentMr = mediaRecorderRef.current;
    if (currentMr && currentMr.state !== "inactive") return;
    const session = startSessionRef.current + 1;
    startSessionRef.current = session;
    startingRef.current = true;
    // Fresh clip: drop any previous one + its transcript.
    const prev = clipRef.current;
    if (prev) {
      try {
        URL.revokeObjectURL(prev.url);
      } catch {
        /* ignore */
      }
    }
    setClip(null);
    setTranscript("");
    setInterim("");
    setLevels([]);
    setElapsedMs(0);
    autoSubmitFlagRef.current = false;
    autoSubmitFiredRef.current = 0;
    setAutoSubmitTick(0);

    // 1) Silent transcript (best-effort): captured for the `text` half of the turn.
    // Chrome ends a recognition session after a silent pause — restart it for
    // as long as this recording lives so a continuous conversation never loses
    // the words of a later question.
    finalTextRef.current = "";
    const launchRecognition = () => {
      if (startSessionRef.current !== session) return;
      const Ctor = getRecognitionCtor();
      if (!Ctor) {
        recognitionRef.current = null;
        return;
      }
      try {
        const recognition = new Ctor();
        recognition.lang = resolveLangRef.current
          ? resolveLangRef.current()
          : speechLang(langRef.current);
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        recognition.onresult = (event) => {
          let finalChunk = "";
          let interimChunk = "";
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const result = event.results[i];
            const said = result[0]?.transcript ?? "";
            if (result.isFinal) finalChunk += said;
            else interimChunk += said;
          }
          const cleanFinal = finalChunk.trim();
          if (cleanFinal) {
            finalTextRef.current = finalTextRef.current
              ? `${finalTextRef.current} ${cleanFinal}`
              : cleanFinal;
          }
          const interimText = interimChunk.trim();
          setInterim(interimText);
          // Live transcript = finals so far + current interim, so a silence
          // auto-stop can send the question even when the browser never marked
          // the last words "final".
          const combined = `${finalTextRef.current} ${interimText}`.trim();
          if (combined) setTranscript(combined);
        };
        recognition.onerror = (event) => {
          const code = (event as unknown as { error?: string })?.error ?? "";
          // Permission failures are terminal; everything else ("no-speech",
          // "aborted", "network") restarts from onend.
          if (code === "not-allowed" || code === "service-not-allowed") {
            startSessionRef.current += 1;
          }
        };
        recognition.onend = () => {
          if (recognitionRef.current === recognition) recognitionRef.current = null;
          if (startSessionRef.current !== session) return;
          if (recRestartRef.current) clearTimeout(recRestartRef.current);
          recRestartRef.current = setTimeout(launchRecognition, 200);
        };
        recognitionRef.current = recognition;
        recognition.start();
      } catch {
        recognitionRef.current = null;
      }
    };
    launchRecognition();

    // 2) The audible clip (required): shown as the composer's voice note.
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        // Stopped / restarted while the permission prompt was open — drop it.
        if (startSessionRef.current !== session) {
          stream.getTracks().forEach((track) => {
            try {
              track.stop();
            } catch {
              /* ignore */
            }
          });
          return;
        }
        startingRef.current = false;
        streamRef.current = stream;
        const mimeType = pickRecorderMime();
        let recorder: MediaRecorder;
        try {
          recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        } catch {
          recorder = new MediaRecorder(stream);
        }
        chunksRef.current = [];
        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
        };
        recorder.onstop = () => {
          const type = (mimeType || "audio/webm").split(";")[0];
          const blob = new Blob(chunksRef.current, { type: mimeType || "audio/webm" });
          const url = URL.createObjectURL(blob);
          setClip({
            url,
            blob,
            mimeType: blob.type || type,
            durationMs: startTsRef.current ? Date.now() - startTsRef.current : 0,
          });
          // A silence auto-stop asked for the turn to send itself.
          if (autoSubmitFlagRef.current) {
            autoSubmitFlagRef.current = false;
            setAutoSubmitTick((tick) => tick + 1);
          }
        };
        mediaRecorderRef.current = recorder;
        startTsRef.current = Date.now();
        recorder.start();
        setRecording(true);
        timerRef.current = setInterval(() => {
          setElapsedMs(Date.now() - startTsRef.current);
        }, 200);

        // Voice-activity auto-stop: once the speaker has said something and then
        // gone quiet, finalize so the note auto-submits - one tap, ask, sent.
        const AudioCtor: typeof AudioContext | undefined =
          typeof window === "undefined"
            ? undefined
            : window.AudioContext ??
              (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtor) {
          try {
            const audioCtx = new AudioCtor();
            // Mobile browsers can hand back a suspended context; without
            // resuming it the analyser reads silence and VAD never fires.
            void audioCtx.resume?.().catch(() => {});
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);
            audioCtxRef.current = audioCtx;
            analyserRef.current = analyser;
            speechStartedRef.current = false;
            lastVoiceAtRef.current = 0;
            const samples = new Uint8Array(analyser.fftSize);
            const bins = new Uint8Array(analyser.frequencyBinCount);
            vadTimerRef.current = setInterval(() => {
              const node = analyserRef.current;
              if (!node) return;
              node.getByteTimeDomainData(samples);
              let sumSquares = 0;
              for (let i = 0; i < samples.length; i += 1) {
                const amp = (samples[i] - 128) / 128;
                sumSquares += amp * amp;
              }
              const rms = Math.sqrt(sumSquares / samples.length);
              // Real spectrum bars for the waveform (same tick, one read).
              node.getByteFrequencyData(bins);
              const barCount = 24;
              const step = Math.max(1, Math.floor(bins.length / barCount));
              const nextLevels: number[] = [];
              for (let bar = 0; bar < barCount; bar += 1) {
                const from = bar * step;
                const to = Math.min(bins.length, from + step);
                let peak = 0;
                for (let j = from; j < to; j += 1) peak = Math.max(peak, bins[j]);
                nextLevels.push(Math.round((peak / 255) * 100) / 100);
              }
              setLevels(nextLevels);
              const now = Date.now();
              if (rms >= VAD_SPEECH_RMS) {
                speechStartedRef.current = true;
                lastVoiceAtRef.current = now;
                return;
              }
              const spoke = speechStartedRef.current;
              const silenceFor = now - lastVoiceAtRef.current;
              const tooLong = startTsRef.current > 0 && now - startTsRef.current >= VAD_MAX_MS;
              if (tooLong || (spoke && silenceFor >= VAD_SILENCE_MS)) {
                autoSubmitFlagRef.current = true;
                stop();
              }
            }, VAD_TICK_MS);
          } catch {
            /* VAD is best-effort - without it the user stops + reviews manually. */
          }
        }
      })
      .catch((err: unknown) => {
        if (startSessionRef.current !== session) return;
        startingRef.current = false;
        const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
        setError(name === "NotAllowedError" ? "not-allowed" : "mic-failed");
        stopRecognition();
        setRecording(false);
        stopTimer();
        releaseStream();
      });
  }, [releaseStream, stopRecognition, stopTimer, stop]);

  // Auto-submit a spoken question: after a VAD auto-stop finalizes the clip,
  // hand it to the surface to send as a normal turn (no manual Send tap). Only
  // fire once the transcript has words, so we never post an audio-only turn.
  useEffect(() => {
    if (autoSubmitTick === 0) return;
    if (!clip) return;
    if (transcript.trim()) {
      // Fire at most once per finalized recording, even if a late recognition
      // chunk lands after this effect first runs.
      if (autoSubmitFiredRef.current === autoSubmitTick) return;
      autoSubmitFiredRef.current = autoSubmitTick;
      onAutoSubmitRef.current?.();
      return;
    }
    // Silence stopped the clip but no words landed yet — recognition may still
    // deliver a late result. In live voice (shouldDiscardEmpty) an empty clip
    // is discarded after a short grace so the loop re-arms and keeps listening
    // instead of stalling on a pending clip.
    if (!onDiscardRef.current?.()) return;
    const tickAtSchedule = autoSubmitTick;
    const timer = setTimeout(() => {
      if (autoSubmitTickRef.current !== tickAtSchedule) return;
      if (!clipRef.current || transcriptRef.current.trim()) return;
      clear();
    }, 1500);
    return () => clearTimeout(timer);
  }, [autoSubmitTick, clip, transcript, clear]);

  // Release the mic + any object URL when the surface unmounts.
  useEffect(() => {
    return () => {
      stopRecognition();
      const mr = mediaRecorderRef.current;
      if (mr && mr.state !== "inactive") {
        try {
          mr.stop();
        } catch {
          /* ignore */
        }
      }
      if (timerRef.current) clearInterval(timerRef.current);
      releaseStream();
      const current = clipRef.current;
      if (current) {
        try {
          URL.revokeObjectURL(current.url);
        } catch {
          /* ignore */
        }
      }
    };
  }, [stopRecognition, releaseStream]);

  return {
    supported,
    recording,
    elapsedMs,
    clip,
    transcript,
    interim,
    levels,
    error,
    start,
    stop,
    stopAndSubmit,
    resetError,
    clear,
    consume,
  };
}

/* ------------------------------------------------------------------ */
/* Live voice conversation (voice-in → voice-out loop)                  */
/* ------------------------------------------------------------------ */

/**
 * Hands-free barge-in helpers. While an answer is generating or being read
 * aloud a lightweight listener watches the mic: the assistant's own voice
 * coming back through the speaker (echo) is filtered out, a stop command
 * ("stop" / "থামো" / "চুপ" …) silences the answer at once, and a newly spoken
 * question stops the current answer and becomes the next turn — all without
 * tapping any button.
 */
const SPOKEN_PUNCT_RE = /[.,!?;:"'“”‘’()\[\]{}\-_/\\।…|]+/g;

function normalizeSpoken(text: string): string {
  return (text || "")
    .toLowerCase()
    .replace(SPOKEN_PUNCT_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP_WORD_RE =
  /^(?:stop(?:\s+(?:it|now|talking|answering|please))?|please\s+stop|shut\s+up|থামো|থাম|থামুন|থামাও|থামিয়ে\s*দাও|চুপ(?:\s*করো?)?|বন্ধ(?:\s*করো?)?)(?=\s|$)/;

function matchStopPrefix(normalized: string): { stop: boolean; rest: string } {
  const m = normalized.match(STOP_WORD_RE);
  if (!m) return { stop: false, rest: "" };
  return { stop: true, rest: normalized.slice(m[0].length).trim() };
}

function looksLikeEcho(heardNorm: string, answerNorm: string): boolean {
  if (!answerNorm) return false;
  const words = heardNorm.split(" ").filter((w) => w.length >= 2);
  if (words.length < 2) return false;
  let hit = 0;
  for (const word of words) {
    if (answerNorm.includes(word)) hit += 1;
  }
  return hit / words.length >= 0.7;
}

/**
 * "idle"      — the loop is off.
 * "listening" — mic open, waiting for/recording the question.
 * "thinking"  — question was auto-submitted, answer not streaming yet.
 * "speaking"  — the answer is being read aloud (interruptible at any moment).
 */
export type LiveVoicePhase = "idle" | "listening" | "thinking" | "speaking";

export type LiveVoiceState = {
  /** `true` only when BOTH the mic recorder AND the speaker are available. */
  supported: boolean;
  /** `true` while the hands-free loop is switched on. */
  active: boolean;
  /** Current turn of the loop — drives the in-panel live voice bar. */
  phase: LiveVoicePhase;
  /** What the barge-in listener is hearing right now ("" when quiet). */
  heard: string;
  /** Recoverable mic problem that paused the loop ("" when fine). */
  error: string;
  /** `true` while the user muted the mic during a live call (loop stays on). */
  muted: boolean;
  /** Flip mic mute during a live call — the loop itself stays active. */
  toggleMute: () => void;
  /** Flip the loop on/off (off also stops the mic + any playback at once). */
  toggle: () => void;
  /** Force it off without going through `toggle`. */
  stop: () => void;
  /**
   * Barge-in: stop the current answer NOW (playback + in-flight generation)
   * and immediately open the mic so the user can ask a new question — the
   * core "interrupt before the answer finishes" requirement.
   */
  interrupt: () => void;
};

/**
 * Gemini-style live voice chat: one switch turns the assistant into a
 * continuous hands-free voice conversation —
 *
 *   switch on → mic arms → you speak (silence — or a tap — auto-submits) →
 *   the answer STREAMS in and starts being spoken sentence by sentence →
 *   interrupt any time (tap the orb / End) to cancel and ask a new question →
 *   when playback ends the mic re-arms → repeat.
 *   switch off → the mic and any in-flight playback stop immediately.
 *
 * The loop never opens the mic while a request is in flight, never touches
 * auth/session/login, and pauses itself when the tab is hidden (mobile
 * browsers suspend the mic anyway) resuming when it comes back.
 *
 * Arming is a debounced idle check instead of an edge trigger: it re-arms
 * once after an answer finishes, once after an interruption, and self-heals
 * if a turn produced no speech at all — but never while recording, while a
 * clip is pending review, or while a request streams.
 */
export function useLiveVoice({
  voiceNote,
  speechOutput,
  busy,
  stopChat,
  resolveLang,
  getSpokenAnswer,
  onSpokenQuestion,
}: {
  voiceNote: VoiceNoteState;
  speechOutput: SpeechOutputState;
  busy: boolean;
  /** Cancels an in-flight answer stream (useChat's `stop`) — used by `interrupt`. */
  stopChat?: () => void;
  /** Recognition language resolver for the barge-in listener. */
  resolveLang?: () => string;
  /** The answer currently being read out — lets the listener ignore our own voice. */
  getSpokenAnswer?: () => string;
  /** A new question spoken DURING thinking/speaking (hands-free barge-in). */
  onSpokenQuestion?: (text: string) => void;
}): LiveVoiceState {
  const supported = voiceNote.supported && speechOutput.supported;
  const [wanted, setWanted] = useState(false);
  const fatalError =
    voiceNote.error === "not-allowed" ||
    voiceNote.error === "unsupported" ||
    voiceNote.error === "mic-failed";
  // Derived: a fatal mic error pauses the loop without discarding the user's
  // intent — retrying (toggle) clears the error and re-arms.
  const active = wanted && supported && !fatalError;

  const start = voiceNote.start;
  const stopNote = voiceNote.stop;
  const recording = voiceNote.recording;
  const clipPending = Boolean(voiceNote.clip);
  const stopSpeech = speechOutput.stop;
  const speaking = speechOutput.speaking;
  const resetError = voiceNote.resetError;
  const stopChatRef = useRef(stopChat);
  useEffect(() => {
    stopChatRef.current = stopChat;
  }, [stopChat]);
  const [heard, setHeard] = useState("");
  // Desired mute state; the effective mute only applies while a call is live,
  // so ending a call always brings the mic back without an effect reset.
  const [mutedWanted, setMutedWanted] = useState(false);
  const muted = active && mutedWanted;
  const busyRef = useRef(busy);
  const resolveLangRef = useRef(resolveLang);
  const spokenAnswerRef = useRef(getSpokenAnswer);
  const onSpokenQuestionRef = useRef(onSpokenQuestion);
  useEffect(() => {
    busyRef.current = busy;
    resolveLangRef.current = resolveLang;
    spokenAnswerRef.current = getSpokenAnswer;
    onSpokenQuestionRef.current = onSpokenQuestion;
  }, [busy, resolveLang, getSpokenAnswer, onSpokenQuestion]);

  // Pause while the tab is hidden; resume when it becomes visible again.
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Turning the loop off (or hiding the tab) tears down mic + playback once.
  const wasRunningRef = useRef(false);
  useEffect(() => {
    const running = active && !hidden;
    if (wasRunningRef.current && !running) {
      stopNote();
      stopSpeech();
    }
    wasRunningRef.current = running;
  }, [active, hidden, stopNote, stopSpeech]);

  // Debounced arming: whenever the loop is on, the tab visible, and nothing
  // is in flight / recording / awaiting review, open the mic after a short
  // grace so a just-arrived answer can start speaking before we listen again.
  useEffect(() => {
    if (!active || hidden || muted) return;
    if (busy || speaking || recording || clipPending) return;
    const timer = window.setTimeout(() => {
      setHeard("");
      start();
    }, 320);
    return () => window.clearTimeout(timer);
  }, [active, hidden, muted, busy, speaking, recording, clipPending, start]);

  // Release everything if the component unmounts mid-conversation.
  useEffect(() => {
    return () => {
      stopNote();
      stopSpeech();
    };
  }, [stopNote, stopSpeech]);

  const phase: LiveVoicePhase = !active
    ? "idle"
    : speaking
      ? "speaking"
      : busy
        ? "thinking"
        : "listening";

  // Hands-free barge-in: while the answer is generating or being spoken, a
  // lightweight listener watches the mic. Echo of our own voice is filtered
  // out; a stop command silences the answer immediately; a newly spoken
  // question cancels the current answer and is submitted instead. The normal
  // arming effect re-opens the recorder for the next question afterwards.
  useEffect(() => {
    if (!active || hidden || muted) return;
    if (phase !== "speaking" && phase !== "thinking") return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    let stopped = false;
    let locked = false;
    let rec: SpeechRecognitionLike | null = null;
    let retryTimer: number | undefined;
    let stableText = "";
    let stableTimer: number | undefined;

    const clearStable = () => {
      if (stableTimer) window.clearTimeout(stableTimer);
      stableTimer = undefined;
      stableText = "";
    };

    const halt = () => {
      stopped = true;
      clearStable();
      if (retryTimer) window.clearTimeout(retryTimer);
      if (rec) {
        try {
          rec.abort();
        } catch {
          /* ignore */
        }
        rec = null;
      }
    };

    const takeOver = (question: string) => {
      locked = true;
      clearStable();
      stopSpeech();
      if (busyRef.current) stopChatRef.current?.();
      halt();
      setHeard("");
      onSpokenQuestionRef.current?.(question);
    };

    const react = (text: string, isFinal: boolean) => {
      if (locked || stopped) return;
      const norm = normalizeSpoken(text);
      if (!norm) return;
      setHeard(text.trim());
      const { stop: isStop, rest } = matchStopPrefix(norm);
      if (isStop) {
        // "stop" → silence the answer at once; if they kept talking after the
        // stop word, that tail is the next question.
        locked = true;
        clearStable();
        stopSpeech();
        if (busyRef.current) stopChatRef.current?.();
        halt();
        setHeard("");
        if (rest.split(" ").filter((w) => w.length >= 2).length >= 2) {
          onSpokenQuestionRef.current?.(rest);
        }
        return;
      }
      const answerNorm = normalizeSpoken(spokenAnswerRef.current?.() ?? "");
      if (looksLikeEcho(norm, answerNorm)) {
        clearStable();
        return;
      }
      if (isFinal) {
        takeOver(norm);
        return;
      }
      // Interim-only recognition: browsers often never mark the utterance
      // final while the assistant is still talking. A STABLE interim — same
      // words for ~650 ms with at least two words — is treated as the user's
      // new question so they can interrupt before the answer finishes.
      if (norm.split(" ").filter((w) => w.length >= 2).length < 2) return;
      if (norm !== stableText) {
        stableText = norm;
        if (stableTimer) window.clearTimeout(stableTimer);
        stableTimer = window.setTimeout(() => {
          if (locked || stopped) return;
          takeOver(stableText);
        }, 650);
      }
    };

    const boot = () => {
      if (stopped) return;
      try {
        const recognition = new Ctor();
        recognition.lang = resolveLangRef.current?.() ?? speechLang("bn");
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        recognition.onresult = (event) => {
          let finalChunk = "";
          let interimChunk = "";
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const result = event.results[i];
            const said = result[0]?.transcript ?? "";
            if (result.isFinal) finalChunk += said;
            else interimChunk += said;
          }
          if (finalChunk.trim()) react(finalChunk, true);
          else if (interimChunk.trim()) react(interimChunk, false);
        };
        recognition.onerror = () => {
          /* best effort — barge-in simply stays off if recognition fails */
        };
        recognition.onend = () => {
          rec = null;
          if (!stopped) retryTimer = window.setTimeout(boot, 250);
        };
        rec = recognition;
        recognition.start();
      } catch {
        /* ignore */
      }
    };

    boot();
    return () => {
      clearStable();
      if (retryTimer) window.clearTimeout(retryTimer);
      stopped = true;
      if (rec) {
        try {
          rec.abort();
        } catch {
          /* ignore */
        }
      }
      rec = null;
    };
  }, [active, hidden, muted, phase, stopSpeech]);

  const toggle = () => {
    setMutedWanted(false);
    if (active) {
      setWanted(false);
      return;
    }
    resetError();
    setWanted(true);
  };

  const stop = () => {
    setMutedWanted(false);
    setWanted(false);
    stopNote();
    stopSpeech();
  };

  const toggleMute = () => {
    setHeard("");
    setMutedWanted((current) => !current);
  };

  const interrupt = () => {
    if (!active) return;
    // Kill the answer being spoken AND any generation still streaming, then
    // listen for the follow-up immediately.
    stopSpeech();
    if (busy) stopChatRef.current?.();
    setMutedWanted(false);
    start();
  };

  return {
    supported,
    active,
    phase,
    heard,
    error: fatalError ? voiceNote.error : "",
    muted,
    toggleMute,
    toggle,
    stop,
    interrupt,
  };
}

/**
 * Continuous mic session — "tap the mic once, then ask question after question".
 *
 * A plain mic tap records ONE voice note and stops, so the next question needs
 * a second tap. When this loop is switched on by that same mic tap, the
 * recorder re-opens automatically once the answer stopped streaming AND any
 * spoken playback ended — the next question needs no extra tap. It reuses the
 * exact voice-note UI (recording bar, red pulsing mic, reply card): the panel
 * never swaps to the live-voice call screen, so the layout is unchanged.
 * A mic tap while the session is on closes the mic at once.
 *
 * Asking again BEFORE the answer finished works two ways (same as the live
 * voice service, but without swapping the panel to its call screen):
 *   - hands-free: while the answer is still generating or being read aloud a
 *     lightweight listener watches the mic. The assistant's own voice heard
 *     through the speaker (echo) is filtered out, a stop command
 *     ("stop" / "থামো" / "চুপ" …) silences the answer at once, and a newly
 *     spoken question cuts the answer (speech + stream) and IS the next turn —
 *     no tap, no waiting for the answer to finish;
 *   - tapping the mic mid-answer does the same thing immediately.
 */
export function useMicLoop({
  voiceNote,
  speechOutput,
  busy,
  stopChat,
  resolveLang,
  getSpokenAnswer,
  onSpokenQuestion,
}: {
  voiceNote: VoiceNoteState;
  speechOutput: SpeechOutputState;
  busy: boolean;
  /** Cancels the answer that is still streaming (useChat's stop). */
  stopChat?: () => void;
  /** Recognition language resolver for the barge-in listener. */
  resolveLang?: () => string;
  /** The answer currently being read out — lets the listener ignore our own voice. */
  getSpokenAnswer?: () => string;
  /** A new question spoken DURING thinking/speaking (hands-free barge-in). */
  onSpokenQuestion?: (text: string) => void;
}): {
  /** `true` while the session is on (mic keeps re-arming by itself). */
  active: boolean;
  /** Turn the session on and open the mic right now. */
  begin: () => void;
  /** Turn the session off and close the mic. */
  stop: () => void;
} {
  const [wanted, setWanted] = useState(false);
  const fatalError =
    voiceNote.error === "not-allowed" ||
    voiceNote.error === "unsupported" ||
    voiceNote.error === "mic-failed";
  // A fatal mic error ends the session without discarding the user's intent —
  // the next mic tap clears the error and arms again.
  const active = wanted && voiceNote.supported && !fatalError;

  const start = voiceNote.start;
  const stopNote = voiceNote.stop;
  const recording = voiceNote.recording;
  const clipPending = Boolean(voiceNote.clip);
  const speaking = speechOutput.speaking;
  const stopSpeech = speechOutput.stop;
  const resetError = voiceNote.resetError;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const stopChatRef = useRef(stopChat);
  stopChatRef.current = stopChat;
  const resolveLangRef = useRef(resolveLang);
  const spokenAnswerRef = useRef(getSpokenAnswer);
  const onSpokenQuestionRef = useRef(onSpokenQuestion);
  resolveLangRef.current = resolveLang;
  spokenAnswerRef.current = getSpokenAnswer;
  onSpokenQuestionRef.current = onSpokenQuestion;

  // Cut whatever the assistant is still doing (spoken playback and the
  // streaming answer) so the next question is accepted as a fresh turn
  // instead of being refused until the answer ends.
  const cutAnswer = () => {
    stopSpeech();
    if (busyRef.current) stopChatRef.current?.();
  };

  // Pause while the tab is hidden; resume when it becomes visible again
  // (mobile browsers suspend the mic while backgrounded anyway).
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Session off (or tab hidden) tears down the mic + playback once.
  const wasRunningRef = useRef(false);
  useEffect(() => {
    const running = active && !hidden;
    if (wasRunningRef.current && !running) {
      stopNote();
      stopSpeech();
    }
    wasRunningRef.current = running;
  }, [active, hidden, stopNote, stopSpeech]);

  // Debounced re-arm: while the session is on and nothing is streaming,
  // speaking, recording or awaiting review, open the mic again after a short
  // grace so a just-finished answer cannot be captured as the next question.
  useEffect(() => {
    if (!active || hidden) return;
    if (busy || speaking || recording || clipPending) return;
    const timer = window.setTimeout(() => start(), 420);
    return () => window.clearTimeout(timer);
  }, [active, hidden, busy, speaking, recording, clipPending, start]);

  // Hands-free barge-in — the live voice service's idea, applied to the mic
  // session without touching the UI: while the answer is still generating or
  // being read aloud a lightweight listener watches the mic. Echo of our own
  // voice is filtered out, a stop command silences the answer at once, and a
  // newly spoken question cuts the answer and is submitted as the next turn.
  const answerPhase = busy || speaking;
  useEffect(() => {
    if (!active || hidden) return;
    if (!answerPhase) return;
    // Only the recorder owns the mic's recognizer — a waiting clip does not
    // block the listener (the clip stays pending for the whole answer).
    if (recording) return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    let stopped = false;
    let locked = false;
    let rec: SpeechRecognitionLike | null = null;
    let retryTimer: number | undefined;
    let stableText = "";
    let stableTimer: number | undefined;

    const clearStable = () => {
      if (stableTimer) window.clearTimeout(stableTimer);
      stableTimer = undefined;
      stableText = "";
    };

    const halt = () => {
      stopped = true;
      clearStable();
      if (retryTimer) window.clearTimeout(retryTimer);
      if (rec) {
        try {
          rec.abort();
        } catch {
          /* ignore */
        }
        rec = null;
      }
    };

    const takeOver = (question: string) => {
      locked = true;
      clearStable();
      cutAnswer();
      halt();
      onSpokenQuestionRef.current?.(question);
    };

    const react = (text: string, isFinal: boolean) => {
      if (locked || stopped) return;
      const norm = normalizeSpoken(text);
      if (!norm) return;
      const { stop: isStop, rest } = matchStopPrefix(norm);
      if (isStop) {
        // "stop" → silence the answer at once; if they kept talking after the
        // stop word, that tail is the next question.
        locked = true;
        clearStable();
        cutAnswer();
        halt();
        if (rest.split(" ").filter((w) => w.length >= 2).length >= 2) {
          onSpokenQuestionRef.current?.(rest);
        }
        return;
      }
      const answerNorm = normalizeSpoken(spokenAnswerRef.current?.() ?? "");
      if (looksLikeEcho(norm, answerNorm)) {
        clearStable();
        return;
      }
      if (isFinal) {
        takeOver(norm);
        return;
      }
      // Interim-only recognition: browsers often never mark the utterance
      // final while the assistant is still talking. A STABLE interim — same
      // words for ~650 ms with at least two words — is treated as the user's
      // new question so they can interrupt before the answer finishes.
      if (norm.split(" ").filter((w) => w.length >= 2).length < 2) return;
      if (norm !== stableText) {
        stableText = norm;
        if (stableTimer) window.clearTimeout(stableTimer);
        stableTimer = window.setTimeout(() => {
          if (locked || stopped) return;
          takeOver(stableText);
        }, 650);
      }
    };

    const boot = () => {
      if (stopped) return;
      try {
        const recognition = new Ctor();
        recognition.lang = resolveLangRef.current?.() ?? speechLang("bn");
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        recognition.onresult = (event) => {
          let finalChunk = "";
          let interimChunk = "";
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const result = event.results[i];
            const said = result[0]?.transcript ?? "";
            if (result.isFinal) finalChunk += said;
            else interimChunk += said;
          }
          if (finalChunk.trim()) react(finalChunk, true);
          else if (interimChunk.trim()) react(interimChunk, false);
        };
        recognition.onerror = () => {
          /* best effort — barge-in simply stays off if recognition fails */
        };
        recognition.onend = () => {
          rec = null;
          if (!stopped) retryTimer = window.setTimeout(boot, 250);
        };
        rec = recognition;
        recognition.start();
      } catch {
        /* ignore */
      }
    };

    boot();
    return () => {
      clearStable();
      if (retryTimer) window.clearTimeout(retryTimer);
      stopped = true;
      if (rec) {
        try {
          rec.abort();
        } catch {
          /* ignore */
        }
      }
      rec = null;
    };
    // cutAnswer only touches refs — safe to leave out of the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, hidden, answerPhase, recording, stopSpeech]);

  // Release the mic + playback if the surface unmounts mid-session.
  useEffect(() => {
    return () => {
      stopNote();
      stopSpeech();
    };
  }, [stopNote, stopSpeech]);

  const begin = () => {
    resetError();
    setWanted(true);
    cutAnswer();
    start();
  };

  const stop = () => {
    setWanted(false);
    stopNote();
  };

  return { active, begin, stop };
}