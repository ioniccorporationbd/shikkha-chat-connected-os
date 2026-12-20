/**
 * Data access for the customer AI Assistant — read-only EXCEPT `createMyTicket`,
 * which creates a real Help Desk ticket for the caller's own Website User account
 * through the same `help_desk.create_ticket` the portal form uses.
 *
 * Every function takes the caller's own `sid` and calls the SAME whitelisted
 * methods the dashboard pages already use — `list_mine` for payments and
 * proposals, and `help_desk.list_tickets`/`get_ticket` for help-desk tickets —
 * the SAME rows the Help Desk board (/clientDashboard/help-desk) and
 * /helpdesk/tickets show, scoped server-side to the signed-in customer.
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
  type: string;
  agent: string;
  created: string;
  updated: string;
  lastMessage: string;
  lastMessageAt: string;
  lastSender: string;
  lastRole: "support" | "customer" | "";
  unread: number;
  messageCount: number;
  open: boolean;
}

export type TicketStatusFilter = "all" | "open" | "closed" | "solved";

/** Chronological order for a ticket list. 'recent' = ERP order (modified desc). */
export type TicketOrder = "recent" | "oldest" | "newest";

/** A page of tickets: the requested rows PLUS the true total on the account. */
export interface AssistantTicketsPage {
  tickets: AssistantTicket[];
  total: number;
  returned: number;
  status: TicketStatusFilter;
  order: TicketOrder;
  page: number;
  /** More rows exist after this page (fetch page+1 — or order:'oldest' to jump to the end). */
  hasMore: boolean;
  /** Rows the fetcher actually pulled from the ERP (all pages read). */
  scanned: number;
  pagesRead: number;
}

/** One ticket's full detail (the HD Ticket view behind /helpdesk/tickets). */
export interface AssistantTicketDetail {
  ticket: string;
  subject: string;
  type: string;
  priority: string;
  status: string;
  statusLabel: string;
  description: string;
  department: string;
  agent: string;
  contactName: string;
  contactEmail: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string;
  messageCount: number;
  messages: AssistantTicketMessage[];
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
  deliveryDate: string;
  amount: number;
  currency: string;
  status: string;
  docstatus: number;
  percentBilled: number;
  percentDelivered: number;
}

/** One row of the customer's Service Build (Sales Invoice) history. */
export interface AssistantServiceInvoice {
  id: string;
  date: string;
  dueDate: string;
  status: string;
  docstatus: number;
  amount: number;
  currency: string;
  outstanding: number;
  project: string;
  reference: string;
  isReturn: boolean;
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
  | { ok: false; reason: "not_signed_in" | "upstream" | "not_linked" | "not_found" | "validation" | "not_permitted"; message: string };

function failureMessage(message: string): string {
  return message || "The ERP did not answer this request.";
}

/** Statuses that mean the ticket is finished — same rule as /clientDashboard/help-desk. */
const SOLVED_STATUS_RE = /resolved|closed/i;

/** Rows per `help_desk.list_tickets` page (ERP caps page_size at 500) and the
 *  safety stop for walking pages (~20 000 tickets — a runaway guard, not a cap
 *  on how many tickets the assistant may see: it reads every page). */
const TICKET_PAGE_SIZE = 500;
const TICKET_MAX_PAGES = 40;

/**
 * One ticket row from `help_desk.list_tickets` — the shape the Help Desk board
 * (/clientDashboard/help-desk → /api/help-desk/tickets) renders.
 */
function ticketFromBoardRow(row: Row, messageCount = 0): AssistantTicket {
  const status = str(row.status).toLowerCase();
  const statusLabel = str(row.statusLabel) || status;
  const created = str(row.createdAt);
  const updated = str(row.updatedAt);
  return {
    ticket: str(row.id) || str(row.name),
    subject: clip(str(row.subject), 120),
    status,
    statusLabel,
    priority: str(row.priority),
    type: str(row.category) || str(row.ticketType) || str(row.type),
    agent: str(row.assignedAgent),
    created,
    updated,
    lastMessage: "",
    lastMessageAt: updated || created,
    lastSender: "",
    lastRole: "",
    unread: 0,
    messageCount,
    open: !SOLVED_STATUS_RE.test(`${status} ${statusLabel}`.trim()),
  };
}

/** One message row of a ticket's conversation (detail payload). */
function threadMessage(row: Row, max = 400): AssistantTicketMessage {
  const author = str(row.author).toLowerCase();
  return {
    author: author === "support" ? "support" : author === "system" ? "system" : "customer",
    at: str(row.createdAt) || str(row.at),
    text: clip(str(row.body) || str(row.text), max),
  };
}

export async function fetchMyTickets(
  sid: string,
  limit = 12,
  status: TicketStatusFilter = "all",
  options: { order?: TicketOrder; page?: number } = {}
): Promise<AssistantDataResult<AssistantTicketsPage>> {
  // Read from the SAME endpoint the Help Desk board uses (/clientDashboard/help-desk
  // → /api/help-desk/tickets → help_desk.list_tickets). The desk message index
  // (list_conversations) hides every ticket with no staff reply yet, so it
  // under-counted a customer's tickets (e.g. 37 instead of the real 54 shown on
  // the board and /helpdesk/tickets). list_tickets is row-scoped server-side by
  // the helpdesk app (frappe.get_list) — a customer only ever gets their own
  // tickets — and its `counts` cover the WHOLE scoped set (all/open/in_progress/
  // waiting_for_user/resolved/closed), so "how many tickets do I have" is
  // answered from counts, never from the length of one page.
  //
  // WALK EVERY PAGE: the ERP serves `page_size` rows per page (max 500) and says
  // `has_more`; this fetcher keeps requesting page+1 until the whole account is
  // read, so a customer with more than one page of tickets (e.g. 54) can still be
  // told about the OLDEST ones — the ERP orders by modified desc, so the oldest
  // tickets sit at the very end of the last page, not on page 1.
  const order: TicketOrder = options.order ?? "recent";
  const page = Math.max(1, Math.floor(num(options.page ?? 1)) || 1);
  const pageLimit = Math.max(1, Math.min(Math.floor(num(limit)) || 12, 100));

  type ListData = { tickets?: Row[]; counts?: Row; has_more?: boolean; total?: number };
  const readPage = (p: number) =>
    callFrappe<ListData>(
      `shikkha_os.api.v1.help_desk.list_tickets?page=${p}&page_size=${TICKET_PAGE_SIZE}`,
      { sid }
    );
  const fail = (
    result: { status: number; code?: string; message: string },
    status404 = "upstream"
  ): AssistantDataResult<AssistantTicketsPage> => {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403 || result.code === "not_permitted") {
      return { ok: false, reason: "not_permitted", message: failureMessage(result.message) };
    }
    return { ok: false, reason: status404 === "not_found" ? "not_found" : "upstream", message: failureMessage(result.message) };
  };

  const first = await readPage(1);
  if (!first.ok) return fail(first);

