/**
 * Attachment plumbing shared by BOTH AI Assistant panels (staff + client).
 *
 * The panel lets the user attach photos & files to a message. We carry them as
 * AI SDK `FileUIPart`s (a data URL + media type + filename) so `useChat`'s
 * `sendMessage({ text, files })` transports them with the turn.
 *
 * On the server we do NOT hand raw (potentially multi-MB) data URLs / image
 * parts to the model: a text-only provider would choke on them. Instead
 * `collapseAttachmentsForModel` strips the file parts from every user message
 * and appends a compact text note naming each attachment, so the model still
 * knows what was attached and the deterministic records answer keeps working.
 */
import type { UIMessage, FileUIPart } from "ai";

export type { FileUIPart };

/** At most this many files per message (client-enforced and mirrored server-side). */
export const MAX_ATTACHMENTS = 5;
/** Largest single file the panel accepts (10 MB). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("could not read file"));
    reader.readAsDataURL(file);
  });
}

/**
 * Browser-only: turn the selected `File`s into AI SDK file parts (data URLs).
 * Kept out of any server import path — it touches the DOM `FileReader`.
 */
export async function buildFileParts(files: File[]): Promise<FileUIPart[]> {
  const parts: FileUIPart[] = [];
  for (const file of files) {
    const url = await readAsDataUrl(file);
    parts.push({
      type: "file",
      mediaType: file.type || "application/octet-stream",
      filename: file.name || "attachment",
      url,
    });
  }
  return parts;
}

/** The file parts carried by a single UI message. */
export function attachmentPartsOf(message: UIMessage): FileUIPart[] {
  return (message.parts ?? []).filter((part): part is FileUIPart => part.type === "file");
}

/**
 * Server-safe: one user-attached file ready to be uploaded to the ERP
 * (`help_desk.upload_attachment` takes the base64 content of the data URL).
 * Only real `data:` URLs qualify — audio clips travel as object URLs and are
 * stripped before this point anyway.
 */
export interface AssistantFileBlob {
  fileName: string;
  mediaType: string;
  dataUrl: string;
}

/** Server-safe: every real file the user attached in this conversation, in
 *  order, capped at MAX_ATTACHMENTS. Used by the ticket flow to attach the
 *  customer's screenshot right inside the assistant. */
export function userFileBlobs(messages: UIMessage[]): AssistantFileBlob[] {
  const out: AssistantFileBlob[] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    for (const part of attachmentPartsOf(message)) {
      const url = String(part.url || "").trim();
      if (!url.toLowerCase().startsWith("data:")) continue;
      if (isAudioPart(part)) continue;
      out.push({
        fileName: part.filename || "attachment",
        mediaType: part.mediaType || "application/octet-stream",
        dataUrl: url,
      });
    }
  }
  return out.slice(0, MAX_ATTACHMENTS);
}

function describeFile(file: FileUIPart): string {
  const name = file.filename || "file";
  const type = file.mediaType || "file";
  return `${name} (${type})`;
}

/**
 * Server-safe. Replace every file part on a user message with a text note
 * naming the attachments, so `convertToModelMessages` only sees text. Returns
 * the rewritten messages plus the combined note (used for language detection
 * and the records fallback).
 */
export function collapseAttachmentsForModel(messages: UIMessage[]): {
  messages: UIMessage[];
  note: string;
} {
  const notes: string[] = [];
  const out = messages.map((message) => {
    if (message.role !== "user") return message;
    const files = attachmentPartsOf(message);
    if (!files.length) return message;

    const note = `[Attached files: ${files.map(describeFile).join("; ")}]`;
    notes.push(note);

    const kept = (message.parts ?? []).filter((part) => part.type !== "file");
    const notePart = { type: "text", text: note } as UIMessage["parts"][number];
    return { ...message, parts: [...kept, notePart] };
  });
  return { messages: out, note: notes.join(" ") };
}


/* ------------------------------------------------------------------ */
/* Voice notes (audio input)                                           */
/* ------------------------------------------------------------------ */
/*
 * The AI Assistant composer can record a real audio clip with `MediaRecorder`
 * and show it as a playable voice note. The clip is carried purely as a
 * display-only `file` part (mediaType `audio/*`) so the SENT user bubble can
 * render a player. It must NEVER reach the answer path: `attachedFiles` is
 * type-agnostic, so an audio part would otherwise hijack the turn into
 * `buildAttachmentAnswer`. `stripAudioParts` removes those parts server-side
 * before any attachment analysis, while the spoken transcript still travels as
 * ordinary `text` (keeping the records answer identical to a typed turn).
 */

export function isAudioPart(part: FileUIPart): boolean {
  return (part.mediaType || "").toLowerCase().startsWith("audio/");
}

/** Server-safe: drop every audio file part so it never triggers the attachment
 *  answer. Non-audio files are left untouched. */

/** Browser-only: turn a recorded clip into a display-only file part. Uses the
 *  object URL so the sent bubble gets a playable `<audio>` without base64
 *  inflation; the server strips it before the answer path. */
export function buildClipPart(clip: { url: string; mimeType: string; durationMs: number }): FileUIPart {
  return {
    type: "file",
    mediaType: clip.mimeType || "audio/webm",
    filename: `voice-note-${Math.round(clip.durationMs / 1000)}s.webm`,
    url: clip.url,
  };
}

export function stripAudioParts(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    if (message.role !== "user") return message;
    const parts = message.parts ?? [];
    if (!parts.some((part) => part.type === "file" && isAudioPart(part as FileUIPart))) {
      return message;
    }
    const kept = parts.filter((part) => !(part.type === "file" && isAudioPart(part as FileUIPart)));
    return { ...message, parts: kept };
  });
}
