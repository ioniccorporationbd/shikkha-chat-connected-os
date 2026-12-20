"use client";

/**
 * Voice UI for the AI Assistant panels — the "how do you want the answer?"
 * picker (text / voice / both), the microphone language picker, the microphone
 * button (voice input), and a small replay-speaker button on each answer bubble.
 *
 * All logic lives in `@/lib/assistant/voice` (Web Speech API); these pieces are
 * presentational and themed per surface via the `variant` prop.
 */
import { useEffect, useRef, useState } from "react";
import { FiCheck, FiCopy, FiHeadphones, FiPlay, FiPause, FiRotateCcw, FiMic, FiMicOff, FiPhoneOff, FiSquare, FiVolume2, FiX, FiTrash2 } from "react-icons/fi";

import type { AnswerMode, LiveVoiceState, MicLang, SpeechInputState, SpeechOutputState } from "@/lib/assistant/voice";
import type { ClientAssistantCopy } from "@/lib/assistant/messages";

type Variant = "dashboard" | "launcher";

const MODE_ORDER: AnswerMode[] = ["text", "voice", "both"];

// Only Bangla and English are offered; Bangla is the default (see loadMicLang).
const MIC_LANG_ORDER: MicLang[] = ["bn", "en"];

function modeLabels(copy: ClientAssistantCopy): Record<AnswerMode, string> {
  return { text: copy.answerModeText, voice: copy.answerModeVoice, both: copy.answerModeBoth };
}

function micLangLabels(copy: ClientAssistantCopy): Record<MicLang, string> {
  return { auto: copy.micLangAuto, en: copy.micLangEn, bn: copy.micLangBn };
}

/** Shared label + drop-down styling for the two voice option selectors. */
function labelClass(variant: Variant): string {
  return variant === "launcher"
    ? "text-[10px] font-medium text-[#667781]"
    : "text-[10px] font-medium text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]";
}

function selectClass(variant: Variant): string {
  return variant === "launcher"
    ? "ai-voice-select cursor-pointer rounded-md border-0 bg-transparent px-1 py-1 text-[11px] font-medium text-[#111b21] outline-none ring-0 shadow-none"
    : "ai-voice-select cursor-pointer rounded-md border-0 bg-transparent px-1 py-1 text-[11px] font-medium text-[color-mix(in_srgb,var(--color-primary)_85%,transparent)] outline-none ring-0 shadow-none";
}

/**
 * Language the microphone listens in, as a native drop-down (বাংলা default /
 * English). The browser can't detect the spoken language itself, so this lets
 * dictation land in the right script. Persisted by the parent via `onChange`.
 */