  const byId = new Map<string, Row>();
  const add = (rows: Row[] | undefined) => {
    for (const row of rows ?? []) {
      const id = str(row.id) || str(row.name);
      if (id && !byId.has(id)) byId.set(id, row);
    }
  };
  add(first.data?.tickets);

  const counts = (first.data?.counts ?? {}) as Row;
  let hasMoreServer = Boolean(first.data?.has_more);
  let pagesRead = 1;
  let all = Array.from(byId.values()).map((row) => ticketFromBoardRow(row));
  const matchesStatus = (t: AssistantTicket) =>
    status === "all" ? true : status === "open" ? t.open : !t.open;

  // 'oldest' / 'newest' sort by createdAt, so the WHOLE account must be read.
  // 'recent' keeps ERP order — read further pages only until this page window
  // can be filled (page N needs N*limit rows).
  while (hasMoreServer && pagesRead < TICKET_MAX_PAGES) {
    if (order === "recent" && all.filter(matchesStatus).length >= page * pageLimit) break;
    const next = await readPage(pagesRead + 1);
    if (!next.ok) return fail(next);
    pagesRead += 1;
    const before = byId.size;
    add(next.data?.tickets);
    hasMoreServer = Boolean(next.data?.has_more);
    if (byId.size === before) break; // server page did not advance — stop instead of looping
    all = Array.from(byId.values()).map((row) => ticketFromBoardRow(row));
  }

  if (order !== "recent") {
    const dir = order === "oldest" ? 1 : -1;
    all = [...all].sort((a, b) => {
      const ca = a.created || a.updated;
      const cb = b.created || b.updated;
      const byCreated = ca.localeCompare(cb);
      return dir * (byCreated || a.updated.localeCompare(b.updated));
    });
  }

  // Account-wide counts from the ERP; fall back to the rows when a backend
  // build answers without them.
  const hasCounts = Object.keys(counts).length > 0;
  const openRows = all.filter((t) => t.open);
  const solvedRows = all.filter((t) => !t.open);
  const totalAll = hasCounts ? Math.max(num(counts.all), all.length) : all.length;
  const totalOpen = hasCounts
    ? num(counts.open) + num(counts.in_progress) + num(counts.waiting_for_user)
    : openRows.length;
  const totalSolved = hasCounts ? num(counts.resolved) + num(counts.closed) : solvedRows.length;

  // 'open' = still open (open + in_progress + waiting_for_user); 'solved' and
  // 'closed' = Status Resolved or Closed — the same split the board shows.
  const wanted = status === "open" ? openRows : status === "all" ? all : solvedRows;
  const total = status === "open" ? totalOpen : status === "all" ? totalAll : totalSolved;
  const start = (page - 1) * pageLimit;
  const pageRows = wanted.slice(start, start + pageLimit);
  const hasMore = start + pageLimit < total || (hasMoreServer && (order === "recent" || pagesRead >= TICKET_MAX_PAGES));

  return {
    ok: true,
    data: {
      tickets: pageRows,
      total,
      returned: pageRows.length,
      status,
      order,
      page,
      hasMore,
      scanned: all.length,
      pagesRead,
    },
  };
}

export async function fetchTicketThread(
  sid: string,
  ticketId: string
): Promise<AssistantDataResult<{ ticket: AssistantTicket | null; messages: AssistantTicketMessage[] }>> {
  const name = ticketId.trim().slice(0, 120);
  if (!name) return { ok: false, reason: "upstream", message: "A ticket id is required." };

  const result = await callFrappe<{ ticket?: Row }>(
    `shikkha_os.api.v1.help_desk.get_ticket?name=${encodeURIComponent(name)}`,
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403 || result.code === "not_permitted") {
      return { ok: false, reason: "not_permitted", message: "That ticket belongs to another account." };
    }
    if (result.status === 404) return { ok: false, reason: "not_linked", message: "No ticket with that id." };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const row = (result.data?.ticket ?? {}) as Row;
  const rows = Array.isArray(row.messages) ? row.messages : [];
  const ticket = str(row.id) || str(row.name) ? ticketFromBoardRow(row, rows.length) : null;
  const messages = rows.slice(-20).map((item) => threadMessage(item, 400));

  return { ok: true, data: { ticket, messages } };
}

/**
 * One ticket's full detail — the HD Ticket view behind /helpdesk/tickets and
 * the board's ticket page: subject, type, priority, status, description,
 * department, assigned agent, contact, created/updated/resolved dates, and its
 * conversation messages. Scoped server-side to the signed-in customer (another
 * customer's ticket is refused with not_permitted).
 */
export async function fetchMyTicketDetail(
  sid: string,
  ticketId: string
): Promise<AssistantDataResult<AssistantTicketDetail>> {
  const name = ticketId.trim().slice(0, 120);
  if (!name) return { ok: false, reason: "upstream", message: "A ticket id is required." };

  const result = await callFrappe<{ ticket?: Row }>(
    `shikkha_os.api.v1.help_desk.get_ticket?name=${encodeURIComponent(name)}`,
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403 || result.code === "not_permitted") {
      return { ok: false, reason: "not_permitted", message: "That ticket belongs to another account." };
    }
    if (result.status === 404) return { ok: false, reason: "not_found", message: "No ticket with that id." };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const conv = (result.data?.ticket ?? {}) as Row;
  const id = str(conv.id) || str(conv.name);
  if (!id) return { ok: false, reason: "not_found", message: "No ticket with that id." };

  const rows = Array.isArray(conv.messages) ? conv.messages : [];
  const messages = rows.slice(-30).map((item) => threadMessage(item, 600));
  const contact = (conv.contact ?? {}) as Row;

  return {
    ok: true,
    data: {
      ticket: id,
      subject: clip(str(conv.subject), 160),
      type: str(conv.category) || str(conv.ticketType) || str(conv.type),
      priority: str(conv.priority),
      status: str(conv.status),
      statusLabel: str(conv.statusLabel) || str(conv.status),
      description: clip(str(conv.description), 800),
      department: str(conv.department),
      agent: str(conv.assignedAgent) || str(conv.agent),
      contactName: str(contact.name),
      contactEmail: str(contact.email),
      createdAt: str(conv.createdAt),
      updatedAt: str(conv.updatedAt),
      resolvedAt: str(conv.resolvedAt),
      messageCount: messages.length,
      messages,
    },
  };
}

