/**
 * Read-only data access for the customer AI Assistant.
 *
 * Every function takes the caller's own `sid` and calls the SAME whitelisted
 * methods the dashboard pages already use — `list_mine` for payments and
 * proposals, `list_conversations`/`get_conversation` for help-desk tickets.
 * Frappe scopes each method to the session user, so the assistant can only ever
 * read the caller's own records; nothing here accepts a customer identity from
 * the browser.
 *
 * Rows are trimmed to compact, model-friendly objects (no account names, no
 * HTML, no child tables) so a tool result stays small and leaks nothing.
 */
import "server-only";

import { callFrappe } from "@/lib/api/frappe";

export interface AssistantTicket {
  ticket: string;
  subject: string;
  status: string;
  statusLabel: string;
  priority: string;
  lastMessage: string;
  lastMessageAt: string;
}

export interface AssistantTicketMessage {
  author: string;
  at: string;
  text: string;
}

export interface AssistantPayment {
  id: string;
  date: string;
  amount: number;
  currency: string;
  status: string;
  docstatus: number;
  mode: string;
}

export interface AssistantProposal {
  id: string;
  date: string;
  amount: number;
  currency: string;
  status: string;
  docstatus: number;
}

type Row = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clip(value: string, max: number): string {
  const text = value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function formatMoney(amount: number, currency: string): string {
  const unit = currency || "BDT";
  try {
    return `${new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount)} ${unit}`;
  } catch {
    return `${amount.toFixed(2)} ${unit}`;
  }
}

export type AssistantDataResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: "not_signed_in" | "upstream" | "not_linked"; message: string };

function failureMessage(message: string): string {
  return message || "The ERP did not answer this request.";
}

