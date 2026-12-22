"use client";

/**
 * Customer "AI Assistant" panel (`/clientDashboard/assistant`).
 *
 * A chat panel that answers questions about the signed-in customer's own
 * tickets, payments and proposals. It talks to `/api/assistant/chat`, which
 * streams in the AI SDK UI message protocol — so this component is just
 * `useChat` + rendering, no business logic.
 *
 * Layout mirrors the rest of the client dashboard: one rounded card per block,
 * the client primary colour token, and the same bilingual copy switch.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import Image from "next/image";
import { FiArrowUp, FiFile, FiImage, FiPlus, FiRefreshCw, FiSquare, FiUser, FiX } from "react-icons/fi";
import { MdGraphicEq } from "react-icons/md";

import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { reportClientError } from "@/lib/log/report-error";
import { clientAssistantCopyFor, type ClientAssistantCopy } from "@/lib/assistant/messages";
import { attachmentPartsOf, buildClipPart, buildFileParts, formatBytes, MAX_ATTACHMENTS, MAX_FILE_BYTES, type FileUIPart } from "@/lib/assistant/attachments";
import { cleanAnswerText } from "@/lib/assistant/format";
import { useSpokenAnswers } from "@/lib/assistant/voice-stream";
import { AnswerModePicker, LiveVoiceCallScreen, MicButton, MicLangPicker, VoiceNoteChip, VoiceNoteRecordingBar, VoiceOptionsClose, VoiceReplyCard } from "@/components/assistant/VoiceControls";
import {
  loadAnswerMode,
  saveAnswerMode,
  loadMicLang,
  saveMicLang,
  resolveMicLang,
  wantsSpokenAnswer,
  wantsTextAnswer,
  useSpeechInput,
  useSpeechOutput,
  useVoiceNote,
  useLiveVoice,
  useMicLoop,
  type AnswerMode,
  type MicLang,
  type SpeechInputState,
  type SpeechOutputState,
} from "@/lib/assistant/voice";
import { useConversationRecorder } from "@/lib/assistant/live-record";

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

function FilePartChip({ file }: { file: FileUIPart }) {
  const isImage = (file.mediaType || "").startsWith("image/");
  const isAudio = (file.mediaType || "").startsWith("audio/");
  if (isAudio) {
    // A recorded voice note sent with the turn: the bubble shows its transcript
    // only — the assistant's voice reply card carries the audio player.
    return null;
  }
  if (isImage) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={file.url}
        alt={file.filename || "attachment"}
        className="h-20 w-20 rounded-xl border border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] object-cover"
      />
    );
  }
  return (
    <span className="inline-flex max-w-[200px] items-center gap-1.5 rounded-xl border border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_6%,var(--color-white))] px-2 py-1.5 text-[11px] text-[color-mix(in_srgb,var(--color-primary)_80%,transparent)]">
      <FiFile size={12} />
      <span className="truncate">{file.filename || "file"}</span>
    </span>
  );
}

function Bubble({ role, text, files, copy, speakOutput, answerMode, cardId, voiceTurn }: { role: "user" | "assistant"; text: string; files?: FileUIPart[]; copy: ClientAssistantCopy; speakOutput?: SpeechOutputState; answerMode: AnswerMode; cardId: string; voiceTurn: boolean }) {
  const isUser = role === "user";
  // Assistant answers render as plain text; strip any markdown/HTML the model
  // leaked (e.g. **id**, <strong>, ## headings) so tags never show literally.
  const shown = isUser ? text : cleanAnswerText(text);
  // When "voice" or "both" is chosen (and the browser can speak), the assistant
  // answer renders as a voice reply card instead of a plain text bubble. "both"
  // keeps the text inside the card; "voice" hides the text and only plays audio.
  // Text answers stay plain text — the voice-reply card (with its waveform
  // player) is shown only when the question itself was spoken (live voice).
  const voiceCard =
    !isUser && !!shown && !!speakOutput?.supported && wantsSpokenAnswer(answerMode) && voiceTurn
      ? { showText: wantsTextAnswer(answerMode) }
      : null;
  return (
    <div className={`flex w-full gap-2.5 ${isUser ? "flex-row-reverse" : "flex-row"}`}>
      <span
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
          isUser
            ? "border-[color-mix(in_srgb,var(--color-primary)_28%,transparent)] bg-[color-mix(in_srgb,var(--color-primary)_10%,var(--color-white))]"
            : "border-[color-mix(in_srgb,#7c3aed_28%,transparent)] bg-[color-mix(in_srgb,#7c3aed_10%,var(--color-white))]"
        } text-[color-mix(in_srgb,var(--color-primary)_75%,transparent)]`}
      >
        {isUser ? <FiUser size={13} /> : <Image src="/icons/icon-192.png" alt="Shikkha Chat" width={28} height={28} className="h-6 w-6 rounded-full object-cover" />}
      </span>
      <div className={`max-w-[85%] ${isUser ? "text-right" : "text-left"}`}>
        <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_48%,transparent)]">
          {isUser ? copy.you : copy.assistant}
        </div>
        {files && files.some((file) => !(file.mediaType || "").startsWith("audio/")) ? (
          <div className={`mb-1.5 flex flex-wrap gap-1.5 ${isUser ? "justify-end" : "justify-start"}`}>
            {files.map((file, index) => (
              <FilePartChip key={index} file={file} />
            ))}
          </div>
        ) : null}
        {shown && voiceCard && speakOutput ? (
          <VoiceReplyCard text={shown} output={speakOutput} copy={copy} variant="dashboard" showText={voiceCard.showText} cardId={cardId} />
        ) : shown ? (
          <div
            className={`whitespace-pre-wrap rounded-2xl border px-3.5 py-2.5 text-[13px] leading-relaxed ${
              isUser
                ? "border-[color-mix(in_srgb,var(--color-primary)_22%,transparent)] bg-[var(--color-primary)] text-white"
                : "border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_7%,var(--color-white))] text-[color-mix(in_srgb,var(--color-primary)_88%,transparent)]"
            }`}
          >
            {shown}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function ClientAssistantView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = clientAssistantCopyFor(language);

  const [status, setStatus] = useState<AssistantStatus>(null);
  const [statusError, setStatusError] = useState("");
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [attachments, setAttachments] = useState<File[]>([]);
  const [attachError, setAttachError] = useState("");
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // ── Voice ────────────────────────────────────────────────────────────
  // Answer mode (text / voice / both) persists per browser; voice input turns
  // speech into the draft, and completed answers are read aloud when the mode
  // asks for voice. All local — no server/API-key/auth involvement.
  const [answerMode, setAnswerMode] = useState<AnswerMode>("text");
  // Recognizer language for dictation: "অটো" follows the conversation, or the
  // user forces English / বাংলা. Resolved fresh at each mic session so spoken
  // English lands as English text and spoken Bangla as Bangla text.
  const [micLang, setMicLang] = useState<MicLang>("bn");
  // The two voice option drop-downs stay hidden until the user taps the mic
  // icon, keeping the composer clean for text-only use.
  const [showVoiceOptions, setShowVoiceOptions] = useState(false);
  // Dedicated Gemini-style voice screen (opened by the live-voice toggle).
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const lastUserTextRef = useRef("");
  const speechOutput = useSpeechOutput(language);
  // True when the current question came from speech (typed questions get a
  // text-only answer).
  const [voiceTurn, setVoiceTurn] = useState(false);
  const dictatedRef = useRef(false);
  const speechInput = useSpeechInput({
    language,
    resolveLang: () =>
      resolveMicLang(micLang, {
        draft: draftRef.current,
        lastMessage: lastUserTextRef.current,
        uiLanguage: language,
      }),
    onFinal: (text) => {
      dictatedRef.current = true;
      setDraft((prev) => (prev ? `${prev.trim()} ${text}`.trim() : text));
      // Enter-to-send users expect to send right after speaking.
      inputRef.current?.focus();
    },
    onError: (message) => {
      if (message === "not-allowed" || message === "service-not-allowed") {
        setAttachError(copy.voiceError);
      }
    },
  });
  // Recording the question as a real VOICE clip (MediaRecorder) so the input
  // shows a playable voice note instead of dumped text. The spoken words are
  // still transcribed silently and travel as the turn's `text` so the records
  // answer stays correct; the clip rides along as a display-only audio part.
  // Falls back to classic dictation when the browser cannot record.
  const liveActiveRef = useRef(false);
  const micLoopActiveRef = useRef(false);
  const voiceNote = useVoiceNote({
    language,
    resolveLang: () =>
      resolveMicLang(micLang, {
        draft: draftRef.current,
        lastMessage: lastUserTextRef.current,
        uiLanguage: language,
      }),
    // Silence auto-stop hands the just-recorded question here; reuse submit so
    // auth, guards, consume() and the guest path all stay in one place.
    onAutoSubmit: () => {
      // Recorded while an answer was still streaming (ask-before-finish):
      // cancel that answer, then send this question as a fresh turn.
      if (busy) {
        void stop();
        window.setTimeout(() => void submit("", true), 60);
        return;
      }
      void submit("");
    },
    // Live voice / continuous mic: drop an empty (word-less) recording so the
    // listening loop re-arms instead of parking a silent clip in the composer.
    shouldDiscardEmpty: () => liveActiveRef.current || micLoopActiveRef.current,
  });
  useEffect(() => {
    setAnswerMode(loadAnswerMode());
    setMicLang(loadMicLang());
  }, []);
  const changeAnswerMode = (mode: AnswerMode) => {
    setAnswerMode(mode);
    saveAnswerMode(mode);
    if (mode === "text") speechOutput.stop();
  };
  // Clicking the voice (mic) icon puts the assistant into TEXT + VOICE replies:
  // a spoken question gets a voice-reply card (text + waveform player) even when
  // the saved preference is text-only. Not persisted — typed turns keep text.
  const activateVoiceInput = () => {
    setShowVoiceOptions(true);
    setAnswerMode((prev) => (prev === "text" ? "both" : prev));
  };
  const changeMicLang = (mode: MicLang) => {
    setMicLang(mode);
    saveMicLang(mode);
  };

  const { messages, sendMessage, setMessages, status: chatStatus, stop, error } = useChat({
    transport: new DefaultChatTransport({ api: "/api/assistant/chat" }),
    onError: (chatError: Error) => {
      reportClientError({
        scope: "client-assistant",
        message: chatError.message || "assistant request failed",
        detail: language,
      });
    },
  });

  const busy = chatStatus === "submitted" || chatStatus === "streaming";

  // Latest assistant answer (cleaned) — shown as a caption and used to ignore
  // the assistant's own voice coming back through the speaker (barge-in echo).
  let assistantCaption = "";
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "assistant") {
      assistantCaption = cleanAnswerText(textOf(messages[i]));
      break;
    }
  }

  // Live voice conversation (hands-free): mic arms → speak → answer spoken →
  // mic re-opens on playback end, repeating until toggled off. While the
  // answer is generating/speaking, a barge-in listener watches the mic:
  // saying "stop"/"থামো" silences it at once and saying a new question asks
  // that instead — no button press needed.
  const liveVoice = useLiveVoice({
    voiceNote,
    speechOutput,
    busy,
    stopChat: () => void stop(),
    resolveLang: () =>
      resolveMicLang(micLang, {
        draft: draftRef.current,
        lastMessage: lastUserTextRef.current,
        uiLanguage: language,
      }),
    getSpokenAnswer: () => assistantCaption,
    onSpokenQuestion: (spoken) => {
      // The previous answer was just cancelled — give useChat a beat to settle
      // so the new question is accepted as a fresh turn without a tap.
      window.setTimeout(() => void submit(spoken, true), 60);
    },
  });
  useEffect(() => {
    liveActiveRef.current = liveVoice.active;
  }, [liveVoice.active]);

  // Continuous mic session: ONE tap on the mic icon keeps the assistant
  // listening — after each answer the recorder re-opens for the next question
  // (same voice-note UI: recording bar, red pulsing mic, reply card; no
  // call-screen swap, no layout change). A mic tap while the session is on
  // ends it. Live voice owns the mic while its call screen is up.
  const micLoop = useMicLoop({
    voiceNote,
    speechOutput,
    busy,
    stopChat: () => void stop(),
    resolveLang: () =>
      resolveMicLang(micLang, {
        draft: draftRef.current,
        lastMessage: lastUserTextRef.current,
        uiLanguage: language,
      }),
    getSpokenAnswer: () => assistantCaption,
    onSpokenQuestion: (spoken) => {
      // The previous answer was just cancelled — give useChat a beat to settle
      // so the new question is accepted as a fresh turn without a tap.
      window.setTimeout(() => void submit(spoken, true), 60);
    },
  });
  useEffect(() => {
    micLoopActiveRef.current = micLoop.active;
  }, [micLoop.active]);
  const micState: SpeechInputState = voiceNote.supported
    ? {
        supported: true,
        listening: voiceNote.recording,
        interim: "",
        error: voiceNote.error,
        start: voiceNote.start,
        stop: voiceNote.stop,
        toggle: () => {
          // Tap while the mic is listening → close the session. Any other
          // tap (including mid-answer) opens the mic at once: begin() cuts a
          // half-finished answer so the next question never has to wait.
          if (voiceNote.recording) {
            micLoop.stop();
            return;
          }
          if (liveVoice.active) liveVoice.stop();
          micLoop.begin();
        },
      }
    : speechInput;

  // Record EVERY assistant conversation (typed, voice note or live voice) into
  // the `AI Conversation Log` doctype on the user's Frappe site — one log per
  // chat, new turns appended as the chat goes on; fire-and-forget via
  // /api/assistant/conversation so a failed record never breaks the chat.
  useConversationRecorder({
    busy,
    liveActive: liveVoice.active,
    language,
    messages,
    textOf,
    onError: (recordError) =>
      reportClientError({
        scope: "client-assistant:record-conversation",
        message:
          recordError instanceof Error ? recordError.message : "assistant conversation record failed",
        detail: { language },
      }),
  });

  // Live-call transcript: latest user/assistant text shown on the call screen.
  const liveLastText = (role: "user" | "assistant") => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === role) return textOf(messages[i]);
    }
    return "";
  };


  // Track the last thing the user said/did so "Auto" mic language follows the
  // conversation language when the composer is empty.
  useEffect(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") {
        lastUserTextRef.current = textOf(messages[i]);
        return;
      }
    }
    lastUserTextRef.current = "";
  }, [messages]);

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
        scope: "client-assistant:fallback",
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
        const response = await fetch("/api/assistant/chat", { cache: "no-store" });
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

  // Speak answers as they STREAM in (sentence-by-sentence), once per message
  // id — only when the user chose voice/both or live voice is on.
  useSpokenAnswers({
    messages,
    chatStatus,
    liveActive: liveVoice.active,
    voiceTurn,
    speechOutput,
  });

  // Plain function on purpose: `sendMessage` from useChat is re-created by the
  // hook, and the React Compiler lint rejects a manual useCallback around it.
  async function submit(text: string, force = false) {
    // The question can be typed, dictated, or spoken into a voice note. When a
    // clip is pending, the silent transcript is the turn's text; the clip is
    // attached separately as a display-only audio part.
    const clip = voiceNote.clip;
    const trimmed = text.trim() || voiceNote.transcript.trim();
    if (!trimmed && attachments.length === 0 && !clip) return;
    if (busy && !force) return;
    setVoiceTurn(liveVoice.active || !!clip || !!voiceNote.transcript.trim() || dictatedRef.current);
    dictatedRef.current = false;
    setDraft("");
    setAttachError("");
    try {
      const files = attachments.length ? await buildFileParts(attachments) : [];
      // Live-voice turns are spoken, not voice notes — no clip bubble for them.
      if (clip && !liveVoice.active) files.push(buildClipPart(clip));
      setAttachments([]);
      voiceNote.consume();
      void sendMessage({ text: trimmed, files });
    } catch {
      setAttachError(copy.attachFailed);
      return;
    }
    inputRef.current?.focus();
  }

  function addFiles(list: FileList | null) {
    const incoming = list ? Array.from(list) : [];
    if (!incoming.length) return;
    let error = "";
    const next = [...attachments];
    for (const file of incoming) {
      if (next.length >= MAX_ATTACHMENTS) {
        error = copy.attachTooMany;
        break;
      }
      if (file.size > MAX_FILE_BYTES) {
        error = copy.attachTooBig;
        continue;
      }
      next.push(file);
    }
    setAttachments(next);
    setAttachError(error);
  }

  function removeAttachment(index: number) {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  }

  const disabled = status !== null && !status.configured;
  const showEmpty = messages.length === 0;

  return (
    <section className="flex flex-col gap-4">
      <div className="rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_7%,var(--color-white))] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-11 shrink-0 items-center justify-center rounded-lg bg-white shadow-sm ring-1 ring-[color-mix(in_srgb,var(--color-primary)_12%,transparent)]">
              <Image src="/images/logo.png" alt="Shikkha Chat" width={100} height={40} priority className="h-4 w-auto object-contain" />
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
        {liveVoice.active ? (
          <LiveVoiceCallScreen
            live={liveVoice}
            copy={copy}
            lastUser={liveLastText("user")}
            lastAssistant={liveLastText("assistant")}
            variant="dashboard"
          />
        ) : (
        <div
          ref={scrollRef}
          className="flex max-h-[54vh] min-h-[340px] flex-col gap-3.5 overflow-y-auto px-1 py-1.5"
        >
          {showEmpty ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center">
              <span className="flex h-12 w-20 items-center justify-center rounded-xl bg-white shadow-sm ring-1 ring-[color-mix(in_srgb,var(--color-primary)_12%,transparent)]">
                <Image src="/images/logo.png" alt="Shikkha Chat" width={160} height={64} priority className="h-7 w-auto object-contain" />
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
                    onClick={() => void submit(suggestion)}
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
              const files = attachmentPartsOf(message);
              if (!text && files.length === 0) return null;
              return (
                <Bubble
                  key={message.id}
                  role={message.role === "user" ? "user" : "assistant"}
                  text={text}
                  files={files}
                  copy={copy}
                  speakOutput={speechOutput}
                  answerMode={answerMode}
                  cardId={message.id}
                  voiceTurn={voiceTurn || liveVoice.active}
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
        )}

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

        {attachments.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {attachments.map((file, index) => (
              <span
                key={`${file.name}-${index}`}
                className="inline-flex max-w-[220px] items-center gap-1.5 rounded-xl border border-[color-mix(in_srgb,var(--color-primary)_16%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_6%,var(--color-white))] px-2 py-1 text-[11px] text-[color-mix(in_srgb,var(--color-primary)_82%,transparent)]"
              >
                {file.type.startsWith("image/") ? <FiImage size={12} /> : <FiFile size={12} />}
                <span className="truncate">{file.name}</span>
                <span className="shrink-0 text-[color-mix(in_srgb,var(--color-primary)_50%,transparent)]">
                  {formatBytes(file.size)}
                </span>
                <button
                  type="button"
                  onClick={() => removeAttachment(index)}
                  aria-label={copy.remove}
                  className="shrink-0 rounded-full p-0.5 hover:bg-[color-mix(in_srgb,#ef4444_12%,transparent)] hover:text-[#b91c1c]"
                >
                  <FiX size={12} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {attachError ? <p className="mt-1 px-1 text-[10.5px] text-[#b91c1c]">{attachError}</p> : null}

        {showVoiceOptions ? (
          <div className="mt-3 flex flex-wrap items-end gap-3 px-1">
            <MicLangPicker mode={micLang} onChange={changeMicLang} copy={copy} />
            <AnswerModePicker mode={answerMode} onChange={changeAnswerMode} copy={copy} />
            <VoiceOptionsClose copy={copy} onClose={() => setShowVoiceOptions(false)} />
          </div>
        ) : null}

        {!liveVoice.active && voiceNote.recording ? (
          <div className="mt-2">
            <VoiceNoteRecordingBar
              elapsedMs={voiceNote.elapsedMs}
              copy={copy}
              variant="dashboard"
              onStop={voiceNote.stop}
            />
          </div>
        ) : !liveVoice.active && voiceNote.clip ? (
          <div className="mt-2">
            <VoiceNoteChip
              url={voiceNote.clip.url}
              durationMs={voiceNote.clip.durationMs}
              copy={copy}
              variant="dashboard"
              onRemove={voiceNote.clear}
            />
          </div>
        ) : null}

        <form
          className="mt-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(draft);
          }}
        >
          <div className={`flex items-end gap-1 rounded-[26px] border bg-[color-mix(in_srgb,var(--color-secondary)_5%,var(--color-white))] px-2 py-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition ${micState.listening ? "border-[color-mix(in_srgb,#ef4444_55%,transparent)]" : "border-[color-mix(in_srgb,var(--color-primary)_14%,transparent)] focus-within:border-[color-mix(in_srgb,var(--color-primary)_40%,transparent)]"}`}>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={disabled}
              title={copy.attachPhotos}
              aria-label={copy.attachPhotos}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[color-mix(in_srgb,var(--color-primary)_75%,transparent)] transition hover:bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)] disabled:opacity-50"
            >
              <FiPlus size={20} />
            </button>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(event) => {
                addFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(event) => {
                  dictatedRef.current = false;
                  setDraft(event.target.value);
                }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void submit(draft);
                }
              }}
              rows={1}
              disabled={disabled}
              placeholder={
                voiceNote.recording
                  ? copy.voiceNoteRecording
                  : speechInput.listening && speechInput.interim
                    ? speechInput.interim
                    : copy.placeholder
              }
              aria-label={copy.placeholder}
              data-no-translate
              className="ai-composer-textarea max-h-28 min-h-[36px] flex-1 resize-none border-0 bg-transparent px-0.5 py-1.5 text-[13px] outline-none placeholder:text-[color-mix(in_srgb,var(--color-primary)_42%,transparent)] disabled:opacity-60"
            />
            {/*
              Keep the voice (mic) icon while the live voice call is running —
              no keyboard icon swap after starting live voice.
            */}
            <MicButton
              state={micState}
              copy={copy}
              disabled={disabled}
              labels={{ idle: copy.voiceNoteHint, active: copy.voiceNoteRecording }}
              onActivate={activateVoiceInput}
            />
            {busy ? (
              <button
                type="button"
                onClick={() => void stop()}
                title={copy.stop}
                aria-label={copy.stop}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#ef4444] text-white transition hover:bg-[#dc2626]"
              >
                <FiSquare size={13} />
              </button>
            ) : draft.trim() || attachments.length > 0 || (!liveVoice.active && (voiceNote.transcript.trim() || voiceNote.clip)) ? (
              <button
                type="submit"
                disabled={disabled}
                title={copy.send}
                aria-label={copy.send}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#2563eb] text-white transition hover:bg-[#1d4ed8] disabled:opacity-45"
              >
                <FiArrowUp size={18} />
              </button>
            ) : liveVoice.supported ? (
              <button
                type="button"
                onClick={() => {
                  if (!liveVoice.active) micLoop.stop();
                  liveVoice.toggle();
                }}
                disabled={disabled}
                title={liveVoice.active ? copy.liveVoiceStop : copy.liveVoiceStart}
                aria-label={liveVoice.active ? copy.liveVoiceStop : copy.liveVoiceStart}
                aria-pressed={liveVoice.active}
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition disabled:opacity-45 ${liveVoice.active ? "animate-pulse bg-[#ef4444] hover:bg-[#dc2626]" : "bg-[#2563eb] hover:bg-[#1d4ed8]"}`}
              >
                <MdGraphicEq size={18} />
              </button>
            ) : (
              <button
                type="button"
                disabled
                title={copy.liveVoiceUnsupported}
                aria-label={copy.liveVoiceUnsupported}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#cbd5e1] text-white opacity-60"
              >
                <MdGraphicEq size={18} />
              </button>
            )}
          </div>
        </form>
        <p className="mt-1.5 px-1 text-[10.5px] text-[color-mix(in_srgb,var(--color-primary)_42%,transparent)]">
          {copy.disclaimer}
        </p>
      </div>
    </section>
  );
}