export async function fetchMyPayments(
  sid: string,
  limit = 20,
  options: { order?: PaymentOrder } = {}
): Promise<AssistantDataResult<AssistantPayment[]>> {
  const order = options.order ?? "recent";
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
  // `list_mine` returns EVERY entry for the account (no page wall); order first,
  // then take the first `limit` — so order:'oldest' surfaces the first payment
  // ever made instead of the newest five.
  const payments = orderPayments(
    rows.filter((row) => Number(row.docstatus) !== 2),
    order
  )
    .slice(0, Math.min(Math.max(limit, 1), 200))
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

/** One Payment Entry row — the record behind `/desk/accounts/payment-entry`. */
export interface AssistantPaymentEntry {
  id: string;
  date: string;
  type: string; // payment_type: Receive / Pay / Internal Transfer
  party: string;
  partyName: string;
  amount: number;
  currency: string;
  status: string; // Submitted / Draft (display status)
  docstatus: number; // 0 draft, 1 submitted, 2 cancelled
  mode: string; // mode_of_payment
  referenceNo: string;
  referenceDate: string;
  company: string;
  allocated: number;
  unallocated: number;
}

/** A customer's own Payment Entries with a paid/draft/all filter and summary. */
export interface AssistantPaymentEntries {
  rows: AssistantPaymentEntry[];
  summary: { count: number; paidCount: number; paidTotal: number; currency: string };
  /** Rows in the account AFTER the status filter — the whole payment history. */
  total: number;
  /** Rows on this page (== rows.length). */
  returned: number;
  page: number;
  order: PaymentOrder;
  /** More entries exist after this page (fetch page+1, or order:'oldest' to jump to the end). */
  hasMore: boolean;
  /** Rows pulled from the ERP (list_mine returns EVERY entry — no page wall). */
  scanned: number;
}

/** `paid` = Status Submitted (docstatus 1); `draft` = docstatus 0; `all` = both. */
export type PaymentStatusFilter = "all" | "paid" | "draft";

/**
 * Ordering for payment entries. The ERP orders by posting_date DESC (newest
 * first), so the OLDEST entries are at the END of the list — `oldest` sorts the
 * whole account ascending by posting date (then creation) to find them.
 */
export type PaymentOrder = "recent" | "oldest" | "newest";

/**
 * Sort a full payment list the way `order` asks. `recent` keeps the ERP order
 * (posting_date desc, creation desc); `newest` is the same order made explicit;
 * `oldest` reverses it so the first payment ever made is first.
 */
function orderPayments<T extends Row>(rows: T[], order: PaymentOrder): T[] {
  if (order === "recent") return rows;
  const date = (row: T): string => str(row.posting_date);
  const sorted = [...rows];
  // String compare on YYYY-MM-DD; JS sort is stable, so entries on the same
  // date keep the ERP's creation-desc order.
  sorted.sort((a, b) => (order === "oldest" ? date(a).localeCompare(date(b)) : date(b).localeCompare(date(a))));
  return sorted;
}

/**
 * The signed-in customer's own ERP **Payment Entry** records — the documents the
 * desk page `/desk/accounts/payment-entry` lists. Sourced from the same
 * session-scoped `payment_entry.list_mine` endpoint the portal Payments panel
 * uses, so the records are resolved from the session (never a browser id) and
 * one customer can never read another customer's payments.
 *
 * `status: "paid"` returns ONLY Status = Submitted entries (docstatus 1), which
 * is exactly what the desk shows as a paid/submitted payment entry.
 *
 * `list_mine` returns EVERY payment entry of the account in one response (no
 * page wall on the ERP), so "all pages" is simply the full set; `order`
 * (recent|oldest|newest) + `page` + `limit` (max 200) only decide which slice
 * is handed back to the assistant. `total` is the whole filtered account.
 */
export async function fetchMyPaymentEntries(
  sid: string,
  options: { limit?: number; status?: PaymentStatusFilter; order?: PaymentOrder; page?: number } = {}
): Promise<AssistantDataResult<AssistantPaymentEntries>> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 200);
  const status = options.status ?? "all";
  const order = options.order ?? "recent";
  const page = Math.max(Math.floor(options.page ?? 1), 1);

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

  const all = Array.isArray(result.data?.payments) ? result.data.payments : [];
  // A cancelled (docstatus 2) entry is never part of a customer's history.
  const live = all.filter((row) => Number(row.docstatus) !== 2);

  const amountOf = (row: Row): number => num(row.paid_amount) || num(row.received_amount) || num(row.amount);
  const statusText = (row: Row): string => str(row.display_status || row.status).trim().toLowerCase();
  // "paid" means the Payment Entry's STATUS field is literally "Submitted" — the
  // same value the desk /desk/accounts/payment-entry list shows in its Status
  // column. Fall back to docstatus 1 only when no status text is returned at all.
  const isSubmitted = (row: Row): boolean =>
    statusText(row) === "submitted" || (statusText(row) === "" && Number(row.docstatus) === 1);

  const chosen =
    status === "paid"
      ? live.filter(isSubmitted)
      : status === "draft"
        ? live.filter((row) => statusText(row) === "draft" || Number(row.docstatus) === 0)
        : live;

  // The whole (filtered) account is in hand — order it, then serve ONE page.
  // The ERP lists payment entries newest-first, so the oldest ones sit at the
  // END of the list; order:'oldest' brings them to the front.
  const ordered = orderPayments(chosen, order);
  const start = (page - 1) * limit;
  const rows = ordered.slice(start, start + limit).map((row): AssistantPaymentEntry => {
    return {
      id: str(row.name),
      date: str(row.posting_date),
      type: str(row.payment_type),
      party: str(row.party),
      partyName: str(row.party_name),
      amount: amountOf(row),
      currency: str(row.currency) || str(row.paid_from_account_currency) || "BDT",
      status: str(row.display_status) || str(row.status),
      docstatus: num(row.docstatus),
      mode: str(row.mode_of_payment),
      referenceNo: str(row.reference_no),
      referenceDate: str(row.reference_date),
      company: str(row.company),
      allocated: num(row.total_allocated_amount),
      unallocated: num(row.unallocated_amount),
    };
  });

  const paidRows = live.filter(isSubmitted);
  const currency = str(paidRows[0]?.currency) || str(live[0]?.currency) || "BDT";
  const paidTotal = paidRows.reduce((sum, row) => sum + amountOf(row), 0);

  return {
    ok: true,
    data: {
      rows,
      summary: { count: rows.length, paidCount: paidRows.length, paidTotal, currency },
      total: ordered.length,
      returned: rows.length,
      page,
      order,
      hasMore: start + rows.length < ordered.length,
      scanned: live.length,
    },
  };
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
        deliveryDate: str(row.delivery_date),
        amount: num(row.grand_total) || num(row.amount),
        currency: str(row.currency) || "BDT",
        status: str(row.display_status) || str(row.status),
        docstatus: num(row.docstatus),
        percentBilled: num(row.per_billed),
        percentDelivered: num(row.per_delivered),
      };
    });

  return { ok: true, data: proposals };
}

/** One billed line of a proposal (Sales Order) detail. */
export interface AssistantProposalItem {
  itemCode: string;
  itemName: string;
  description: string;
  qty: number;
  uom: string;
  rate: number;
  amount: number;
}

/** A single proposal (Sales Order) detail — the view behind /desk/selling/sales-order. */
export interface AssistantProposalDetail {
  id: string;
  date: string;
  deliveryDate: string;
  customer: string;
  customerName: string;
  status: string;
  docstatus: number;
  grandTotal: number;
  roundedTotal: number;
  netTotal: number;
  discountAmount: number;
  totalTaxes: number;
  paid: number;
  outstanding: number;
  currency: string;
  company: string;
  poNo: string;
  project: string;
  percentDelivered: number;
  percentBilled: number;
  contactPerson: string;
  contactEmail: string;
  territory: string;
  orderType: string;
  shippingAddress: string;
  remarks: string;
  items: AssistantProposalItem[];
}