export async function fetchMyTickets(sid: string, limit = 12): Promise<AssistantDataResult<AssistantTicket[]>> {
  // The ERP reads GET query params here (`require_method("GET")`), exactly like
  // the help-desk page's own proxy — a POST is rejected with "Method not allowed".
  const pageSize = Math.min(Math.max(limit, 1), 25);
  const result = await callFrappe<{ conversations?: Row[] }>(
    `shikkha_os.api.v1.help_desk_messages.list_conversations?page=1&page_size=${pageSize}`,
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const conversations = Array.isArray(result.data?.conversations) ? result.data.conversations : [];
  const tickets = conversations.slice(0, limit).map((row): AssistantTicket => {
    return {
      ticket: str(row.ticketId) || str(row.name),
      subject: clip(str(row.subject), 120),
      status: str(row.status),
      statusLabel: str(row.statusLabel) || str(row.currentStatus) || str(row.status),
      priority: str(row.priority),
      lastMessage: clip(str(row.lastMessage), 180),
      lastMessageAt: str(row.lastMessageAt) || str(row.submittedAt),
    };
  });

  return { ok: true, data: tickets };
}

export async function fetchTicketThread(
  sid: string,
  ticketId: string
): Promise<AssistantDataResult<{ ticket: AssistantTicket | null; messages: AssistantTicketMessage[] }>> {
  const name = ticketId.trim().slice(0, 120);
  if (!name) return { ok: false, reason: "upstream", message: "A ticket id is required." };

  const result = await callFrappe<{ conversation?: Row; messages?: Row[] }>(
    `shikkha_os.api.v1.help_desk_messages.get_conversation?name=${encodeURIComponent(name)}&limit=20`,
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_linked", message: "No ticket with that id." };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const payload = (result.data ?? {}) as Row;
  // The ERP answers `{ticket, messages, ...}`; tolerate `{conversation, ...}` too.
  const conversation = (payload.ticket ?? payload.conversation ?? payload) as Row;
  const rows = Array.isArray(payload.messages) ? payload.messages : [];

  const ticket: AssistantTicket | null =
    str(conversation.ticketId) || str(conversation.id) || str(conversation.name)
      ? {
          ticket: str(conversation.ticketId) || str(conversation.id) || str(conversation.name),
          subject: clip(str(conversation.subject), 120),
          status: str(conversation.status),
          statusLabel:
            str(conversation.statusLabel) || str(conversation.currentStatus) || str(conversation.status),
          priority: str(conversation.priority),
          lastMessage: "",
          lastMessageAt: "",
        }
      : null;

  const messages = rows.slice(-20).map((row): AssistantTicketMessage => {
    return {
      author:
        str(row.author) === "support" ? "support" : str(row.authorRole) === "support" ? "support" : "customer",
      at: str(row.createdAt) || str(row.at),
      text: clip(str(row.body) || str(row.text), 400),
    };
  });

  return { ok: true, data: { ticket, messages } };
}

export async function fetchMyPayments(sid: string, limit = 20): Promise<AssistantDataResult<AssistantPayment[]>> {
  // `list_mine` is GET-only on the ERP (require_method("GET")).
  const result = await callFrappe<{ linked?: boolean; payments?: Row[] }>(
    "shikkha_os.api.v1.payment_entry.list_mine",
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  if (result.data?.linked === false) {
    return { ok: false, reason: "not_linked", message: "No Customer is linked to this account yet." };
  }

  const rows = Array.isArray(result.data?.payments) ? result.data.payments : [];
  const payments = rows
    .filter((row) => Number(row.docstatus) !== 2)
    .slice(0, limit)
    .map((row): AssistantPayment => {
      return {
        id: str(row.name),
        date: str(row.posting_date),
        amount: num(row.paid_amount) || num(row.received_amount),
        currency: str(row.currency) || str(row.paid_from_account_currency) || "BDT",
        status: str(row.status),
        docstatus: num(row.docstatus),
        mode: str(row.mode_of_payment),
      };
    });

  return { ok: true, data: payments };
}

export interface AssistantOverview {
  name: string;
  roles: string[];
  stats: { label: string; value: string }[];
  lastActivity: string;
}

/**
 * The signed-in customer's own overview — the same `dashboard.overview` payload
 * the `/clientDashboard` and `/clientDashboard/service-build` pages render.
 * Personal figures only (the ERP scopes site-wide stats to desk users).
 */
export async function fetchMyOverview(sid: string): Promise<AssistantDataResult<AssistantOverview>> {
  const result = await callFrappe<{ user?: Row; stats?: Row[]; activity?: Row[] }>(
    "shikkha_os.api.v1.dashboard.overview",
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const user = (result.data?.user ?? {}) as Row;
  const stats = (Array.isArray(result.data?.stats) ? result.data.stats : [])
    .filter((row) => str(row.scope) !== "site")
    .slice(0, 6)
    .map((row) => ({ label: clip(str(row.label), 40), value: clip(str(row.value), 40) }))
    .filter((row) => row.label);

  const roles = Array.isArray(user.roles) ? user.roles.map((role) => str(role)).filter(Boolean) : [];
  const activity = Array.isArray(result.data?.activity) ? result.data.activity : [];
  const lastLogin = activity.find((row) => str(row.event) === "login_success");

  return {
    ok: true,
    data: {
      name: clip(str(user.full_name) || str(user.name) || "Customer", 80),
      roles,
      stats,
      lastActivity: str(lastLogin?.creation),
    },
  };
}

export async function fetchMyProposals(sid: string, limit = 20): Promise<AssistantDataResult<AssistantProposal[]>> {
  // `list_mine` is GET-only on the ERP (require_method("GET")).
  const result = await callFrappe<{ linked?: boolean; orders?: Row[] }>(
    "shikkha_os.api.v1.sales_order.list_mine",
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  if (result.data?.linked === false) {
    return { ok: false, reason: "not_linked", message: "No Customer is linked to this account yet." };
  }

  const rows = Array.isArray(result.data?.orders) ? result.data.orders : [];
  const proposals = rows
    .filter((row) => Number(row.docstatus) !== 2)
    .slice(0, limit)
    .map((row): AssistantProposal => {
      return {
        id: str(row.name),
        date: str(row.transaction_date),
        amount: num(row.grand_total) || num(row.amount),
        currency: str(row.currency) || "BDT",
        status: str(row.display_status) || str(row.status),
        docstatus: num(row.docstatus),
      };
    });

  return { ok: true, data: proposals };
}
