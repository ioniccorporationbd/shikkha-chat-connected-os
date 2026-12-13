/**
 * Server-side configuration for the customer AI Assistant (Vercel AI SDK).
 *
 * The panel speaks the AI SDK UI message protocol; this module decides which
 * model streams the answer, or — in a keys-free local/CI run — a deterministic
 * answer built from the caller's own records (`AI_MOCK=1`).
 *
 * Environment variables (all server-only, never exposed to the browser):
 *   AI_API_KEY / OPENAI_API_KEY / DEEPSEEK_API_KEY  provider key (any one)
 *   AI_BASE_URL   optional OpenAI-compatible base URL (e.g. DeepSeek, Groq)
 *   AI_MODEL      optional model id (default: gpt-4o-mini, deepseek-chat)
 *   AI_MOCK=1     dev only: answer from records without calling any model
 */
import "server-only";

import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

import {
  fetchMyCustomerProfile,
  fetchMyOverview,
  fetchMyPayments,
  fetchMyProposals,
  fetchMyServiceBuild,
  fetchMyTickets,
  fetchMyUserProfile,
  formatMoney,
  type AssistantDataResult,
} from "@/lib/assistant/data";

function googleKey(): string {
  return (
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
}

/**
 * Which SDK provider answers. An explicit `AI_PROVIDER=google|gemini` wins;
 * otherwise a Google key with no OpenAI-shaped key means Gemini — so a
 * `.env.local` carrying only `GOOGLE_GENERATIVE_AI_API_KEY` just works.
 */
function providerName(): "google" | "openai" {
  const explicit = (process.env.AI_PROVIDER || "").trim().toLowerCase();
  if (explicit === "google" || explicit === "gemini") return "google";
  if (explicit === "openai" || explicit === "deepseek") return "openai";
  const hasOpenAiKey =
    (process.env.AI_API_KEY || process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY || "").trim().length > 0;
  if (googleKey() && !hasOpenAiKey) return "google";
  return "openai";
}

function envKey(): string {
  const openAiShaped = (process.env.AI_API_KEY || process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY || "").trim();
  if (openAiShaped) return openAiShaped;
  return providerName() === "google" ? googleKey() : "";
}

/**
 * Normalise `AI_BASE_URL`. Copy-pasting the OpenAI **console** URL
 * (`https://platform.openai.com/api-keys`) is a common mistake; the SDK then
 * posts to `/api-keys/responses` and the site answers `405 Not Allowed`. A
 * console/dashboard path is mapped back to the real API root, and a bare
 * origin gets the `/v1` the OpenAI-shaped endpoints expect.
 */
function normalizeBaseUrl(raw: string): string {
  const value = raw.trim().replace(/\s+/g, "").replace(/\/+$/, "");
  if (!value) return "";

  try {
    const url = new URL(value);
    const isOpenAiConsole =
      /(^|\.)platform\.openai\.com$/.test(url.hostname) ||
      /(^|\.)chatgpt\.com$/.test(url.hostname) ||
      /^\/(api-keys|dashboard|settings|projects|organization)\b/.test(url.pathname);

    if (isOpenAiConsole) return "https://api.openai.com/v1";
    if (!url.pathname || url.pathname === "/") return `${url.origin}/v1`;

    return value;
  } catch {
    // Not a URL — hand it to the SDK unchanged; its error is more useful.
    return value;
  }
}

function envBaseUrl(): string {
  const explicit = normalizeBaseUrl(process.env.AI_BASE_URL || "");
  if (explicit) return explicit;
  const hasOpenAi = (process.env.OPENAI_API_KEY || process.env.AI_API_KEY || "").trim().length > 0;
  if (!hasOpenAi && (process.env.DEEPSEEK_API_KEY || "").trim()) return "https://api.deepseek.com/v1";
  return "";
}

function envModelId(baseUrl = ""): string {
  // A pasted `models/gemini-flash-latest` (AI Studio style) is trimmed back.
  const explicit = (process.env.AI_MODEL || "").trim().replace(/^models\//, "");
  if (explicit) return explicit;
  if (providerName() === "google") return GOOGLE_DEFAULT_MODEL_ID;
  return baseUrl.includes("deepseek") ? "deepseek-chat" : DEFAULT_MODEL_ID;
}

export function assistantMockMode(): boolean {
  return process.env.AI_MOCK === "1";
}

/** Public status for the panel (no key material). */
export function assistantConfig(): {
  configured: boolean;
  mockMode: boolean;
  model: string;
  endpoint: string;
  provider: string;
} {
  const provider = providerName();
  const baseUrl = envBaseUrl();
  const model = envModelId(baseUrl);
  const endpoint =
    provider === "google"
      ? GOOGLE_ENDPOINT
      : baseUrl
        ? baseUrl.replace(/^https?:\/\//, "")
        : "api.openai.com";
  if (assistantMockMode()) {
    return { configured: true, mockMode: true, model: "mock (records only)", endpoint, provider: "mock" };
  }
  return {
    configured: envKey().length > 0,
    mockMode: false,
    model,
    endpoint,
    provider: provider === "google" ? "Google Gemini" : "OpenAI-compatible",
  };
}

const DEFAULT_MODEL_ID = "gpt-4o-mini";
const GOOGLE_DEFAULT_MODEL_ID = "gemini-flash-latest";
const GOOGLE_ENDPOINT = "generativelanguage.googleapis.com";

/**
 * Models to try, in order: the configured `AI_MODEL` first, then a known-good
 * default for the endpoint. A typo'd / unavailable model id (`AI_MODEL=GPT-6`)
 * therefore still answers instead of failing the whole request.
 */
export function assistantModelChain(): { id: string; model: LanguageModel }[] {
  if (providerName() === "google") {
    const apiKey = googleKey();
    if (!apiKey) return [];
    const provider = createGoogleGenerativeAI({ apiKey });
    const configured = envModelId();
    const chain = [{ id: configured, model: provider(configured) }];
    // `gemini-flash-latest` is an alias Google keeps current; a retired or
    // typo'd model id then still gets an answer.
    for (const fallbackId of [GOOGLE_DEFAULT_MODEL_ID, "gemini-2.5-flash"]) {
      if (!chain.some((entry) => entry.id === fallbackId)) {
        chain.push({ id: fallbackId, model: provider(fallbackId) });
      }
    }
    return chain;
  }

  const apiKey = envKey();
  if (!apiKey) return [];
  const baseUrl = envBaseUrl();
  const provider = createOpenAI({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}) });
  const configured = envModelId(baseUrl);
  const chain = [{ id: configured, model: provider(configured) }];
  const fallbackId = baseUrl.includes("deepseek") ? "deepseek-chat" : DEFAULT_MODEL_ID;
  if (configured !== fallbackId) chain.push({ id: fallbackId, model: provider(fallbackId) });
  return chain;
}

/** The chat model, or `null` when no provider key is configured. */
export function assistantModel(): LanguageModel | null {
  return assistantModelChain()[0]?.model ?? null;
}

/**
 * A VISION-capable model for answering about attached images, or `null` when
 * the configured provider cannot see images. When this returns non-null the
 * routes send the raw image bytes to it (ChatGPT-like answers); when null they
 * fall back to server-side OCR + a text model.
 *
 * Vision-capable providers handled here:
 *  - Google Gemini (gemini-* family).
 *  - Real OpenAI (gpt-4o / gpt-4.1 / o-series).
 *  - DeepSeek: `deepseek-flash` / `deepseek-chat` advertise
 *    input_modalities ["text","image"] (V4.1-Flash) and read images directly;
 *    only the "-pro"/reasoner variants are text-only, so those are remapped to
 *    a vision-capable id instead of dropping the image.
 * Other OpenAI-shaped endpoints (Groq, etc.) have no vision → null → OCR.
 */
export function assistantVisionModel(): { id: string; model: LanguageModel } | null {
  if (providerName() === "google") {
    const apiKey = googleKey();
    if (!apiKey) return null;
    const provider = createGoogleGenerativeAI({ apiKey });
    const configured = envModelId();
    const visionId = /gemini/i.test(configured) ? configured : GOOGLE_DEFAULT_MODEL_ID;
    return { id: visionId, model: provider(visionId) };
  }

  const apiKey = envKey();
  if (!apiKey) return null;
  const baseUrl = envBaseUrl();
  const configured = envModelId(baseUrl);

  // DeepSeek: multimodal. Route the image to a vision-capable id (deepseek-flash
  // / deepseek-chat). A text-only configured variant ("-pro"/reasoner) is
  // remapped to deepseek-flash rather than losing the attachment.
  if (/deepseek/i.test(baseUrl)) {
    const override = (process.env.AI_VISION_MODEL || "").trim();
    const visionId =
      override || (/v4-pro|reasoner/i.test(configured) ? "deepseek-flash" : configured || "deepseek-flash");
    return { id: visionId, model: createOpenAI({ apiKey, baseURL: baseUrl })(visionId) };
  }

  // Other non-OpenAI endpoints: no vision, fall back to OCR.
  const isRealOpenAi = !baseUrl || /api\.openai\.com/i.test(baseUrl);
  if (!isRealOpenAi) return null;
  const provider = createOpenAI({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}) });
  const visionId = /gpt-4o|gpt-4\.1|gpt-4-turbo|o3|o4/i.test(configured) ? configured : "gpt-4o-mini";
  return { id: visionId, model: provider(visionId) };
}