/**
 * One proposal's (Sales Order) full detail, resolved on the ERP by its id.
 * Ownership is enforced server-side on `sales_order.details` (403 for another
 * customer's order, 404 for cancelled), so a customer can only open their own.
 */
export async function fetchMyProposalDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<AssistantProposalDetail>> {
  const result = await callFrappe<Row>(
    `shikkha_os.api.v1.sales_order.details?name=${encodeURIComponent(name)}&language=en`,
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403) return { ok: false, reason: "not_permitted", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const d = (result.data ?? {}) as Row;
  const itemsRaw = Array.isArray(d.items) ? d.items : [];
  const items = itemsRaw.map((entry): AssistantProposalItem => {
    const r = (entry ?? {}) as Row;
    return {
      itemCode: str(r.item_code),
      itemName: str(r.item_name),
      description: clip(str(r.description), 120),
      qty: num(r.qty),
      uom: str(r.uom),
      rate: num(r.rate),
      amount: num(r.amount),
    };
  });

  const grandTotal = num(d.grand_total) || num(d.amount);
  const paid = Math.max(num(d.paid_amount), 0);
  const outstanding = Math.max(Math.round((grandTotal - paid) * 100) / 100, 0);

  return {
    ok: true,
    data: {
      id: str(d.name),
      date: str(d.transaction_date),
      deliveryDate: str(d.delivery_date),
      customer: str(d.customer),
      customerName: clip(str(d.customer_name), 80),
      status: str(d.status) || str(d.display_status),
      docstatus: num(d.docstatus),
      grandTotal,
      roundedTotal: num(d.rounded_total),
      netTotal: num(d.net_total),
      discountAmount: num(d.discount_amount),
      totalTaxes: num(d.total_taxes_and_charges),
      paid,
      outstanding,
      currency: str(d.currency) || "BDT",
      company: str(d.company),
      poNo: str(d.po_no),
      project: str(d.project),
      percentDelivered: num(d.per_delivered),
      percentBilled: num(d.per_billed),
      contactPerson: str(d.contact_person),
      contactEmail: str(d.contact_email),
      territory: str(d.territory),
      orderType: str(d.order_type),
      shippingAddress: clip(str(d.shipping_address), 120),
      remarks: clip(str(d.remarks), 160),
      items,
    },
  };
}

export interface AssistantServiceBuild {
  customer: string;
  invoices: AssistantServiceInvoice[];
  summary: {
    total: number;
    totalAmount: number;
    totalOutstanding: number;
    thisMonthCount: number;
    thisMonthAmount: number;
    latestInvoiceDate: string;
    currency: string;
  };
}

function mapServiceInvoice(row: Row): AssistantServiceInvoice {
  return {
    id: str(row.name),
    date: str(row.posting_date),
    dueDate: str(row.due_date),
    status: str(row.display_status) || str(row.status),
    docstatus: num(row.docstatus),
    amount: num(row.amount) || num(row.grand_total),
    currency: str(row.currency) || "BDT",
    outstanding: num(row.effective_outstanding) || num(row.outstanding_amount),
    project: clip(str(row.project), 60),
    reference: clip(str(row.po_no), 60),
    isReturn: Number(row.is_return) === 1,
  };
}

/**
 * The signed-in customer's own Service Build panel data — the SAME
 * `sales_invoice.list_mine` payload the `/clientDashboard/service-build` page
 * renders (list + summary). Ownership is enforced on the ERP via the `sid`; the
 * browser never passes a customer id.
 */
export async function fetchMyServiceBuild(
  sid: string,
  limit = 10
): Promise<AssistantDataResult<AssistantServiceBuild>> {
  const result = await callFrappe<{
    linked?: boolean;
    customer?: Row;
    invoices?: Row[];
    summary?: Row;
  }>("shikkha_os.api.v1.sales_invoice.list_mine?language=en", { sid });

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  if (result.data?.linked === false) {
    return { ok: false, reason: "not_linked", message: "No Customer is linked to this account yet." };
  }

  const rows = Array.isArray(result.data?.invoices) ? result.data.invoices : [];
  const invoices = rows
    .filter((row) => Number(row.docstatus) !== 2)
    .slice(0, limit)
    .map(mapServiceInvoice);

  const summaryRow = (result.data?.summary ?? {}) as Row;
  const customerRow = (result.data?.customer ?? {}) as Row;

  return {
    ok: true,
    data: {
      customer: clip(str(customerRow.customer_name) || str(customerRow.name), 80),
      invoices,
      summary: {
        total: num(summaryRow.total),
        totalAmount: num(summaryRow.total_amount),
        totalOutstanding: num(summaryRow.total_outstanding),
        thisMonthCount: num(summaryRow.this_month_count),
        thisMonthAmount: num(summaryRow.this_month_amount),
        latestInvoiceDate: str(summaryRow.latest_invoice_date),
        currency: str(summaryRow.currency) || "BDT",
      },
    },
  };
}

/** One row of the customer's own Sales Invoice list (desk /accounts/sales-invoice). */
export interface AssistantServiceInvoiceRow {
  id: string;
  customer: string;
  customerName: string;
  date: string;
  dueDate: string;
  status: string; // Paid / Unpaid / Overdue / Return / Draft (verbatim desk status)
  docstatus: number;
  grandTotal: number;
  paid: number;
  outstanding: number;
  currency: string;
  project: string;
  reference: string;
  isReturn: boolean;
}

export interface AssistantServiceInvoices {
  rows: AssistantServiceInvoiceRow[];
  summary: { count: number; grandTotal: number; paid: number; outstanding: number; currency: string };
}

/** `paid` / `unpaid` (any money still owed, incl. overdue) / `overdue` / `return` / `draft` / `all`. */
export type ServiceBuildStatusFilter = "all" | "paid" | "unpaid" | "overdue" | "return" | "draft";

/**
 * The signed-in customer's own **Sales Invoice** records — the documents the desk
 * page `/desk/accounts/sales-invoice` lists, and what the Service Build panel is
 * built from. Owned by the session `sid` (the same `sales_invoice.list_mine`
 * linkage), so a website user can never read another customer's invoices.
 *
 * The optional `status` filter mirrors the desk Status column:
 *  - "paid"    → fully paid (Status Paid, or submitted with nothing outstanding)
 *  - "unpaid"  → any invoice that still has money outstanding (Unpaid / Overdue)
 *  - "overdue" → Status Overdue
 *  - "return"  → credit-note / return invoices
 *  - "draft"   → draft invoices
 *  - "all"     → every non-cancelled invoice
 */
export async function fetchMyServiceInvoices(
  sid: string,
  options: { limit?: number; status?: ServiceBuildStatusFilter } = {}
): Promise<AssistantDataResult<AssistantServiceInvoices>> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const status = options.status ?? "all";

  const result = await callFrappe<{ linked?: boolean; customer?: Row; invoices?: Row[] }>(
    "shikkha_os.api.v1.sales_invoice.list_mine?language=en",
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  if (result.data?.linked === false) {
    return { ok: false, reason: "not_linked", message: "No Customer is linked to this account yet." };
  }

  const customerRow = (result.data?.customer ?? {}) as Row;
  const customerName = clip(str(customerRow.customer_name) || str(customerRow.name), 80);

  const raw = Array.isArray(result.data?.invoices) ? result.data.invoices : [];
  // Cancelled (docstatus 2) invoices are never part of a customer's history.
  const live = raw.filter((row) => Number(row.docstatus) !== 2).map((row) => {
    const grandTotal = num(row.grand_total) || num(row.amount);
    const outstanding = Math.max(num(row.effective_outstanding) || num(row.outstanding_amount), 0);
    const paid = Math.max(Math.round((grandTotal - outstanding) * 100) / 100, 0);
    return {
      id: str(row.name),
      customer: str(row.customer),
      customerName: clip(str(row.customer_name) || customerName, 80),
      date: str(row.posting_date),
      dueDate: str(row.due_date),
      status: str(row.display_status) || str(row.status),
      docstatus: num(row.docstatus),
      grandTotal,
      paid,
      outstanding,
      currency: str(row.currency) || "BDT",
      project: clip(str(row.project), 60),
      reference: clip(str(row.po_no), 60),
      isReturn: Number(row.is_return) === 1,
    } as AssistantServiceInvoiceRow;
  });

  const statusText = (row: AssistantServiceInvoiceRow): string => row.status.trim().toLowerCase();
  const matches = (row: AssistantServiceInvoiceRow): boolean => {
    switch (status) {
      case "paid":
        return statusText(row) === "paid" || (row.docstatus === 1 && row.outstanding <= 0.005);
      case "unpaid":
        return row.docstatus === 1 && row.outstanding > 0.005;
      case "overdue":
        return statusText(row) === "overdue";
      case "return":
        return row.isReturn || statusText(row).includes("return") || statusText(row).includes("credit");
      case "draft":
        return row.docstatus === 0 || statusText(row) === "draft";
      default:
        return true;
    }
  };

  const chosen = live.filter(matches);
  // The summary/`count` reflect the WHOLE matched set (account-wide), never just
  // the page of rows returned — the panel is paginated, so "how many paid / total
  // paid" must come from `chosen`, not `rows`.
  const rows = chosen.slice(0, limit);
  const currency = str(chosen[0]?.currency) || str(live[0]?.currency) || "BDT";
  const totals = chosen.reduce(
    (acc, row) => {
      acc.grandTotal += row.grandTotal;
      acc.paid += row.paid;
      acc.outstanding += row.outstanding;
      return acc;
    },
    { grandTotal: 0, paid: 0, outstanding: 0 }
  );

  return {
    ok: true,
    data: {
      rows,
      summary: {
        count: chosen.length,
        grandTotal: Math.round(totals.grandTotal * 100) / 100,
        paid: Math.round(totals.paid * 100) / 100,
        outstanding: Math.round(totals.outstanding * 100) / 100,
        currency,
      },
    },
  };
}

/** One own Service Build invoice, with its billed line items. */
export async function fetchServiceBuildInvoice(
  sid: string,
  invoiceName: string
): Promise<
  AssistantDataResult<
    AssistantServiceInvoice & {
      items: { item: string; description: string; qty: number; rate: number; amount: number }[];
      remark: string;
    }
  >
> {
  const name = invoiceName.trim().slice(0, 140);
  if (!name) return { ok: false, reason: "upstream", message: "An invoice id is required." };

  const result = await callFrappe<Row>(
    `shikkha_os.api.v1.sales_invoice.details?name=${encodeURIComponent(name)}&language=en`,
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403 || result.status === 404) {
      return { ok: false, reason: "not_linked", message: "No invoice with that id, or it is not yours." };
    }
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const payload = (result.data ?? {}) as Row;
  const items = (Array.isArray(payload.items) ? payload.items : []).slice(0, 30).map((entry) => {
    const item = entry as Row;
    return {
      item: clip(str(item.item_name) || str(item.item_code), 80),
      description: clip(str(item.description), 140),
      qty: num(item.qty),
      rate: num(item.rate),
      amount: num(item.amount),
    };
  });

  return {
    ok: true,
    data: {
      ...mapServiceInvoice(payload),
      items,
      remark: clip(str(payload.remark), 200),
    },
  };
}

/**
 * The signed-in user's own ERP `User` document — the record the desk page
 * `/desk/setup/user` edits. Identity comes from the session `sid` only
 * (`frappe.auth.get_logged_user`); the browser never supplies a User name, so a
 * Website User can read their OWN user record and nothing else. Frappe itself
 * also refuses a User reading any document but their own, a second wall.
 */
export interface AssistantUserProfile {
  name: string;
  fullName: string;
  email: string;
  mobile: string;
  phone: string;
  userType: string;
  enabled: boolean;
  lastLogin: string;
  timeZone: string;
  language: string;
  gender: string;
  birthDate: string;
  location: string;
  bio: string;
  roles: string[];
  image: string;
}

/**
 * The `Customer` master record linked to the signed-in user — the record the
 * desk page `/desk/setup/customer` edits. The linked customer is resolved
 * server-side from the session (the same `sales_invoice.list_mine` linkage the
 * portal panels use), never from browser input, so one customer can never read
 * another customer's profile.
 */
export interface AssistantCustomerProfile {
  name: string;
  customerName: string;
  group: string;
  territory: string;
  type: string;
  country: string;
  mobile: string;
  email: string;
  since: string;
}

/** The signed-in user's own email (their `User` id) — from the session `sid` only. */
async function loggedUserEmail(sid: string): Promise<AssistantDataResult<string>> {
  const result = await callFrappe<unknown>("frappe.auth.get_logged_user", { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const email = typeof result.data === "string" ? result.data.trim() : "";
  if (!email || email === "Guest") {
    return { ok: false, reason: "not_signed_in", message: "Please sign in." };
  }
  return { ok: true, data: email };
}

/** The signed-in user's own `User` profile (`/desk/setup/user`). */
/** The signed-in account as the ERP sees it (session-scoped `profile.details`).
 *
 * `frappe.client.get?doctype=User` is the desk's own profile read, but the
 * `User` DocType is only readable by System Manager (and Desk User "select") —
 * a Website User reading their own User doc gets a 403 PermissionError on a
 * real ERP. `shikkha_os.api.v1.profile.details` is the whitelisted, login-only
 * endpoint the portal's own profile page uses, so it works for every account.
 */
export interface AssistantSessionAccount {
  userType: string;
  roles: string[];
  fullName: string;
  email: string;
  mobile: string;
  image: string;
  language: string;
  timeZone: string;
}

export async function fetchMySessionAccount(
  sid: string
): Promise<AssistantDataResult<AssistantSessionAccount>> {
  const result = await callFrappe<Row>("shikkha_os.api.v1.profile.details", { sid });
  if (!result.ok) {
    // `callFrappe` normalizes a Frappe PermissionError to `code: "not_permitted"`
    // (status 200), not an HTTP 403 — treat both spellings as "not signed in".
    if (result.status === 401 || result.status === 403 || result.code === "not_permitted") {
      return { ok: false, reason: "not_signed_in", message: result.message };
    }
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Row;
  const roleRows = Array.isArray(doc.roles) ? (doc.roles as unknown[]) : [];
  const roles = roleRows
    .map((entry) => (entry && typeof entry === "object" ? str((entry as Row).role) : str(entry)))
    .filter((role) => role.length > 0);
  return {
    ok: true,
    data: {
      userType: str(doc.user_type),
      roles,
      fullName: str(doc.full_name),
      email: str(doc.email),
      mobile: str(doc.mobile_no),
      image: str(doc.user_image),
      language: str(doc.language),
      timeZone: str(doc.time_zone),
    },
  };
}

export async function fetchMyUserProfile(sid: string): Promise<AssistantDataResult<AssistantUserProfile>> {
  const who = await loggedUserEmail(sid);
  if (!who.ok) return who;
  const email = who.data;

  const params = new URLSearchParams();
  params.set("doctype", "User");
  params.set("name", email);
  const result = await callFrappe<Row>(`frappe.client.get?${params.toString()}`, { sid });

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403 || result.code === "not_permitted") {
      // Real Frappe forbids a Website User from reading their own `User` doc
      // (User is System Manager readable only) — fall back to the session
      // endpoint the portal profile page uses instead of failing the read.
      const session = await fetchMySessionAccount(sid);
      if (!session.ok) {
        return { ok: false, reason: "not_linked", message: "Your user profile could not be read." };
      }
      const a = session.data;
      return {
        ok: true,
        data: {
          name: email,
          fullName: a.fullName || email,
          email: a.email || email,
          mobile: a.mobile,
          phone: "",
          userType: a.userType,
          enabled: true,
          lastLogin: "",
          timeZone: a.timeZone,
          language: a.language,
          gender: "",
          birthDate: "",
          location: "",
          bio: "",
          roles: a.roles,
          image: a.image,
        },
      };
    }
    if (result.status === 404) return { ok: false, reason: "not_linked", message: "No user profile is linked to this account." };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const doc = (result.data ?? {}) as Row;
  const roleRows = Array.isArray(doc.roles) ? doc.roles : Array.isArray(doc.has_role) ? (doc.has_role as unknown[]) : [];
  const roles = roleRows
    .map((entry) => (entry && typeof entry === "object" ? str((entry as Row).role) : str(entry)))
    .filter((role) => role.length > 0);

  return {
    ok: true,
    data: {
      name: str(doc.name) || email,
      fullName: str(doc.full_name),
      email: str(doc.email) || email,
      mobile: str(doc.mobile_no),
      phone: str(doc.phone),
      userType: str(doc.user_type),
      enabled: doc.enabled === 1 || doc.enabled === true || doc.enabled === "1",
      lastLogin: str(doc.last_login),
      timeZone: str(doc.time_zone),
      language: str(doc.language),
      gender: str(doc.gender),
      birthDate: str(doc.birth_date),
      location: clip(str(doc.location), 120),
      bio: clip(str(doc.bio), 200),
      roles,
      image: str(doc.user_image),
    },
  };
}

/** The `Customer` record linked to the signed-in user (`/desk/setup/customer`). */
export async function fetchMyCustomerProfile(
  sid: string
): Promise<AssistantDataResult<AssistantCustomerProfile>> {
  // Resolve WHICH customer is the caller's from the session-scoped invoice
  // endpoint — never from browser input.
  const link = await callFrappe<{ linked?: boolean; customer?: Row }>(
    "shikkha_os.api.v1.sales_invoice.list_mine?language=en",
    { sid }
  );
  if (!link.ok) {
    if (link.status === 401) return { ok: false, reason: "not_signed_in", message: link.message };
    return { ok: false, reason: "upstream", message: failureMessage(link.message) };
  }
  const customerRow = (link.data?.customer ?? {}) as Row;
  const customerName = str(customerRow.name);
  const fallbackLabel = clip(str(customerRow.customer_name) || customerName, 80);
  if (link.data?.linked === false || !customerName) {
    return { ok: false, reason: "not_linked", message: "No Customer is linked to this account yet." };
  }

  // Full Customer master doc — the /desk/setup/customer record.
  const params = new URLSearchParams();
  params.set("doctype", "Customer");
  params.set("name", customerName);
  const result = await callFrappe<Row>(`frappe.client.get?${params.toString()}`, { sid });

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    // Not being allowed to read the whole Customer doc is not fatal: the linked
    // id + name still answer "who is my customer profile".
    return {
      ok: true,
      data: { name: customerName, customerName: fallbackLabel, group: "", territory: "", type: "", country: "", mobile: "", email: "", since: "" },
    };
  }

  const doc = (result.data ?? {}) as Row;
  return {
    ok: true,
    data: {
      name: str(doc.name) || customerName,
      customerName: clip(str(doc.customer_name) || fallbackLabel, 80),
      group: str(doc.customer_group),
      territory: str(doc.territory),
      type: str(doc.customer_type),
      country: str(doc.country),
      mobile: str(doc.mobile_no),
      email: str(doc.email_id),
      since: str(doc.creation),
    },
  };
}


/* -------------------------------------------------------------------------- */
/* Ticket creation (write path)                                                */
/* -------------------------------------------------------------------------- */

/** The values the portal's "New Ticket" form lets a Website User pick from. */
export interface AssistantTicketFormOptions {
  types: string[];
  priorities: string[];
  teams: string[];
}

/**
 * The ERP's configured HD Ticket Type / Priority / Team lists. The assistant
 * must offer these verbatim — never invented categories — exactly like the
 * `/clientDashboard/help-desk/new` form does (`help_desk.options`).
 */
export async function fetchTicketFormOptions(
  sid: string
): Promise<AssistantDataResult<AssistantTicketFormOptions>> {
  const result = await callFrappe<Row>("shikkha_os.api.v1.help_desk.options?language=en", {
    sid,
    timeoutMs: 12_000,
  });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403) return { ok: false, reason: "not_permitted", message: failureMessage(result.message) };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Row;
  const types = (Array.isArray(doc.types) ? doc.types : []).map((t) => str(t)).filter(Boolean);
  const priorities = (Array.isArray(doc.priorities) ? doc.priorities : [])
    .map((entry) => {
      if (entry && typeof entry === "object") {
        const row = entry as Row;
        // `name` is the HD Ticket Priority doc name the ERP accepts verbatim;
        // `id` is its lower-case key — the name is preferred when present.
        return str(row.name) || str(row.id);
      }
      return str(entry);
    })
    .filter(Boolean);
  const teams = (Array.isArray(doc.teams) ? doc.teams : []).map((t) => str(t)).filter(Boolean);
  return { ok: true, data: { types, priorities, teams: teams.map((t) => str(t)).filter(Boolean) } };
}

export interface AssistantTicketEligibility {
  eligible: boolean;
  userType: string;
  /** Roles the ERP reports for the signed-in account (diagnostics only). */
  roles?: string[];
  fullName: string;
  email: string;
  mobile: string;
  /** Customer id linked to the signed-in account (e.g. CUST-0001), when one exists already. */
  customer?: string;
  customerName?: string;
  /** Why the account cannot create tickets (absent when eligible). */
  reason?: "not_website_user";
}

/**
 * The assistant may only create a ticket for a CUSTOMER account — a Website
 * User (or a user holding the `Customer` role), the same audience that can
 * open the Help Desk "New Ticket" form at /clientDashboard/help-desk/new.
 *
 * NOTE: an existing linked Customer record is NOT required. ERP
 * `help_desk.create_ticket` itself creates the `Contact` + `HD Customer` for
 * the session user and sets `HD Ticket.customer` (`_ensure_contact_for_user`
 * / `_ensure_customer_for_contact`), so an "untied" website customer can
 * create a ticket and gets linked to a customer by that flow. Requiring a
 * pre-linked customer here wrongly blocked those customers.
 * Any other account (e.g. a plain System User / staff) is politely declined.
 */
export async function fetchTicketEligibility(
  sid: string
): Promise<AssistantDataResult<AssistantTicketEligibility>> {
  const CUSTOMER_ROLES = ["HD Customer", "Customer", "Website User"];
  // Authoritative first: the ERP answers with the exact rule
  // `help_desk.create_ticket` enforces (`_ensure_helpdesk_role`) and the
  // account's real roles, so the customer decision is never a client-side
  // guess about `user_type`. Older deployments without the method fall through
  // to the profile read below.
  const live = await callFrappe<Row>("shikkha_os.api.v1.help_desk.ticket_eligibility", { sid });
  if (live.ok) {
    const doc = (live.data ?? {}) as Row;
    const roles = (Array.isArray(doc.roles) ? doc.roles : []).map((r) => str(r)).filter(Boolean);
    const liveBase = {
      userType: str(doc.user_type),
      roles,
      fullName: str(doc.full_name),
      email: str(doc.email),
      mobile: str(doc.mobile),
    };
    if (doc.eligible !== true) {
      return { ok: true, data: { ...liveBase, eligible: false, reason: "not_website_user" } };
    }
    const customer = await fetchMyCustomerProfile(sid);
    if (customer.ok) {
      return {
        ok: true,
        data: {
          ...liveBase,
          eligible: true,
          customer: customer.data.name,
          customerName: customer.data.customerName,
        },
      };
    }
    if (customer.reason === "not_signed_in") return customer;
    return { ok: true, data: { ...liveBase, eligible: true } };
  }
  if (live.status === 401 || live.code === "not_permitted") {
    return { ok: false, reason: "not_signed_in", message: live.message };
  }
  const profile = await fetchMyUserProfile(sid);
  if (!profile.ok) return profile;
  const p = profile.data;
  const roles = (p.roles || []).map((role) => str(role).trim().toLowerCase()).filter(Boolean);
  const base = {
    userType: p.userType,
    roles: p.roles || [],
    fullName: p.fullName || p.name || "",
    email: p.email || "",
    mobile: p.mobile || p.phone || "",
  };
  // A customer account = Website User (portal) or a user holding one of the
  // roles `help_desk.create_ticket` accepts (mirrors backend
  // `_ensure_helpdesk_role`: grants HD Customer to {"Customer","Website User"}
  // holders, and HD Customer itself is accepted as-is).
  const isCustomerAccount =
    p.userType.trim().toLowerCase() === "website user" ||
    roles.some((role) => CUSTOMER_ROLES.some((allowed) => allowed.toLowerCase() === role));
  if (!isCustomerAccount) {
    return { ok: true, data: { ...base, eligible: false, reason: "not_website_user" } };
  }
  // A pre-linked Customer record is optional — the ERP creates + links the
  // Contact/HD Customer at ticket-creation time. Read it only to show it.
  const customer = await fetchMyCustomerProfile(sid);
  if (customer.ok) {
    return {
      ok: true,
      data: {
        ...base,
        eligible: true,
        customer: customer.data.name,
        customerName: customer.data.customerName,
      },
    };
  }
  if (customer.reason === "not_signed_in") return customer;
  return { ok: true, data: { ...base, eligible: true } };
}

export interface AssistantUploadedFile {
  name: string;
  url: string;
}

const ASSISTANT_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const ASSISTANT_UPLOAD_ALLOWED_EXT = new Set([
  "png", "jpg", "jpeg", "webp", "gif", "pdf", "txt", "log", "csv",
  "doc", "docx", "xls", "xlsx",
  "webm", "mp3", "m4a", "wav", "ogg", "oga", "aac", "mp4",
]);

/**
 * Upload one file the customer attached in the assistant chat through the same
 * `help_desk.upload_attachment` the New Ticket form's paperclip uses — so the
 * screenshot lands on the ticket's conversation without visiting the form.
 * Server-side only: the session (`sid`) is the caller's own.
 */
export async function uploadAssistantAttachment(
  sid: string,
  file: { fileName: string; dataUrl: string }
): Promise<AssistantDataResult<AssistantUploadedFile>> {
  const dataUrl = str(file.dataUrl);
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.toLowerCase().startsWith("data:") || comma < 0) {
    return { ok: false, reason: "validation", message: "The file could not be read. Please attach it again." };
  }
  const fileName = str(file.fileName) || "attachment";
  const ext = fileName.includes(".") ? fileName.split(".").pop()!.toLowerCase() : "";
  if (!ASSISTANT_UPLOAD_ALLOWED_EXT.has(ext)) {
    return { ok: false, reason: "validation", message: `"${fileName}" is not an allowed file type.` };
  }
  const content = dataUrl.slice(comma + 1).replace(/\s+/g, "");
  const bytes = Math.floor((content.length * 3) / 4);
  if (!content || bytes > ASSISTANT_UPLOAD_MAX_BYTES) {
    return { ok: false, reason: "validation", message: `"${fileName}" is too large (max 5 MB).` };
  }

  const result = await callFrappe<Row>("shikkha_os.api.v1.help_desk.upload_attachment", {
    sid,
    httpMethod: "POST",
    body: { file_name: fileName, content, language: "en" },
    timeoutMs: 30_000,
  });
  if (!result.ok) {
    const message = failureMessage(result.message);
    void reportAssistantFailure(sid, "assistant:upload-attachment", message, {
      code: result.code,
      status: result.status,
      fileName,
    });
    return { ok: false, reason: result.status === 401 ? "not_signed_in" : "upstream", message };
  }
  const row = (result.data ?? {}) as Row;
  const name = str(row.name);
  const url = str(row.url);
  if (!name || !url) {
    return { ok: false, reason: "upstream", message: `"${fileName}" could not be uploaded.` };
  }
  return { ok: true, data: { name, url } };
}

