"use client";

/**
 * Voice support for the AI Assistant panels — browser-native, zero backend.
 *
 * - Voice INPUT  (speech-to-text): the Web Speech API's `SpeechRecognition`
 *   transcribes what the user says into text, which is then sent through the
 *   EXISTING `/api/assistant/chat` endpoint exactly like a typed question.
 * - Voice OUTPUT (text-to-speech): `speechSynthesis` reads the assistant's
 *   answer aloud.
 *
 * No API keys, no server changes, no effect on auth/session/login: the browser
 * does both halves locally.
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
/* speechSynthesis (voice output)                                      */
/* ------------------------------------------------------------------ */

export type SpeechOutputState = {
  supported: boolean;
  speaking: boolean;
  /** id of the source currently being spoken (lets each card light up only its own player). */
  activeId: string | null;
  speak: (text: string, id?: string) => void;
  stop: () => void;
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

export function useSpeechOutput(language: string): SpeechOutputState {
  const [speaking, setSpeaking] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const langRef = useRef(language);
  langRef.current = language;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const queueRef = useRef<string[]>([]);
  const cancelledRef = useRef(false);

  const setId = useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveId(id);
  }, []);

  const cancelAll = useCallback(() => {
    cancelledRef.current = true;
    queueRef.current = [];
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

  // Speak purely with the browser's speechSynthesis (offline). Used when a
  // native voice for the language exists, and as the last-resort fallback.
  const speakNative = useCallback((clean: string, lang: string) => {
    if (!("speechSynthesis" in window)) {
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = lang;
    utterance.rate = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    ensureVoices().then((voices) => {
      const voice = voiceFromList(voices, lang);
      if (voice) utterance.voice = voice;
      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        setSpeaking(false);
      }
    });
  }, []);

  // Speak via a keyless network TTS (Google translate_tts). This is what makes
  // a Bangla answer actually sound Bangla on machines (e.g. Windows Chrome)
  // that have NO Bangla voice installed — the reported bug. Long text is split
  // into small chunks (the endpoint caps the query length) and played in order.
  const speakNetwork = useCallback(
    (clean: string, tl: string, onFail: () => void) => {
      const chunks = chunkForTts(clean, 180);
      if (!chunks.length) {
        onFail();
        return;
      }
      cancelledRef.current = false;
      queueRef.current = chunks.slice();
      let failed = false;

      const playNext = () => {
        if (cancelledRef.current || failed) return;
        const next = queueRef.current.shift();
        if (!next) {
          audioRef.current = null;
          setSpeaking(false);
          return;
        }
        const url =
          "/api/assistant/tts?lang=" +
          encodeURIComponent(tl) +
          "&text=" +
          encodeURIComponent(next);
        const audio = new Audio(url);
        audio.preload = "auto";
        audio.onended = () => playNext();
        audio.onerror = () => {
          if (failed) return;
          failed = true;
          audioRef.current = null;
          onFail();
        };
        audioRef.current = audio;
        audio.play().catch(() => {
          if (failed) return;
          failed = true;
          audioRef.current = null;
          onFail();
        });
      };
      playNext();
    },
    [],
  );

  const speak = useCallback(
    (text: string, id?: string) => {
      const clean = (text || "").trim();
      if (!clean) return;
      cancelAll();
      cancelledRef.current = false;
      setId(id ?? null);
      setSpeaking(true);

      // Read the answer in ITS OWN language, not the dashboard's: a Bangla
      // answer is spoken with a Bangla voice even on an English UI, and English
      // answers stay English on a Bangla UI.
      const lang = detectSpeechLang(clean, langRef.current);
      const tl = lang.toLowerCase().startsWith("bn") ? "bn" : "en";

      if (!("speechSynthesis" in window)) {
        speakNetwork(clean, tl, () => setSpeaking(false));
        return;
      }

      // Prefer a real native voice for this language (offline, instant). If the
      // machine has none (very common for Bangla on Windows), fall back to
      // network TTS so the answer is still spoken in the right language instead
      // of being read aloud in English by the default voice.
      ensureVoices().then((voices) => {
        if (cancelledRef.current) return;
        const voice = voiceFromList(voices, lang);
        if (voice) {
          speakNative(clean, lang);
        } else {
          speakNetwork(clean, tl, () => speakNative(clean, lang));
        }
      });
    },
    [cancelAll, setId, speakNative, speakNetwork],
  );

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

  return { supported: speechOutputSupported(), speaking, activeId, speak, stop };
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
  error: string;
  start: () => void;
  stop: () => void;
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
}: {
  language: string;
  resolveLang?: () => string;
  /** Called when a spoken question auto-finalizes after silence so the surface
   *  can send it as a normal turn (no manual Send tap). */
  onAutoSubmit?: () => void;
}): VoiceNoteState {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [clip, setClip] = useState<VoiceClip | null>(null);
  const [transcript, setTranscript] = useState("");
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
  }, [onAutoSubmit]);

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
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
      recognitionRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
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
    setClip(null);
    setTranscript("");
    setElapsedMs(0);
    setError("");
  }, []);

  const consume = useCallback(() => {
    setClip(null);
    setTranscript("");
    setElapsedMs(0);
    setError("");
    setAutoSubmitTick(0);
  }, []);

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
    setElapsedMs(0);
    autoSubmitFlagRef.current = false;
    autoSubmitFiredRef.current = 0;
    setAutoSubmitTick(0);

    // 1) Silent transcript (best-effort): captured for the `text` half of the turn.
    const Ctor = getRecognitionCtor();
    if (Ctor) {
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
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const result = event.results[i];
            if (result.isFinal) finalChunk += result[0]?.transcript ?? "";
          }
          const clean = finalChunk.trim();
          if (clean) {
            setTranscript((prevText) => (prevText ? `${prevText} ${clean}` : clean));
          }
        };
        recognition.onerror = () => {
          /* transcript is best-effort; the clip still records */
        };
        recognitionRef.current = recognition;
        recognition.start();
      } catch {
        recognitionRef.current = null;
      }
    }

    // 2) The audible clip (required): shown as the composer's voice note.
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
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
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);
            audioCtxRef.current = audioCtx;
            analyserRef.current = analyser;
            speechStartedRef.current = false;
            lastVoiceAtRef.current = 0;
            const samples = new Uint8Array(analyser.fftSize);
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
    if (!transcript.trim()) return;
    // Fire at most once per finalized recording, even if a late recognition
    // chunk lands after this effect first runs.
    if (autoSubmitFiredRef.current === autoSubmitTick) return;
    autoSubmitFiredRef.current = autoSubmitTick;
    onAutoSubmitRef.current?.();
  }, [autoSubmitTick, clip, transcript]);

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

  return { supported, recording, elapsedMs, clip, transcript, error, start, stop, clear, consume };
}

