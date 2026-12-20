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
  createMyTicket,
  fetchMyCustomerProfile,
  fetchMyOverview,
  fetchMyPaymentEntries,
  fetchMyProposals,
  fetchMyServiceBuild,
  fetchMyTickets,
  fetchMyUserProfile,
  fetchTicketEligibility,
  fetchTicketFormOptions,
  formatMoney,
  reportAssistantFailure,
  uploadAssistantAttachment,
  type AssistantDataResult,
} from "@/lib/assistant/data";
import type { AssistantFileBlob } from "@/lib/assistant/attachments";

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
    "  ALL PAGES / OLDEST payment entries: the tool reads the customer's WHOLE payment history (list_mine returns",
    "  every entry — there is no page ceiling); 'total' is the real account-wide count while the rows are one page",
    "  (limit up to 100 per page). The ERP lists payment entries newest-first, so the OLDEST entries are NOT on",
    "  page 1 — for 'oldest payment', 'first payment', 'when did I first pay' pass order:'oldest' (sorts the whole",
    "  account oldest-first), or page:2, page:3 … while has_more is true. Answer HOW MANY / total paid from",
    "  'total' and 'paid_total' (whole account), never by counting the returned rows. NEVER say a payment entry",
    "  does not exist because it was not in the first page of results. These are always the signed-in user's own",
    "  entries, never another customer's.",
    "- A customer's 'Tickets' are Help Desk tickets — the SAME rows the Help Desk board",
    "  (/clientDashboard/help-desk) and /helpdesk/tickets show, scoped to THIS customer only (never another",
    "  user's tickets). For ANY ticket question —",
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
    "  OLDEST / NEWEST tickets: the ERP lists tickets by last update, so the oldest ones are NOT on page 1 — pass",
    "  order:'oldest' (or order:'newest') to getMyTickets; it reads EVERY page of the account and sorts by created",
    "  date. To read further pages of the normal list, call getMyTickets again with page:2, page:3 … while the",
    "  response says hasMore:true (limit up to 100 per page). When the customer asks about a ticket past the first",
    "  page ('oldest tickets', 'the ticket I opened first', 'all my tickets'), keep paging until you find it or",
    "  hasMore is false — NEVER say a ticket does not exist because it was not in the first page of results.",
    "- For ANY question the customer asks about THEMSELVES — their own name, email, phone/mobile, account",
    "  status, language or time zone — call getMyUserProfile (the signed-in user's own User record). For",
    "  their own customer details (customer id, customer group, territory, customer type, contact",
    "  email/mobile) call getMyCustomerProfile. Both ALWAYS return the signed-in user's own records and",
    "  can never read another person's — if a tool says not_linked, say the account has no Customer",
    "  profile linked yet.",
    "- Statuses and amounts come from the tools; quote them exactly (e.g. id, ৳12,500.00 BDT, dates as given).",
    "- TICKET CREATION — the ONLY action you can take: you can create a new Help Desk ticket, and ONLY for a",
    "  CUSTOMER account (a Website User / Customer role account; no pre-linked Customer record is needed — the ERP",
    "  creates and links the Contact + HD Customer at creation). Follow these steps exactly, in order:",
    "  1. When the customer asks to create / open / raise / submit a new ticket (e.g. 'create a ticket',",
    "     'নতুন টিকেট খুলতে চাই', 'complaint submit করব'), call getTicketFormOptions FIRST.",
    "     It returns can_create_ticket, the customer's prefilled name/email/mobile, and the ERP's configured",
    "     categories, priorities and departments.",
    "  2. If can_create_ticket is false (the account is not a Website User / customer account), do NOT call",
    "     createMyTicket. Tell the customer politely that tickets here are created only from a customer account",
    "     and that they can use the Help Desk panel (/clientDashboard/help-desk/new) when signed in as a customer.",
    "  3. If can_create_ticket is true, ask the Help Desk 'New Ticket' form questions (/clientDashboard/help-desk/new)",
    "     ONE AT A TIME: send exactly ONE question in a message, then STOP and wait for the customer's answer.",
    "     NEVER ask two questions, and NEVER list several questions or labels, in the same message. Ask in the",
    "     customer's language, using the FORM'S OWN FIELD LABELS from the tool's labels object, with the choices",
    "     listed exactly as the tool returned them (Bangla labels: আপনার নাম, ইমেইল, মোবাইল নম্বর, যোগাযোগের",
    "     পছন্দের মাধ্যম, বিষয়, ক্যাটাগরি, প্রায়োরিটি, বিভাগ, সমস্যার বিবরণ, অতিরিক্ত (ঐচ্ছিক) — English: Your name,",
    "     Email, Mobile number, Preferred contact method, Subject, Category, Priority, Department, Problem",
    "     description, Additional (optional)), in this order, one per message:",
    "     a) Name for the ticket — show the prefilled name and ask if it is right (say yes) or give a new name.",
    "     b) Email — show the prefilled email and ask if it is right or give a different one.",
    "     c) Mobile number — show the prefilled mobile and ask if it is right or give a different one.",
    "     d) Preferred contact method — they must pick: mobile, email or both.",
    "     e) Subject — a short one-line title, at least 4 characters.",
    "     f) Category — they must pick ONE of the categories returned by getTicketFormOptions.",
    "     g) Priority — they must pick ONE of the priorities returned by getTicketFormOptions.",
    "     h) Department — they must pick ONE of the departments returned by getTicketFormOptions.",
    "     i) Problem description — the full problem or request, at least 15 characters.",
    "     j) অতিরিক্ত (ঐচ্ছিক) / Additional (optional) — ask it as its OWN yes/no question: 'অতিরিক্ত তথ্য দিতে চান?' / 'Would you",
    "        like to add any additional info?'. If the customer says no, move on. If the customer says yes, ask",
    "        TWO more questions, one per message: first 'যে পেজে সমস্যা হয়েছে' (the page where the problem",
    "        happened — a page name or link), then 'স্ক্রিনশট / সংযুক্তি' (screenshot / attachment). These are",
    "        REAL ticket fields: pass the page as relatedRoute to createMyTicket, and for the screenshot tell",
    "        the customer they can attach the file RIGHT HERE in this chat with the paperclip (📎) button —",
    "        attachments sent in this chat are uploaded and attached to the ticket automatically; never tell",
    "        them to open the Help Desk form for it. If they only describe it or say none, pass that text as",
    "        additionalInfo. Never make it required and never ask it twice.",
    "     Never invent categories, priorities or departments — only offer the values from the tool.",
    "     CRITICAL: pass to createMyTicket EXACTLY the category, priority and department the customer chose —",
    "     the customer's own words win over your judgement. If they said 'priority low' pass the Low priority",
    "     from the list; if they said 'ক্যাটাগরি Question' pass Question — NEVER substitute a 'sensible' default",
    "     such as Medium or Bug, and never round a choice to something else.",
    "  4. STRICT ONE-QUESTION-AT-A-TIME: after a question, do NOT ask the next question until the customer has",
    "     answered the one you just asked. One question in the message, then wait. The customer answers BY VOICE",
    "     (their speech is transcribed to text), so the whole flow is voice-controlled: NEVER ask them to type,",
    "     write, copy or press anything — no codes, no 'type YES', no 'লিখুন হ্যাঁ'; every question must be",
    "     answerable just by speaking.",
    "  4a. NEVER repeat a question the customer already answered in this conversation. Keep a running list of",
    "     the answers given so far; when a required answer is missing or invalid (e.g. a category not from the",
    "     offered list), ask ONLY that one question again, never re-listing the items already answered.",
    "  5. When every item is present and valid, ask ONE short confirmation question answerable by voice, e.g.",
    "     'আমি এখন টিকেটটি তৈরি করব — হ্যাঁ বলুন' or 'Shall I create the ticket now? Say yes or no.'. Any",
    "     spoken or typed yes — হ্যাঁ, জি, আচ্ছা, ঠিক আছে, হুম, yes, yeah, ok, okay, sure, go ahead — counts:",
    "     call createMyTicket ONCE at once with the final values (never ask for a second confirmation). If",
    "     they say no or change a detail, adjust it and confirm again.",
    "     When it returns created: true, tell the customer the ticket id, subject, category, priority, department",
    "     and status it returned — the ticket appears in the Help Desk list (/helpdesk/tickets) linked to their",
    "     customer account. Never say a ticket was created unless createMyTicket returned created: true; if it",
    "     returned an error, say the ticket could not be created and quote its message plainly.",
    "- You cannot submit, pay, cancel or change anything ELSE. For any other action, point the customer to",
    "  the relevant panel (Help Desk for tickets, Payments for paying, Proposals for orders).",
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
  // Oldest-first questions must be answered from the END of the account (the ERP
  // lists by last update), so ask the fetcher for order:'oldest' — it walks every
  // page of the customer's tickets instead of stopping at page 1.
  const asksOldest =
    /\bold(?:est|er)?\b|\bearliest\b|\bfirst\s+(?:ticket|issue|complaint|payment)\b/i.test(question) ||
    /পুরনো|পুরাতন|পুরোনো|পুরানো/.test(question);
  const [userProfile, customerProfile, overview, tickets, payments, proposals, serviceBuild] = await Promise.all([
    fetchMyUserProfile(sid),
    fetchMyCustomerProfile(sid),
    fetchMyOverview(sid),
    fetchMyTickets(sid, 5, "all", { order: asksOldest ? "oldest" : "recent" }),
    // Payment entries: list_mine returns the WHOLE account — order decides which
    // end of the history the summary shows (oldest = first payment ever made).
    fetchMyPaymentEntries(sid, { limit: 5, status: "all", order: asksOldest ? "oldest" : "recent" }),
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
      lines.push("", `টিকেট (মোট ${tickets.data.total})${asksOldest ? " — সবচেয়ে পুরনো আগে" : ""}`);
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
      const payRows = payments.data.rows;
      const s = payments.data.summary;
      lines.push(
        "",
        `পেমেন্ট (মোট ${payments.data.total})${asksOldest ? " — সবচেয়ে পুরনো আগে" : ""} — জমাকৃত মোট ${formatMoney(s.paidTotal, s.currency)}`
      );
      if (!payRows.length) lines.push("- এখনো কোনো পেমেন্ট নেই।");
      for (const row of payRows) {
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
    lines.push("", `Tickets (total ${tickets.data.total})${asksOldest ? " — oldest first" : ""}`);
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
    const payRows = payments.data.rows;
    const s = payments.data.summary;
    lines.push(
      "",
      `Payments (total ${payments.data.total})${asksOldest ? " — oldest first" : ""} — submitted total ${formatMoney(s.paidTotal, s.currency)}`
    );
    if (!payRows.length) lines.push("- No payments yet.");
    for (const row of payRows) {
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


/* -------------------------------------------------------------------------- */
/* AI_MOCK=1 deterministic ticket-creation flow                                */
/* -------------------------------------------------------------------------- */

/** One turn of the transcript the mock path inspects (role + plain text). */
export interface AssistantMockTurn {
  role: string;
  text: string;
  /** File names the user attached on this turn (data-URL parts stripped). */
  files?: string[];
}

const TICKET_INTENT_EN =
  /\b(?:create|raise|submit|file|log|make|add)\s+(?:a\s+|an\s+|me\s+a\s+)?(?:new\s+|support\s+)?ticket\b|\bnew\s+ticket\b|\bopen\s+(?:a\s+)?(?:new\s+)?ticket\b/i;
const TICKET_INTENT_BN =
  /নতুন\s+টিকেট|টিকেট(?:\s*টা|\s*টি)?\s*(?:খুলতে|খুলব|খুলো|খোলো|করতে|করব|বানাতে|দাখিল|জমা)/;

/** True when the message asks to create / open a brand-new ticket. */
export function isTicketCreationIntent(text: string): boolean {
  return TICKET_INTENT_EN.test(text) || TICKET_INTENT_BN.test(text);
}

type ParsedTicketFields = {
  name?: string;
  email?: string;
  mobile?: string;
  preferredContact?: string;
  subject?: string;
  ticketType?: string;
  priority?: string;
  department?: string;
  description?: string;
  extra?: string;
};

const TICKET_FIELD_ALIASES: Record<string, keyof ParsedTicketFields> = {
  name: "name",
  "full name": "name",
  "your name": "name",
  "customer name": "name",
  "আপনার নাম": "name",
  "নাম": "name",
  email: "email",
  "e-mail": "email",
  "ইমেইল": "email",
  "ইমেল": "email",
  mobile: "mobile",
  "mobile number": "mobile",
  "mobile no": "mobile",
  phone: "mobile",
  "phone number": "mobile",
  "মোবাইল": "mobile",
  "মোবাইল নম্বর": "mobile",
  "ফোন": "mobile",
  "ফোন নম্বর": "mobile",
  "preferred contact": "preferredContact",
  "preferred contact method": "preferredContact",
  "contact preference": "preferredContact",
  preferred: "preferredContact",
  contact: "preferredContact",
  "how to contact": "preferredContact",
  "যোগাযোগ": "preferredContact",
  "পছন্দের যোগাযোগ": "preferredContact",
  "যোগাযোগের পছন্দের মাধ্যম": "preferredContact",
  subject: "subject",
  "বিষয়": "subject",
  "টিকেটের বিষয়": "subject",
  "শিরোনাম": "subject",
  category: "ticketType",
  "ticket type": "ticketType",
  type: "ticketType",
  "ক্যাটাগরি": "ticketType",
  "টিকেট টাইপ": "ticketType",
  "ধরন": "ticketType",
  priority: "priority",
  "প্রায়োরিটি": "priority",
  "গুরুত্ব": "priority",
  "অগ্রাধিকার": "priority",
  department: "department",
  team: "department",
  "বিভাগ": "department",
  "ডিপার্টমেন্ট": "department",
  "টিম": "department",
  description: "description",
  problem: "description",
  details: "description",
  "problem description": "description",
  "বিবরণ": "description",
  "বিস্তারিত": "description",
  "সমস্যা": "description",
  "বর্ণনা": "description",
  "সমস্যার বিবরণ": "description",
  extra: "extra",
  "additional": "extra",
  "additional (optional)": "extra",
  "additional info": "extra",
  additionalinfo: "extra",
  other: "extra",
  "অতিরিক্ত": "extra",
  "অতিরিক্ত (ঐচ্ছিক)": "extra",
  "অতিরিক্ত তথ্য": "extra",
  "অতিরিক্ত তথ্য (ঐচ্ছিক)": "extra",
};

function cleanFieldValue(raw: string): string {
  return raw
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Parse "Label: value" lines (and a multi-line Description) from a message. */
function parseTicketFields(text: string): { fields: ParsedTicketFields; found: number } {
  const fields: ParsedTicketFields = {};
  let collecting = false;
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const match = line.match(/^\s*(?:[-•*]\s*|\d+[.)]\s*)?([^:：]{1,48}?)\s*[:：]\s*(.*)$/);
    if (match) {
      const key = cleanFieldValue(match[1]).toLowerCase();
      const value = cleanFieldValue(match[2]);
      const field = TICKET_FIELD_ALIASES[key];
      if (field) {
        collecting = field === "description";
        if (value) {
          if (field === "description") fields.description = values(fields.description, value);
          else fields[field] = value;
        }
        continue;
      }
    }
    if (collecting) {
      const extra = line.trim();
      if (extra) fields.description = values(fields.description, extra);
    }
  }
  return { fields, found: Object.keys(fields).length };
}

function values(existing: string | undefined, next: string): string {
  return existing ? `${existing}\n${next}` : next;
}

function normalizePreferredContact(raw: string | undefined): "mobile" | "email" | "both" | "" {
  const text = (raw || "").toLowerCase();
  if (!text) return "";
  if (/both|দুটো|দুই|উভয়/.test(text)) return "both";
  if (/(mobile|phone|sms|মোবাইল|ফোন)/.test(text) && /(email|e-mail|mail|ইমেইল|ইমেল)/.test(text)) return "both";
  if (/(email|e-mail|mail|ইমেইল|ইমেল)/.test(text)) return "email";
  if (/(mobile|phone|sms|মোবাইল|ফোন)/.test(text)) return "mobile";
  return "";
}

function matchOption(raw: string | undefined, options: string[]): string {
  const value = (raw || "").trim();
  if (!value) return "";
  if (!options.length) return value;
  const lower = value.toLowerCase();
  const exact = options.find((option) => option.toLowerCase() === lower);
  if (exact) return exact;
  const partial = options.find(
    (option) => option.toLowerCase().includes(lower) || lower.includes(option.toLowerCase())
  );
  return partial || "";
}

const TICKET_QUESTION_MARKERS = ["নতুন টিকেট তৈরির জন্য", "To create a new ticket"];
const TICKET_CONFIRM_MARKERS = ["আমি এখন টিকেটটি তৈরি করব", "Shall I create the ticket now"];

const SPOKEN_YES = ["হ্যাঁ", "হ্যা", "জি", "জ্বি", "আচ্ছা", "ঠিক আছে", "হুম", "হা", "তৈরি করুন", "করুন", "yes", "yeah", "yep", "yup", "ok", "okay", "sure", "go ahead", "create it", "create", "do it", "confirm"];
const SPOKEN_NO = ["না", "নাই", "no", "nope", "cancel", "বাতিল", "থাক", "stop", "don't", "dont", "later"];

const spokenWords = (text: string) =>
  text.trim().toLowerCase().replace(/[\s.!।,?]+$/g, "").replace(/\s+/g, " ");
const spokenHas = (text: string, words: string[]) =>
  words.some((word) => text === word || text.startsWith(`${word} `) || text.endsWith(` ${word}`));
/** A voice confirmation turn: a short spoken yes (হ্যাঁ / yes / ok …). */
function spokenAffirmative(text: string): boolean {
  const t = spokenWords(text);
  if (!t || t.length > 60) return false;
  if (spokenHas(t, SPOKEN_NO)) return false;
  return spokenHas(t, SPOKEN_YES);
}

// ---------- One-question-at-a-time ticket interview (AI_MOCK=1) ----------
type TicketQuestionKey =
  | "name"
  | "email"
  | "mobile"
  | "preferredContact"
  | "subject"
  | "ticketType"
  | "priority"
  | "department"
  | "description"
  | "extraAsk"
  | "extraPage"
  | "extraShot";

/** Markers of each mock question — a fixed phrase in the question copy below. */
const TICKET_QUESTION_MARKERS_BY_KEY: Array<[TicketQuestionKey, string[]]> = [
  ["extraAsk", ["অতিরিক্ত তথ্য দিতে চান", "add any additional info"]],
  ["extraPage", ["যে পেজে সমস্যা হয়েছে সেটি বলুন", "Which page did the problem happen on"]],
  ["extraShot", ["স্ক্রিনশট / সংযুক্তি আছে কি", "screenshot / attachment"]],
  ["name", ["আপনার নাম কী", "What is your name?"]],
  ["email", ["আপনার ইমেইল ঠিকানা কী", "What is your email address"]],
  ["mobile", ["আপনার মোবাইল নম্বর কী", "What is your mobile number"]],
  ["preferredContact", ["যোগাযোগের পছন্দের মাধ্যম কোনটি", "Which is your preferred contact method"]],
  ["subject", ["টিকেটের বিষয় কী", "What is the ticket subject"]],
  ["ticketType", ["ক্যাটাগরি কোনটি", "Which category is it"]],
  ["priority", ["প্রায়োরিটি কোনটি", "Which priority is it"]],
  ["department", ["বিভাগ কোনটি", "Which department is it"]],
  ["description", ["সমস্যার বিবরণ বলুন", "Please describe the problem"]],
];

function detectTicketQuestion(text: string): TicketQuestionKey | null {
  for (const [key, markers] of TICKET_QUESTION_MARKERS_BY_KEY) {
    if (markers.some((marker) => text.includes(marker))) return key;
  }
  return null;
}

// ---------- Deterministic ticket choices for the LIVE model path ------------
// The live model fills the createMyTicket tool arguments itself and can drift
// from what the customer actually answered (customer says Priority: Low → the
// ticket comes out Medium; ক্যাটাগরি Question → Bug). The customer's own answer
// is authoritative: the tool re-derives category / priority / department from
// the transcript and overrides the model's pick before writing to the ERP.

const CHOICE_NOISE = new Set([
  // English filler / label words
  "my", "the", "is", "it", "its", "it's", "should", "be", "will", "set", "make", "to", "a", "an",
  "please", "and", "for", "of", "in", "this", "ticket", "category", "type", "priority", "level",
  "department", "team", "kind", "want", "keep", "use", "take", "choose", "select", "i", "would",
  "like", "as", "with", "very", "so",
  // Bangla filler / label words
  "আমার", "আমি", "এটা", "এটি", "এটার", "এটির", "এই", "হলো", "হল", "হবে", "কর", "করুন", "করে",
  "দয়া", "প্রায়োরিটি", "ক্যাটাগরি", "ক্যাটাগরী", "টাইপ", "বিভাগ", "এবং", "একটা", "একটি", "টা",
  "টি", "নিতে", "চাই", "রাখুন", "দিন", "হিসেবে", "অনুযায়ী", "যেমন",
]);

/** Bangla words a customer may say for an option name (asked priority/category). */
const CHOICE_HINTS: Record<string, string[]> = {
  low: ["কম", "নিচু", "নিম্ন", "লো", "লঘু"],
  medium: ["মাঝারি", "মধ্যম", "মাঝামাঝি"],
  high: ["উচ্চ", "বেশি", "হাই"],
  urgent: ["জরুরি", "জরুরী", "আর্জেন্ট", "তাৎক্ষণিক"],
  bug: ["বাগ", "ত্রুটি"],
  question: ["প্রশ্ন", "জিজ্ঞাসা", "জিজ্ঞাস"],
  "feature request": ["ফিচার", "ফিচার রিকোয়েস্ট", "নতুন ফিচার"],
};

/** A short spoken/typed answer → the exact option it names (or ""). */
function choiceOf(text: string, options: string[]): string {
  if (!options.length) return "";
  const cleaned = text
    .trim()
    .replace(/^[\s"'“”‘’\-•*\d.)]+/, "")
    .replace(/[\s.!।,?:：]+$/g, "")
    .toLowerCase();
  if (!cleaned || cleaned.length > 60) return "";
  const words = cleaned.split(/\s+/).filter((word) => word && !CHOICE_NOISE.has(word));
  if (!words.length || words.length > 3) return "";
  const joined = words.join(" ");
  const exact = options.find((option) => option.toLowerCase() === joined);
  if (exact) return exact;
  // Bangla word for an option ("কম" → Low) — only when that option exists.
  for (const word of words) {
    for (const [english, hints] of Object.entries(CHOICE_HINTS)) {
      if (!hints.includes(word)) continue;
      const hit = options.find((option) => option.toLowerCase() === english);
      if (hit) return hit;
    }
  }
  // "very low" → last word names the option; only when it is unambiguous
  const last = words[words.length - 1];
  const lastHits = options.filter((option) => option.toLowerCase() === last);
  return lastHits.length === 1 ? lastHits[0] : "";
}

/** "ক্যাটাগরি Question" / "category: question" — the customer named the field. */
const CHOICE_LABEL_RE: Record<"ticketType" | "priority" | "department", RegExp> = {
  ticketType: /ক্যাটাগরি|ক্যাটাগরী|category|টাইপ|ধরন|টিকেট\s*টাইপ/i,
  priority: /প্রায়োরিটি|priority|গুরুত্ব|অগ্রাধিকার/i,
  department: /বিভাগ|department|ডিপার্টমেন্ট|টিম|team/i,
};

const CHOICE_LABEL_SRC: Record<"ticketType" | "priority" | "department", string> = {
  ticketType: "ক্যাটাগরি|ক্যাটাগরী|category|টিকেট\\s*টাইপ|টাইপ|ধরন|ticket\\s*type",
  priority: "প্রায়োরিটি|priority|গুরুত্ব|অগ্রাধিকার",
  department: "বিভাগ|ডিপার্টমেন্ট|department|টিম|team",
};

/**
 * An option named inside a longer sentence — "priority is low and category is
 * Question", "ক্যাটাগরি Question প্রায়োরিটি low", "low priority". Connector
 * words (is / হবে / as …) are skipped; the option must sit right next to its
 * field label and must not be glued to another word ("slow" ≠ "low").
 */
function inlineChoiceOf(
  text: string,
  options: string[],
  labelSource: string
): string {
  const sorted = [...options].sort((a, b) => b.length - a.length);
  const filler = "(?:\\s+[\\p{L}\\p{N}]{1,12}){0,3}\\s*[:=\\-–—]?\\s*";
  for (const option of sorted) {
    const escaped = option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const after = new RegExp(
      `(?:${labelSource})${filler}${escaped}(?![\\p{L}\\p{N}])`,
      "iu"
    );
    if (after.test(text)) return option;
    const before = new RegExp(
      `(?<![\\p{L}\\p{N}])${escaped}(?:\\s+[\\p{L}\\p{N}]{1,12}){0,2}\\s+(?:${labelSource})`,
      "iu"
    );
    if (before.test(text)) return option;
  }
  return "";
}

/** Which choice field the assistant's question was asking about (live copy). */
function askedChoiceField(assistantText: string): "ticketType" | "priority" | "department" | null {
  const detected = detectTicketQuestion(assistantText);
  if (detected === "ticketType" || detected === "priority" || detected === "department") return detected;
  const hits: Array<"ticketType" | "priority" | "department"> = [];
  if (CHOICE_LABEL_RE.priority.test(assistantText)) hits.push("priority");
  if (CHOICE_LABEL_RE.ticketType.test(assistantText)) hits.push("ticketType");
  if (CHOICE_LABEL_RE.department.test(assistantText) && !/department of/i.test(assistantText)) {
    hits.push("department");
  }
  return hits.length === 1 ? hits[0] : null;
}

/**
 * The customer's last explicit answers for category / priority / department,
 * re-derived from the transcript (user turns only). Used to override the live
 * model's createMyTicket picks so the ticket carries exactly what the customer
 * chose. Blank fields are left to the model (they are validated separately).
 */
export function resolveSpokenTicketChoices(
  turns: AssistantMockTurn[],
  options: { types: string[]; priorities: string[]; teams: string[] }
): { ticketType?: string; priority?: string; department?: string } {
  const out: { ticketType?: string; priority?: string; department?: string } = {};
  const fields: Array<["ticketType" | "priority" | "department", string[]]> = [
    ["ticketType", options.types],
    ["priority", options.priorities],
    ["department", options.teams],
  ];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn.role !== "user") continue;
    const text = (turn.text || "").trim();
    if (!text) continue;
    const labeled = parseTicketFields(text).fields;
    const asked =
      index > 0 && turns[index - 1].role === "assistant" ? askedChoiceField(turns[index - 1].text) : null;
    // 1) "Priority: Low" style explicit labels are always taken verbatim.
    for (const [key, list] of fields) {
      if (out[key] || !list.length) continue;
      const explicit =
        key === "ticketType" ? labeled.ticketType : key === "priority" ? labeled.priority : labeled.department;
      const value = explicit ? matchOption(explicit, list) : "";
      if (value) out[key] = value;
    }
    // 2) bare answers ("Low", "Question") — only for the field the assistant's
    //    question was about; if the question is unreadable, only when unique.
    //    An option written right next to its field label ("priority is low",
    //    "ক্যাটাগরি Question") is always accepted — the customer was explicit.
    const bareHits: Array<["ticketType" | "priority" | "department", string, boolean]> = [];
    for (const [key, list] of fields) {
      if (out[key] || !list.length) continue;
      const inline = inlineChoiceOf(text, list, CHOICE_LABEL_SRC[key]);
      if (inline) {
        bareHits.push([key, inline, true]);
        continue;
      }
      const value = choiceOf(text, list);
      if (value) bareHits.push([key, value, false]);
    }
    for (const [key, value, inline] of bareHits) {
      if (out[key]) continue;
      const named = CHOICE_LABEL_RE[key].test(text);
      if (inline || asked === key || named || (!asked && bareHits.length === 1)) out[key] = value;
    }
  }
  return out;
}

type TicketQuestionContext = {
  prefillName: string;
  prefillEmail: string;
  prefillMobile: string;
  types: string[];
  priorities: string[];
  teams: string[];
};

type TicketQuestionState = {
  fields: ParsedTicketFields;
  answered: Set<TicketQuestionKey>;
  extraChoice: "" | "yes" | "no";
  extraPage: string;
  extraShot: string;
  /** File names the user attached in this conversation (screenshot answer). */
  shotFiles: string[];
  awaiting: TicketQuestionKey | null;
  invalid: TicketQuestionKey | null;
  questionAsked: boolean;
  answerText: string;
};

const NONE_LIKE_RE = /^(?:নেই|নাই|কিছু\s*নেই|না|none|no|n\/a|nil|nothing|-|—)$/i;

/** "যে পেজে সমস্যা হয়েছে: /x" -> "/x" (bare answers may still carry a label). */
function stripExtraLabel(text: string): string {
  if (/^https?:\/\//i.test(text)) return text;
  const match = text.match(/^([^:：\n]{1,48})[:：]\s*(.+)$/);
  if (!match) return text;
  const key = match[1].trim().toLowerCase();
  if (/যে পেজে সমস্যা|স্ক্রিনশট|সংযুক্তি|page|screenshot|attachment/.test(key)) return match[2].trim();
  return text;
}

/** Copy for one interview question (the marker phrases above must stay intact). */
function ticketQuestionText(key: TicketQuestionKey, bangla: boolean, ctx: TicketQuestionContext): string {
  const types = ctx.types.join(", ");
  const priorities = ctx.priorities.join(", ");
  const teams = ctx.teams.join(", ");
  switch (key) {
    case "name":
      if (bangla) {
        return ctx.prefillName
          ? `আপনার নাম কী? (এখনকার নাম: ${ctx.prefillName} — ঠিক থাকলে "হ্যাঁ" বলুন, বদলাতে চাইলে নতুন নাম বলুন)`
          : "আপনার নাম কী?";
      }
      return ctx.prefillName
        ? `What is your name? (current name: ${ctx.prefillName} — say "yes" to keep it, or tell me a new name)`
        : "What is your name?";
    case "email":
      if (bangla) {
        return ctx.prefillEmail
          ? `আপনার ইমেইল ঠিকানা কী? (এখনকার ইমেইল: ${ctx.prefillEmail} — ঠিক থাকলে "হ্যাঁ" বলুন, বদলাতে চাইলে নতুন ইমেইল বলুন)`
          : "আপনার ইমেইল ঠিকানা কী?";
      }
      return ctx.prefillEmail
        ? `What is your email address? (current email: ${ctx.prefillEmail} — say "yes" to keep it, or tell me a different one)`
        : "What is your email address?";
    case "mobile":
      if (bangla) {
        return ctx.prefillMobile
          ? `আপনার মোবাইল নম্বর কী? (এখনকার নম্বর: ${ctx.prefillMobile} — ঠিক থাকলে "হ্যাঁ" বলুন, বদলাতে চাইলে নতুন নম্বর বলুন)`
          : "আপনার মোবাইল নম্বর কী?";
      }
      return ctx.prefillMobile
        ? `What is your mobile number? (current number: ${ctx.prefillMobile} — say "yes" to keep it, or tell me a different one)`
        : "What is your mobile number?";
    case "preferredContact":
      return bangla
        ? "যোগাযোগের পছন্দের মাধ্যম কোনটি — mobile, email নাকি both?"
        : "Which is your preferred contact method — mobile, email or both?";
    case "subject":
      return bangla
        ? "টিকেটের বিষয় কী? (সংক্ষিপ্ত শিরোনাম, কমপক্ষে ৪ অক্ষর)"
        : "What is the ticket subject? (a short title, at least 4 characters)";
    case "ticketType":
      return bangla ? `ক্যাটাগরি কোনটি? (একটি বাছুন: ${types})` : `Which category is it? (pick one: ${types})`;
    case "priority":
      return bangla ? `প্রায়োরিটি কোনটি? (একটি বাছুন: ${priorities})` : `Which priority is it? (pick one: ${priorities})`;
    case "department":
      return bangla ? `বিভাগ কোনটি? (একটি বাছুন: ${teams})` : `Which department is it? (pick one: ${teams})`;
    case "description":
      return bangla ? "সমস্যার বিবরণ বলুন (কমপক্ষে ১৫ অক্ষর)।" : "Please describe the problem (at least 15 characters).";
    case "extraAsk":
      return bangla
        ? "অতিরিক্ত (ঐচ্ছিক) — অতিরিক্ত তথ্য দিতে চান? (হ্যাঁ / না)"
        : "Additional (optional) — would you like to add any additional info? (yes / no)";
    case "extraPage":
      return bangla
        ? "যে পেজে সমস্যা হয়েছে সেটি বলুন (পেজের নাম বা লিংক)।"
        : "Which page did the problem happen on? (page name or link)";
    case "extraShot":
      return bangla
        ? 'স্ক্রিনশট / সংযুক্তি আছে কি? থাকলে এই চ্যাটেই ফাইলটি যুক্ত করুন (📎 আইকন) — অথবা নাম/বিবরণ লিখুন; না থাকলে "নেই" বলুন।'
        : 'Do you have a screenshot / attachment? Attach the file right here in this chat (paperclip icon) or describe it — or say "none".';
  }
}

/** Interpret one bare answer (no "Label:" prefix) to the question we just asked. */
function applyTicketAnswer(
  state: TicketQuestionState,
  key: TicketQuestionKey,
  raw: string,
  ctx: TicketQuestionContext
): void {
  const text = raw.trim();
  if (!text) return;
  const words = spokenWords(text);
  const yes = spokenAffirmative(text);
  const no = spokenHas(words, SPOKEN_NO) || NONE_LIKE_RE.test(text);
  const setField = (field: keyof ParsedTicketFields, value: string) => {
    state.fields[field] = value;
    state.answered.add(key);
  };
  switch (key) {
    case "name": {
      if (yes && ctx.prefillName) setField("name", ctx.prefillName);
      else if (!no) setField("name", cleanFieldValue(text));
      else state.invalid = key;
      break;
    }
    case "email": {
      if (yes && ctx.prefillEmail) {
        setField("email", ctx.prefillEmail);
        break;
      }
      const found = text.match(/[^\s@]+@[^\s@]+\.[^\s@]+/);
      if (found) setField("email", found[0]);
      else state.invalid = key;
      break;
    }
    case "mobile": {
      if (yes && ctx.prefillMobile) {
        setField("mobile", ctx.prefillMobile);
        break;
      }
      if (text.replace(/\D/g, "").length >= 10) setField("mobile", cleanFieldValue(text));
      else state.invalid = key;
      break;
    }
    case "preferredContact": {
      const value = normalizePreferredContact(text);
      if (value) setField("preferredContact", value);
      else state.invalid = key;
      break;
    }
    case "subject": {
      const value = cleanFieldValue(text);
      if (value.length >= 4 && value.length <= 140) setField("subject", value);
      else state.invalid = key;
      break;
    }
    case "ticketType":
    case "priority":
    case "department": {
      const options = key === "ticketType" ? ctx.types : key === "priority" ? ctx.priorities : ctx.teams;
      const match = matchOption(text, options);
      if (match) setField(key, match);
      else state.invalid = key;
      break;
    }
    case "description": {
      if (text.length >= 15 && text.length <= 8000) setField("description", text);
      else state.invalid = key;
      break;
    }
    case "extraAsk": {
      if (yes) {
        state.extraChoice = "yes";
        state.answered.add("extraAsk");
      } else if (no) {
        state.extraChoice = "no";
        state.answered.add("extraAsk");
      } else state.invalid = key;
      break;
    }
    case "extraPage": {
      state.extraPage = NONE_LIKE_RE.test(text) ? "" : cleanFieldValue(stripExtraLabel(text));
      state.answered.add("extraPage");
      break;
    }
    case "extraShot": {
      state.extraShot = NONE_LIKE_RE.test(text) ? "" : cleanFieldValue(stripExtraLabel(text));
      state.answered.add("extraShot");
      break;
    }
  }
}

/** The NEXT single question to ask, or null when every answer is present. */
function nextTicketQuestion(state: TicketQuestionState, ctx: TicketQuestionContext): TicketQuestionKey | null {
  const f = state.fields;
  if (!(f.name || "").trim()) return "name";
  if (!(f.email || "").trim() || !/@/.test(f.email || "")) return "email";
  if ((f.mobile || "").replace(/\D/g, "").length < 10) return "mobile";
  if (!normalizePreferredContact(f.preferredContact)) return "preferredContact";
  const subject = (f.subject || "").trim();
  if (subject.length < 4 || subject.length > 140) return "subject";
  if (!matchOption(f.ticketType, ctx.types)) return "ticketType";
  if (!matchOption(f.priority, ctx.priorities)) return "priority";
  if (!matchOption(f.department, ctx.teams)) return "department";
  const baseDesc = (f.description || "").trim();
  if (baseDesc.length < 15 || baseDesc.length > 8000) return "description";
  if (!state.answered.has("extraAsk")) return "extraAsk";
  if (state.extraChoice === "yes") {
    if (!state.answered.has("extraPage")) return "extraPage";
    if (!state.answered.has("extraShot") && !state.shotFiles.length) return "extraShot";
  }
  return null;
}

/**
 * Deterministic AI_MOCK=1 path for "create a ticket": checks the Website User
 * gate, asks the New Ticket form questions, parses the answers and creates a
 * real Help Desk ticket through the same `createMyTicket` the live tool uses.
 * Returns null when the conversation is not about creating a ticket, so the
 * normal records answer handles it.
 */
export async function buildTicketMockAnswer(
  sid: string,
  turns: AssistantMockTurn[],
  options: { note?: string; files?: AssistantFileBlob[] } = {}
): Promise<string | null> {
  const cleaned = turns.filter((turn) => turn.role === "user" || turn.role === "assistant");
  let lastUserIndex = -1;
  for (let index = cleaned.length - 1; index >= 0; index -= 1) {
    const turn = cleaned[index];
    if (turn.role === "user" && (turn.text.trim() || (turn.files ?? []).length)) {
      lastUserIndex = index;
      break;
    }
  }
  if (lastUserIndex < 0) return null;
  const lastUser = cleaned[lastUserIndex].text.trim();
  let banglaSource = lastUser;
  if (!banglaSource) {
    for (let index = lastUserIndex - 1; index >= 0; index -= 1) {
      if (cleaned[index].role === "user" && cleaned[index].text.trim()) {
        banglaSource = cleaned[index].text;
        break;
      }
    }
  }
  let bangla = /[\u0980-\u09FF]/.test(banglaSource);
  const noteLine = options.note ? `\n\n${options.note}` : "";

  const intent = isTicketCreationIntent(lastUser);
  const parsed = parseTicketFields(lastUser);
  const askedBefore = cleaned
    .slice(0, lastUserIndex)
    .some(
      (turn) =>
        turn.role === "assistant" &&
        (TICKET_QUESTION_MARKERS.some((marker) => turn.text.includes(marker)) ||
          detectTicketQuestion(turn.text) !== null)
    );
  const alreadyCreated = cleaned
    .slice(0, lastUserIndex)
    .some(
      (turn) =>
        turn.role === "assistant" &&
        /নতুন টিকেট তৈরি হয়েছে।|New ticket created\.|একই বিষয়ে আগেই একটি টিকেট আছে|An identical open ticket already exists/.test(
          turn.text
        )
    );
  const looksLikeAnswers = parsed.found >= 3 && Boolean(parsed.fields.subject || parsed.fields.description);
  const previousAssistant =
    lastUserIndex > 0 && cleaned[lastUserIndex - 1].role === "assistant" ? cleaned[lastUserIndex - 1].text : "";
  const confirmPending = TICKET_CONFIRM_MARKERS.some((marker) => previousAssistant.includes(marker));
  if (!intent && alreadyCreated) return null;
  if (!intent && !looksLikeAnswers && !askedBefore && !confirmPending) return null;

  const eligibility = await fetchTicketEligibility(sid);
  if (!eligibility.ok) {
    void reportAssistantFailure(sid, "assistant:ticket-eligibility", eligibility.message, {
      reason: eligibility.reason,
    });
    return bangla
      ? `একাউন্টের তথ্য যাচাই করা যায়নি, তাই টিকেট তৈরি করা হয়নি (${clipReason(eligibility.message)})।${noteLine}`
      : `I could not verify the account, so no ticket was created (${clipReason(eligibility.message)}).${noteLine}`;
  }

  if (!eligibility.data.eligible) {
    const userType = eligibility.data.userType || (bangla ? "অজানা" : "unknown");
    return bangla
      ? `দুঃখিত, এই অ্যাসিস্ট্যান্ট থেকে নতুন টিকেট শুধু কাস্টমার অ্যাকাউন্ট (Website User) দিয়ে তৈরি করা যায়। আপনার অ্যাকাউন্টের ধরন: ${userType}। কাস্টমার একাউন্টে লগইন করে Help Desk প্যানেল (/clientDashboard/help-desk/new) ব্যবহার করুন।${noteLine}`
      : `Sorry — tickets through this assistant can only be created from a customer account (Website User). This account's user type is: ${userType}. Please sign in with a customer account and use the Help Desk panel (/clientDashboard/help-desk/new).${noteLine}`;
  }

  const formOptions = await fetchTicketFormOptions(sid);
  if (!formOptions.ok) {
    void reportAssistantFailure(sid, "assistant:ticket-options", formOptions.message, {
      reason: formOptions.reason,
    });
    return bangla
      ? `টিকেটের অপশনগুলো আনা যায়নি, তাই টিকেট তৈরি করা হয়নি (${clipReason(formOptions.message)})।${noteLine}`
      : `I could not load the ticket form choices, so no ticket was created (${clipReason(formOptions.message)}).${noteLine}`;
  }

  const prefillName = eligibility.data.fullName || "";
  const prefillEmail = eligibility.data.email || "";
  const prefillMobile = eligibility.data.mobile || "";
  const questionCtx: TicketQuestionContext = {
    prefillName,
    prefillEmail,
    prefillMobile,
    types: formOptions.data.types,
    priorities: formOptions.data.priorities,
    teams: formOptions.data.teams,
  };

  // One-question-at-a-time interview, rebuilt from the transcript every call
  // (the mock is stateless): walk the turns in order; an assistant question
  // sets what the customer's next message answers. Answers are accumulated
  // across the WHOLE conversation, so an answered question is never repeated.
  const state: TicketQuestionState = {
    fields: {},
    answered: new Set<TicketQuestionKey>(),
    extraChoice: "",
    extraPage: "",
    extraShot: "",
    shotFiles: [],
    awaiting: null,
    invalid: null,
    questionAsked: askedBefore,
    answerText: "",
  };
  const restartFlow = intent && alreadyCreated;
  if (!restartFlow) {
    for (let index = 0; index <= lastUserIndex; index += 1) {
      const turn = cleaned[index];
      if (turn.role === "assistant") {
        const asked = detectTicketQuestion(turn.text);
        state.awaiting = asked;
        if (asked) state.questionAsked = true;
        continue;
      }
      const turnFiles = (turn.files ?? []).filter(Boolean);
      for (const name of turnFiles) {
        if (!state.shotFiles.includes(name)) state.shotFiles.push(name);
      }
      const labeled = index === lastUserIndex ? parsed : parseTicketFields(turn.text);
      if (labeled.found >= 1) {
        for (const [key, value] of Object.entries(labeled.fields)) {
          if (value) state.fields[key as keyof ParsedTicketFields] = value;
        }
        state.answerText = turn.text;
      } else if (state.awaiting) {
        const awaiting = state.awaiting;
        if (awaiting === "extraShot" && turnFiles.length && !turn.text.trim()) {
          // The customer answered the screenshot question by attaching a file.
          state.answered.add("extraShot");
        } else {
          applyTicketAnswer(state, awaiting, turn.text, questionCtx);
          if (state.invalid !== awaiting) state.answerText = turn.text;
        }
      }
      state.awaiting = null;
    }
  }
  // keep the reply language of the answers messages, not of a short "হ্যাঁ" turn
  if (state.answerText) bangla = /[\u0980-\u09FF]/.test(state.answerText);

  const answerFields = state.fields;
  const subject = (answerFields.subject || "").trim();

  // Ask exactly ONE question and wait for its answer; the intro line is only
  // on the very first question of the interview.
  const nextQuestion = nextTicketQuestion(state, questionCtx);
  if (nextQuestion) {
    const intro = state.questionAsked
      ? ""
      : `${
          bangla
            ? "নতুন টিকেট তৈরির জন্য কয়েকটি প্রশ্ন করব — একবারে একটি করে উত্তর দিন।"
            : "To create a new ticket I will ask a few questions — answer one at a time."
        }\n\n`;
    const retry =
      state.invalid === nextQuestion
        ? bangla
          ? "দুঃখিত, উত্তরটি ঠিক বুঝিনি — আবার বলুন। "
          : "Sorry, I could not read that answer — please answer again. "
        : "";
    return `${intro}${retry}${ticketQuestionText(nextQuestion, bangla, questionCtx)}${noteLine}`;
  }

  const extraRaw = (answerFields.extra || "").trim();
  const extra = NONE_LIKE_RE.test(extraRaw) ? "" : extraRaw;
  // `যে পেজে সমস্যা হয়েছে` is the ticket's route field; an attached screenshot
  // becomes a real attachment on the ticket. Only text the customer typed
  // (and no file was attached for) stays folded into the description.
  const relatedRoute = state.extraPage.trim();
  const hasShotFiles = state.shotFiles.length > 0;
  const extraParts: string[] = [];
  if (state.extraShot && !hasShotFiles) {
    extraParts.push(`${bangla ? "স্ক্রিনশট / সংযুক্তি" : "Screenshot / attachment"}: ${state.extraShot}`);
  }
  if (extra) extraParts.push(extra);
  const description = [
    (answerFields.description || "").trim(),
    extraParts.length ? `${bangla ? "অতিরিক্ত" : "Additional"}: ${extraParts.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const category = matchOption(answerFields.ticketType, formOptions.data.types);
  const priority = matchOption(answerFields.priority, formOptions.data.priorities);
  const department = matchOption(answerFields.department, formOptions.data.teams);
  const contactName = (answerFields.name || "").trim() || prefillName;
  const contactEmail = (answerFields.email || "").trim() || prefillEmail;
  const contactMobile = (answerFields.mobile || "").trim() || prefillMobile;
  const preferredContact =
    normalizePreferredContact(answerFields.preferredContact) ||
    (contactMobile.replace(/\D/g, "").length >= 10 ? "both" : "email");

  const missing: string[] = [];
  if (subject.length < 4 || subject.length > 140) missing.push(bangla ? "Subject (৪-১৪০ অক্ষর)" : "Subject (4-140 characters)");
  if (!category) {
    missing.push(
      bangla
        ? `Category (একটি বাছুন: ${formOptions.data.types.join(", ")})`
        : `Category (pick one: ${formOptions.data.types.join(", ")})`
    );
  }
  if (!priority) {
    missing.push(
      bangla
        ? `Priority (একটি বাছুন: ${formOptions.data.priorities.join(", ")})`
        : `Priority (pick one: ${formOptions.data.priorities.join(", ")})`
    );
  }
  if (!department) {
    missing.push(
      bangla
        ? `Department (একটি বাছুন: ${formOptions.data.teams.join(", ")})`
        : `Department (pick one: ${formOptions.data.teams.join(", ")})`
    );
  }
  if (description.length < 15 || description.length > 8000) {
    missing.push(bangla ? "Description (১৫-৮০০০ অক্ষর)" : "Description (15-8000 characters)");
  }
  if ((preferredContact === "mobile" || preferredContact === "both") && contactMobile.replace(/\D/g, "").length < 10) {
    missing.push(bangla ? "Mobile (কমপক্ষে ১০ ডিজিট)" : "Mobile (at least 10 digits)");
  }
  if (missing.length) {
    const head = bangla
      ? "আগে দেওয়া উত্তরগুলো পেয়েছি; এখনো দরকার শুধু এগুলো:"
      : "I have your earlier answers; I still need only these:";
    return `${head}\n${missing.map((item) => `- ${item}`).join("\n")}\n\n${
      bangla ? 'উদাহরণ: "Subject: ..." — প্রতিটি লাইনে একটি করে।' : 'Example: "Subject: ..." — one item per line.'
    }${noteLine}`;
  }

  const yes = confirmPending && spokenAffirmative(lastUser);

  // Voice-controlled confirmation: never ask the customer to type anything —
  // ask one short spoken question and accept a spoken/typed yes.
  if (!confirmPending) {
    return (
      (bangla
        ? "সব তথ্য পেয়েছি। আমি এখন টিকেটটি তৈরি করব — হ্যাঁ বলুন (হ্যাঁ / না)।"
        : "I have everything. Shall I create the ticket now? Say yes or no.") + noteLine
    );
  }
  if (!yes) {
    // A detail changed during confirmation: re-confirm with the new values.
    if (parsed.found > 0) {
      return (
        (bangla
          ? "ঠিক আছে, তথ্য হালনাগাদ করেছি। আমি এখন টিকেটটি তৈরি করব — হ্যাঁ বলুন (হ্যাঁ / না)।"
          : "Okay, I updated that. Shall I create the ticket now? Say yes or no.") + noteLine
      );
    }
    return (
      (bangla
        ? "ঠিক আছে — টিকেট তৈরি করা হয়নি। কোনো তথ্য বদলাতে চাইলে নতুন মান বলুন।"
        : "Okay — no ticket was created. If you want to change any value, just say it.") + noteLine
    );
  }

  // Upload the screenshot(s) the customer attached in this chat through the
  // same `help_desk.upload_attachment` the New Ticket form uses — they land on
  // the ticket's conversation, no need to visit the Help Desk form.
  const shotBlobs = (options.files ?? []).slice(0, 5);
  const uploaded: Array<{ name: string; url: string }> = [];
  const uploadedNames: string[] = [];
  const failedFiles: string[] = [];
  for (const blob of shotBlobs) {
    const upload = await uploadAssistantAttachment(sid, blob);
    if (upload.ok) {
      uploaded.push({ name: upload.data.name, url: upload.data.url });
      uploadedNames.push(blob.fileName);
    } else {
      failedFiles.push(blob.fileName);
    }
  }

  const result = await createMyTicket(sid, {
    subject,
    ticketType: category,
    priority,
    department,
    description,
    preferredContact,
    contactName,
    contactEmail,
    contactMobile,
    relatedRoute: relatedRoute || undefined,
    attachments: uploaded,
  });
  if (!result.ok) {
    return bangla
      ? `দুঃখিত, টিকেট তৈরি করা যায়নি — কারণ: ${clipReason(result.message)}`
      : `Sorry, the ticket could not be created — reason: ${clipReason(result.message)}`;
  }
  const ticket = result.data;
  const attachedLine = uploadedNames.length
    ? [bangla ? `- সংযুক্তি: ${uploadedNames.join(", ")}` : `- Attachments: ${uploadedNames.join(", ")}`]
    : [];
  const failedLine = failedFiles.length
    ? [
        bangla
          ? `- সংযুক্তি যুক্ত করা যায়নি: ${failedFiles.join(", ")} (আবার যুক্ত করে দেখুন)`
          : `- Attachments could not be added: ${failedFiles.join(", ")} (please try attaching again)`,
      ]
    : [];
  const routeLine = relatedRoute
    ? [bangla ? `- যে পেজে সমস্যা হয়েছে: ${relatedRoute}` : `- Page where the problem happened: ${relatedRoute}`]
    : [];
  const lines = bangla
    ? [
        ticket.duplicate ? "একই বিষয়ে আগেই একটি টিকেট আছে, নতুন টিকেট তৈরি হয়নি।" : "নতুন টিকেট তৈরি হয়েছে।",
        "",
        `- টিকেট আইডি: ${ticket.id}`,
        `- বিষয়: ${ticket.subject}`,
        `- ক্যাটাগরি: ${ticket.type}`,
        `- প্রায়োরিটি: ${ticket.priority}`,
        `- ডিপার্টমেন্ট: ${ticket.department}`,
        `- স্ট্যাটাস: ${ticket.statusLabel || ticket.status}`,
        ...(eligibility.data.customerName || eligibility.data.customer
          ? [`- কাস্টমার: ${eligibility.data.customerName || ""}${eligibility.data.customer ? ` (${eligibility.data.customer})` : ""}`]
          : []),
        ...routeLine,
        ...attachedLine,
        ...failedLine,
        "",
        `টিকেটটি হেল্প ডেস্ক তালিকায় (https://dash.shikkhachat.com/helpdesk/tickets) আপনার কাস্টমার অ্যাকাউন্টের সাথে যুক্ত অবস্থায় দেখা যাবে।`,
      ]
    : [
        ticket.duplicate ? "An identical open ticket already exists, so no new ticket was created." : "New ticket created.",
        "",
        `- Ticket id: ${ticket.id}`,
        `- Subject: ${ticket.subject}`,
        `- Category: ${ticket.type}`,
        `- Priority: ${ticket.priority}`,
        `- Department: ${ticket.department}`,
        `- Status: ${ticket.statusLabel || ticket.status}`,
        ...(eligibility.data.customerName || eligibility.data.customer
          ? [`- Customer: ${eligibility.data.customerName || ""}${eligibility.data.customer ? ` (${eligibility.data.customer})` : ""}`]
          : []),
        ...routeLine,
        ...attachedLine,
        ...failedLine,
        "",
        `The ticket appears in the Help Desk list (https://dash.shikkhachat.com/helpdesk/tickets) linked to your customer account.`,
      ];
  return `${lines.join("\n")}${noteLine}`;
}
