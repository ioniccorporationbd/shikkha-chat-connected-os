/**
 * Server-side attachment analysis for the AI Assistant.
 *
 * Turns the FileUIParts a user attaches into factual, answerable signal so the
 * assistant can actually respond about the *content* of an image or file — not
 * just show its name. Works with no model key (demo mode) and for text-only
 * models (the extracted content is folded into the prompt).
 *
 *  - Images : dimensions + format parsed from the bytes (pure JS, no native
 *             deps) and visible text extracted with `tesseract` when present.
 *  - Text   : decoded and summarised (line/word counts + preview).
 *  - Other  : reported by name/type/size.
 *
 * Everything degrades gracefully: no tesseract -> dimensions only; a bad file
 * never throws.
 */
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { UIMessage } from "ai";

import type { FileUIPart } from "./attachments";

const OCR_MAX_FILES = 3;
const OCR_TIMEOUT_MS = 15_000;
const TEXT_PREVIEW_CHARS = 1500;

export type AttachmentInsight = {
  name: string;
  mediaType: string;
  bytes: number;
  kind: "image" | "text" | "other";
  width?: number;
  height?: number;
  format?: string;
  /** Extracted content: OCR text for images, decoded text for text files. */
  text?: string;
  lines?: number;
  words?: number;
};

/**
 * Appended to the model's SYSTEM instructions whenever the user attached files,
 * so a text-only model (DeepSeek et al.) answers FROM the server-extracted
 * content instead of disclaiming that it cannot read images/files.
 */
export const ATTACHMENT_DIRECTIVE =
  "The user attached file(s) in this turn. You have ALREADY read them on the server — the extracted content (OCR text / file text / metadata) is included in the user's message. Answer using that content directly and quote the key fields (names, amounts, dates, numbers, totals). NEVER say you cannot see, open, or read images or files, never say you lack image-reading capability, and never reply by listing what you can do instead. If an image shows no machine-readable text, say the image appears to contain no readable text (likely a photo or graphic), state its type and size, and ask what the user needs.";

function parseDataUrl(url: string): { mediaType: string; buffer: Buffer } | null {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(url || "");
  if (!match) return null;
  const mediaType = (match[1] || "application/octet-stream").toLowerCase();
  const isBase64 = Boolean(match[2]);
  const buffer = isBase64
    ? Buffer.from(match[3], "base64")
    : Buffer.from(decodeURIComponent(match[3]), "utf8");
  return { mediaType, buffer };
}

/** Pure-JS image dimensions/format sniffing (PNG, JPEG, GIF, WebP, BMP). */
function imageDimensions(buf: Buffer): { width?: number; height?: number; format?: string } {
  try {
    if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: "png" };
    }
    if (buf.length > 10 && buf.toString("ascii", 0, 3) === "GIF") {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), format: "gif" };
    }
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i += 1; continue; }
        const marker = buf[i + 1];
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), format: "jpeg" };
        }
        const len = buf.readUInt16BE(i + 2);
        if (len < 2) break;
        i += 2 + len;
      }
      return { format: "jpeg" };
    }
    if (buf.length > 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
      if (buf.toString("ascii", 12, 16) === "VP8X") {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h, format: "webp" };
      }
      return { format: "webp" };
    }
    if (buf.length > 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
      const h = buf.readInt32LE(22);
      return { width: buf.readInt32LE(18), height: h < 0 ? -h : h, format: "bmp" };
    }
  } catch {
    /* ignore */
  }
  return {};
}

function extFor(mediaType: string, format?: string): string {
  if (format === "jpeg") return "jpg";
  if (format) return format;
  if (mediaType.includes("png")) return "png";
  if (mediaType.includes("jpeg") || mediaType.includes("jpg")) return "jpg";
  if (mediaType.includes("gif")) return "gif";
  if (mediaType.includes("webp")) return "webp";
  if (mediaType.includes("bmp")) return "bmp";
  if (mediaType.includes("tiff")) return "tiff";
  return "png";
}

/**
 * OCR an image buffer with the system `tesseract`; empty string when absent.
 * Real receipts/screenshots need help: we pre-process (grayscale + normalise +
 * upscale small images + sharpen via sharp when available) and sweep several
 * Tesseract page-segmentation modes, keeping whichever yields the most text.
 * Language auto-includes Bangla (`eng+ben`) when that pack is installed.
 */
type OcrVariant = { buffer: Buffer; ext: string };

let _ocrLangs: Promise<string> | null = null;

