"use client";

/**
 * Streams the assistant's answer into speech while it is still arriving.
 *
 * The chat route already streams tokens (AI SDK UI message protocol). Instead
 * of waiting for the whole answer and only THEN speaking it, this hook opens a
 * speech stream on the first token and pushes each new delta — the shared
 * player cuts complete sentences out of the buffer and speaks them, so the
 * voice starts almost immediately and stays in step with the text.
 *
 * Behaviour:
 *   - every assistant message is spoken AT MOST ONCE (keyed by message id);
 *   - a message that arrives already complete (mock / cached / instant answer,
 *     no streaming) still gets the one-shot `speak()` path;
 *   - a chat error cancels the half-spoken stream;
 *   - switching the answer mode to text (or turning live voice off) stops the
 *     speech and drops the stream;
 *   - auth/session/login are untouched — this hook never calls the network
 *     itself, it only feeds the existing speech player.
 */
import { useEffect, useRef } from "react";
import type { UIMessage } from "ai";

import { cleanAnswerText } from "@/lib/assistant/format";
import type { SpeechOutputState, SpeechStream } from "@/lib/assistant/voice";

function rawTextOf(message: UIMessage): string {
  return (message.parts ?? [])
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim();
}

/**
 * New text to feed the stream given the previous cleaned snapshot.
 * Returns null when nothing new should be spoken. Handles the case where the
 * cleaned text reshapes slightly mid-stream (e.g. a markdown `**` pair closes
 * and the markers vanish) by only emitting the genuinely new tail.
 */
function deltaFor(previous: string, next: string): string | null {
  if (next === previous) return null;
  if (next.startsWith(previous)) return next.slice(previous.length);
  let shared = 0;
  const max = Math.min(previous.length, next.length);
  while (shared < max && previous[shared] === next[shared]) shared += 1;
  return next.length > previous.length ? next.slice(shared) : null;
}

type OpenStream = { id: string; stream: SpeechStream; spokenText: string };

export function useSpokenAnswers({
  messages,
  chatStatus,
  liveActive,
  voiceTurn,
  speechOutput,
}: {
  messages: UIMessage[];
  /** useChat status: "submitted" | "streaming" | "ready" | "error" */
  chatStatus: string;
  /** Live voice always speaks its answers, regardless of the answer-mode picker. */
  liveActive: boolean;
  /**
   * True when THIS turn's question came from speech (live voice, voice note or
   * mic dictation). Typed questions get a text-only answer — never auto-spoken.
   */
  voiceTurn: boolean;
  speechOutput: SpeechOutputState;
}) {
  const spokenRef = useRef<Set<string>>(new Set());
  const streamRef = useRef<OpenStream | null>(null);

  useEffect(() => {
    // Only speech-originated turns (live voice, voice note, mic dictation) get
    // a spoken answer. A question typed into the input gets TEXT ONLY, even if
    // the saved answer mode happens to be voice/both.
    const wantsSpeech = liveActive || voiceTurn;
    if (!wantsSpeech) {
      const open = streamRef.current;
      if (open) {
        open.stream.cancel();
        streamRef.current = null;
      }
      if (speechOutput.speaking) speechOutput.stop();
      return;
    }

    const current = streamRef.current;

    // Chat error: drop whatever half-spoken stream is still open.
    if (chatStatus === "error") {
      if (current) {
        current.stream.cancel();
        streamRef.current = null;
      }
      return;
    }

    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return;
    const text = cleanAnswerText(rawTextOf(last));
    const streaming = chatStatus === "streaming" || chatStatus === "submitted";

    if (streaming) {
      if (!text) return;
      if (!current || current.id !== last.id) {
        if (current) current.stream.cancel();
        spokenRef.current.add(last.id);
        streamRef.current = {
          id: last.id,
          stream: speechOutput.openStream(last.id),
          spokenText: "",
        };
      }
      const open = streamRef.current;
      if (open && open.id === last.id) {
        const delta = deltaFor(open.spokenText, text);
        open.spokenText = text;
        if (delta) open.stream.push(delta);
      }
      return;
    }

    // Not streaming any more: if WE were streaming this message, close it out.
    if (current && current.id === last.id) {
      const delta = deltaFor(current.spokenText, text);
      if (delta) current.stream.push(delta);
      current.stream.finish();
      streamRef.current = null;
      return;
    }

    if (chatStatus !== "ready") return;
    if (!text || spokenRef.current.has(last.id)) return;
    spokenRef.current.add(last.id);
    speechOutput.speak(text, last.id);
  }, [messages, chatStatus, liveActive, voiceTurn, speechOutput]);

  // Cancel any in-flight speech stream when the surface unmounts.
  useEffect(() => {
    return () => {
      const open = streamRef.current;
      if (open) {
        open.stream.cancel();
        streamRef.current = null;
      }
    };
  }, []);
}