/* ------------------------------------------------------------------ */
/* Live voice conversation (voice-in → voice-out loop)                  */
/* ------------------------------------------------------------------ */

export type LiveVoiceState = {
  /** `true` only when BOTH the mic recorder AND the speaker are available. */
  supported: boolean;
  /** `true` while the hands-free loop is switched on. */
  active: boolean;
  /** Flip the loop on/off (off also stops the mic + any playback at once). */
  toggle: () => void;
  /** Force it off without going through `toggle`. */
  stop: () => void;
};

/**
 * ChatGPT-style live voice chat: one switch turns the assistant into a
 * continuous voice conversation —
 *
 *   switch on → mic arms → you speak (silence auto-submits) → the answer is
 *   spoken aloud → when playback ends the mic re-arms → repeat.
 *   switch off → the mic and any in-flight playback stop immediately.
 *
 * `busy` is the chat status (`submitted` / `streaming`): the loop NEVER opens
 * the mic while a request is in flight, so it can't collide with a running
 * turn and never touches auth/session/login.
 *
 * Re-arming is edge-based — once on enable, then once per finished answer —
 * NOT on a generic "idle": idle also occurs in the micro-gap right after an
 * auto-submit and would double-arm (the recorder has no double-start guard).
 */
export function useLiveVoice({
  voiceNote,
  speechOutput,
  busy,
}: {
  voiceNote: VoiceNoteState;
  speechOutput: SpeechOutputState;
  busy: boolean;
}): LiveVoiceState {
  const supported = voiceNote.supported && speechOutput.supported;
  const [active, setActive] = useState(false);

  const start = voiceNote.start;
  const stopNote = voiceNote.stop;
  const recording = voiceNote.recording;
  const stopSpeech = speechOutput.stop;
  const speaking = speechOutput.speaking;

  // Previous-value refs, synced inside the effect, so it only acts on the
  // transitions we care about (enable, playback-end) and never re-arms twice.
  const prevActiveRef = useRef(false);
  const prevSpeakingRef = useRef(false);

  useEffect(() => {
    const wasActive = prevActiveRef.current;
    const wasSpeaking = prevSpeakingRef.current;
    prevActiveRef.current = active;
    prevSpeakingRef.current = speaking;

    if (!active) {
      // Turning off: stop the mic AND any playback, once, on the falling edge.
      if (wasActive) {
        stopNote();
        stopSpeech();
      }
      return;
    }
    if (!supported) return;

    const justEnabled = active && !wasActive;
    const answerEnded = wasSpeaking && !speaking;
    if (!justEnabled && !answerEnded) return;

    // Never re-open the mic while a request streams or while already recording.
    if (busy || recording) return;

    start();
  }, [active, supported, busy, speaking, recording, start, stopNote, stopSpeech]);

  useEffect(() => {
    return () => {
      stopNote();
      stopSpeech();
    };
  }, [stopNote, stopSpeech]);

  const toggle = useCallback(() => {
    setActive((prev) => !prev);
  }, []);

  const stop = useCallback(() => {
    setActive(false);
  }, []);

  return { supported, active, toggle, stop };
}