function detectOcrLangs(): Promise<string> {
  if (_ocrLangs) return _ocrLangs;
  _ocrLangs = (async () => {
    const explicit = (process.env.TESSERACT_LANG || "").trim();
    if (explicit) return explicit;
    const bin = process.env.TESSERACT_BIN || "tesseract";
    try {
      const listed = await new Promise<string>((resolve) => {
        execFile(bin, ["--list-langs"], { timeout: 8000 }, (_err, stdout) => resolve(stdout ? String(stdout) : ""));
      });
      const langs = new Set(listed.split(/\s+/).map((s) => s.trim()).filter(Boolean));
      if (langs.has("ben")) return "eng+ben";
      return "eng";
    } catch {
      return "eng";
    }
  })();
  return _ocrLangs;
}

function alnumCount(text: string): number {
  return (String(text).match(/[A-Za-z0-9\u0980-\u09FF]/g) || []).length;
}

/** Grayscale + contrast-normalise + upscale + sharpen for better OCR. */
async function preprocessForOcr(buf: Buffer): Promise<OcrVariant | null> {
  try {
    const mod: any = await import("sharp");
    const sharp = mod.default ?? mod;
    const meta = await sharp(buf).metadata();
    const w = Number(meta.width) || 0;
    let img = sharp(buf).rotate().grayscale().normalize();
    if (w && w < 1600) img = img.resize({ width: Math.min(w * 2, 2400), withoutEnlargement: false });
    img = img.sharpen();
    const out: Buffer = await img.png().toBuffer();
    return { buffer: out, ext: "png" };
  } catch {
    return null;
  }
}

