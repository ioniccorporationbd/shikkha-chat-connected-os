"use client";

/**
 * Floating "AI Assistant" launcher + WhatsApp-style chat box.
 *
 * Sits fixed at the bottom-right of the home page (`/`), the client dashboard
 * (`/clientDashboard*`) and the staff/system-user dashboard (`/userDashboard*`).
 * Clicking the launcher opens a WhatsApp-like chat window
 * that talks to the SAME endpoint as the full `/clientDashboard/assistant` panel
 * (`POST /api/assistant/chat`, AI SDK UI message stream, session-`sid` scoped on
 * the server).
 *
 * It is self-gating and mount-once:
 *   - a signed-in System User sees it on EVERY route (the whole dashboard, the
 *     public site, ticket threads, wizards) except the auth pages (/login,
 *     /register) and its own full-page chat (/…/assistant);
 *   - a signed-in Website (client) user likewise sees it on EVERY route (still
 *     talking to the client endpoint/tools), same two exclusions;
 *   - guests see it only on an exact allow-list: the public home page (`/`) and
 *     both dashboards' panels (stays out of the help-desk conversation composer
 *     and every form), and
 *   - it renders for every visitor on those routes (auth is not required to *see*
 *     the icon). A guest who asks a question is answered with a "please log in
 *     first" message that shows the absolute login link + a clickable button;
 *     a signed-in user's chat is proxied to the session-scoped endpoint, and any
 *     client-side failure is surfaced to the console + ERP Error Log.
 *
 * No business logic lives here — the answer, its grounding and the model
 * fallback are all server-side. Any client-side failure is reported to the
 * browser console AND the ERP Error Log (`/desk/system/error-log`) via
 * `reportClientError`, exactly like the dashboard panel.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { FiArrowUp, FiFile, FiImage, FiPlus, FiRefreshCw, FiSquare, FiX } from "react-icons/fi";
import { MdGraphicEq } from "react-icons/md";

import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { CLIENT_DASHBOARD_PATH, STAFF_DASHBOARD_PATH, dashboardPathFor } from "@/lib/auth/session";
import { useAuthStore } from "@/lib/auth/store";
import { getJson } from "@/lib/api/http";
import type { SessionPayload } from "@/lib/auth/types";
import { reportClientError } from "@/lib/log/report-error";
import { clientAssistantCopyFor, staffAssistantCopyFor } from "@/lib/assistant/messages";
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
} from "@/lib/assistant/voice";
import { useConversationRecorder } from "@/lib/assistant/live-record";

/** Client-scoped chat endpoint: session-`sid` customer tools. */
const CLIENT_CHAT_API = "/api/assistant/chat";
/** Staff-scoped chat endpoint — the exact data source the /userDashboard/assistant
 *  panel uses (leads, customers, attendance, expenses, payments, proposals). A
 *  signed-in System User's floating assistant talks here so it returns the same
 *  data as that panel. */
const STAFF_CHAT_API = "/api/assistant/staff/chat";

/** Sentinel id for the synthetic "please log in" assistant bubble. */
const LOGIN_MESSAGE_ID = "login-required";

/** WhatsApp Web palette — kept local so the widget never borrows the brand tokens. */
const WA = {
  header: "#0B0B0B",
  headerDark: "#000000",
  accent: "#DF0513",
  launcher: "#DF0513",
  launcherDark: "#A8030E",
  chatBg: "#ECE5DD",
  incoming: "#FFFFFF",
  outgoing: "#DCF8C6",
  inputBg: "#F0F2F5",
  time: "#667781",
} as const;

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
          className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#9aa0a6]"
          style={{ animationDelay: `${index * 140}ms` }}
        />
      ))}
    </span>
  );
}