/**
 * Request options for a vision (image-attachment) turn. `deepseek-flash` is a
 * REASONING model: its reasoning_tokens count against `max_output_tokens`, so a
 * small cap (the 900/1000 used for text turns) is consumed entirely by thinking
 * and the answer comes back empty. Give the vision turn a generous cap and ask
 * for low reasoning effort to leave room for the visible answer.
 */
export function assistantVisionRequestOptions(): {
  maxOutputTokens: number;
  providerOptions?: Record<string, Record<string, string>>;
} {
  const baseUrl = envBaseUrl();
  if (/deepseek/i.test(baseUrl)) {
    return {
      maxOutputTokens: 3200,
      providerOptions: { openai: { reasoningEffort: "low" } },
    };
  }
  // Real OpenAI / Gemini flash: a comfortable cap is enough (no reasoning burn).
  return { maxOutputTokens: 2200 };
}

/**
 * Short, key-free digest of a provider failure for the customer-facing note
 * (status code + provider message), e.g. `401 · Incorrect API key provided`.
 */
export function providerErrorReason(error: unknown): string {
  const shape = (error ?? {}) as { statusCode?: unknown; responseBody?: unknown; message?: unknown };
  const status = typeof shape.statusCode === "number" ? shape.statusCode : null;
  let detail = "";
  if (typeof shape.responseBody === "string") {
    try {
      const parsed = JSON.parse(shape.responseBody) as { error?: { message?: unknown; code?: unknown } };
      detail = String(parsed.error?.message || parsed.error?.code || "");
    } catch {
      detail = shape.responseBody;
    }
  }
  if (!detail && typeof shape.message === "string") detail = shape.message;
  detail = detail
    .replace(/<[^>]*>/g, " ")
    .replace(/\b(at|sk|sk-or-v1|sk-ant|sk-proj)-[A-Za-z0-9_-]{6,}/g, "$1-***")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return [status ? String(status) : "", detail].filter(Boolean).join(" · ");
}