async function tesseractOnce(buffer: Buffer, ext: string, lang: string, psm: number): Promise<string> {
  const bin = process.env.TESSERACT_BIN || "tesseract";
  const tmp = path.join(
    os.tmpdir(),
    `assist-ocr-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
  );
  try {
    await fs.writeFile(tmp, buffer);
    return await new Promise<string>((resolve) => {
      execFile(
        bin,
        [tmp, "stdout", "-l", lang, "--psm", String(psm)],
        { timeout: OCR_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
        (_err, stdout) => resolve(stdout ? String(stdout) : "")
      );
    });
  } catch {
    return "";
  } finally {
    await fs.unlink(tmp).catch(() => undefined);
  }
}

async function runOcr(buffer: Buffer, ext: string): Promise<string> {
  const lang = await detectOcrLangs();
  const variants: OcrVariant[] = [];
  const pre = await preprocessForOcr(buffer);
  if (pre) variants.push(pre);
  variants.push({ buffer, ext });
  let best = "";
  for (const v of variants) {
    for (const psm of [6, 4, 3]) {
      const text = tidy(await tesseractOnce(v.buffer, v.ext, lang, psm));
      if (alnumCount(text) > alnumCount(best)) best = text;
      if (alnumCount(best) >= 40) return best; // good enough, stop early
    }
  }
  return best;
}

function tidy(text: string, max = TEXT_PREVIEW_CHARS): string {
  const cleaned = String(text || "")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return cleaned.slice(0, max);
}

const TEXT_EXT = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "log", "yml", "yaml", "xml",
  "html", "htm", "ts", "js", "jsx", "tsx", "py", "java", "sql", "ini", "cfg", "env", "sh",
]);

function isTextLike(mediaType: string, name: string): boolean {
  if (mediaType.startsWith("text/")) return true;
  if (/(json|xml|xhtml|javascript|ecmascript|csv|yaml|x-sh|x-httpd-php)/.test(mediaType)) return true;
  const ext = (name.split(".").pop() || "").toLowerCase();
  return TEXT_EXT.has(ext);
}

function kb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function analyzeAttachmentParts(files: FileUIPart[]): Promise<AttachmentInsight[]> {
  const insights: AttachmentInsight[] = [];
  let ocrCount = 0;

  for (const file of files.slice(0, 5)) {
    const name = file.filename || "attachment";
    const parsed = parseDataUrl(file.url || "");
    const mediaType = (file.mediaType || parsed?.mediaType || "application/octet-stream").toLowerCase();
    if (!parsed) {
      insights.push({ name, mediaType, bytes: 0, kind: "other" });
      continue;
    }
    const bytes = parsed.buffer.length;

    if (mediaType.startsWith("image/")) {
      const dims = imageDimensions(parsed.buffer);
      let text = "";
      if (ocrCount < OCR_MAX_FILES) {
        ocrCount += 1;
        text = tidy(await runOcr(parsed.buffer, extFor(mediaType, dims.format)));
      }
      insights.push({
        name, mediaType, bytes, kind: "image",
        width: dims.width, height: dims.height, format: dims.format,
        text: text || undefined,
      });
    } else if (isTextLike(mediaType, name)) {
      const content = parsed.buffer.toString("utf8");
      const lines = content.split(/\r?\n/).length;
      const words = (content.match(/\S+/g) || []).length;
      insights.push({ name, mediaType, bytes, kind: "text", lines, words, text: tidy(content) });
    } else {
      insights.push({ name, mediaType, bytes, kind: "other" });
    }
  }
  return insights;
}

/** Structured, factual block to fold into the model prompt (any model reads it). */
export function attachmentInsightsToText(insights: AttachmentInsight[]): string {
  if (!insights.length) return "";
  const lines = ["[Attachment analysis — factual content extracted from the user's uploaded file(s)]"];
  for (const it of insights) {
    if (it.kind === "image") {
      const dims = it.width && it.height ? `${it.width}x${it.height}px` : "size unknown";
      lines.push(`- Image "${it.name}" (${it.mediaType}, ${dims}, ${kb(it.bytes)}).`);
      lines.push(it.text ? `  Visible text in the image (OCR): "${it.text}"` : "  No readable text detected in the image (likely a photo, scan or graphic rather than a text screenshot).");
    } else if (it.kind === "text") {
      lines.push(`- File "${it.name}" (${it.mediaType}, ${it.lines} lines, ${it.words} words).`);
      lines.push(`  Content: "${it.text}"`);
    } else {
      lines.push(`- File "${it.name}" (${it.mediaType}, ${kb(it.bytes)}) — not a text or image file.`);
    }
  }
  lines.push(
    "[You HAVE already read the user's attached file(s): the extracted content above IS the file and was produced for you on the server. Answer directly using it — quote the key fields (names, amounts, dates, numbers, totals). NEVER say you cannot see, open, or read images or files, never say you lack image-reading capability, and never list what you can do instead. If an image says 'No readable text detected', tell the user the image appears to contain no machine-readable text (likely a photo or graphic), state its type/size, and ask what they need — do not disclaim any inability.]"
  );
  return lines.join("\n");
}

/** Deterministic answer about the attachment(s) — used in demo mode / as fallback. */
export function buildAttachmentAnswer(insights: AttachmentInsight[], question: string): string {
  const bangla = /[\u0980-\u09FF]/.test(question || "");
  if (!insights.length) {
    return bangla ? "সংযুক্ত ফাইলটি পড়া যায়নি।" : "The attachment could not be read.";
  }

  const out: string[] = [bangla ? "সংযুক্ত ফাইলের বিশ্লেষণ:" : "Analysis of the attached file(s):"];
  for (const it of insights) {
    out.push("");
    if (it.kind === "image") {
      const dims = it.width && it.height ? `${it.width}×${it.height}px` : (bangla ? "সাইজ অজানা" : "unknown size");
      out.push(bangla
        ? `চিত্র — ${it.name} (${it.mediaType}, ${dims}, ${kb(it.bytes)})`
        : `Image — ${it.name} (${it.mediaType}, ${dims}, ${kb(it.bytes)})`);
      if (it.text) {
        out.push(bangla ? "ছবিতে যে লেখা শনাক্ত হয়েছে:" : "Text detected in the image:");
        for (const ln of it.text.split("\n").filter(Boolean).slice(0, 14)) out.push(`• ${ln.slice(0, 200)}`);
      } else {
        out.push(bangla
          ? "ছবিতে পাঠযোগ্য লেখা পাওয়া যায়নি (সম্ভবত গ্রাফিক/ফটো)।"
          : "No readable text was found in the image (it may be a photo or graphic).");
      }
    } else if (it.kind === "text") {
      out.push(bangla
        ? `ফাইল — ${it.name} (${it.lines} লাইন, ${it.words} শব্দ)`
        : `File — ${it.name} (${it.lines} lines, ${it.words} words)`);
      out.push(bangla ? "প্রথম অংশ:" : "Preview:");
      for (const ln of it.text!.split("\n").slice(0, 14)) out.push(`• ${ln.slice(0, 200)}`);
    } else {
      out.push(bangla
        ? `ফাইল — ${it.name} (${it.mediaType}, ${kb(it.bytes)})`
        : `File — ${it.name} (${it.mediaType}, ${kb(it.bytes)})`);
      out.push(bangla
        ? "এই ধরনের ফাইল স্বয়ংক্রিয়ভাবে পড়া যায় না।"
        : "This file type can't be read automatically.");
    }
  }
  out.push("");
  out.push(bangla
    ? "(ডেমো মোড: সংযুক্ত ফাইলটি সার্ভারে বিশ্লেষণ করে — OCR/মাপ/টেক্সট এক্সট্র্যাকশন — এই উত্তর তৈরি হয়েছে।)"
    : "(Demo mode: this answer was built by analysing the attachment on the server — OCR, dimensions, text extraction.)");
  return out.join("\n");
}

/** Append a text part to the last user message (keeps file parts intact). */
export function appendTextToLastUser(messages: UIMessage[], text: string): UIMessage[] {
  if (!text) return messages;
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (out[i].role === "user") {
      const part = { type: "text", text } as UIMessage["parts"][number];
      out[i] = { ...out[i], parts: [...(out[i].parts ?? []), part] };
      break;
    }
  }
  return out;
}
