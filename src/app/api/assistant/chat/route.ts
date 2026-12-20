/**
 * POST /api/assistant/chat — the customer AI Assistant's streaming endpoint.
 *
 * Flow:
 *   1. The HttpOnly session cookie is the only identity. Without a live ERP
 *      session the request is refused (401) — the browser never sends a
 *      customer id, and there is nothing to spoof.
 *   2. The session is checked against the ERP once before any model call.
 *   3. The answer is streamed in the AI SDK UI message protocol, so the panel
 *      just uses `useChat` from @ai-sdk/react.
 *   4. Data grounding happens through read-only tools (`createAssistantTools`)
 *      that re-use the same whitelisted methods as the dashboard pages, scoped
 *      to this very `sid`.
 *
 * `AI_MOCK=1` (local/CI) streams a deterministic answer built from the same
 * records, so the full path is testable without a provider key.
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
  assistantInstructions,
  assistantMockMode,
  assistantModelChain,
  assistantVisionModel,
  assistantVisionRequestOptions,
  buildRecordsAnswer,
  buildTicketMockAnswer,
  mockAssistantAnswer,
  providerErrorReason,
  type AssistantMockTurn,
} from "@/lib/assistant/service";
import { createAssistantTools } from "@/lib/assistant/tools";
import { attachmentPartsOf, collapseAttachmentsForModel, stripAudioParts, userFileBlobs } from "@/lib/assistant/attachments";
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

function transcriptOf(messages: UIMessage[]): AssistantMockTurn[] {
  return messages.map((message) => ({
    role: message.role,
    text: (message.parts ?? [])
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("\n")
      .trim(),
    files:
      message.role === "user"
        ? attachmentPartsOf(message).map((part) => part.filename || "attachment")
        : undefined,
  }));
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
  // Real file bytes (screenshots the customer attached in the chat) — uploaded
  // and attached to the ticket when the assistant creates one.
  const ticketFiles = userFileBlobs(messages);

  // Analyse any attached photos/files on the server (image OCR + dimensions, or
  // text-file reading) so the assistant can answer about the attachment itself.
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
    // Ticket creation gets a deterministic flow (gate -> questions -> create)
    // so the AI_MOCK run exercises the real write path end-to-end. It runs even
    // when the customer attached the screenshot, because the file IS the answer
    // to the 'স্ক্রিনশট / সংযুক্তি' question and becomes a real ticket attachment.
    const ticketAnswer = await buildTicketMockAnswer(sid, transcriptOf(messages), {
      note: collapsed.note,
      files: ticketFiles,
    });
    const answer =
      ticketAnswer ??
      (attachedFiles.length
        ? buildAttachmentAnswer(insights, lastUserText(collapsed.messages))
        : await mockAssistantAnswer(sid, lastUserText(collapsed.messages)));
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

  // Stream manually (instead of proxying `toUIMessageStream`) so a provider
  // failure can never leave the customer with an empty bubble: if the model
  // errors before writing any text (bad key, wrong base URL, quota, outage),
  // the same deterministic records answer used by AI_MOCK=1 is streamed
  // instead, with a short note explaining why.
  const stream = createUIMessageStream({
    onError: (error) => {
      console.error("[assistant] stream failed:", error instanceof Error ? error.message : error);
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

      // Reasoning-model + vision: a text-turn's small cap (900) is swallowed by
      // reasoning tokens and returns an empty answer. When this turn carries an
      // image, use a generous cap (+ low effort) so the visible answer fits.
      const visionOpts = vision ? assistantVisionRequestOptions() : null;

      try {
        // Try the configured model first, then a known-good default: a typo'd
        // or unavailable model id must not cost the customer their answer.
        for (const candidate of chain) {
          try {
            const result = streamText({
              model: candidate.model,
              instructions: assistantInstructions() + (insights.length ? "\n\n" + ATTACHMENT_DIRECTIVE : ""),
              messages: history,
              tools: createAssistantTools(sid, { files: ticketFiles, turns: transcriptOf(collapsed.messages) }),
              stopWhen: isStepCount(6),
              maxOutputTokens: visionOpts?.maxOutputTokens ?? 900,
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
              `[assistant] model "${candidate.id}" failed:`,
              error instanceof Error ? error.message : error
            );
          }
        }

        if (lastError) throw lastError;
        if (started) writer.write({ type: "text-end", id: blockId });
      } catch (error) {
        console.error(
          "[assistant] model stream failed, falling back to records:",
          error instanceof Error ? error.message : error
        );

        if (wroteText) {
          // A partial answer already reached the customer; close it cleanly and
          // append one short note in its own block rather than discarding it.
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
          : await buildRecordsAnswer(sid, question, { note }).catch(() => "");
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
  // Handy probe: confirms the route is deployed and whether it can answer.
  return Response.json(assistantConfig());
}