export interface AssistantCreateTicketInput {
  subject: string;
  ticketType: string;
  priority: string;
  department: string;
  description: string;
  preferredContact: "mobile" | "email" | "both";
  contactName?: string;
  contactEmail?: string;
  contactMobile?: string;
  /** The New Ticket form's "যে পেজে সমস্যা হয়েছে" field — the ticket's route. */
  relatedRoute?: string;
  /** Files already uploaded via `uploadAssistantAttachment` (screenshot / attachment). */
  attachments?: Array<{ name: string; url: string }>;
}

export interface AssistantCreatedTicket {
  id: string;
  subject: string;
  status: string;
  statusLabel: string;
  priority: string;
  type: string;
  department: string;
  created: string;
  duplicate: boolean;
  attachments?: string[];
  attachmentsFailed?: string[];
  url: string;
}

/**
 * Create a real Help Desk ticket on the ERP with the caller's own session —
 * the exact same payload the `/clientDashboard/help-desk/new` form posts
 * through `/api/help-desk/tickets` (`help_desk.create_ticket`). The backend
 * links the ticket to the session customer (creating / reusing the HD Customer
 * contact when needed), so it shows up in the Help Desk list linked to the
 * customer. Every failure is written to both the server console and the ERP
 * Error Log (`/desk/system/error-log`) via `reportAssistantFailure`.
 */
