"use client";

/**
 * Records a finished live-voice conversation into the user's `AI Conversation
 * Log` doctype (never a Help Desk ticket) through
 * `POST /api/assistant/conversation`.
 *
 * The hook watches `active` (the live-voice loop on/off switch). When a call
 * ends, every user/assistant message produced since the call started is sent
 * once — fire-and-forget, so a failed record never breaks the chat.
 */
import { useEffect, useRef } from "react";
import type { UIMessage } from "ai";

export type RecordedTurn = {
  role: "user" | "assistant";
  text: string;
};

export type LiveVoiceRecorderOptions = {
  /** Live-voice loop on/off (`useLiveVoice().active`). */
  active: boolean;
  /** UI language at the time the call ends ("bn" | "en"). */
  language: string;
  /** Current chat messages (`useChat().messages`). */
  messages: UIMessage[];
  /** Extract the plain text of one message. */
  textOf: (message: UIMessage) => string;
  /** Called when the record request fails (reported to ERP Error Log). */
  onError?: (error: unknown) => void;
};

const RECORD_API = "/api/assistant/conversation";

export function useLiveVoiceRecorder({
  active,
  language,
  messages,
  textOf,
  onError,
}: LiveVoiceRecorderOptions): void {
  // Message count when the call started (`null` while no call is running).
  const startIndexRef = useRef<number | null>(null);
  const startedAtRef = useRef("");

  useEffect(() => {
    if (active) {
      if (startIndexRef.current === null) {
        startIndexRef.current = messages.length;
        startedAtRef.current = new Date().toISOString();
      }
      return;
    }
    const startIndex = startIndexRef.current;
    if (startIndex === null) return;
    startIndexRef.current = null;

    const turns: RecordedTurn[] = [];
    for (const message of messages.slice(startIndex)) {
      if (message.role !== "user" && message.role !== "assistant") continue;
      const text = (textOf(message) || "").trim();
      if (!text) continue;
      turns.push({ role: message.role, text: text.slice(0, 4000) });
    }
    // Record only real conversations (at least one spoken/typed question).
    if (!turns.some((turn) => turn.role === "user")) return;

    void fetch(RECORD_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        turns,
        language,
        source: "live-voice",
        startedAt: startedAtRef.current,
        endedAt: new Date().toISOString(),
      }),
      keepalive: true,
    })
      .then(async (response) => {
        if (response.ok) return;
        throw new Error(`conversation record failed (${response.status})`);
      })
      .catch((error: unknown) => onError?.(error));
  }, [active, language, messages, textOf, onError]);
}
