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
import { useCallback, useEffect, useRef, useState } from "react";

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
  return typeof window !== "undefined" && "speechSynthesis" in window;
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
  onFinal,
  onError,
  autoStopAfterFinal = false,
}: {
  language: string;
  onFinal: (text: string) => void;
  onError?: (message: string) => void;
  autoStopAfterFinal?: boolean;
}): SpeechInputState {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onFinalRef = useRef(onFinal);
  const onErrorRef = useRef(onError);
  onFinalRef.current = onFinal;
  onErrorRef.current = onError;
  const langRef = useRef(language);
  langRef.current = language;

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
    recognition.lang = speechLang(langRef.current);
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

  return { supported: getRecognitionCtor() != null, listening, interim, error, start, stop, toggle };
}

/* ------------------------------------------------------------------ */
/* speechSynthesis (voice output)                                      */
/* ------------------------------------------------------------------ */

export type SpeechOutputState = {
  supported: boolean;
  speaking: boolean;
  speak: (text: string) => void;
  stop: () => void;
};

function pickVoice(lang: string): SpeechSynthesisVoice | null {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const primary = lang.split("-")[0].toLowerCase();
  return (
    voices.find((voice) => voice.lang?.toLowerCase() === lang.toLowerCase()) ??
    voices.find((voice) => voice.lang?.toLowerCase().startsWith(primary)) ??
    null
  );
}

export function useSpeechOutput(language: string): SpeechOutputState {
  const [speaking, setSpeaking] = useState(false);
  const langRef = useRef(language);
  langRef.current = language;

  const stop = useCallback(() => {
    if (!("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
    setSpeaking(false);
  }, []);

  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) return;
    const clean = (text || "").trim();
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
    // Read the answer in ITS OWN language, not the dashboard's: a Bangla answer
    // is spoken with a Bangla voice even on an English UI, and English answers
    // stay English on a Bangla UI.
    const lang = detectSpeechLang(clean, langRef.current);
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = lang;
    const voice = pickVoice(lang);
    if (voice) utterance.voice = voice;
    utterance.rate = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeaking(false);
    }
  }, []);

  // Cancel speech on unmount so it doesn't keep reading after navigating away.
  useEffect(() => {
    return () => {
      if ("speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  return { supported: speechOutputSupported(), speaking, speak, stop };
}
