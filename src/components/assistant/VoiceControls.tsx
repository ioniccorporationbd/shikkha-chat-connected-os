"use client";

/**
 * Voice UI for the AI Assistant panels — the "how do you want the answer?"
 * picker (text / voice / both), the microphone button (voice input), and a
 * small replay-speaker button on each answer bubble.
 *
 * All logic lives in `@/lib/assistant/voice` (Web Speech API); these pieces are
 * presentational and themed per surface via the `variant` prop.
 */
import { FiMic, FiSquare, FiVolume2 } from "react-icons/fi";

import type { AnswerMode, MicLang, SpeechInputState, SpeechOutputState } from "@/lib/assistant/voice";
import type { ClientAssistantCopy } from "@/lib/assistant/messages";

type Variant = "dashboard" | "launcher";

const MODE_ORDER: AnswerMode[] = ["text", "voice", "both"];

const MIC_LANG_ORDER: MicLang[] = ["auto", "en", "bn"];

function modeLabels(copy: ClientAssistantCopy): Record<AnswerMode, string> {
  return { text: copy.answerModeText, voice: copy.answerModeVoice, both: copy.answerModeBoth };
}

function micLangLabels(copy: ClientAssistantCopy): Record<MicLang, string> {
  return { auto: copy.micLangAuto, en: copy.micLangEn, bn: copy.micLangBn };
}

/**
 * Language the microphone listens in. The browser can't detect the spoken
 * language itself, so this lets dictation land in the right script: "অটো"
 * follows the conversation, while English / বাংলা force it. Persisted by the
 * parent via `onChange`.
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
  const active =
    variant === "launcher"
      ? "bg-[#075E54] text-white shadow-sm"
      : "bg-[var(--color-primary)] text-white shadow-sm";
  const idle =
    variant === "launcher"
      ? "text-[#54656f] hover:bg-[#f0f2f5]"
      : "text-[color-mix(in_srgb,var(--color-primary)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)]";
  const ring =
    variant === "launcher" ? "bg-[#f0f2f5]" : "bg-[color-mix(in_srgb,var(--color-secondary)_8%,var(--color-white))]";

  return (
    <div
      role="radiogroup"
      aria-label={copy.micLangLabel}
      title={copy.micLangLabel}
      className={`inline-flex items-center gap-0.5 rounded-full p-0.5 ${ring}`}
    >
      {MIC_LANG_ORDER.map((option) => {
        const selected = mode === option;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option)}
            className={`rounded-full px-2 py-1 text-[10.5px] font-semibold transition ${
              selected ? active : idle
            }`}
          >
            {labels[option]}
          </button>
        );
      })}
    </div>
  );
}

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
  const active =
    variant === "launcher"
      ? "bg-[#075E54] text-white shadow-sm"
      : "bg-[var(--color-primary)] text-white shadow-sm";
  const idle =
    variant === "launcher"
      ? "text-[#54656f] hover:bg-[#f0f2f5]"
      : "text-[color-mix(in_srgb,var(--color-primary)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)]";
  const ring =
    variant === "launcher" ? "bg-[#f0f2f5]" : "bg-[color-mix(in_srgb,var(--color-secondary)_8%,var(--color-white))]";

  return (
    <div
      role="radiogroup"
      aria-label={copy.answerModeLabel}
      title={copy.answerModeLabel}
      className={`inline-flex items-center gap-0.5 rounded-full p-0.5 ${ring}`}
    >
      {MODE_ORDER.map((option) => {
        const selected = mode === option;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option)}
            className={`rounded-full px-2.5 py-1 text-[10.5px] font-semibold transition ${
              selected ? active : idle
            }`}
          >
            {labels[option]}
          </button>
        );
      })}
    </div>
  );
}

export function MicButton({
  state,
  copy,
  disabled,
  variant = "dashboard",
}: {
  state: SpeechInputState;
  copy: ClientAssistantCopy;
  disabled?: boolean;
  variant?: Variant;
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
      onClick={() => state.toggle()}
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
