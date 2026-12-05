"use client";

/**
 * Staff "AI Assistant" panel (`/userDashboard/assistant`).
 *
 * A chat panel that answers questions about the signed-in employee's own
 * leads, customers, attendance, expense claims, payment entries, journal
 * entries and proposals. It talks to `/api/assistant/staff/chat`, which
 * streams in the AI SDK UI message protocol — so this component is just
 * `useChat` + rendering, no business logic.
 *
 * Layout mirrors the rest of the User dashboard: one rounded card per block,
 * the primary colour token, and the same bilingual copy switch.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { FiCpu, FiRefreshCw, FiSend, FiSquare, FiUser } from "react-icons/fi";

import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { reportClientError } from "@/lib/log/report-error";
import { staffAssistantCopyFor as clientAssistantCopyFor, type StaffAssistantCopy as ClientAssistantCopy } from "@/lib/assistant/messages";

type AssistantStatus = {
  configured: boolean;
  mockMode: boolean;
  model: string;
  endpoint?: string;
  provider?: string;
} | null;

function textOf(message: UIMessage): string {
  return (message.parts ?? [])
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim();
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="h-1.5 w-1.5 animate-pulse rounded-full bg-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]"
          style={{ animationDelay: `${index * 140}ms` }}
        />
      ))}
    </span>
  );
}

function Bubble({ role, text, copy }: { role: "user" | "assistant"; text: string; copy: ClientAssistantCopy }) {
  const isUser = role === "user";
  return (
    <div className={`flex w-full gap-2.5 ${isUser ? "flex-row-reverse" : "flex-row"}`}>
      <span
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
          isUser
            ? "border-[color-mix(in_srgb,var(--color-primary)_28%,transparent)] bg-[color-mix(in_srgb,var(--color-primary)_10%,var(--color-white))]"
            : "border-[color-mix(in_srgb,#7c3aed_28%,transparent)] bg-[color-mix(in_srgb,#7c3aed_10%,var(--color-white))]"
        } text-[color-mix(in_srgb,var(--color-primary)_75%,transparent)]`}
      >
        {isUser ? <FiUser size={13} /> : <FiCpu size={13} />}
      </span>
      <div className={`max-w-[85%] ${isUser ? "text-right" : "text-left"}`}>
        <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_48%,transparent)]">
          {isUser ? copy.you : copy.assistant}
        </div>
        <div
          className={`whitespace-pre-wrap rounded-2xl border px-3.5 py-2.5 text-[13px] leading-relaxed ${
            isUser
              ? "border-[color-mix(in_srgb,var(--color-primary)_22%,transparent)] bg-[var(--color-primary)] text-white"
              : "border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_7%,var(--color-white))] text-[color-mix(in_srgb,var(--color-primary)_88%,transparent)]"
          }`}
        >
          {text}
        </div>
      </div>
    </div>
  );
}

export default function StaffAssistantView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = clientAssistantCopyFor(language);

  const [status, setStatus] = useState<AssistantStatus>(null);
  const [statusError, setStatusError] = useState("");
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const { messages, sendMessage, setMessages, status: chatStatus, stop, error } = useChat({
    transport: new DefaultChatTransport({ api: "/api/assistant/staff/chat" }),
    onError: (chatError: Error) => {
      reportClientError({
        scope: "staff-assistant",
        message: chatError.message || "assistant request failed",
        detail: language,
      });
    },
  });

  const busy = chatStatus === "submitted" || chatStatus === "streaming";

  // A records answer that replaced a failed model call is an incident worth
  // recording: the browser console gets it, and `reportClientError` forwards it
  // to the ERP Error Log at /desk/system/error-log — once per message.
  const reportedFallbacks = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const message of messages) {
      if (message.role !== "assistant") continue;

      const text = textOf(message);
      const marker =
        (["AI মডেলের সাথে সংযোগ করা যায়নি", "AI মডেলের সংযোগ বিচ্ছিন্ন হয়েছে"].find((m) => text.includes(m))) ||
        (text.includes("the AI model could not be reached") ? "the AI model could not be reached" : "");
      if (!marker || reportedFallbacks.current.has(message.id)) continue;

      reportedFallbacks.current.add(message.id);
      const reason = (text.split(marker)[1]?.match(/^\s*\(([^)]{1,160})\)/) || [])[1] || "";
      reportClientError({
        scope: "staff-assistant:fallback",
        message: `Assistant answered from records — ${reason || "model unavailable"}`,
        detail: {
          marker,
          reason,
          messageId: message.id,
          model: status?.model ?? "",
          endpoint: status?.endpoint ?? "",
          provider: status?.provider ?? "",
        },
      });
    }
  }, [messages, status]);

  // Ask the server whether it can actually answer (model configured / demo).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/assistant/staff/chat", { cache: "no-store" });
        if (!response.ok) throw new Error(`status ${response.status}`);
        const payload = (await response.json()) as {
          configured?: boolean;
          mockMode?: boolean;
          model?: string;
          endpoint?: string;
          provider?: string;
        };
        if (!cancelled) {
          setStatus({
            configured: Boolean(payload.configured),
            mockMode: Boolean(payload.mockMode),
            model: String(payload.model || ""),
            endpoint: String(payload.endpoint || ""),
            provider: String(payload.provider || ""),
          });
        }
      } catch (probeError) {
        if (!cancelled) {
          setStatus({ configured: false, mockMode: false, model: "", endpoint: "" });
          setStatusError(probeError instanceof Error ? probeError.message : "status check failed");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep the newest message in view while the answer streams in.
  const lastSignature = useMemo(() => {
    const last = messages[messages.length - 1];
    return last ? `${messages.length}:${textOf(last).length}` : "0";
  }, [messages]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [lastSignature]);

  // Plain function on purpose: `sendMessage` from useChat is re-created by the
  // hook, and the React Compiler lint rejects a manual useCallback around it.
  function submit(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setDraft("");
    void sendMessage({ text: trimmed });
    inputRef.current?.focus();
  }

  const disabled = status !== null && !status.configured;
  const showEmpty = messages.length === 0;

  return (
    <section className="flex flex-col gap-4">
      <div className="rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_7%,var(--color-white))] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[var(--color-primary)]">
              <FiCpu size={16} />
            </span>
            <h2 className="text-[15px] font-semibold">{copy.heading}</h2>
            {status?.mockMode ? (
              <span className="rounded-full border border-[color-mix(in_srgb,#f59e0b_35%,transparent)] bg-[color-mix(in_srgb,#f59e0b_12%,transparent)] px-2 py-0.5 text-[10px] font-semibold text-[#92400e]">
                DEMO
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {messages.length > 0 ? (
              <button
                type="button"
                onClick={() => setMessages([])}
                className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] px-3 py-1.5 text-[11.5px] font-medium text-[color-mix(in_srgb,var(--color-primary)_75%,transparent)] transition hover:bg-[color-mix(in_srgb,var(--color-primary)_7%,transparent)]"
              >
                <FiRefreshCw size={12} /> {copy.clear}
              </button>
            ) : null}
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="rounded-full border border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] px-3 py-1.5 text-[11.5px] font-medium text-[color-mix(in_srgb,var(--color-primary)_75%,transparent)]"
              >
                ←
              </button>
            ) : null}
          </div>
        </div>
        <p className="mt-1.5 max-w-3xl text-[12px] text-[color-mix(in_srgb,var(--color-primary)_58%,transparent)]">
          {copy.subtitle}
        </p>
        {status && !status.mockMode && status.model ? (
          <p className="mt-1 text-[10.5px] text-[color-mix(in_srgb,var(--color-primary)_42%,transparent)]">
            {copy.modelLabel}: <span className="font-medium">{status.model}</span>
            {status.provider && !status.mockMode ? <span> · {status.provider}</span> : null}
            {status.endpoint ? <span> · {status.endpoint}</span> : null}
          </p>
        ) : null}
      </div>

      {disabled ? (
        <div className="rounded-3xl border border-[color-mix(in_srgb,#f59e0b_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_10%,var(--color-white))] p-4">
          <h3 className="text-[13px] font-semibold text-[#92400e]">{copy.notConfiguredTitle}</h3>
          <p className="mt-1 text-[12px] text-[#92400e]">{copy.notConfiguredBody}</p>
        </div>
      ) : null}

      <div className="rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] p-3.5">
        <div
          ref={scrollRef}
          className="flex max-h-[54vh] min-h-[340px] flex-col gap-3.5 overflow-y-auto px-1 py-1.5"
        >
          {showEmpty ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[color-mix(in_srgb,#7c3aed_12%,var(--color-white))] text-[#7c3aed]">
                <FiCpu size={18} />
              </span>
              <h3 className="text-[13.5px] font-semibold">{copy.emptyTitle}</h3>
              <p className="max-w-md text-[12px] text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">
                {copy.emptyBody}
              </p>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                {copy.suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    disabled={disabled}
                    onClick={() => submit(suggestion)}
                    className="rounded-full border border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_7%,var(--color-white))] px-3 py-1.5 text-[11.5px] font-medium text-[color-mix(in_srgb,var(--color-primary)_78%,transparent)] transition hover:bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)] disabled:opacity-50"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((message) => {
              const text = textOf(message);
              if (!text) return null;
              return (
                <Bubble
                  key={message.id}
                  role={message.role === "user" ? "user" : "assistant"}
                  text={text}
                  copy={copy}
                />
              );
            })
          )}

          {chatStatus === "submitted" ? (
            <div className="flex items-center gap-2 px-1 text-[11.5px] text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">
              <TypingDots /> {copy.thinking}
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="mt-2 rounded-2xl border border-[color-mix(in_srgb,#ef4444_25%,transparent)] bg-[color-mix(in_srgb,#ef4444_8%,var(--color-white))] px-3 py-2 text-[11.5px] text-[#b91c1c]">
            <span className="font-semibold">{copy.errorTitle}.</span> {copy.errorBody}
          </div>
        ) : null}
        {statusError ? (
          <p className="mt-1 px-1 text-[10.5px] text-[color-mix(in_srgb,var(--color-primary)_45%,transparent)]">
            {statusError}
          </p>
        ) : null}

        <form
          className="mt-3 flex items-end gap-2 border-t border-[color-mix(in_srgb,var(--color-primary)_10%,transparent)] pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit(draft);
          }}
        >
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit(draft);
              }
            }}
            rows={1}
            disabled={disabled}
            placeholder={copy.placeholder}
            aria-label={copy.placeholder}
            data-no-translate
            className="max-h-28 min-h-[42px] w-full resize-none rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_16%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_5%,var(--color-white))] px-3.5 py-2.5 text-[13px] outline-none transition focus:border-[color-mix(in_srgb,var(--color-primary)_45%,transparent)] disabled:opacity-60"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => void stop()}
              className="inline-flex h-[42px] items-center gap-1.5 rounded-2xl border border-[color-mix(in_srgb,#ef4444_30%,transparent)] px-3.5 text-[12px] font-semibold text-[#b91c1c]"
            >
              <FiSquare size={12} /> {copy.stop}
            </button>
          ) : (
            <button
              type="submit"
              disabled={disabled || !draft.trim()}
              className="inline-flex h-[42px] items-center gap-1.5 rounded-2xl bg-[var(--color-primary)] px-4 text-[12px] font-semibold text-white transition disabled:opacity-45"
            >
              <FiSend size={13} /> {copy.send}
            </button>
          )}
        </form>
        <p className="mt-1.5 px-1 text-[10.5px] text-[color-mix(in_srgb,var(--color-primary)_42%,transparent)]">
          {copy.disclaimer}
        </p>
      </div>
    </section>
  );
}
