"use client";

/**
 * Dedicated Gemini-style live voice screen.
 *
 * Full-screen conversation surface for the hands-free voice loop:
 *   - a phase-coloured orb (listening → thinking → speaking) that doubles as
 *     the interrupt / tap-to-finish / tap-to-send button,
 *   - a real waveform: while the mic is open the bars are driven by the
 *     analyser's live frequency data from `useVoiceNote().levels`; while the
 *     answer is spoken they animate from the player's talking pulse,
 *   - live captions: the user's words appear as they speak (interim + final
 *     transcript) and the assistant's answer scrolls its latest lines while
 *     it is being read out,
 *   - a voice-quality switch (neural server TTS vs. strictly-local device
 *     voice) with a plain-language privacy note.
 *
 * Presentational only — every state transition belongs to `useLiveVoice`,
 * `useVoiceNote` and `useSpeechOutput`; auth/session/login are not touched.
 */
import { useEffect, useRef, useState } from "react";
import {
  FiHeadphones,
  FiMic,
  FiSquare,
  FiVolume2,
  FiX,
} from "react-icons/fi";

import type { ClientAssistantCopy } from "@/lib/assistant/messages";
import {
  loadVoiceEngine,
  saveVoiceEngine,
  type LiveVoiceState,
  type VoiceEngine,
  type VoiceNoteState,
} from "@/lib/assistant/voice";

const BAR_COUNT = 24;

const IDLE_BARS: number[] = Array.from({ length: BAR_COUNT }, (_, i) => {
  return 0.1 + Math.abs(Math.sin(i * 0.55)) * 0.08;
});

function barsFromLevels(levels: number[]): number[] {
  const out = new Array<number>(BAR_COUNT).fill(0.06);
  const n = Math.min(levels.length, BAR_COUNT);
  const offset = Math.floor((BAR_COUNT - n) / 2);
  for (let i = 0; i < n; i += 1) {
    // Perceptual boost: raw FFT byte levels sit low for speech.
    out[offset + i] = Math.min(1, Math.pow(Math.max(0, levels[i]), 0.65) * 1.35);
  }
  return out;
}

function tailText(text: string, max = 260): string {
  if (text.length <= max) return text;
  const slice = text.slice(text.length - max);
  const firstSpace = slice.indexOf(" ");
  return `…${firstSpace >= 0 && firstSpace < 30 ? slice.slice(firstSpace + 1) : slice}`;
}

const PHASE_STYLE: Record<
  "listening" | "thinking" | "speaking",
  { glow: string; orb: string; ring: string }
> = {
  listening: {
    glow: "bg-cyan-500/30",
    orb: "from-sky-400 via-cyan-400 to-emerald-400",
    ring: "border-cyan-300/40",
  },
  thinking: {
    glow: "bg-violet-500/30",
    orb: "from-violet-400 via-fuchsia-400 to-sky-400",
    ring: "border-violet-300/40",
  },
  speaking: {
    glow: "bg-indigo-500/35",
    orb: "from-sky-400 via-indigo-400 to-fuchsia-400",
    ring: "border-fuchsia-200/40",
  },
};

