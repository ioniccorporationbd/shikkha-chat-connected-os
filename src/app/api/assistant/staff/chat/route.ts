/**
 * POST /api/assistant/staff/chat — the STAFF AI Assistant's streaming endpoint
 * (`/userDashboard/assistant`).
 *
 * Same contract as the customer endpoint (`/api/assistant/chat`):
 *   1. The HttpOnly session cookie is the only identity; no live ERP session →
 *      401. The browser never sends a user id.
 *   2. The session is checked against the ERP once before any model call.
 *   3. The answer streams in the AI SDK UI message protocol (`useChat`).
 *   4. Data grounding happens through read-only tools
 *      (`createStaffAssistantTools`) that re-use the same methods as the User
 *      dashboard pages, scoped to this very `sid`.
 *   5. A model failure before any text → the deterministic records answer
 *      (`buildStaffRecordsAnswer`) with a short reason note, so the employee
 *      always gets an answer.
 *
 * `AI_MOCK=1` (local/CI) streams the same deterministic answer.
 */
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  type UIMessage,
} from "ai";

import { callFrappe } from "@/lib/api/frappe";
import {
  assistantConfig,
  assistantMockMode,
  assistantModelChain,
  assistantVisionModel,
  assistantVisionRequestOptions,
  providerErrorReason,
} from "@/lib/assistant/service";
import {
  buildStaffRecordsAnswer,
  mockStaffAssistantAnswer,
  staffAssistantInstructions,
} from "@/lib/assistant/staff-service";
import { createStaffAssistantTools } from "@/lib/assistant/staff-tools";
import { attachmentPartsOf, collapseAttachmentsForModel, stripAudioParts } from "@/lib/assistant/attachments";
import {
  ATTACHMENT_DIRECTIVE,
  analyzeAttachmentParts,
  appendTextToLastUser,
  attachmentInsightsToText,
  buildAttachmentAnswer,
} from "@/lib/assistant/analyze";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 24 was too small for the one-question-at-a-time ticket interview: a full
// interview is ~15 answers + 15 questions, so older turns were trimmed and
// already-answered questions got asked again.
const MAX_MESSAGES = 60;
const MAX_TEXT_CHARS = 4000;

type ChatBody = { messages?: unknown };

function lastUserText(messages: UIMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const text = (message.parts ?? [])
      .map((part) => (part.type === "text" ? part.text : ""))
      .join(" ")
      .trim();
    if (text) return text;
  }
  return "";
}

function trimMessages(raw: unknown): UIMessage[] | null {
  if (!Array.isArray(raw)) return null;

  const messages = raw.filter((entry): entry is UIMessage => {
    if (!entry || typeof entry !== "object") return false;
    const role = (entry as { role?: unknown }).role;
    return role === "user" || role === "assistant";
  });

  const capped = messages.slice(-MAX_MESSAGES);
  let total = 0;
  for (const message of capped) {
    for (const part of message.parts ?? []) {
      if (part.type === "text") total += part.text.length;
    }
  }
  if (total > MAX_TEXT_CHARS * MAX_MESSAGES) return null;

  return capped;
}