export async function createMyTicket(
  sid: string,
  input: AssistantCreateTicketInput
): Promise<AssistantDataResult<AssistantCreatedTicket>> {
  const subject = str(input.subject);
  const description = str(input.description);
  const ticketType = str(input.ticketType);
  const priority = str(input.priority);
  const department = str(input.department);
  const preferredContact = input.preferredContact;

  if (subject.length < 4 || subject.length > 140) {
    return { ok: false, reason: "validation", message: "Please enter a subject (4-140 characters)." };
  }
  if (!ticketType) return { ok: false, reason: "validation", message: "Please choose a ticket type." };
  if (!priority) return { ok: false, reason: "validation", message: "Please choose a priority." };
  if (!department) return { ok: false, reason: "validation", message: "Please choose a department." };
  if (description.length < 15 || description.length > 8000) {
    return { ok: false, reason: "validation", message: "Please describe the problem (15-8000 characters)." };
  }
  if (!["mobile", "email", "both"].includes(preferredContact)) {
    return { ok: false, reason: "validation", message: "Preferred contact must be mobile, email or both." };
  }

  // Fall back to the session account's own contact details when the customer
  // did not type them — the assistant never lets the browser pick an identity.
  const profile = await fetchMyUserProfile(sid);
  const p = profile.ok ? profile.data : null;
  const contactName = str(input.contactName) || p?.fullName || p?.name || "";
  const contactEmail = str(input.contactEmail) || p?.email || "";
  const contactMobile = str(input.contactMobile) || p?.mobile || p?.phone || "";
  const mobileDigits = contactMobile.replace(/\D/g, "");
  if ((preferredContact === "mobile" || preferredContact === "both") && mobileDigits.length < 10) {
    return { ok: false, reason: "validation", message: "Please provide a valid mobile number (at least 10 digits)." };
  }

  const body = {
    subject,
    ticketType,
    priority,
    description,
    department,
    relatedRoute: str(input.relatedRoute).slice(0, 255) || "/clientDashboard/help-desk",
    contact: {
      name: contactName,
      email: contactEmail,
      mobile: contactMobile,
      preferredContact,
    },
    ...(input.attachments?.length ? { attachments: input.attachments.slice(0, 5) } : {}),
    language: "en",
  };

  const result = await callFrappe<Row>("shikkha_os.api.v1.help_desk.create_ticket", {
    sid,
    httpMethod: "POST",
    body,
    timeoutMs: 30_000,
  });

  if (!result.ok) {
    if (result.status === 401) {
      return { ok: false, reason: "not_signed_in", message: result.message };
    }
    if (result.status === 403) {
      const message = failureMessage(result.message);
      void reportAssistantFailure(sid, "assistant:create-ticket", message, { code: result.code, status: 403 });
      return { ok: false, reason: "not_permitted", message };
    }
    const message = failureMessage(result.message);
    const validation = result.status === 417 || result.code === "validation_error";
    void reportAssistantFailure(sid, "assistant:create-ticket", message, {
      code: result.code,
      status: result.status,
      subject,
      ticketType,
      priority,
      department,
    });
    return { ok: false, reason: validation ? "validation" : "upstream", message };
  }

  const payload = (result.data ?? {}) as Row;
  const ticketRow = (payload.ticket ?? payload) as Row;
  const id = str(ticketRow.id) || str(ticketRow.name) || str(payload.name);
  const created: AssistantCreatedTicket = {
    id,
    subject: str(ticketRow.subject) || subject,
    status: str(ticketRow.status) || "Open",
    statusLabel: str(ticketRow.statusLabel) || str(ticketRow.status) || "Open",
    priority: str(ticketRow.priority) || priority,
    type: str(ticketRow.type) || str(ticketRow.ticketType) || str(ticketRow.category) || ticketType,
    department: str(ticketRow.department) || department,
    created: str(ticketRow.created) || str(ticketRow.createdAt) || "",
    duplicate: Boolean(payload.duplicate),
    attachments: Array.isArray(ticketRow.attachments)
      ? (ticketRow.attachments as Row[]).map((row) => str(row?.name) || str(row?.file_name)).filter(Boolean)
      : [],
    attachmentsFailed: Array.isArray(payload.attachments_failed)
      ? (payload.attachments_failed as unknown[]).map((item) => str(item)).filter(Boolean)
      : [],
    url: id ? `https://dash.shikkhachat.com/helpdesk/tickets/${encodeURIComponent(id)}` : "https://dash.shikkhachat.com/helpdesk/tickets",
  };
  return { ok: true, data: created };
}

/**
 * Record an assistant-side failure on the server console AND in the ERP Error
 * Log (the same `client_log.report` sink the browser `reportClientError` uses,
 * surfaced at `https://dash.shikkhachat.com/desk/system/error-log`). Never
 * throws — logging must not break the chat.
 */
export async function reportAssistantFailure(
  sid: string,
  scope: string,
  message: string,
  detail?: unknown
): Promise<void> {
  const text = str(message) || "Assistant request failed";
  try {
    console.error(`[assistant] ${scope}: ${text}${detail ? ` ${JSON.stringify(detail)}` : ""}`);
  } catch {
    /* console unavailable */
  }
  try {
    let detailText: string | undefined;
    if (typeof detail === "string") detailText = detail.slice(0, 2000);
    else if (detail !== undefined) detailText = JSON.stringify(detail).slice(0, 2000);
    await callFrappe("shikkha_os.api.v1.client_log.report", {
      sid,
      httpMethod: "POST",
      timeoutMs: 10_000,
      body: {
        scope,
        message: text.slice(0, 500),
        detail: detailText,
        page: "/clientDashboard/assistant",
        user_agent: "shikkha-connected-os assistant server tool",
      },
    });
  } catch {
    /* error logging must never break the assistant */
  }
}
