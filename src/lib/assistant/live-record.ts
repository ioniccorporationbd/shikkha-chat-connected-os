"use client";

/**
 * Records EVERY AI-assistant conversation (typed chat, voice notes and live
 * voice calls) into the user's `AI Conversation Log` doctype (never a Help
 * Desk ticket) through `POST /api/assistant/conversation`.
 *
 * The hook watches the chat `messages`. As soon as a reply is finished
 * (`busy` false) the whole transcript so far is sent once — the first call
 * inserts the log, later calls pass the doc name back so the backend appends
 * only the new turns (one log per chat, no duplicates, idempotent).
 * Fire-and-forget: a failed record never breaks the chat.
 */
import { useEffect, useRef, useState } from "react";
import type { UIMessage } from "ai";

export type RecordedTurn = {
  role: "user" | "assistant";
  text: string;
};

export type ConversationRecorderOptions = {
  /** True while a reply is being generated (submit/stream) — recording waits. */
  busy: boolean;
  /** Live-voice loop on/off (`useLiveVoice().active`). */
  liveActive: boolean;
  /** UI language at the time the transcript is sent ("bn" | "en"). */
  language: string;
  /** Current chat messages (`useChat().messages`). */
  messages: UIMessage[];
  /** Extract the plain text of one message. */
  textOf: (message: UIMessage) => string;
  /** Called when the record request fails (reported to ERP Error Log). */
  onError?: (error: unknown) => void;
};

const RECORD_API = "/api/assistant/conversation";
const MAX_TURN_CHARS = 4000;

function turnsOf(messages: UIMessage[], textOf: (message: UIMessage) => string): RecordedTurn[] {
  const turns: RecordedTurn[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const text = (textOf(message) || "").trim();
    if (!text) continue;
    turns.push({ role: message.role, text: text.slice(0, MAX_TURN_CHARS) });
  }
  return turns;
}

/** Cheap fingerprint of the transcript — length + char count per turn. */
function signatureOf(turns: RecordedTurn[]): string {
  return turns.map((turn) => `${turn.role[0]}${turn.text.length}`).join(",");
}

export function useConversationRecorder({
  busy,
  liveActive,
  language,
  messages,
  textOf,
  onError,
}: ConversationRecorderOptions): void {
  /** `AI Conversation Log` doc name returned by the first POST (append target). */
  const conversationRef = useRef<string | null>(null);
  /** Signature of the turns the backend already has. */
  const sentSigRef = useRef("");
  const inFlightRef = useRef(false);
  /** Latest computed transcript, so an in-flight post can be followed up. */
  const latestTurnsRef = useRef<RecordedTurn[]>([]);
  const liveSeenRef = useRef(false);
  const startedAtRef = useRef("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (liveActive) {
      liveSeenRef.current = true;
      if (!startedAtRef.current) startedAtRef.current = new Date().toISOString();
    }
  }, [liveActive]);

  useEffect(() => {
    const turns = turnsOf(messages, textOf);
    latestTurnsRef.current = turns;
    if (busy) return;
    // Record only real conversations (at least one user turn).
    if (!turns.some((turn) => turn.role === "user")) return;
    const signature = signatureOf(turns);
    if (!signature || signature === sentSigRef.current || inFlightRef.current) return;

    if (!startedAtRef.current) startedAtRef.current = new Date().toISOString();
    const source = liveSeenRef.current || liveActive ? "live-voice" : "chat";
    inFlightRef.current = true;

    void fetch(RECORD_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation: conversationRef.current || undefined,
        turns,
        language,
        source,
        startedAt: startedAtRef.current,
        endedAt: new Date().toISOString(),
      }),
      keepalive: true,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`conversation record failed (${response.status})`);
        const payload = (await response.json().catch(() => null)) as
          | { success?: boolean; data?: { conversation?: { name?: string } } }
          | null;
        const name = payload?.data?.conversation?.name;
        if (typeof name === "string" && name) conversationRef.current = name;
        sentSigRef.current = signature;
        // A newer turn landed while this request was in flight → send it too.
        if (signatureOf(latestTurnsRef.current) !== signature) setTick((value) => value + 1);
      })
      .catch((error: unknown) => onError?.(error))
      .finally(() => {
        inFlightRef.current = false;
      });
  }, [busy, liveActive, language, messages, textOf, onError, tick]);
}
