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
  toUIMessageStream,
  type UIMessage,
} from "ai";

import { callFrappe } from "@/lib/api/frappe";
import {
  assistantConfig,
  assistantInstructions,
  assistantMockMode,
  assistantModel,
  mockAssistantAnswer,
} from "@/lib/assistant/service";
import { createAssistantTools } from "@/lib/assistant/tools";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_MESSAGES = 24;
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

  const body = (await request.json().catch(() => null)) as ChatBody | null;
  const messages = trimMessages(body?.messages);
  if (!messages || !messages.length) {
    return Response.json({ error: "invalid_payload", message: "No messages." }, { status: 400 });
  }

  // Demo/CI mode: no provider key needed; streams an answer built from the
  // caller's own records through the same data layer the tools use.
  if (assistantMockMode()) {
    const answer = await mockAssistantAnswer(sid, lastUserText(messages));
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

  const model = assistantModel();
  if (!model) {
    return Response.json(
      { error: "not_configured", message: "The AI assistant has no model configured." },
      { status: 503 }
    );
  }

  const result = streamText({
    model,
    instructions: assistantInstructions(),
    messages: await convertToModelMessages(messages),
    tools: createAssistantTools(sid),
    stopWhen: isStepCount(6),
    maxOutputTokens: 900,
    onError: ({ error }) => {
      // Server-side trail only; the UI shows its own calm error state.
      console.error("[assistant] stream failed:", error instanceof Error ? error.message : error);
    },
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      onError: () => "The assistant could not answer right now.",
    }),
  });
}

export async function GET() {
  // Handy probe: confirms the route is deployed and whether it can answer.
  return Response.json(assistantConfig());
}