export function MicLangPicker({
  mode,
  onChange,
  copy,
  variant = "dashboard",
}: {
  mode: MicLang;
  onChange: (mode: MicLang) => void;
  copy: ClientAssistantCopy;
  variant?: Variant;
}) {
  const labels = micLangLabels(copy);
  const value: MicLang = mode === "en" ? "en" : "bn";
  return (
    <label className="inline-flex flex-col gap-0.5">
      <span className={labelClass(variant)}>{copy.micLangLabel}</span>
      <select
        aria-label={copy.micLangLabel}
        title={copy.micLangLabel}
        value={value}
        onChange={(event) => onChange(event.target.value as MicLang)}
        className={selectClass(variant)}
      >
        {MIC_LANG_ORDER.map((option) => (
          <option key={option} value={option}>
            {labels[option]}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * How the user wants the answer delivered (text / voice / text & voice) as a
 * native drop-down. Persisted by the parent via `onChange`.
 */
export function AnswerModePicker({
  mode,
  onChange,
  copy,
  variant = "dashboard",
}: {
  mode: AnswerMode;
  onChange: (mode: AnswerMode) => void;
  copy: ClientAssistantCopy;
  variant?: Variant;
}) {
  const labels = modeLabels(copy);
  return (
    <label className="inline-flex flex-col gap-0.5">
      <span className={labelClass(variant)}>{copy.answerModeLabel}</span>
      <select
        aria-label={copy.answerModeLabel}
        title={copy.answerModeLabel}
        value={mode}
        onChange={(event) => onChange(event.target.value as AnswerMode)}
        className={selectClass(variant)}
      >
        {MODE_ORDER.map((option) => (
          <option key={option} value={option}>
            {labels[option]}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Small × button that dismisses (hides) the two voice-option drop-downs again.
 * Sits to the right of the মাইকের ভাষা / উত্তর কীভাবে চান? fields.
 */
export function VoiceOptionsClose({
  copy,
  onClose,
}: {
  copy: ClientAssistantCopy;
  onClose: () => void;
  variant?: Variant;
}) {
  const color = "text-[#dc2626] hover:bg-[#fee2e2] hover:text-[#b91c1c]";
  return (
    <button
      type="button"
      onClick={onClose}
      title={copy.voiceOptionsClose}
      aria-label={copy.voiceOptionsClose}
      className={`ml-auto mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${color}`}
    >
      <FiX size={20} aria-hidden />
    </button>
  );
}

export function MicButton({
  state,
  copy,
  disabled,
  variant = "dashboard",
  onActivate,
  labels,
}: {
  state: SpeechInputState;
  copy: ClientAssistantCopy;
  disabled?: boolean;
  variant?: Variant;
  onActivate?: () => void;
  /** Optional tooltip override, e.g. when the mic runs the live-voice chat. */
  labels?: { idle: string; active: string };
}) {
  const base =
    variant === "launcher"
      ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50"
      : "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50";
  const color =
    variant === "launcher"
      ? "text-[#54656f] hover:bg-[#f0f2f5] hover:text-[#075E54]"
      : "text-[color-mix(in_srgb,var(--color-primary)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_9%,transparent)]";

  if (!state.supported) {
    return (
      <button
        type="button"
        disabled
        title={copy.voiceUnsupported}
        aria-label={copy.voiceUnsupported}
        className={`${base} ${color} opacity-40`}
      >
        <FiMic size={18} />
      </button>
    );
  }

  const listening = state.listening;
  const tip = labels
    ? listening
      ? labels.active
      : labels.idle
    : listening
      ? copy.voiceListening
      : copy.voiceAsk;
  return (
    <button
      type="button"
      onClick={() => {
        onActivate?.();
        state.toggle();
      }}
      disabled={disabled}
      title={tip}
      aria-label={tip}
      aria-pressed={listening}
      className={`${base} ${
        listening ? "animate-pulse bg-[#ef4444] text-white hover:bg-[#dc2626]" : color
      }`}
    >
      <FiMic size={18} />
    </button>
  );
}

/**
 * Live voice conversation switch (ChatGPT voice-mode style): a single toggle
 * that starts the hands-free loop — speak a question, hear the answer, and the
 * mic re-opens for the next one. Sits next to the mic button in the composer.
 */
export function LiveVoiceToggle({
  live,
  copy,
  disabled,
  variant = "dashboard",
  onToggle,
}: {
  live: LiveVoiceState;
  copy: ClientAssistantCopy;
  disabled?: boolean;
  variant?: Variant;
  /** Optional override so the surface can also open its dedicated voice screen. */
  onToggle?: () => void;
}) {
  const base =
    variant === "launcher"
      ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50"
      : "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50";
  const color =
    variant === "launcher"
      ? "text-[#54656f] hover:bg-[#f0f2f5] hover:text-[#075E54]"
      : "text-[color-mix(in_srgb,var(--color-primary)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_9%,transparent)]";

  if (!live.supported) {
    return (
      <button
        type="button"
        disabled
        title={copy.liveVoiceUnsupported}
        aria-label={copy.liveVoiceUnsupported}
        className={`${base} ${color} opacity-40`}
      >
        <FiHeadphones size={18} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle ?? live.toggle}
      disabled={disabled}
      title={live.active ? copy.liveVoiceStop : copy.liveVoiceStart}
      aria-label={live.active ? copy.liveVoiceStop : copy.liveVoiceStart}
      aria-pressed={live.active}
      className={`${base} ${
        live.active ? "animate-pulse bg-[#0ea5e9] text-white hover:bg-[#0284c7]" : color
      }`}
    >
      <FiHeadphones size={18} />
    </button>
  );
}

/**
 * In-panel live-voice status bar: shown above the composer while the hands-free
 * loop is on, INSIDE the normal assistant panel (no full-screen takeover).
 * Shows the current phase, what the barge-in listener is hearing, and the
 * spoken-interrupt hint — "stop"/"থামো" silences the answer without tapping.
 */
export function LiveVoiceBar({
  live,
  copy,
  variant = "dashboard",
  onStop,
}: {
  live: LiveVoiceState;
  copy: ClientAssistantCopy;
  variant?: Variant;
  onStop?: () => void;
}) {
  if (!live.active) return null;
  const phaseText =
    live.phase === "speaking"
      ? copy.voicePhaseSpeaking
      : live.phase === "thinking"
        ? copy.voicePhaseThinking
        : copy.voicePhaseListening;
  const dot =
    live.phase === "speaking"
      ? "bg-[#0ea5e9]"
      : live.phase === "thinking"
        ? "bg-amber-400"
        : "bg-[#ef4444]";
  const shell =
    variant === "launcher"
      ? "flex items-center gap-2 rounded-2xl border border-[#0ea5e9]/25 bg-white px-3 py-2 shadow-sm"
      : "flex items-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-white px-3 py-2";
  const textCls =
    variant === "launcher"
      ? "text-[#111b21]"
      : "text-[color-mix(in_srgb,var(--color-primary)_85%,transparent)]";
  const subCls =
    variant === "launcher"
      ? "text-[#667781]"
      : "text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]";
  return (
    <div className={shell} role="status" aria-live="polite">
      <span className={`h-2 w-2 shrink-0 animate-pulse rounded-full ${dot}`} />
      <div className="min-w-0 flex-1">
        <p className={`truncate text-[11.5px] font-semibold ${textCls}`}>{phaseText}</p>
        <p className={`truncate text-[10.5px] ${subCls}`}>
          {live.heard ? `“${live.heard}”` : copy.voiceInterrupt}
        </p>
      </div>
      <button
        type="button"
        onClick={onStop ?? live.stop}
        title={copy.liveVoiceStop}
        aria-label={copy.liveVoiceStop}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#ef4444] text-white transition hover:bg-[#dc2626]"
      >
        <FiSquare size={11} />
      </button>
    </div>
  );
}

const LIVE_WAVE_BARS = [10, 18, 26, 14, 22, 12, 20];

/** Animated equalizer bars shown either side of the live-call orb. */
function LiveWave({ reverse = false }: { reverse?: boolean }) {
  return (
    <span className={`flex items-center gap-[3px] ${reverse ? "flex-row-reverse" : ""}`} aria-hidden>
      {LIVE_WAVE_BARS.map((height, index) => (
        <span
          key={index}
          className="ai-live-bar w-[3px] rounded-full"
          style={{
            height: `${height}px`,
            background: "linear-gradient(180deg,#7dd3fc,#a78bfa)",
            animationDelay: `${index * 0.12}s`,
          }}
        />
      ))}
    </span>
  );
}

/**
 * Full-panel live voice call screen (Gemini-style) shown inside the AI
 * assistant while a hands-free conversation is running: glowing orb, phase
 * status, the running transcript and mute / interrupt / end controls.
 * The composer stays visible underneath, so the user can keep typing.
 */
export type LiveCallTurn = { role: "user" | "assistant"; text: string };

export function LiveVoiceCallScreen({
  live,
  copy,
  lastUser,
  lastAssistant,
  turns,
  variant = "dashboard",
}: {
  live: LiveVoiceState;
  copy: ClientAssistantCopy;
  lastUser: string;
  lastAssistant: string;
  /** Full running conversation of the live call (newest at the end). */
  turns?: LiveCallTurn[];
  variant?: Variant;
}) {
  const turnsRef = useRef<HTMLDivElement | null>(null);
  const turnCount = turns?.length ?? 0;
  const lastTurn = turnCount === 0 ? "" : turns![turnCount - 1].text;
  useEffect(() => {
    // Keep the newest line of the running transcript in view while the call
    // goes on — the assistant's answer grows as it streams in.
    const el = turnsRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turnCount, lastTurn, live.heard]);
  if (!live.active) return null;
  const muted = live.muted;
  const headline = muted
    ? copy.liveCallMute
    : live.phase === "speaking"
      ? copy.voicePhaseSpeaking
      : live.phase === "thinking"
        ? copy.voicePhaseThinking
        : copy.voicePhaseListening;
  const subline = muted
    ? ""
    : live.heard
      ? `“${live.heard}”`
      : live.phase === "speaking"
        ? copy.liveCallSubSpeaking
        : live.phase === "thinking"
          ? copy.liveCallSubThinking
          : copy.liveCallSubListening;
  const shell =
    variant === "dashboard"
      ? "min-h-[340px] rounded-[22px]"
      : "rounded-none";

  return (
    <div
      data-live-call=""
      className={`relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-3 text-white ${shell}`}
      style={{ background: "linear-gradient(165deg,#081233 0%,#13206e 34%,#1d2f9e 60%,#3a22a8 100%)" }}
    >
      {/* Top pill: live voice conversation */}
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-medium text-white/90">
        <span className="flex items-end gap-[2px]" aria-hidden>
          <span className="h-[5px] w-[2px] rounded-full bg-white/80" />
          <span className="h-[9px] w-[2px] rounded-full bg-white/80" />
          <span className="h-[6px] w-[2px] rounded-full bg-white/80" />
        </span>
        {copy.voiceScreenTitle}
      </span>

      {/* Orb with waves */}
      <div className="mt-3 flex w-full shrink-0 items-center justify-center gap-2.5">
        <LiveWave />
        <div className="relative flex h-[126px] w-[126px] shrink-0 items-center justify-center">
          {!muted && (
            <>
              <span className="ai-live-ring absolute inset-0 rounded-full border border-[#7dd3fc]/50" aria-hidden />
              <span
                className="ai-live-ring absolute inset-0 rounded-full border border-[#a78bfa]/40"
                style={{ animationDelay: "0.7s" }}
                aria-hidden
              />
            </>
          )}
          <span
            className={`absolute inset-[10px] rounded-full blur-xl ${muted ? "opacity-30" : "ai-live-orb-glow"}`}
            style={{ background: "radial-gradient(circle at 35% 30%,#7dd3fc,#4f46e5 55%,#7c3aed 100%)" }}
            aria-hidden
          />
          <button
            type="button"
            onClick={() => {
              if (muted) live.toggleMute();
              else live.interrupt();
            }}
            title={muted ? copy.liveCallUnmute : copy.voiceInterrupt}
            aria-label={muted ? copy.liveCallUnmute : copy.voiceInterrupt}
            className={`relative flex h-[88px] w-[88px] items-center justify-center rounded-full border border-white/25 shadow-[0_0_40px_rgba(99,102,241,0.55)] transition-transform active:scale-95 ${
              muted ? "opacity-60" : live.phase === "speaking" ? "scale-105" : ""
            }`}
            style={{ background: "radial-gradient(circle at 32% 26%,#93c5fd 0%,#4f46e5 46%,#7c3aed 100%)" }}
          >
            <span className="text-[32px] leading-none text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.55)]" aria-hidden>
              ✦
            </span>
          </button>
        </div>
        <LiveWave reverse />
      </div>

      {/* Phase status */}
      <div className="mt-2 shrink-0 text-center" role="status" aria-live="polite">
        <p className="text-[17px] font-bold leading-tight">{headline}</p>
        {subline ? <p className="mt-1 text-[12px] text-white/70">{subline}</p> : null}
      </div>

      {/* Running transcript — the whole voice conversation, newest line in view */}
      <div className="mt-2.5 w-full max-w-[420px] shrink-0 rounded-2xl border border-white/15 bg-white/[0.08] p-3 backdrop-blur-sm">
        {turns && turns.length > 0 ? (
          <div
            ref={turnsRef}
            data-live-turns=""
            className="max-h-[168px] space-y-2.5 overflow-y-auto pr-0.5"
          >
            {turns.map((turn, index) => (
              <div key={index} className="flex items-start gap-2.5">
                <span
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                    turn.role === "user"
                      ? "bg-[#0ea5e9]/25 text-[#7dd3fc]"
                      : "bg-[#7c3aed]/30 text-[13px] text-[#c4b5fd]"
                  }`}
                >
                  {turn.role === "user" ? <FiMic size={13} /> : "✦"}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-[10px] font-semibold ${
                      turn.role === "user" ? "text-[#7dd3fc]" : "text-[#c4b5fd]"
                    }`}
                  >
                    {turn.role === "user" ? copy.liveCallYou : copy.liveCallAssistant}
                  </p>
                  <p className="mt-0.5 break-words text-[12px] leading-snug text-white/90">
                    {turn.text}
                  </p>
                </div>
              </div>
            ))}
            {live.heard ? (
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0ea5e9]/25 text-[#7dd3fc]">
                  <FiMic size={13} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-semibold text-[#7dd3fc]">{copy.liveCallYou}</p>
                  <p className="mt-0.5 break-words text-[12px] leading-snug text-white/70">
                    {live.heard}
                  </p>
                </div>
              </div>
            ) : null}
            {live.phase === "thinking" ? (
              <p className="pl-9 text-[11px] text-white/60">{copy.liveCallSubThinking}</p>
            ) : null}
          </div>
        ) : (
          <>
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0ea5e9]/25 text-[#7dd3fc]">
                <FiMic size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[10.5px] font-semibold text-[#7dd3fc]">{copy.liveCallYou}</p>
                <p className="mt-0.5 line-clamp-2 break-words text-[12.5px] leading-snug text-white/90">
                  {live.heard || lastUser || "…"}
                </p>
              </div>
              <span className="mt-1 flex h-4 shrink-0 items-end gap-[2px]" aria-hidden>
                {[4, 10, 7, 12].map((height, index) => (
                  <span
                    key={index}
                    className="ai-live-bar w-[2px] rounded-full bg-[#7dd3fc]"
                    style={{ height: `${height}px`, animationDelay: `${index * 0.15}s` }}
                  />
                ))}
              </span>
            </div>
            <div className="my-2.5 h-px bg-white/10" />
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#7c3aed]/30 text-[15px] text-[#c4b5fd]">
                ✦
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[10.5px] font-semibold text-[#c4b5fd]">{copy.liveCallAssistant}</p>
                <p className="mt-0.5 line-clamp-3 break-words text-[12.5px] leading-snug text-white/90">
                  {live.phase === "thinking" && !lastAssistant
                    ? copy.liveCallSubThinking
                    : lastAssistant || "…"}
                </p>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Controls: mute · orb mic · end */}
      <div className="mt-3 flex shrink-0 items-center justify-center gap-6 pb-1">
        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={live.toggleMute}
            title={muted ? copy.liveCallUnmute : copy.liveCallMute}
            aria-label={muted ? copy.liveCallUnmute : copy.liveCallMute}
            aria-pressed={muted}
            className={`flex h-11 w-11 items-center justify-center rounded-full border transition ${
              muted
                ? "border-white/60 bg-white/25 text-white"
                : "border-white/15 bg-white/10 text-white/85 hover:bg-white/20"
            }`}
          >
            {muted ? <FiMic size={16} /> : <FiMicOff size={16} />}
          </button>
          <span className="text-[10px] text-white/70">{muted ? copy.liveCallUnmute : copy.liveCallMute}</span>
        </div>
        <button
          type="button"
          onClick={() => {
            if (muted) live.toggleMute();
            else live.interrupt();
          }}
          title={copy.voiceInterrupt}
          aria-label={copy.voiceInterrupt}
          className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-white/70 bg-gradient-to-br from-[#60a5fa] via-[#4f46e5] to-[#7c3aed] text-white shadow-[0_0_24px_rgba(99,102,241,0.6)] transition active:scale-95"
        >
          <FiMic size={22} />
        </button>
        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={live.stop}
            title={copy.liveCallEnd}
            aria-label={copy.liveCallEnd}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-[#ef4444] text-white shadow-[0_0_18px_rgba(239,68,68,0.5)] transition hover:bg-[#dc2626]"
          >
            <FiPhoneOff size={16} />
          </button>
          <span className="text-[10px] text-white/70">{copy.liveCallEnd}</span>
        </div>
      </div>
    </div>
  );
}

export function SpeakButton({
  text,
  output,
  copy,
  variant = "dashboard",
}: {
  text: string;
  output: SpeechOutputState;
  copy: ClientAssistantCopy;
  variant?: Variant;
}) {
  if (!output.supported || !text.trim()) return null;
  const speaking = output.speaking;
  const idle =
    variant === "launcher"
      ? "text-[#075E54] hover:bg-[#f0f2f5]"
      : "text-[color-mix(in_srgb,var(--color-primary)_60%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)]";
  return (
    <button
      type="button"
      onClick={() => (speaking ? output.stop() : output.speak(text))}
      title={speaking ? copy.stopSpeaking : copy.speakAnswer}
      aria-label={speaking ? copy.stopSpeaking : copy.speakAnswer}
      className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition ${
        speaking ? "bg-[color-mix(in_srgb,var(--color-primary)_12%,transparent)]" : idle
      }`}
    >
      {speaking ? <FiSquare size={11} /> : <FiVolume2 size={13} />}
      <span>{speaking ? copy.stopSpeaking : copy.speakAnswer}</span>
    </button>
  );
}

// Deterministic pseudo-waveform bars so the "voice reply" card looks alive
// without any audio decoding. Heights are fixed (not random per render).
const WAVE_BARS = [
  6, 9, 14, 8, 12, 18, 10, 16, 22, 13, 9, 17, 11, 20, 14, 8, 15, 19, 12, 17,
  9, 14, 21, 11, 16, 10, 18, 13, 8, 15, 12, 19, 11, 7,
];

/**
 * The answer shown as a VOICE reply card (used when the customer picks "voice"
 * or "both"). Renders an optional text body plus a play/pause waveform player,
 * with Copy / Replay actions — matching the reference design. The actual audio
 * comes from the shared `SpeechOutputState`, so nothing new is downloaded; the
 * waveform is decorative but fills progress-style while THIS card is the one
 * playing (tracked by `cardId` vs `output.activeId`).
 */
export function VoiceReplyCard({
  text,
  output,
  copy,
  variant = "dashboard",
  showText,
  cardId,
}: {
  text: string;
  output: SpeechOutputState;
  copy: ClientAssistantCopy;
  variant?: Variant;
  showText: boolean;
  /** Unique id for this card; only the card whose id matches `output.activeId`
   *  shows the "playing" state — so clicking one card never lights up others. */
  cardId: string;
}) {
  const [copied, setCopied] = useState(false);
  // Re-render heartbeat while THIS card is the active speaker so the real
  // audio clock (output.progressFor) is sampled several times a second.
  const [, setTick] = useState(0);

  const isActive = output.speaking && output.activeId === cardId;

  // Real length measured from the spoken audio (neural clip duration or the
  // device voice's actual spoken time). Until a measurement exists, fall back
  // to a rough read-time guess so the label never sits empty.
  const measured = output.progressFor(cardId);
  const estimate = Math.max(
    2,
    Math.round(text.trim().split(/\s+/).filter(Boolean).length / 2.6),
  );
  const total =
    measured && measured.known && measured.totalMs > 0
      ? Math.max(1, Math.round(measured.totalMs / 1000))
      : estimate;

  // Wall-clock anchor so the elapsed label keeps ticking in step with the
  // voice no matter what the audio element reports: chunk gaps, fetch
  // latency, or browsers whose `audio.currentTime` stalls mid-clip would
  // otherwise freeze the number. It re-anchors on every playback start and
  // re-syncs to the real audio clock as soon as that clock starts moving.
  const wallAnchorRef = useRef<number | null>(null);
  const wallSyncedRef = useRef(false);
  if (isActive && wallAnchorRef.current == null) {
    wallAnchorRef.current = performance.now() - (measured?.elapsedMs ?? 0);
    wallSyncedRef.current = false;
  } else if (!isActive && wallAnchorRef.current != null) {
    wallAnchorRef.current = null;
    wallSyncedRef.current = false;
  }
  const measuredMs = isActive && measured ? measured.elapsedMs : 0;
  if (isActive && measuredMs > 0 && !wallSyncedRef.current) {
    // Real audio clock is alive — trust it and drop any fetch-latency lead.
    wallSyncedRef.current = true;
    wallAnchorRef.current = performance.now() - measuredMs;
  }

  useEffect(() => {
    if (!isActive) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, [isActive]);

  const wallElapsedMs =
    isActive && wallAnchorRef.current != null
      ? performance.now() - wallAnchorRef.current
      : 0;
  const shownElapsed = isActive
    ? Math.min(total, Math.max(0, Math.floor(Math.max(measuredMs, wallElapsedMs) / 1000)))
    : 0;
  const progress = total > 0 ? Math.min(1, shownElapsed / total) : 0;
  // Gemini-style finished state: once playback ran to the end, keep the bar
  // filled and show total/total until the user replays or a new turn starts.
  const lastElapsedRef = useRef(0);
  if (isActive) lastElapsedRef.current = shownElapsed;
  const finished = !isActive && lastElapsedRef.current >= Math.max(1, total - 1);
  const viewElapsed = isActive ? shownElapsed : finished ? total : 0;
  const viewProgress = isActive ? progress : finished ? 1 : 0;
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  const toggle = () => (isActive ? output.stop() : output.speak(text, cardId));

  const cardClass =
    variant === "launcher"
      ? "rounded-2xl border border-black/5 bg-white/95 shadow-sm"
      : "rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_7%,var(--color-white))]";
  const textClass =
    variant === "launcher"
      ? "text-[13px] leading-relaxed text-[#111b21]"
      : "text-[13px] leading-relaxed text-[color-mix(in_srgb,var(--color-primary)_88%,transparent)]";
  const headerClass =
    variant === "launcher"
      ? "text-[10px] font-semibold uppercase tracking-wide text-[#667781]"
      : "text-[10px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_48%,transparent)]";
  const waveIdle = "bg-[#f3b0bd]";
  const waveActive = "bg-[#e11d48]";
  const actionClass =
    variant === "launcher"
      ? "text-[#54656f] hover:bg-[#f0f2f5]"
      : "text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)]";

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked — ignore */
    }
  };

  return (
    <div className={`w-full max-w-[360px] px-3.5 py-3 ${cardClass}`}>
      <div className={`mb-2 ${headerClass}`}>
        {copy.assistant}
        {showText ? " · TEXT + VOICE" : " · VOICE"}
      </div>
      {showText ? <p className={`mb-3 whitespace-pre-wrap ${textClass}`}>{text}</p> : null}

      <div className="flex items-center gap-3 rounded-xl bg-black/[0.03] px-3 py-2.5">
        <button
          type="button"
          onClick={toggle}
          title={isActive ? copy.stopSpeaking : copy.speakAnswer}
          aria-label={isActive ? copy.stopSpeaking : copy.speakAnswer}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#e11d48] text-white shadow-sm transition hover:bg-[#be123c]"
        >
          {isActive ? <FiSquare size={15} /> : <FiPlay size={16} className="ml-0.5" />}
        </button>
        <div className="flex flex-1 flex-col gap-1">
          <div className="flex h-8 items-center justify-between gap-[2px]">
            {WAVE_BARS.map((height, index) => {
              // During playback, bars up to the progress point turn active.
              const played = (isActive || finished) && index / WAVE_BARS.length <= viewProgress;
              return (
                <span
                  key={index}
                  className={`w-[2px] rounded-full transition-all duration-200 ${played ? waveActive : waveIdle}`}
                  style={{ height: `${height}px`, opacity: isActive && !played ? 0.55 : 1 }}
                />
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[11px] font-medium tabular-nums leading-none">
            <span className={isActive ? "text-[#e11d48]" : "text-[#9aa4ad]"}>{fmt(viewElapsed)}</span>
            <span className="text-[#9aa4ad]">{fmt(total)}</span>
          </div>
        </div>
      </div>

      <div className="mt-1 flex items-center gap-1">
        <button
          type="button"
          onClick={onCopy}
          className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium transition ${actionClass}`}
        >
          {copied ? <FiCheck size={12} /> : <FiCopy size={12} />}
          <span>{copied ? copy.copiedAnswer : copy.copyAnswer}</span>
        </button>
        <button
          type="button"
          onClick={() => output.speak(text, cardId)}
          className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium transition ${actionClass}`}
        >
          <FiRotateCcw size={12} />
          <span>{copy.replayAnswer}</span>
        </button>
      </div>
    </div>
  );
}


/**
 * The composer's recorded VOICE NOTE — a real audio clip captured with
 * `MediaRecorder`, shown in the input area instead of transcribed text. Plays
 * the recorded blob URL (not TTS), with a decorative waveform, the clip's real
 * duration, and a delete button. Matches the pink/red voice-note language of
 * `VoiceReplyCard`.
 */
export function VoiceNoteChip({
  url,
  durationMs,
  copy,
  variant = "dashboard",
  onRemove,
}: {
  url: string;
  durationMs: number;
  copy: ClientAssistantCopy;
  variant?: Variant;
  onRemove: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const total = Math.max(1, Math.round(durationMs / 1000));
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      el.currentTime = 0;
      void el.play();
    }
  };

  const cardClass =
    variant === "launcher"
      ? "rounded-2xl border border-black/5 bg-white/95 shadow-sm"
      : "rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_7%,var(--color-white))]";

  return (
    <div className={`w-full max-w-[360px] px-3.5 py-3 ${cardClass}`}>
      <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-[#c0304e]">
        {copy.voiceNoteLabel}
      </div>
      <div className="flex items-center gap-3 rounded-xl bg-black/[0.03] px-3 py-2.5">
        <button
          type="button"
          onClick={toggle}
          title={playing ? copy.voiceNotePause : copy.voiceNotePlay}
          aria-label={playing ? copy.voiceNotePause : copy.voiceNotePlay}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#e11d48] text-white shadow-sm transition hover:bg-[#be123c]"
        >
          {playing ? <FiPause size={15} /> : <FiPlay size={16} className="ml-0.5" />}
        </button>
        <div className="flex flex-1 flex-col gap-1">
          <div className="flex h-8 items-center justify-between gap-[2px]">
            {WAVE_BARS.map((height, index) => {
              const played = playing && index / WAVE_BARS.length <= (total ? elapsed / total : 0);
              return (
                <span
                  key={index}
                  className={`w-[2px] rounded-full transition-all duration-200 ${played ? "bg-[#e11d48]" : "bg-[#f3b0bd]"}`}
                  style={{ height: `${height}px`, opacity: playing && !played ? 0.55 : 1 }}
                />
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[10px] tabular-nums leading-none text-[#9aa4ad]">
            <span>{fmt(elapsed)}</span>
            <span>{fmt(total)}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onRemove}
          title={copy.voiceNoteRemove}
          aria-label={copy.voiceNoteRemove}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#9aa4ad] transition hover:bg-[#fee2e2] hover:text-[#dc2626]"
        >
          <FiTrash2 size={15} />
        </button>
      </div>
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setElapsed(0);
        }}
        onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
        className="hidden"
      />
    </div>
  );
}

/**
 * Live "recording…" bar shown in the composer while a clip is being captured —
 * pulsing red dot, elapsed clock, and a Stop button. Replaces the textarea so
 * the user sees that a VOICE is being produced, not text.
 */
export function VoiceNoteRecordingBar({
  elapsedMs,
  copy,
  variant = "dashboard",
  onStop,
}: {
  elapsedMs: number;
  copy: ClientAssistantCopy;
  variant?: Variant;
  onStop: () => void;
}) {
  const secs = Math.max(0, Math.floor(elapsedMs / 1000));
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const wrap =
    variant === "launcher"
      ? "border-black/10 bg-white"
      : "border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_6%,var(--color-white))]";
  return (
    <div className={`flex w-full items-center gap-3 rounded-2xl border px-3.5 py-2.5 ${wrap}`}>
      <span className="relative flex h-3 w-3 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#e11d48] opacity-60" />
        <span className="relative inline-flex h-3 w-3 rounded-full bg-[#e11d48]" />
      </span>
      <span className="flex-1 text-[12px] font-medium text-[#c0304e]">{copy.voiceNoteRecording}</span>
      <span className="text-[12px] tabular-nums text-[#9aa4ad]">{fmt(secs)}</span>
      <button
        type="button"
        onClick={onStop}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e11d48] text-white transition hover:bg-[#be123c]"
        title={copy.voiceNotePause}
        aria-label={copy.voiceNotePause}
      >
        <FiSquare size={13} />
      </button>
    </div>
  );
}