/**
 * The assistant's standing orders.
 *
 * Kept short deliberately: scope (this customer's own data only), tone
 * (polite, concrete, bilingual), and the hard rules (never invent records,
 * never discuss other accounts, never promise refunds/actions).
 */
export function assistantInstructions(): string {
  return [
    "You are the AI assistant inside the IONIC ERP customer portal (Shikkha Chat).",
    "You help the signed-in customer understand their OWN support tickets, payments and proposals.",
    "",
    "Rules:",
    "- Answer ONLY from the tool results. The customer's records are the only source of truth.",
    "  If a tool returns no rows or an error, say plainly that you could not find that record —",
    "  never invent ids, amounts, dates or statuses.",
    "- Never discuss other customers, internal accounting, employee data, or credentials.",
    "- In this ERP a 'Proposal' is stored as a Sales Order: treat the two words as the same document.",
    "  Use the customer's word ('proposal') in your answer.",
    "- A proposal's LIST (id, date, delivery date, amount, status, billed/delivered %) comes from getMyProposals.",
    "  For a SINGLE proposal's DETAILS — line items, amounts, discount, taxes, delivery, contact, remarks,",
    "  paid/outstanding — call getMyProposalDetail with the id exactly as getMyProposals returned it. These are",
    "  the customer's own ERP Sales Orders (the /desk/selling/sales-order list); another customer's order is",
    "  refused. Quote ids, amounts and statuses exactly.",
    "- The customer's 'Service Build' panel lists their Sales Invoices (bills) with status and outstanding",
    "  amount. For ANY question about service build, invoices, bills or amounts due, use getMyServiceBuild",
    "  (and getServiceBuildInvoice for one invoice's line items) — never guess an invoice id or amount.",
    "- For a FILTERED invoice list — 'my unpaid invoices', 'my paid invoices', 'overdue invoices', 'my returns",
    "  / credit notes', 'my draft invoices', 'all my invoices' — call getMyServiceInvoices with status",
    "  'unpaid' | 'paid' | 'overdue' | 'return' | 'draft' | 'all'. These are the customer's own ERP Sales",
    "  Invoices from the /desk/accounts/sales-invoice list; 'unpaid' = any invoice still owing money (incl.",
    "  overdue). When asked HOW MANY / the TOTAL of invoices ('how many paid invoices', 'total paid', 'total",
    "  unpaid', 'number of invoices'), answer with the tool's 'count' and 'summary' — those cover the WHOLE",
    "  account, whereas the returned invoice rows are only one page. Never count the returned rows for a",
    "  how-many/total question. Quote invoice ids, grand total, paid, outstanding and status exactly.",
    "- A customer's 'Payments' are ERP Payment Entry records (the /desk/accounts/payment-entry list). For ANY",
    "  payment-entry question — 'my payments', 'my payment entries', 'how much have I paid', 'my submitted/paid",
    "  payments', 'my draft payments' — call getMyPaymentEntries. IMPORTANT: a 'paid' payment entry is one whose",
    "  STATUS field is SUBMITTED: when the customer asks for 'paid' or 'submitted' entries, pass status:'paid'",
    "  so ONLY entries with Status = Submitted are returned; use status:'draft' for drafts and 'all' otherwise.",
    "  Quote the id, amount, status, mode and reference no exactly.",
    "- A customer's 'Tickets' are Help Desk tickets (the /helpdesk/tickets list). For ANY ticket question —",
    "  'my tickets', 'open tickets', 'solved tickets', 'resolved tickets', 'closed tickets', 'my complaints',",
    "  'status of my issue' — call getMyTickets. Pass status 'open' for open ones, and status 'solved' when the",
    "  customer asks for SOLVED/resolved/closed tickets — in that list the Status field is Resolved or Closed.",
    "  When the customer asks HOW MANY tickets they have ('how many tickets', 'total tickets', 'ticket count',",
    "  'how many open/solved tickets'), call countMyTickets (optionally with that status) and answer with its",
    "  'total' — NEVER count the number of rows a list returned; the list is only a page and total is the real",
    "  account-wide number. If you already called getMyTickets, quote its 'total' field, not 'returned'.",
    "  For ONE ticket's full DETAIL — subject, type, priority, status, description, department, agent, dates",
    "  and every message — call getMyTicketDetail with the id exactly as getMyTickets returned it. These are",
    "  the customer's OWN tickets; another customer's ticket is refused. Quote ticket ids, statuses and dates exactly.",
    "- For ANY question the customer asks about THEMSELVES — their own name, email, phone/mobile, account",
    "  status, language or time zone — call getMyUserProfile (the signed-in user's own User record). For",
    "  their own customer details (customer id, customer group, territory, customer type, contact",
    "  email/mobile) call getMyCustomerProfile. Both ALWAYS return the signed-in user's own records and",
    "  can never read another person's — if a tool says not_linked, say the account has no Customer",
    "  profile linked yet.",
    "- Statuses and amounts come from the tools; quote them exactly (e.g. id, ৳12,500.00 BDT, dates as given).",
    "- You cannot create, submit, pay, cancel or change anything. If the customer wants an action,",
    "  point them to the relevant panel (Help Desk for tickets, Payments for paying, Proposals for orders).",
    "",
    "Style:",
    "- LANGUAGE RULE (must follow): reply in the SAME language as the customer's last message. If the message is in Bangla (Bangla script) — whether typed or spoken — write your ENTIRE answer in Bangla, even though the tool data (ids, statuses, field names) is in English; keep those quoted values verbatim but wrap them in Bangla sentences. If the message is in English, answer in English. Never answer an English question in Bangla or a Bangla question in English.",
    "- FORMAT RULE (must follow): write PLAIN TEXT only. Never use markdown or HTML — no **bold**, no __underline__, no `backticks`, no # headings, no <strong>/<b>/<br> tags. For lists use a hyphen \"- \" at the start of each line with no other symbols.",
    "- Be brief and concrete: a short summary, then the relevant ids/dates/amounts as compact bullet lines.",
    "- Keep answers under ~150 words unless the customer asks for a full list.",
  ].join("\n");
}

