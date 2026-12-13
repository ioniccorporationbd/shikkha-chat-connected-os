"use client";

/**
 * Voice UI for the AI Assistant panels — the "how do you want the answer?"
 * picker (text / voice / both), the microphone language picker, the microphone
 * button (voice input), and a small replay-speaker button on each answer bubble.
 *
 * All logic lives in `@/lib/assistant/voice` (Web Speech API); these pieces are
 * presentational and themed per surface via the `variant` prop.
 */
import { FiMic, FiSquare, FiVolume2, FiX } from "react-icons/fi";

import type { AnswerMode, MicLang, SpeechInputState, SpeechOutputState } from "@/lib/assistant/voice";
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
    ? "cursor-pointer rounded-md border-0 bg-transparent px-1 py-1 text-[11px] font-medium text-[#111b21] outline-none"
    : "cursor-pointer rounded-md border-0 bg-transparent px-1 py-1 text-[11px] font-medium text-[color-mix(in_srgb,var(--color-primary)_85%,transparent)] outline-none";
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
  variant = "dashboard",
}: {
  copy: ClientAssistantCopy;
  onClose: () => void;
  variant?: Variant;
}) {
  const color =
    variant === "launcher"
      ? "text-[#667781] hover:bg-[#f0f2f5] hover:text-[#111b21]"
      : "text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)] hover:text-[color-mix(in_srgb,var(--color-primary)_85%,transparent)]";
  return (
    <button
      type="button"
      onClick={onClose}
      title={copy.voiceOptionsClose}
      aria-label={copy.voiceOptionsClose}
      className={`mb-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition ${color}`}
    >
      <FiX size={14} aria-hidden />
    </button>
  );
}

export function MicButton({
  state,
  copy,
  disabled,
  variant = "dashboard",
  onActivate,
}: {
  state: SpeechInputState;
  copy: ClientAssistantCopy;
  disabled?: boolean;
  variant?: Variant;
  onActivate?: () => void;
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
  return (
    <button
      type="button"
      onClick={() => {
        onActivate?.();
        state.toggle();
      }}
      disabled={disabled}
      title={listening ? copy.voiceListening : copy.voiceAsk}
      aria-label={listening ? copy.voiceListening : copy.voiceAsk}
      aria-pressed={listening}
      className={`${base} ${
        listening ? "animate-pulse bg-[#ef4444] text-white hover:bg-[#dc2626]" : color
      }`}
    >
      <FiMic size={18} />
    </button>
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
