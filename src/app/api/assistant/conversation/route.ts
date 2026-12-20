import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy that records an AI-assistant conversation (typed chat,
 * voice note or live voice) into the dedicated `AI Conversation Log` doctype
 * — never an HD Ticket, so nothing shows up on /helpdesk/tickets:
 *
 *   POST -> shikkha_os.api.v1.assistant_chat.record_conversation
 *
 * The first call inserts the log; later calls pass `conversation` (the doc
 * name returned earlier) so the ERP appends only the new turns — one log per
 * chat. Ownership/person comes from the sid cookie — the browser never sends
 * a user identifier, and the ERP validates every turn before writing.
 */

const RECORD_METHOD = "shikkha_os.api.v1.assistant_chat.record_conversation";
const MAX_TURNS = 200;
const MAX_TURN_CHARS = 4000;

type CleanTurn = { role: "user" | "assistant"; text: string };

export async function POST(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  let body: Record<string, unknown> = {};
  try {
    const parsed = await request.json();
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }

  const rawTurns = Array.isArray(body.turns) ? body.turns.slice(0, MAX_TURNS) : [];
  const turns: CleanTurn[] = [];
  for (const raw of rawTurns) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    if (record.role !== "user" && record.role !== "assistant") continue;
    const text = typeof record.text === "string" ? record.text.trim().slice(0, MAX_TURN_CHARS) : "";
    if (!text) continue;
    turns.push({ role: record.role, text });
  }
  if (!turns.some((turn) => turn.role === "user")) {
    return jsonFail("Nothing to record.", "empty_conversation", 400);
  }

  const result = await callFrappe<unknown>(RECORD_METHOD, {
    sid,
    httpMethod: "POST",
    body: {
      turns,
      // Append target from an earlier call — the ERP re-checks that the log
      // belongs to the session user and inserts a fresh log otherwise.
      conversation: typeof body.conversation === "string" ? body.conversation.slice(0, 64) : "",
      language: typeof body.language === "string" ? body.language : "bn",
      source: typeof body.source === "string" ? body.source : "chat",
      started_at: typeof body.startedAt === "string" ? body.startedAt : "",
      ended_at: typeof body.endedAt === "string" ? body.endedAt : "",
    },
  });

  if (!result.ok) {
    if (result.status === 401) return clearSessionCookie(fromFrappeFailure(result));
    return fromFrappeFailure(result);
  }

  return jsonOk(result.data);
}