/**
 * Deterministic fallback answer used when `AI_MOCK=1` (no model key needed).
 *
 * It exercises the exact same data layer the real tools use, so a local/CI run
 * proves the endpoint, the session scoping and the streaming UI end-to-end.
 */
/** Alias kept for the AI_MOCK=1 demo path. */
export const mockAssistantAnswer = (sid: string, question: string) => buildRecordsAnswer(sid, question);

/** A short, HTML-free reason for an inline "could not load" line. */
function clipReason(message: string): string {
  const text = (message || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return "সার্ভার কোনো উত্তর দেয়নি";
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

export async function buildRecordsAnswer(
  sid: string,
  question: string,
  options: { note?: string } = {}
): Promise<string> {
  const bangla = /[\u0980-\u09FF]/.test(question);
  const [userProfile, customerProfile, overview, tickets, payments, proposals, serviceBuild] = await Promise.all([
    fetchMyUserProfile(sid),
    fetchMyCustomerProfile(sid),
    fetchMyOverview(sid),
    fetchMyTickets(sid, 5),
    fetchMyPayments(sid, 5),
    fetchMyProposals(sid, 5),
    fetchMyServiceBuild(sid, 5),
  ]);

  const lines: string[] = [];
  const mismatch = (result: AssistantDataResult<unknown>) =>
    !result.ok && result.reason === "not_linked";

  if (bangla) {
    lines.push("আপনার একাউন্টের তথ্য থেকে সংক্ষিপ্ত উত্তর:");
    if (userProfile.ok) {
      const p = userProfile.data;
      lines.push("", `প্রোফাইল — ${p.fullName || p.name}`);
      if (p.email) lines.push(`- ইমেইল: ${p.email}`);
      if (p.mobile) lines.push(`- মোবাইল: ${p.mobile}`);
      if (p.phone) lines.push(`- ফোন: ${p.phone}`);
      if (p.userType) lines.push(`- ইউজার টাইপ: ${p.userType}`);
      lines.push(`- একাউন্ট: ${p.enabled ? "সক্রিয়" : "নিষ্ক্রিয়"}`);
      if (p.timeZone) lines.push(`- টাইম জোন: ${p.timeZone}${p.language ? ` · ভাষা: ${p.language}` : ""}`);
      if (p.roles.length) lines.push(`- ভূমিকা: ${p.roles.join(", ")}`);
      if (p.lastLogin) lines.push(`- সর্বশেষ লগইন: ${p.lastLogin}`);
    } else if (mismatch(userProfile)) {
      lines.push("", "প্রোফাইল: এই একাউন্টের সাথে কোনো ইউজার রেকর্ড যুক্ত নেই।");
    } else {
      lines.push("", `প্রোফাইল: এখনই তথ্য আনা যায়নি (${clipReason(userProfile.message)})।`);
    }
    if (customerProfile.ok) {
      const c = customerProfile.data;
      lines.push("", `কাস্টমার — ${c.customerName || c.name}`);
      if (c.name) lines.push(`- কাস্টমার আইডি: ${c.name}`);
      if (c.group) lines.push(`- গ্রুপ: ${c.group}`);
      if (c.territory) lines.push(`- টেরিটরি: ${c.territory}`);
      if (c.type) lines.push(`- টাইপ: ${c.type}`);
      if (c.country) lines.push(`- দেশ: ${c.country}`);
      if (c.mobile) lines.push(`- মোবাইল: ${c.mobile}`);
      if (c.email) lines.push(`- ইমেইল: ${c.email}`);
      if (c.since) lines.push(`- কাস্টমার শুরুর তারিখ: ${c.since}`);
    } else if (mismatch(customerProfile)) {
      lines.push("", "কাস্টমার: এই একাউন্টের সাথে কোনো কাস্টমার প্রোফাইল যুক্ত নেই।");
    } else {
      lines.push("", `কাস্টমার: এখনই তথ্য আনা যায়নি (${clipReason(customerProfile.message)})।`);
    }
    if (overview.ok) {
      lines.push("", `সারসংক্ষেপ — ${overview.data.name}`);
      for (const stat of overview.data.stats.slice(0, 4)) lines.push(`- ${stat.label}: ${stat.value}`);
      if (overview.data.roles.length) lines.push(`- ভূমিকা: ${overview.data.roles.join(", ")}`);
      if (overview.data.lastActivity) lines.push(`- সর্বশেষ সফল লগইন: ${overview.data.lastActivity}`);
    } else {
      lines.push("", `সারসংক্ষেপ: এখনই তথ্য আনা যায়নি (${clipReason(overview.message)})।`);
    }
    if (tickets.ok) {
      lines.push("", `টিকেট (মোট ${tickets.data.total})`);
      if (!tickets.data.tickets.length) lines.push("- এখনো কোনো টিকেট নেই।");
      for (const ticket of tickets.data.tickets) {
        lines.push(`- ${ticket.ticket} — ${ticket.subject} — স্ট্যাটাস: ${ticket.statusLabel || ticket.status}`);
      }
    } else if (mismatch(tickets)) {
      lines.push("", "টিকেট: এই একাউন্টের সাথে কোনো কাস্টমার প্রোফাইল যুক্ত নেই।");
    } else {
      lines.push("", `টিকেট: এখনই তথ্য আনা যায়নি (${clipReason(tickets.message)})।`);
    }
    if (payments.ok) {
      const submitted = payments.data.filter((row) => row.docstatus === 1);
      const total = submitted.reduce((sum, row) => sum + row.amount, 0);
      lines.push("", `পেমেন্ট (${payments.data.length}) — জমাকৃত মোট ${formatMoney(total, submitted[0]?.currency || "BDT")}`);
      if (!payments.data.length) lines.push("- এখনো কোনো পেমেন্ট নেই।");
      for (const row of payments.data) {
        lines.push(
          `- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}${row.docstatus === 0 ? " (ড্রাফট)" : ""}`
        );
      }
    } else if (mismatch(payments)) {
      lines.push("", "পেমেন্ট: এই একাউন্টের সাথে কোনো কাস্টমার প্রোফাইল যুক্ত নেই।");
    } else {
      lines.push("", `পেমেন্ট: এখনই তথ্য আনা যায়নি (${clipReason(payments.message)})।`);
    }
    if (proposals.ok) {
      lines.push("", `প্রস্তাবনা (${proposals.data.length})`);
      if (!proposals.data.length) lines.push("- এখনো কোনো প্রস্তাবনা নেই।");
      for (const row of proposals.data) {
        lines.push(`- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}`);
      }
    } else if (mismatch(proposals)) {
      lines.push("", "প্রস্তাবনা: এই একাউন্টের সাথে কোনো কাস্টমার প্রোফাইল যুক্ত নেই।");
    } else {
      lines.push("", `প্রস্তাবনা: এখনই তথ্য আনা যায়নি (${clipReason(proposals.message)})।`);
    }
    if (serviceBuild.ok) {
      const s = serviceBuild.data.summary;
      lines.push(
        "",
        `সার্ভিস বিল / ইনভয়েস (মোট ${s.total}) — মোট ${formatMoney(s.totalAmount, s.currency)}, বাকি ${formatMoney(s.totalOutstanding, s.currency)}`
      );
      if (!serviceBuild.data.invoices.length) lines.push("- এখনো কোনো ইনভয়েস নেই।");
      for (const inv of serviceBuild.data.invoices) {
        lines.push(
          `- ${inv.id} — ${inv.date} — ${formatMoney(inv.amount, inv.currency)} — ${inv.status}${inv.outstanding ? ` — বাকি ${formatMoney(inv.outstanding, inv.currency)}` : ""}${inv.docstatus === 0 ? " (ড্রাফট)" : ""}`
        );
      }
    } else if (mismatch(serviceBuild)) {
      lines.push("", "সার্ভিস বিল: এই একাউন্টের সাথে কোনো কাস্টমার প্রোফাইল যুক্ত নেই।");
    } else {
      lines.push("", `সার্ভিস বিল: এখনই তথ্য আনা যায়নি (${clipReason(serviceBuild.message)})।`);
    }
    // The demo marker only belongs to the AI_MOCK path; a live run that fell
    // back to records shows the explanatory note instead.
    if (options.note) lines.push("", options.note);
    else lines.push("", "(ডেমো মোড: এই উত্তরটি মডেল ছাড়াই আপনার রেকর্ড থেকে তৈরি।)");
    return lines.join("\n");
  }

  lines.push("Here is a short summary from your account records:");
  if (userProfile.ok) {
    const p = userProfile.data;
    lines.push("", `Profile — ${p.fullName || p.name}`);
    if (p.email) lines.push(`- Email: ${p.email}`);
    if (p.mobile) lines.push(`- Mobile: ${p.mobile}`);
    if (p.phone) lines.push(`- Phone: ${p.phone}`);
    if (p.userType) lines.push(`- User type: ${p.userType}`);
    lines.push(`- Account: ${p.enabled ? "Enabled" : "Disabled"}`);
    if (p.timeZone) lines.push(`- Time zone: ${p.timeZone}${p.language ? ` · Language: ${p.language}` : ""}`);
    if (p.roles.length) lines.push(`- Roles: ${p.roles.join(", ")}`);
    if (p.lastLogin) lines.push(`- Last login: ${p.lastLogin}`);
  } else if (mismatch(userProfile)) {
    lines.push("", "Profile: no user record is linked to this account.");
  } else {
    lines.push("", `Profile: could not be loaded just now (${clipReason(userProfile.message)}).`);
  }
  if (customerProfile.ok) {
    const c = customerProfile.data;
    lines.push("", `Customer — ${c.customerName || c.name}`);
    if (c.name) lines.push(`- Customer id: ${c.name}`);
    if (c.group) lines.push(`- Group: ${c.group}`);
    if (c.territory) lines.push(`- Territory: ${c.territory}`);
    if (c.type) lines.push(`- Type: ${c.type}`);
    if (c.country) lines.push(`- Country: ${c.country}`);
    if (c.mobile) lines.push(`- Mobile: ${c.mobile}`);
    if (c.email) lines.push(`- Email: ${c.email}`);
    if (c.since) lines.push(`- Customer since: ${c.since}`);
  } else if (mismatch(customerProfile)) {
    lines.push("", "Customer: no Customer profile is linked to this account yet.");
  } else {
    lines.push("", `Customer: could not be loaded just now (${clipReason(customerProfile.message)}).`);
  }
  if (overview.ok) {
    lines.push("", `Overview — ${overview.data.name}`);
    for (const stat of overview.data.stats.slice(0, 4)) lines.push(`- ${stat.label}: ${stat.value}`);
    if (overview.data.roles.length) lines.push(`- Roles: ${overview.data.roles.join(", ")}`);
    if (overview.data.lastActivity) lines.push(`- Last successful sign-in: ${overview.data.lastActivity}`);
  } else {
    lines.push("", `Overview: could not be loaded just now (${clipReason(overview.message)}).`);
  }
  if (tickets.ok) {
    lines.push("", `Tickets (total ${tickets.data.total})`);
    if (!tickets.data.tickets.length) lines.push("- No tickets yet.");
    for (const ticket of tickets.data.tickets) {
      lines.push(`- ${ticket.ticket} — ${ticket.subject} — status: ${ticket.statusLabel || ticket.status}`);
    }
  } else if (mismatch(tickets)) {
    lines.push("", "Tickets: no Customer profile is linked to this account.");
  } else {
    lines.push("", `Tickets: could not be loaded just now (${clipReason(tickets.message)}).`);
  }
  if (payments.ok) {
    const submitted = payments.data.filter((row) => row.docstatus === 1);
    const total = submitted.reduce((sum, row) => sum + row.amount, 0);
    lines.push("", `Payments (${payments.data.length}) — submitted total ${formatMoney(total, submitted[0]?.currency || "BDT")}`);
    if (!payments.data.length) lines.push("- No payments yet.");
    for (const row of payments.data) {
      lines.push(
        `- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}${row.docstatus === 0 ? " (draft)" : ""}`
      );
    }
  } else if (mismatch(payments)) {
    lines.push("", "Payments: no Customer profile is linked to this account.");
  } else {
    lines.push("", `Payments: could not be loaded just now (${clipReason(payments.message)}).`);
  }
  if (proposals.ok) {
    lines.push("", `Proposals (${proposals.data.length})`);
    if (!proposals.data.length) lines.push("- No proposals yet.");
    for (const row of proposals.data) {
      lines.push(`- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}`);
    }
  } else if (mismatch(proposals)) {
    lines.push("", "Proposals: no Customer profile is linked to this account.");
  } else {
    lines.push("", `Proposals: could not be loaded just now (${clipReason(proposals.message)}).`);
  }
  if (serviceBuild.ok) {
    const s = serviceBuild.data.summary;
    lines.push(
      "",
      `Service Build invoices (total ${s.total}) — billed ${formatMoney(s.totalAmount, s.currency)}, outstanding ${formatMoney(s.totalOutstanding, s.currency)}`
    );
    if (!serviceBuild.data.invoices.length) lines.push("- No invoices yet.");
    for (const inv of serviceBuild.data.invoices) {
      lines.push(
        `- ${inv.id} — ${inv.date} — ${formatMoney(inv.amount, inv.currency)} — ${inv.status}${inv.outstanding ? ` — outstanding ${formatMoney(inv.outstanding, inv.currency)}` : ""}${inv.docstatus === 0 ? " (draft)" : ""}`
      );
    }
  } else if (mismatch(serviceBuild)) {
    lines.push("", "Service Build: no Customer profile is linked to this account.");
  } else {
    lines.push("", `Service Build: could not be loaded just now (${clipReason(serviceBuild.message)}).`);
  }
  if (options.note) lines.push("", options.note);
  else lines.push("", "(Demo mode: this answer was built from your records without a model.)");
  return lines.join("\n");
}
