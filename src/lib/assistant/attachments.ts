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