function WidgetCopy(language: string) {
  return language === "en"
    ? {
        launcher: "AI Assistant",
        status: "online",
        welcomeTitle: "AI Assistant",
        welcomeBody: "Ask me anything about your tickets, payments and proposals.",
        ariaOpen: "Open the AI Assistant chat",
        ariaClose: "Close the AI Assistant chat",
      }
    : {
        launcher: "এআই অ্যাসিস্ট্যান্ট",
        status: "অনলাইন",
        welcomeTitle: "এআই অ্যাসিস্ট্যান্ট",
        welcomeBody: "আপনার টিকেট, পেমেন্ট ও প্রস্তাবনা নিয়ে যেকোনো প্রশ্ন করুন।",
        ariaOpen: "এআই অ্যাসিস্ট্যান্ট চ্যাট খুলুন",
        ariaClose: "এআই অ্যাসিস্ট্যান্ট চ্যাট বন্ধ করুন",
      };
}

export default function AssistantLauncher() {
  const pathname = usePathname();
  const { language } = useLanguage();
  const widget = WidgetCopy(language);
  const authStatus = useAuthStore((state) => state.status);
  const authUser = useAuthStore((state) => state.user);
  // A signed-in System User's floating assistant must draw from the SAME data source
  // as the staff panel at /userDashboard/assistant. `dashboardPathFor(null)` falls
  // back to the staff route, so guests are explicitly excluded here — they keep the
  // client endpoint (and the "please log in" gate).
  const isStaffUser = authUser != null && dashboardPathFor(authUser) === STAFF_DASHBOARD_PATH;
  // A signed-in Website (client) user likewise sees the floating assistant on every
  // route they land on — but still talks to the CLIENT endpoint with client tools
  // (tickets / payments / orders / …). Guests (authUser == null) are excluded here so
  // the public site keeps its original, exact allow-list behaviour.
  const isClientUser = authUser != null && dashboardPathFor(authUser) === CLIENT_DASHBOARD_PATH;
  // Copy follows the data source: staff suggestions (leads/customers/…) for staff,
  // client suggestions (tickets/payments/…) for everyone else.
  const copy = isStaffUser ? staffAssistantCopyFor(language) : clientAssistantCopyFor(language);

  // The chat URL is chosen at send time: staff → the staff endpoint, everyone else →
  // the client endpoint. A ref keeps ONE stable transport instance while the target
  // URL follows the current identity (so switching identity mid-session needs no
  // remount). `fetch` is wrapped to rewrite the base path to the live target while
  // every other part of the request (body, headers, credentials) stays default.
  const chatApiRef = useRef<string>(isStaffUser ? STAFF_CHAT_API : CLIENT_CHAT_API);
  chatApiRef.current = isStaffUser ? STAFF_CHAT_API : CLIENT_CHAT_API;
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: CLIENT_CHAT_API,
        fetch: (input, init) => {
          const url =
            typeof input === "string"
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url;
          const target = url.includes(CLIENT_CHAT_API)
            ? url.replace(CLIENT_CHAT_API, chatApiRef.current)
            : chatApiRef.current;
          return fetch(target, init);
        },
      }),
    []
  );

  // Identity used to scope an in-memory conversation to ONE person. Two people who
  // sign in with the same browser (staff → sign out → another staff/client) share
  // this mounted component (it lives in the root layout), so the chat is wiped the
  // moment the signed-in user changes — a signed-in person never sees someone
  // else's chat.
  const currentUserKey = authUser?.email ?? "guest";

  // Who sees the floating "AI assistant" launcher:
  //   • A signed-in System User sees it on EVERY route — the whole dashboard, the
  //     public site, ticket threads, wizards, anywhere — so the assistant is always
  //     one tap away on any page they land on. The only exceptions are the auth
  //     pages (/login, /register) and the assistant's own full-page chat
  //     (/…/assistant), where the bubble would duplicate the page itself.
  //   • A signed-in Website (client) user ALSO sees it on EVERY route — the same
  //     one-tap access as staff — while still using the client endpoint and tools.
  //   • Guests keep the original exact allow-list: the public home page + both
  //     dashboards' panels (the dashboard guards redirect guests to /login anyway).
  // Matching is EXACT (optional trailing slash) for the allow-list; the signed-in
  // rules are deliberately route-wide. Auth is still enforced server-side by the chat
  // endpoint, and any error is surfaced to the console + ERP Error Log.
  const CLIENT_PANEL_ROUTES = [
    CLIENT_DASHBOARD_PATH,
    `${CLIENT_DASHBOARD_PATH}/payment-entry`,
    `${CLIENT_DASHBOARD_PATH}/service-build`,
    `${CLIENT_DASHBOARD_PATH}/sales-order`,
    `${CLIENT_DASHBOARD_PATH}/help-desk`,
  ];
  const STAFF_PANEL_ROUTES = [
    STAFF_DASHBOARD_PATH,
    `${STAFF_DASHBOARD_PATH}/leads`,
    `${STAFF_DASHBOARD_PATH}/create-customer`,
    `${STAFF_DASHBOARD_PATH}/check-in-out`,
    `${STAFF_DASHBOARD_PATH}/expense-claim`,
    `${STAFF_DASHBOARD_PATH}/payment-entry`,
    `${STAFF_DASHBOARD_PATH}/journal-entry`,
    `${STAFF_DASHBOARD_PATH}/sales-order`,
    `${STAFF_DASHBOARD_PATH}/help-desk`,
  ];
  const routeKey = pathname.replace(/\/+$/, "");
  const onHome = pathname === "/";
  const onClientPanel = CLIENT_PANEL_ROUTES.includes(routeKey);
  const onStaffPanel = STAFF_PANEL_ROUTES.includes(routeKey);
  // Routes where the floating bubble should never appear, regardless of role: the
  // auth screens (no session to chat against) and the assistant's own /…/assistant
  // full-page chat (the bubble would sit on top of the page's own composer).
  const isAuthRoute = /^\/(login|register)(\/|$)/.test(routeKey);
  const isAssistantPage = /\/assistant$/.test(routeKey);
  const clientAnywhere = isClientUser && !isAuthRoute && !isAssistantPage;
  // The staff/system-user dashboard no longer shows the assistant anywhere:
  // এআই অ্যাসিস্ট্যান্ট was removed from /userDashboard on request, while the
  // client dashboard keeps it. Guests and client users render as before.
  const shouldRender = !isStaffUser && (clientAnywhere || onHome || onClientPanel || onStaffPanel);

  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<AssistantStatus>(null);
  const [configError, setConfigError] = useState<string>("");
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<File[]>([]);
  const [attachError, setAttachError] = useState("");

  // ── Voice (launcher surface) ───────────────────────────────────────────
  const [answerMode, setAnswerMode] = useState<AnswerMode>("text");
  const [micLang, setMicLang] = useState<MicLang>("bn");
  // The two voice option drop-downs stay hidden until the user taps the mic
  // icon, keeping the composer clean for text-only use.
  const [showVoiceOptions, setShowVoiceOptions] = useState(false);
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
      inputRef.current?.focus();
    },
    onError: (message) => {
      if (message === "not-allowed" || message === "service-not-allowed") {
        setAttachError(copy.voiceError);
      }
    },
  });
  // Real VOICE capture for the question; spoken words still travel as `text`.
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
    transport,
    onError: (chatError: Error) => {
      reportClientError({
        scope: "assistant-launcher",
        message: chatError.message || "assistant request failed",
        detail: { language, path: pathname },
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
  const spokenQuestionRef = useRef<(text: string) => void>(() => {});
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
    onSpokenQuestion: (spoken) => spokenQuestionRef.current(spoken),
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
    onSpokenQuestion: (spoken) => spokenQuestionRef.current(spoken),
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
        scope: "assistant-launcher:record-conversation",
        message:
          recordError instanceof Error ? recordError.message : "assistant conversation record failed",
        detail: { language, path: pathname },
      }),
  });

  // Live-call transcript: latest user/assistant text shown on the call screen.
  const liveLastText = (role: "user" | "assistant") => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === role) return textOf(messages[i]);
    }
    return "";
  };


  // Track the last user message so "Auto" mic language follows the conversation.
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
        scope: "assistant-launcher:fallback",
        message: `Assistant answered from records — ${reason || "model unavailable"}`,
        detail: {
          marker,
          reason,
          messageId: message.id,
          model: config?.model ?? "",
          endpoint: config?.endpoint ?? "",
          provider: config?.provider ?? "",
          path: pathname,
        },
      });
    }
  }, [messages, config, pathname]);

  // One person's chat must never be visible to another. This component lives in the
  // root layout and survives SPA sign-in / sign-out, so whenever the signed-in user
  // changes identity (guest ↔ a user, or user A → user B on a shared browser) we
  // reset the conversation. This also clears a guest's "please log in" bubbles the
  // instant they sign in, while a signed-in person keeps their own chat across
  // in-app navigation within the same session.
  const lastUserKey = useRef<string>(currentUserKey);
  useEffect(() => {
    if (lastUserKey.current === currentUserKey) return;
    lastUserKey.current = currentUserKey;
    setMessages([]);
    setDraft("");
  }, [currentUserKey, setMessages]);

  // Ask the server whether it can actually answer (model configured / demo),
  // once, the first time the panel is opened.
  const probeDone = useRef(false);
  useEffect(() => {
    if (!open || probeDone.current) return;
    probeDone.current = true;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(chatApiRef.current, { cache: "no-store" });
        if (!response.ok) throw new Error(`status ${response.status}`);
        const payload = (await response.json()) as {
          configured?: boolean;
          mockMode?: boolean;
          model?: string;
          endpoint?: string;
          provider?: string;
        };
        if (!cancelled) {
          setConfig({
            configured: Boolean(payload.configured),
            mockMode: Boolean(payload.mockMode),
            model: String(payload.model || ""),
            endpoint: String(payload.endpoint || ""),
            provider: String(payload.provider || ""),
          });
        }
      } catch (probeError) {
        if (!cancelled) {
          setConfig({ configured: false, mockMode: false, model: "", endpoint: "" });
          setConfigError(probeError instanceof Error ? probeError.message : "status check failed");
          reportClientError({
            scope: "assistant-launcher:config",
            message: "Assistant config probe failed",
            detail: probeError instanceof Error ? probeError.message : String(probeError),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Keep the newest message in view while the answer streams in.
  const lastSignature = useMemo(() => {
    const last = messages[messages.length - 1];
    return last ? `${messages.length}:${textOf(last).length}` : "0";
  }, [messages]);

  useEffect(() => {
    if (!open) return;
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [lastSignature, open, busy]);

  // Speak answers as they STREAM in (sentence-by-sentence), once per message
  // id — only when voice/both is selected or live voice is on.
  useSpokenAnswers({
    messages,
    chatStatus,
    liveActive: liveVoice.active,
    voiceTurn,
    speechOutput,
  });

  // Focus the composer when the panel opens.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    let error = "";
    const next = [...attachments];
    for (const file of Array.from(list)) {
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
    setAttachError("");
  }

  async function submit(text: string, force = false) {
    const clip = voiceNote.clip;
    const trimmed = text.trim() || voiceNote.transcript.trim();
    if (!trimmed && attachments.length === 0 && !clip) return;
    if (busy && !force) return;
    setVoiceTurn(liveVoice.active || !!clip || !!voiceNote.transcript.trim() || dictatedRef.current);
    dictatedRef.current = false;
    setDraft("");

    // Auth source of truth that flips the instant a visitor signs in: the store is
    // set synchronously by <LoginForm/> on success, whereas the react-query session
    // cache stays stale for up to 60s. When the store isn't yet "authenticated"
    // (a guest, or a logged-in user whose bootstrap hasn't resolved), confirm with a
    // fresh /api/auth/me so a real user is never mis-gated.
    let isAuthed = authStatus === "authenticated";
    if (!isAuthed) {
      try {
        const payload = await getJson<SessionPayload>("/api/auth/me");
        isAuthed = payload.authenticated === true;
      } catch {
        isAuthed = false;
      }
    }

    // Guest on the public page → answer with a "please log in first" message that
    // shows the absolute login link + a clickable button, instead of calling the
    // session-scoped chat endpoint (which would just 401).
    if (!isAuthed) {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const loginUrl = `${origin}/login`;
      const body =
        language === "en"
          ? `Please log in first, then you can chat with the AI assistant. Login link: ${loginUrl}`
          : `প্রথমে আপনাকে লগইন করতে হবে, তারপর এআই অ্যাসিস্ট্যান্টের সাথে চ্যাট করতে পারবেন। লগইন লিঙ্ক: ${loginUrl}`;
      const guestQuestion: UIMessage = {
        id: `guest-${Date.now()}`,
        role: "user",
        parts: [{ type: "text", text: trimmed }],
      };
      const loginReply: UIMessage = {
        id: LOGIN_MESSAGE_ID,
        role: "assistant",
        parts: [{ type: "text", text: body }],
      };
      setMessages((prev) => [...prev, guestQuestion, loginReply]);
      setAttachments([]);
      voiceNote.consume();
      setAttachError("");
      inputRef.current?.focus();
      return;
    }

    let files: FileUIPart[] = [];
    if (attachments.length) {
      try {
        files = await buildFileParts(attachments);
      } catch {
        setAttachError(copy.attachFailed);
        return;
      }
    }
    // Live-voice turns are spoken, not voice notes — no clip bubble for them.
    if (clip && !liveVoice.active) files.push(buildClipPart(clip));
    voiceNote.consume();
    setAttachments([]);
    setAttachError("");
    void sendMessage({ text: trimmed, files });
    inputRef.current?.focus();
  }

  // Indirection so the hook argument never references `submit` directly.
  useEffect(() => {
    spokenQuestionRef.current = (spoken) => {
      // The previous answer was just cancelled — give useChat a beat to settle
      // so the new question is accepted as a fresh turn without a tap.
      window.setTimeout(() => void submit(spoken, true), 60);
    };
  });


  const disabled = config !== null && !config.configured;
  const showEmpty = messages.length === 0;

  if (!shouldRender) return null;

  return (
    <div data-no-translate>
      {/* Floating launcher — WhatsApp-style pill, bottom-right. */}
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={widget.ariaOpen}
          className="group fixed bottom-5 right-5 z-[1000] inline-flex items-center gap-2.5 rounded-full py-2.5 pl-2.5 pr-4 text-white shadow-[0_10px_30px_rgba(0,0,0,0.28)] transition-transform duration-200 hover:scale-[1.03] active:scale-95 sm:bottom-6 sm:right-6"
          style={{
            background: `linear-gradient(135deg, ${WA.launcher} 0%, ${WA.launcherDark} 100%)`,
          }}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white">
            <Image src="/icons/icon-192.png" alt="Shikkha Chat" width={72} height={72} priority className="h-9 w-9 object-cover" />
          </span>
          <span className="text-[13.5px] font-bold tracking-wide">{widget.launcher}</span>
          <span className="absolute -right-0.5 -top-0.5 flex h-3.5 w-3.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/70 opacity-60" />
            <span className="relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-[#DF0513] bg-white" />
          </span>
        </button>
      ) : null}

      {/* Chat window */}
      {open ? (
        <section
          role="dialog"
          aria-label={widget.launcher}
          className="fixed inset-x-2 bottom-2 z-[1000] flex h-[82dvh] max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.35)] sm:inset-x-auto sm:bottom-6 sm:right-6 sm:h-[600px] sm:max-h-[calc(100dvh-3rem)] sm:w-[384px]"
          style={{ backgroundColor: WA.chatBg }}
        >
          {/* Header — green bar with avatar, name and status. */}
          <header
            className="flex shrink-0 items-center gap-3 px-3 py-2.5 text-white"
            style={{ backgroundColor: WA.header }}
          >
            <span className="flex h-10 w-14 shrink-0 items-center justify-center rounded-xl bg-white px-1.5 shadow-sm">
              <Image
                src="/images/logo.png"
                alt="Shikkha Chat"
                width={140}
                height={56}
                priority
                className="h-5 w-auto object-contain"
              />
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-center gap-2">
                <span className="truncate text-[14.5px] font-semibold">{widget.welcomeTitle}</span>
                {config?.mockMode ? (
                  <span className="rounded-full bg-amber-400/90 px-1.5 py-[1px] text-[9px] font-bold text-[#5a3b00]">
                    DEMO
                  </span>
                ) : null}
              </div>
              <span className="flex items-center gap-1.5 text-[11.5px] text-white/80">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4ade80]" />
                {widget.status}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setMessages([])}
                  title={copy.clear}
                  aria-label={copy.clear}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition hover:bg-white/15"
                >
                  <FiRefreshCw size={15} />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setOpen(false)}
                title={copy.clear}
                aria-label={widget.ariaClose}
                className="flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition hover:bg-white/15"
              >
                <FiX size={18} />
              </button>
            </div>
          </header>

          {/* Messages area — during a live voice call the Gemini-style call
              screen takes over the scroll area. */}
          {liveVoice.active ? (
            <LiveVoiceCallScreen
              live={liveVoice}
              copy={copy}
              lastUser={liveLastText("user")}
              lastAssistant={liveLastText("assistant")}
              variant="launcher"
            />
          ) : (
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto px-3 py-3"
            style={{
              backgroundColor: WA.chatBg,
              backgroundImage:
                "radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px)",
              backgroundSize: "18px 18px",
            }}
          >
            {disabled ? (
              <div className="mx-auto my-6 max-w-[280px] rounded-xl bg-white/90 p-4 text-center shadow-sm">
                <h3 className="text-[13px] font-semibold text-[#7a4b00]">{copy.notConfiguredTitle}</h3>
                <p className="mt-1 text-[12px] text-[#7a4b00]">{copy.notConfiguredBody}</p>
              </div>
            ) : showEmpty ? (
              <div className="mx-auto my-4 flex max-w-[300px] flex-col items-center gap-3 text-center">
                <span className="flex h-12 w-20 items-center justify-center rounded-xl bg-white px-2 shadow-sm">
                  <Image
                    src="/images/logo.png"
                    alt="Shikkha Chat"
                    width={160}
                    height={64}
                    priority
                    className="h-7 w-auto object-contain"
                  />
                </span>
                <div>
                  <h3 className="text-[14px] font-semibold text-[#173d34]">{widget.welcomeTitle}</h3>
                  <p className="mt-1 text-[12px] text-[#4a5f59]">{widget.welcomeBody}</p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {copy.suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => submit(suggestion)}
                      className="rounded-full border border-black/10 bg-white px-3 py-1.5 text-left text-[11.5px] font-medium text-[#075E54] shadow-sm transition hover:bg-[#f3fbf7]"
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
                const visibleFiles = files.filter((file) => !(file.mediaType || "").startsWith("audio/"));
                if (!text && visibleFiles.length === 0) return null;
                const isUser = message.role === "user";
                // Assistant answers render as plain text; strip any markdown/HTML
                // the model leaked so tags never show literally.
                const shown = isUser ? text : cleanAnswerText(text);
                // When "voice"/"both" is chosen (and the browser can speak), the
                // assistant answer becomes a voice reply card instead of a text
                // bubble. "both" keeps the text inside the card; "voice" hides it.
                // Text answers stay plain text — the voice-reply card (with
                // its waveform player) shows only for spoken (live-voice) turns.
                const voiceCard =
                  !isUser && !!shown && speechOutput.supported && wantsSpokenAnswer(answerMode) && (voiceTurn || liveVoice.active)
                    ? { showText: wantsTextAnswer(answerMode) }
                    : null;
                return (
                  <div
                    key={message.id}
                    className={`mb-2 flex w-full items-end gap-1.5 ${isUser ? "justify-end" : "justify-start"}`}
                  >
                    {!isUser ? (
                      <span className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white shadow-sm">
                        <Image src="/icons/icon-192.png" alt="Shikkha Chat" width={48} height={48} className="h-6 w-6 object-cover" />
                      </span>
                    ) : null}
                    {voiceCard ? (
                      <VoiceReplyCard text={shown} output={speechOutput} copy={copy} variant="launcher" showText={voiceCard.showText} cardId={message.id} />
                    ) : (
                    <div
                      className="max-w-[82%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[13px] leading-relaxed text-[#111b21] shadow-sm"
                      style={{
                        backgroundColor: isUser ? WA.outgoing : WA.incoming,
                        borderTopRightRadius: isUser ? 4 : undefined,
                        borderTopLeftRadius: isUser ? undefined : 4,
                      }}
                    >
                      {files.filter((file) => !(file.mediaType || "").startsWith("audio/")).length ? (
                        <div className={`mb-1 flex flex-wrap gap-1.5 ${isUser ? "justify-end" : "justify-start"}`}>
                          {files.map((file, index) =>
                            (file.mediaType || "").startsWith("audio/") ? (
                              // A recorded voice note sent with the turn: the bubble
                              // shows its transcript only (voice reply plays in the card).
                              null
                            ) : (file.mediaType || "").startsWith("image/") ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                key={index}
                                src={file.url}
                                alt={file.filename || "attachment"}
                                className="h-24 w-24 rounded-lg object-cover"
                              />
                            ) : (
                              <span
                                key={index}
                                className="inline-flex max-w-[200px] items-center gap-1 rounded-lg bg-black/5 px-2 py-1 text-[11.5px]"
                              >
                                <FiFile size={12} />
                                <span className="truncate">{file.filename || "file"}</span>
                              </span>
                            )
                          )}
                        </div>
                      ) : null}
                      {shown}
                      {message.id === LOGIN_MESSAGE_ID && !isUser ? (
                        <div className="mt-2">
                          <a
                            href="/login"
                            className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm"
                            style={{ backgroundColor: WA.accent }}
                          >
                            {language === "en" ? "Log in →" : "লগইন করুন →"}
                          </a>
                        </div>
                      ) : null}
                    </div>
                    )}
                  </div>
                );
              })
            )}

            {chatStatus === "submitted" ? (
              <div className="mb-2 flex items-end gap-1.5 justify-start">
                <span className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white shadow-sm">
                  <Image src="/icons/icon-192.png" alt="Shikkha Chat" width={48} height={48} className="h-6 w-6 object-cover" />
                </span>
                <div className="rounded-2xl rounded-tl-[4px] bg-white px-3 py-2.5 shadow-sm">
                  <TypingDots />
                </div>
              </div>
            ) : null}
          </div>
          )}

          {/* Error / status footnotes. */}
          {error ? (
            <div className="mx-3 mb-1 rounded-lg bg-[#fde7e7] px-3 py-1.5 text-[11px] text-[#8a1c1c]">
              <span className="font-semibold">{copy.errorTitle}.</span> {copy.errorBody}
            </div>
          ) : null}
          {configError ? (
            <p className="mx-3 mb-1 text-[10px] text-[#667781]">{configError}</p>
          ) : null}

          {/* Selected attachments + errors. */}
          {attachments.length || attachError ? (
            <div className="shrink-0 px-2.5 pb-1 pt-2" style={{ backgroundColor: WA.inputBg }}>
              {attachments.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {attachments.map((file, index) => (
                    <span
                      key={`${file.name}-${index}`}
                      className="inline-flex max-w-[220px] items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11.5px] text-[#111b21] shadow-sm"
                    >
                      {file.type.startsWith("image/") ? <FiImage size={12} /> : <FiFile size={12} />}
                      <span className="truncate">{file.name}</span>
                      <span className="shrink-0 text-[#667781]">{formatBytes(file.size)}</span>
                      <button
                        type="button"
                        onClick={() => removeAttachment(index)}
                        aria-label={copy.remove}
                        className="shrink-0 rounded-full p-0.5 hover:bg-[#ef4444]/10 hover:text-[#b91c1c]"
                      >
                        <FiX size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
              {attachError ? <p className="mt-1 text-[10.5px] text-[#b91c1c]">{attachError}</p> : null}
            </div>
          ) : null}

          {/* Composer. */}
          <form
            className="shrink-0 px-2.5 py-2.5"
            style={{ backgroundColor: WA.inputBg }}
            onSubmit={(event) => {
              event.preventDefault();
              submit(draft);
            }}
          >
            {showVoiceOptions ? (
              <div className="mb-1.5 flex flex-wrap items-end gap-3 px-1">
                <MicLangPicker mode={micLang} onChange={changeMicLang} copy={copy} variant="launcher" />
                <AnswerModePicker mode={answerMode} onChange={changeAnswerMode} copy={copy} variant="launcher" />
                <VoiceOptionsClose copy={copy} onClose={() => setShowVoiceOptions(false)} variant="launcher" />
              </div>
            ) : null}
            {!liveVoice.active && voiceNote.recording ? (
              <div className="mb-1.5">
                <VoiceNoteRecordingBar elapsedMs={voiceNote.elapsedMs} copy={copy} variant="launcher" onStop={voiceNote.stop} />
              </div>
            ) : !liveVoice.active && voiceNote.clip ? (
              <div className="mb-1.5">
                <VoiceNoteChip url={voiceNote.clip.url} durationMs={voiceNote.clip.durationMs} copy={copy} variant="launcher" onRemove={voiceNote.clear} />
              </div>
            ) : null}
            <div className={`flex items-end gap-1 rounded-[24px] bg-white px-2 py-1.5 shadow-sm transition ${micState.listening ? "ring-2 ring-[#ef4444]/50" : ""}`}>
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                disabled={disabled}
                title={copy.attachPhotos}
                aria-label={copy.attachPhotos}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#54656f] transition hover:bg-[#f0f2f5] hover:text-[#075E54] disabled:opacity-50"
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
                    submit(draft);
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
                className="ai-composer-textarea max-h-24 min-h-[34px] flex-1 resize-none border-0 bg-transparent px-0.5 py-1.5 text-[13.5px] text-[#111b21] outline-none placeholder:text-[#8696a0] disabled:opacity-60"
              />
              {/*
                The voice (mic) icon stays put while the live voice call is
                running — no keyboard icon swap after starting live voice.
              */}
              <MicButton
                state={micState}
                copy={copy}
                disabled={disabled}
                variant="launcher"
                labels={{ idle: copy.voiceNoteHint, active: copy.voiceNoteRecording }}
                onActivate={activateVoiceInput}
              />
              {busy ? (
                <button
                  type="button"
                  onClick={() => void stop()}
                  title={copy.stop}
                  aria-label={copy.stop}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm transition"
                  style={{ backgroundColor: "#ef4444" }}
                >
                  <FiSquare size={14} />
                </button>
              ) : draft.trim() || attachments.length > 0 || (!liveVoice.active && (voiceNote.transcript.trim() || voiceNote.clip)) ? (
                <button
                  type="submit"
                  disabled={disabled}
                  title={copy.send}
                  aria-label={copy.send}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm transition disabled:opacity-45"
                  style={{ backgroundColor: "#2563eb" }}
                >
                  <FiArrowUp size={18} />
                </button>
              ) : liveVoice.supported ? (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(true);
                    if (!liveVoice.active) micLoop.stop();
                    liveVoice.toggle();
                  }}
                  disabled={disabled}
                  title={liveVoice.active ? copy.liveVoiceStop : copy.liveVoiceStart}
                  aria-label={liveVoice.active ? copy.liveVoiceStop : copy.liveVoiceStart}
                  aria-pressed={liveVoice.active}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm transition disabled:opacity-45 ${liveVoice.active ? "animate-pulse" : ""}`}
                  style={{ backgroundColor: liveVoice.active ? "#ef4444" : "#2563eb" }}
                >
                  <MdGraphicEq size={18} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled
                  title={copy.liveVoiceUnsupported}
                  aria-label={copy.liveVoiceUnsupported}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm opacity-60"
                  style={{ backgroundColor: "#cbd5e1" }}
                >
                  <MdGraphicEq size={18} />
                </button>
              )}
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}