export async function POST(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) {
    return Response.json({ error: "not_signed_in", message: "Please sign in." }, { status: 401 });
  }

  const session = await callFrappe<{ user?: unknown }>("shikkha_os.api.v1.dashboard.overview", {
    sid,
    timeoutMs: 10_000,
  });
  if (!session.ok) {
    return Response.json(
      { error: session.code, message: session.message },
      { status: session.status === 401 ? 401 : 502 }
    );
  }

  // Staff-only: this assistant exposes desk-wide data (CRM leads, tasks, notes,
  // invoices …). A Website User (portal customer) must never reach it — otherwise
  // one customer could read another's / the sales desk's data. Gate on the live
  // ERP user profile, not on anything the browser sends.
  const viewer = (session.data as { user?: { user_type?: unknown; is_admin?: unknown } } | undefined)
    ?.user;
  const isSystemUser = viewer?.user_type === "System User" || viewer?.is_admin === true;
  if (!isSystemUser) {
    return Response.json(
      { error: "forbidden", message: "This assistant is available to staff (System Users) only." },
      { status: 403 }
    );
  }

  const body = (await request.json().catch(() => null)) as ChatBody | null;
  const rawMessages = trimMessages(body?.messages);
  if (!rawMessages || !rawMessages.length) {
    return Response.json({ error: "invalid_payload", message: "No messages." }, { status: 400 });
  }

  // Voice notes arrive as display-only `audio/*` file parts (the spoken
  // transcript already travels as `text`). Drop them BEFORE any attachment
  // analysis so a clip never hijacks the turn into `buildAttachmentAnswer`.
  const messages = stripAudioParts(rawMessages);

  // Strip raw file parts (data URLs) before either the model or the mock sees
  // them; a compact text note naming the attachments is folded in instead.
  const collapsed = collapseAttachmentsForModel(messages);

  // Analyse any attached photos/files on the server (image OCR via tesseract +
  // dimensions, or text-file reading) so the assistant can actually answer
  // about the attachment content — in demo mode AND for any text-only model.
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const attachedFiles = lastUser ? attachmentPartsOf(lastUser) : [];
  // A vision-capable provider (Gemini / gpt-4o) reads the image directly and
  // answers like ChatGPT. A text-only provider (DeepSeek) cannot see pixels, so
  // we OCR the image locally and fold the extracted text into the prompt instead.
  const vision = !assistantMockMode() && attachedFiles.length ? assistantVisionModel() : null;
  let insights = attachedFiles.length && !vision ? await analyzeAttachmentParts(attachedFiles) : [];

  // Demo/CI mode: no provider key needed; streams an answer built from the
  // caller's own records (or the attachment analysis) through the same data layer.
  if (assistantMockMode()) {
    const answer = attachedFiles.length
      ? buildAttachmentAnswer(insights, lastUserText(collapsed.messages))
      : await mockStaffAssistantAnswer(sid, lastUserText(collapsed.messages));
    const stream = createUIMessageStream({
      execute: async ({ writer }) => {
        const id = `mock-${Date.now()}`;
        writer.write({ type: "text-start", id });
        const chunks = answer.match(/[\s\S]{1,60}/g) ?? [answer];
        for (const delta of chunks) {
          writer.write({ type: "text-delta", id, delta });
          await new Promise((resolve) => setTimeout(resolve, 8));
        }
        writer.write({ type: "text-end", id });
      },
    });
    return createUIMessageStreamResponse({ stream });
  }

  const chain = vision ? [{ id: vision.id, model: vision.model }] : assistantModelChain();
  if (!chain.length) {
    return Response.json(
      { error: "not_configured", message: "The AI assistant has no model configured." },
      { status: 503 }
    );
  }

  const question = lastUserText(collapsed.messages);
  // Vision path: hand the ORIGINAL messages (with image/file parts) to the
  // multimodal model. Text path: fold the OCR/file analysis into the prompt.
  const analysisText = insights.length ? attachmentInsightsToText(insights) : "";
  const modelMessages = analysisText ? appendTextToLastUser(collapsed.messages, analysisText) : collapsed.messages;
  const history = await convertToModelMessages(vision ? messages : modelMessages);

  // Stream manually so a provider failure can never leave an empty bubble:
  // if the model errors before writing any text, the deterministic records
  // answer is streamed instead, with a short note explaining why.
  const stream = createUIMessageStream({
    onError: (error) => {
      console.error("[assistant:staff] stream failed:", error instanceof Error ? error.message : error);
      return "The assistant could not reach the AI model.";
    },
    execute: async ({ writer }) => {
      const blockId = `answer-${Date.now()}`;
      let started = false;
      let wroteText = false;

      const textStart = () => {
        if (started) return;
        writer.write({ type: "text-start", id: blockId });
        started = true;
      };

      let lastError: unknown = null;

      // Reasoning-model + vision: a text-turn's small cap (1000) is swallowed by
      // reasoning tokens and returns an empty answer. When this turn carries an
      // image, use a generous cap (+ low effort) so the visible answer fits.
      const visionOpts = vision ? assistantVisionRequestOptions() : null;

      try {
        for (const candidate of chain) {
          try {
            const result = streamText({
              model: candidate.model,
              instructions:
                staffAssistantInstructions() + (insights.length ? "\n\n" + ATTACHMENT_DIRECTIVE : ""),
              messages: history,
              tools: createStaffAssistantTools(sid),
              stopWhen: isStepCount(6),
              maxOutputTokens: visionOpts?.maxOutputTokens ?? 1000,
              ...(visionOpts?.providerOptions ? { providerOptions: visionOpts.providerOptions } : {}),
            });

            for await (const part of result.fullStream) {
              if (part.type === "error") throw part.error;
              if (part.type !== "text-delta" || !part.text) continue;
              textStart();
              writer.write({ type: "text-delta", id: blockId, delta: part.text });
              wroteText = true;
            }

            lastError = null;
            break;
          } catch (error) {
            lastError = error;
            if (wroteText) throw error;
            console.error(
              `[assistant:staff] model "${candidate.id}" failed:`,
              error instanceof Error ? error.message : error
            );
          }
        }

        if (lastError) throw lastError;
        if (started) writer.write({ type: "text-end", id: blockId });
      } catch (error) {
        console.error(
          "[assistant:staff] model stream failed, falling back to records:",
          error instanceof Error ? error.message : error
        );

        if (wroteText) {
          writer.write({ type: "text-end", id: blockId });
          const noteId = `${blockId}-note`;
          writer.write({ type: "text-start", id: noteId });
          writer.write({
            type: "text-delta",
            id: noteId,
            delta: /[\u0980-\u09FF]/.test(question)
              ? "\n\n(উত্তরটি সম্পূর্ণ হয়নি — AI মডেলের সংযোগ বিচ্ছিন্ন হয়েছে। আবার চেষ্টা করুন।)"
              : "\n\n(This answer was cut short — the AI model connection dropped. Please try again.)",
          });
          writer.write({ type: "text-end", id: noteId });
          return;
        }

        const reason = providerErrorReason(error);
        const note = /[\u0980-\u09FF]/.test(question)
          ? `নোট: AI মডেলের সাথে সংযোগ করা যায়নি${reason ? ` (${reason})` : ""}, তাই আপনার নিজের রেকর্ড থেকে সরাসরি উত্তর দেওয়া হলো।`
          : `Note: the AI model could not be reached${reason ? ` (${reason})` : ""}, so this answer came directly from your own records.`;
        if (attachedFiles.length && !insights.length) {
          insights = await analyzeAttachmentParts(attachedFiles).catch(() => []);
        }
        const answer = attachedFiles.length
          ? buildAttachmentAnswer(insights, question)
          : await buildStaffRecordsAnswer(sid, question, { note }).catch(() => "");
        const fallback = answer || note;

        textStart();
        for (const delta of fallback.match(/[\s\S]{1,60}/g) ?? [fallback]) {
          writer.write({ type: "text-delta", id: blockId, delta });
        }
        writer.write({ type: "text-end", id: blockId });
      }
    },
  });

  return createUIMessageStreamResponse({ stream });
}

export async function GET() {
  // Probe: confirms the route is deployed and whether it can answer.
  return Response.json({ ...assistantConfig(), scope: "staff" });
}