export function VoiceScreen({
  live,
  voiceNote,
  copy,
  userCaption,
  assistantCaption,
  onClose,
  onSendPending,
}: {
  live: LiveVoiceState;
  voiceNote: VoiceNoteState;
  copy: ClientAssistantCopy;
  /** What the user is saying / just said (final transcript + interim words). */
  userCaption: string;
  /** Latest assistant answer text (already cleaned). */
  assistantCaption: string;
  onClose: () => void;
  /** Submit a parked clip (autosubmit found no transcript) from the orb. */
  onSendPending: () => void;
}) {
  const phase = live.phase === "idle" ? "listening" : live.phase;
  const style = PHASE_STYLE[phase];
  const recording = voiceNote.recording;

  // Voice-quality preference. This screen only ever renders client-side after
  // the user turns live voice on, so reading the saved preference in the
  // state initializer cannot cause a hydration mismatch.
  const [engine, setEngine] = useState<VoiceEngine>(() =>
    typeof window === "undefined" ? "neural" : loadVoiceEngine(),
  );
  const pickEngine = (next: VoiceEngine) => {
    saveVoiceEngine(next);
    setEngine(next);
  };

  // Indeterminate talking pulse while the answer is being spoken. (Mic-open
  // bars above use REAL analyser levels; the spoken answer is server audio so
  // its pulse is a generic animation, honestly labelled by the phase text.)
  const [talkBars, setTalkBars] = useState<number[]>(IDLE_BARS);
  useEffect(() => {
    if (phase !== "speaking") return;
    let frame = 0;
    const timer = window.setInterval(() => {
      frame += 1;
      const next: number[] = [];
      for (let i = 0; i < BAR_COUNT; i += 1) {
        const wave = Math.abs(
          Math.sin(frame * 0.5 + i * 0.72) * 0.55 + Math.sin(frame * 0.19 + i * 1.6) * 0.45,
        );
        next.push(0.16 + wave * 0.78);
      }
      setTalkBars(next);
    }, 110);
    return () => window.clearInterval(timer);
  }, [phase]);

  const bars = recording
    ? barsFromLevels(voiceNote.levels)
    : phase === "speaking"
      ? talkBars
      : IDLE_BARS;

  // Escape closes; body scroll is locked while the screen is up.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const onOrb = () => {
    if (live.phase === "speaking" || live.phase === "thinking") {
      live.interrupt();
      return;
    }
    if (recording) {
      voiceNote.stopAndSubmit();
      return;
    }
    if (voiceNote.clip) {
      onSendPending();
      return;
    }
    voiceNote.start();
  };

  const phaseLabel =
    live.phase === "speaking"
      ? copy.voicePhaseSpeaking
      : live.phase === "thinking"
        ? copy.voicePhaseThinking
        : copy.voicePhaseListening;

  const hint =
    live.phase === "speaking"
      ? copy.voiceInterrupt
      : live.phase === "listening" && recording
        ? copy.voiceTapToFinish
        : live.phase === "listening" && voiceNote.clip
          ? copy.voiceTapToSend
          : "";

  const orbLabel =
    live.phase === "speaking" || live.phase === "thinking"
      ? copy.voiceInterrupt
      : recording
        ? copy.voiceTapToFinish
        : voiceNote.clip
          ? copy.voiceTapToSend
          : copy.voicePhaseListening;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.voiceScreenTitle}
      className="fixed inset-0 z-[2000] flex flex-col overflow-hidden bg-[#060d1c] text-white"
    >
      {/* Ambient glow that shifts with the phase. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div
          className={`absolute -top-24 left-1/2 h-72 w-72 -translate-x-1/2 rounded-full blur-3xl transition-colors duration-700 ${style.glow}`}
        />
        <div className="absolute bottom-[-6rem] right-[-4rem] h-64 w-64 rounded-full bg-indigo-500/20 blur-3xl" />
        <div className="absolute bottom-[-6rem] left-[-4rem] h-64 w-64 rounded-full bg-sky-500/15 blur-3xl" />
      </div>

      <header className="relative z-10 flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10">
            <FiHeadphones size={15} />
          </span>
          <h2 className="text-sm font-semibold tracking-wide sm:text-base">
            {copy.voiceScreenTitle}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={copy.voiceScreenBack}
          title={copy.voiceScreenBack}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-medium text-white/90 transition hover:bg-white/20"
        >
          <FiX size={15} />
          <span>{copy.voiceScreenBack}</span>
        </button>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-between gap-4 overflow-y-auto px-4 py-4 sm:px-6">
        {/* Orb + phase */}
        <div className="flex flex-1 flex-col items-center justify-center gap-4">
          <div className="relative flex h-40 w-40 items-center justify-center">
            {phase === "listening" ? (
              <>
                <span
                  aria-hidden
                  className="absolute inset-2 animate-ping rounded-full bg-cyan-400/25"
                />
                <span
                  aria-hidden
                  className={`absolute -inset-1 animate-pulse rounded-full border ${style.ring}`}
                />
              </>
            ) : null}
            {phase === "speaking" ? (
              <>
                <span
                  aria-hidden
                  className="absolute -inset-2 animate-pulse rounded-full bg-fuchsia-400/20 blur-md"
                />
                <span
                  aria-hidden
                  className={`absolute -inset-1 animate-pulse rounded-full border ${style.ring}`}
                />
              </>
            ) : null}
            {phase === "thinking" ? (
              <span
                aria-hidden
                className="absolute -inset-1 animate-spin rounded-full border-2 border-transparent border-t-violet-300/80"
              />
            ) : null}
            <button
              type="button"
              onClick={onOrb}
              aria-label={orbLabel}
              title={orbLabel}
              className={`relative flex h-32 w-32 items-center justify-center rounded-full bg-gradient-to-br ${style.orb} text-white shadow-[0_0_60px_-12px_rgba(56,189,248,0.8)] transition active:scale-95`}
            >
              {live.phase === "thinking" ? (
                <span className="flex items-center gap-1.5" aria-hidden>
                  <span className="h-2 w-2 animate-bounce rounded-full bg-white [animation-delay:0ms]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-white [animation-delay:150ms]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-white [animation-delay:300ms]" />
                </span>
              ) : live.phase === "speaking" ? (
                <FiSquare size={30} />
              ) : (
                <FiMic size={32} />
              )}
            </button>
          </div>

          <div className="text-center">
            <p className="text-sm font-medium text-white/90" aria-live="polite">
              {phaseLabel}
            </p>
            {hint ? (
              <p className="mt-1 text-xs text-white/55">{hint}</p>
            ) : null}
          </div>
        </div>

        {/* Waveform */}
        <div
          aria-hidden
          className="flex h-12 w-full max-w-xs items-center justify-center gap-[3px]"
        >
          {bars.map((value, index) => (
            <span
              key={index}
              className={`w-[4px] rounded-full bg-gradient-to-t ${
                phase === "speaking"
                  ? "from-indigo-400/80 to-fuchsia-300"
                  : "from-cyan-500/70 to-emerald-300"
              }`}
              style={{
                height: `${Math.max(8, Math.round(Math.min(1, value) * 100))}%`,
                transition: "height 90ms linear",
              }}
            />
          ))}
        </div>

        {/* Live captions */}
        <div className="w-full space-y-2">
          <div className="min-h-[52px] rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 backdrop-blur">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-200/70">
              {copy.you}
            </p>
            <p
              className="mt-1 line-clamp-3 text-sm leading-relaxed text-white/90"
              data-no-translate
            >
              {userCaption || "\u00a0"}
            </p>
          </div>
          {assistantCaption ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 backdrop-blur">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-fuchsia-200/70">
                <FiVolume2 size={11} />
                {copy.assistant}
              </p>
              <p
                className="mt-1 max-h-24 overflow-hidden text-sm leading-relaxed text-white/85"
                aria-live="polite"
                data-no-translate
              >
                {tailText(assistantCaption)}
              </p>
            </div>
          ) : null}
        </div>

        {/* Voice quality + privacy */}
        <div className="w-full rounded-2xl border border-white/10 bg-white/[0.05] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-white/50">
              {copy.voiceEngineLabel}
            </span>
            <div className="flex rounded-full bg-white/10 p-0.5">
              <button
                type="button"
                onClick={() => pickEngine("neural")}
                aria-pressed={engine === "neural"}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  engine === "neural"
                    ? "bg-white text-slate-900"
                    : "text-white/70 hover:text-white"
                }`}
              >
                {copy.voiceEngineNeural}
              </button>
              <button
                type="button"
                onClick={() => pickEngine("device")}
                aria-pressed={engine === "device"}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  engine === "device"
                    ? "bg-white text-slate-900"
                    : "text-white/70 hover:text-white"
                }`}
              >
                {copy.voiceEngineDevice}
              </button>
            </div>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-white/50">
            {copy.voicePrivacyNote}
          </p>
        </div>
      </main>
      <div className="h-[env(safe-area-inset-bottom)]" aria-hidden />
    </div>
  );
}