/**
 * Tools the customer AI Assistant may call.
 *
 * Each tool reads the caller's OWN records through the session `sid` (see
 * `data.ts`) and returns a SMALL, plain JSON result — the model never receives
 * account numbers, GL names, emails or file URLs, only the facts it needs to
 * answer the question.
 *
 * READ-ONLY except ONE write tool: `createMyTicket` creates a real Help Desk
 * ticket (`HD Ticket`) for the signed-in CUSTOMER only (a Website User /
 * `Customer` role account — no pre-linked Customer record needed: the ERP
 * creates + links the Contact/HD Customer on creation), through the same
 * `help_desk.create_ticket` the `/clientDashboard/help-desk/new` form uses —
 * gated by `getTicketFormOptions` (which reports `can_create_ticket` from the
 * account's ERP `user_type`/roles). Nothing else can be created, submitted,
 * paid, cancelled or changed.
 */
import "server-only";

import { tool } from "ai";
import { z } from "zod";

import {
  createMyTicket,
  fetchMyCustomerProfile,
  fetchMyOverview,
  fetchMyPaymentEntries,
  fetchMyPayments,
  fetchMyProposals,
  fetchMyProposalDetail,
  fetchMyServiceBuild,
  fetchMyServiceInvoices,
  fetchMyTickets,
  fetchMyUserProfile,
  fetchServiceBuildInvoice,
  fetchTicketEligibility,
  fetchTicketFormOptions,
  fetchTicketThread,
  fetchMyTicketDetail,
  formatMoney,
  reportAssistantFailure,
  uploadAssistantAttachment,
} from "@/lib/assistant/data";
import type { AssistantFileBlob } from "@/lib/assistant/attachments";
import type { AssistantMockTurn } from "@/lib/assistant/service";
import { resolveSpokenTicketChoices } from "@/lib/assistant/service";

export function createAssistantTools(
  sid: string,
  context: { files?: AssistantFileBlob[]; turns?: AssistantMockTurn[] } = {}
) {
  return {
    getMyOverview: tool({
      description:
        "The customer's own account overview (the /clientDashboard + service-build payload): profile name, roles, personal figures (sign-ins, sessions) and the latest successful sign-in. Use it for general 'my account / overview / service build' questions.",
      inputSchema: z.object({}),
      execute: async () => {
        const result = await fetchMyOverview(sid);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          name: result.data.name,
          roles: result.data.roles,
          stats: result.data.stats,
          last_sign_in: result.data.lastActivity || undefined,
        };
      },
    }),

    getMyUserProfile: tool({
      description:
        "The signed-in customer's OWN ERP user profile — the /desk/setup/user record: full name, login email, mobile / phone, user type, account status (enabled), time zone, language, last login, and roles. Use it for ANY question the customer asks about THEMSELVES as a user — 'my name', 'my email', 'my phone/mobile number', 'my account status', 'when did I last log in', 'my language or time zone'. It ALWAYS returns the signed-in user's own record; it can never read another person's profile.",
      inputSchema: z.object({}),
      execute: async () => {
        const result = await fetchMyUserProfile(sid);
        if (!result.ok) return { error: result.reason, message: result.message };
        const p = result.data;
        return {
          name: p.fullName || p.name,
          email: p.email || undefined,
          mobile: p.mobile || undefined,
          phone: p.phone || undefined,
          user_type: p.userType || undefined,
          account_enabled: p.enabled,
          time_zone: p.timeZone || undefined,
          language: p.language || undefined,
          last_login: p.lastLogin || undefined,
          roles: p.roles.length ? p.roles : undefined,
        };
      },
    }),

    getMyCustomerProfile: tool({
      description:
        "The signed-in customer's OWN Customer master record — the /desk/setup/customer page: customer id, customer name, customer group, territory, customer type, country, contact mobile and email, and since when they have been a customer. Use it for questions like 'my customer profile / my account details / my customer id / my customer group / my territory'. It ALWAYS returns the customer linked to the signed-in user; it can never read another customer's record.",
      inputSchema: z.object({}),
      execute: async () => {
        const result = await fetchMyCustomerProfile(sid);
        if (!result.ok) return { error: result.reason, message: result.message };
        const c = result.data;
        return {
          customer_id: c.name,
          customer_name: c.customerName || undefined,
          customer_group: c.group || undefined,
          territory: c.territory || undefined,
          customer_type: c.type || undefined,
          country: c.country || undefined,
          mobile: c.mobile || undefined,
          email: c.email || undefined,
          customer_since: c.since || undefined,
        };
      },
    }),

    getMyTickets: tool({
      description:
        "List this customer's OWN help-desk tickets from /helpdesk/tickets (ticket id, subject, type, status, priority, assigned agent, created date, last message, message count, open/closed). Use it whenever the question is about support tickets, complaints or issue status. Filter with status: 'open' (still open), 'solved' (Status is Resolved OR Closed), 'closed' (any non-open), or 'all'. PAGING: the list is paged — the response carries total, page and hasMore. The ERP orders by last update, so the OLDEST tickets sit at the very END of the account: for 'oldest tickets' pass order:'oldest' (it reads EVERY page of the account and sorts by created date) and for 'newest' order:'newest'. To walk the rest of the account middle-out, call again with page:2, page:3 … while hasMore is true (limit up to 100 per page) — never tell the customer a ticket does not exist because it was not on page 1. For ONE ticket's full detail (description, all messages) call getMyTicketDetail.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).optional().describe("How many tickets to return per page (default 8, max 100)."),
        status: z
          .enum(["all", "open", "closed", "solved"])
          .optional()
          .describe(
            "Filter: 'open' (still open), 'solved' (Status = Resolved or Closed), 'closed' (any non-open), or 'all' (default)."
          ),
        order: z
          .enum(["recent", "oldest", "newest"])
          .optional()
          .describe(
            "'recent' (default, ERP order = last updated first), 'oldest' (created date ascending — reads every page), or 'newest' (created date descending)."
          ),
        page: z.number().int().min(1).max(1000).optional().describe("1-based page number for walking further pages (default 1)."),
      }),
      execute: async ({ limit, status, order, page: wantedPage }) => {
        const result = await fetchMyTickets(sid, limit ?? 8, status ?? "all", {
          order: order ?? "recent",
          page: wantedPage ?? 1,
        });
        if (!result.ok) return { error: result.reason, message: result.message };
        const data = result.data;
        return {
          total: data.total,
          returned: data.tickets.length,
          status: data.status,
          order: data.order,
          page: data.page,
          hasMore: data.hasMore,
          tickets: data.tickets.map((ticket) => ({
            ticket: ticket.ticket,
            subject: ticket.subject,
            type: ticket.type || undefined,
            status: ticket.statusLabel || ticket.status,
            priority: ticket.priority || undefined,
            agent: ticket.agent || undefined,
            created: ticket.created || undefined,
            open: ticket.open,
            unread: ticket.unread || undefined,
            messageCount: ticket.messageCount || undefined,
            lastMessage: ticket.lastMessage,
            lastMessageAt: ticket.lastMessageAt,
          })),
        };
      },
    }),

    countMyTickets: tool({
      description:
        "Return the TRUE number of help-desk tickets on this customer's account (from /helpdesk/tickets) — use it for ANY 'how many tickets', 'total tickets', 'ticket count' question. Optional status narrows the count: 'open', 'solved' (Status Resolved or Closed), 'closed' (any non-open), or 'all' (default). Always answer how-many from this total, never by counting a page of returned rows.",
      inputSchema: z.object({
        status: z
          .enum(["all", "open", "closed", "solved"])
          .optional()
          .describe("Count scope: 'all' (default), 'open', 'solved' (Resolved or Closed), or 'closed'."),
      }),
      execute: async ({ status }) => {
        const result = await fetchMyTickets(sid, 1, status ?? "all");
        if (!result.ok) return { error: result.reason, message: result.message };
        return { status: result.data.status, total: result.data.total };
      },
    }),

    getMyTicketDetail: tool({
      description:
        "Get the FULL detail of ONE help-desk ticket — the view behind /helpdesk/tickets. Takes the ticket id exactly as returned by getMyTickets. Returns subject, type, priority, status, description, department, assigned agent, contact, created/updated/resolved dates, and the conversation messages (who said what, when). Scoped to the signed-in customer — another customer's ticket is refused.",
      inputSchema: z.object({
        ticketId: z.string().min(1).describe("The ticket id exactly as returned by getMyTickets, e.g. HD-TICKET-0004."),
      }),
      execute: async ({ ticketId }) => {
        const result = await fetchMyTicketDetail(sid, ticketId);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          ticket: d.ticket,
          subject: d.subject,
          type: d.type || undefined,
          priority: d.priority || undefined,
          status: d.statusLabel || d.status,
          description: d.description || undefined,
          department: d.department || undefined,
          agent: d.agent || undefined,
          contact: d.contactName || d.contactEmail || undefined,
          created: d.createdAt || undefined,
          updated: d.updatedAt || undefined,
          resolved: d.resolvedAt || undefined,
          messageCount: d.messageCount,
          messages: d.messages,
        };
      },
    }),

    getTicketThread: tool({
      description:
        "Read ONE ticket's conversation messages with who wrote each (support vs customer). Use it when the customer asks what was said on a specific ticket after getMyTickets gave the ticket id.",
      inputSchema: z.object({
        ticketId: z.string().min(1).describe("The ticket id exactly as returned by getMyTickets."),
      }),
      execute: async ({ ticketId }) => {
        const result = await fetchTicketThread(sid, ticketId);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          ticket: result.data.ticket,
          messages: result.data.messages,
        };
      },
    }),

    getMyPayments: tool({
      description:
        "List this customer's own payment entries (id, date, amount, currency, status, mode of payment). Use it for questions about payments, how much was paid, and when. Reads the customer's ENTIRE payment history (every page of /desk/accounts/payment-entry — never just the newest few). Pass order:'oldest' to see the OLDEST payments first (they are the LAST rows of the ERP list), limit up to 100.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).optional().describe("How many payments to return (default 10, max 100)."),
        order: z
          .enum(["recent", "oldest", "newest"])
          .optional()
          .describe("'recent'/'newest' = newest first (default); 'oldest' = oldest payment first."),
      }),
      execute: async ({ limit, order }) => {
        const result = await fetchMyPayments(sid, limit ?? 10, { order });
        if (!result.ok) return { error: result.reason, message: result.message };
        const total = result.data
          .filter((row) => row.docstatus === 1)
          .reduce((sum, row) => sum + row.amount, 0);
        return {
          count: result.data.length,
          order: order ?? "recent",
          submitted_total: formatMoney(total, result.data[0]?.currency || "BDT"),
          payments: result.data.map((row) => ({
            id: row.id,
            date: row.date,
            amount: formatMoney(row.amount, row.currency),
            status: row.status,
            draft: row.docstatus === 0,
            mode: row.mode,
          })),
        };
      },
    }),

    getMyPaymentEntries: tool({
      description:
        "List the signed-in customer's OWN Payment Entries — the ERP Payment Entry records behind the /desk/accounts/payment-entry page. Each entry has id, date, payment type, party name, amount, currency, status, mode of payment, reference no and company. Use it for ANY payment-entry question: 'my payment entries', 'my payments', 'how much did I pay', 'my submitted/paid payments', 'oldest / first / newest payment'. IMPORTANT: a 'paid' payment entry means its STATUS field is SUBMITTED — pass status:'paid' to return only entries whose Status is Submitted; status:'draft' returns drafts; 'all' (default) returns both. PAGING — the tool reads the WHOLE payment history of the account (list_mine has no page wall; total = every matching entry): the ERP lists by posting date newest-first, so the OLDEST entries are NOT on page 1 — pass order:'oldest' (sorts the whole account oldest-first) or page:2, page:3 … while has_more is true. NEVER tell the customer a payment entry does not exist because it was not in the first page of results. These are always the signed-in user's own entries, never another customer's.",
      inputSchema: z.object({
        status: z
          .enum(["all", "paid", "draft"])
          .optional()
          .describe("Filter: 'paid' = only entries whose Status is Submitted, 'draft' = only Draft, 'all' = both (default)."),
        limit: z.number().int().min(1).max(100).optional().describe("How many entries per page (default 20, max 100)."),
        order: z
          .enum(["recent", "oldest", "newest"])
          .optional()
          .describe("'recent'/'newest' = newest first (default, ERP order); 'oldest' = whole account sorted oldest-first."),
        page: z.number().int().min(1).max(1000).optional().describe("1-based page number when has_more was true (default 1)."),
      }),
      execute: async ({ status, limit, order, page }) => {
        const result = await fetchMyPaymentEntries(sid, { status, limit, order, page });
        if (!result.ok) return { error: result.reason, message: result.message };
        const s = result.data.summary;
        return {
          count: result.data.returned,
          total: result.data.total,
          returned: result.data.returned,
          page: result.data.page,
          order: result.data.order,
          has_more: result.data.hasMore,
          paid_count: s.paidCount,
          paid_total: formatMoney(s.paidTotal, s.currency),
          currency: s.currency,
          entries: result.data.rows.map((row) => ({
            id: row.id,
            date: row.date,
            payment_type: row.type || undefined,
            party_name: row.partyName || undefined,
            amount: formatMoney(row.amount, row.currency),
            status: row.status,
            draft: row.docstatus === 0,
            mode_of_payment: row.mode || undefined,
            reference_no: row.referenceNo || undefined,
            company: row.company || undefined,
          })),
        };
      },
    }),

    getMyProposals: tool({
      description:
        "List this customer's proposals (in the ERP the document is called Sales Order): id, transaction date, delivery date, amount, status, and how far it is billed/delivered. Use it for questions about orders, quotes, proposals, delivery or billing status. For a SINGLE proposal's full detail (line items, amounts, delivery, contact, remarks) call getMyProposalDetail.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many proposals to return (default 10)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyProposals(sid, limit ?? 10);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          proposals: result.data.map((row) => ({
            id: row.id,
            date: row.date,
            delivery_date: row.deliveryDate || undefined,
            amount: formatMoney(row.amount, row.currency),
            status: row.status,
            percent_billed: row.percentBilled || undefined,
            percent_delivered: row.percentDelivered || undefined,
            draft: row.docstatus === 0,
          })),
        };
      },
    }),

    getMyProposalDetail: tool({
      description:
        "Get the FULL detail of ONE proposal (Sales Order) — the view behind /desk/selling/sales-order. Takes the proposal id exactly as returned by getMyProposals. Returns posting/delivery date, customer, status, grand/rounded/net totals, discount, taxes, amount paid and outstanding, billing/delivery %, contact, territory, shipping address, remarks, and every line item (code, name, description, qty, uom, rate, amount). Only the signed-in customer's own proposals resolve — another customer's order is refused.",
      inputSchema: z.object({
        id: z.string().min(1).describe("The Sales Order / proposal id, e.g. SAL-ORD-2026-00001."),
      }),
      execute: async ({ id }) => {
        const result = await fetchMyProposalDetail(sid, id);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          customer: d.customerName || undefined,
          date: d.date,
          delivery_date: d.deliveryDate || undefined,
          status: d.status,
          grand_total: formatMoney(d.grandTotal, d.currency),
          rounded_total: d.roundedTotal ? formatMoney(d.roundedTotal, d.currency) : undefined,
          net_total: formatMoney(d.netTotal, d.currency),
          discount: d.discountAmount ? formatMoney(d.discountAmount, d.currency) : undefined,
          taxes: d.totalTaxes ? formatMoney(d.totalTaxes, d.currency) : undefined,
          paid: formatMoney(d.paid, d.currency),
          outstanding: formatMoney(d.outstanding, d.currency),
          percent_delivered: d.percentDelivered || undefined,
          percent_billed: d.percentBilled || undefined,
          po_no: d.poNo || undefined,
          project: d.project || undefined,
          contact_person: d.contactPerson || undefined,
          contact_email: d.contactEmail || undefined,
          territory: d.territory || undefined,
          order_type: d.orderType || undefined,
          shipping_address: d.shippingAddress || undefined,
          remarks: d.remarks || undefined,
          items: d.items.map((item) => ({
            item_code: item.itemCode,
            item_name: item.itemName || undefined,
            description: item.description || undefined,
            qty: item.qty,
            uom: item.uom || undefined,
            rate: formatMoney(item.rate, d.currency),
            amount: formatMoney(item.amount, d.currency),
          })),
        };
      },
    }),
    getMyServiceBuild: tool({
      description:
        "List this customer's Service Build invoices — exactly what the /clientDashboard/service-build panel shows (ERP Sales Invoices): id, date, due date, status, amount, outstanding, project, reference, plus a summary (count, total billed, total outstanding, this month). Use it for ANY question about invoices, bills, service build, amounts due, or an invoice's payment status.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many invoices to return (default 10)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyServiceBuild(sid, limit ?? 10);
        if (!result.ok) return { error: result.reason, message: result.message };
        const { summary } = result.data;
        return {
          customer: result.data.customer || undefined,
          count: result.data.invoices.length,
          summary: {
            total_invoices: summary.total,
            total_billed: formatMoney(summary.totalAmount, summary.currency),
            total_outstanding: formatMoney(summary.totalOutstanding, summary.currency),
            this_month_count: summary.thisMonthCount,
            this_month_billed: formatMoney(summary.thisMonthAmount, summary.currency),
            latest_invoice_date: summary.latestInvoiceDate || undefined,
          },
          invoices: result.data.invoices.map((inv) => ({
            id: inv.id,
            date: inv.date,
            due_date: inv.dueDate || undefined,
            status: inv.status,
            amount: formatMoney(inv.amount, inv.currency),
            outstanding: inv.outstanding ? formatMoney(inv.outstanding, inv.currency) : undefined,
            project: inv.project || undefined,
            reference: inv.reference || undefined,
            is_return: inv.isReturn || undefined,
            draft: inv.docstatus === 0,
          })),
        };
      },
    }),

    getMyServiceInvoices: tool({
      description:
        "List the signed-in customer's OWN Service Build invoices — the ERP Sales Invoices behind the /desk/accounts/sales-invoice page. Each row has id, customer, posting date, due date, grand total, amount paid, outstanding, status (Paid / Unpaid / Overdue / Return / Draft), project and reference, plus a summary. Use it for ANY invoice / bill / service-build question, especially FILTERED ones: 'my unpaid invoices' (status:'unpaid' = any invoice still owing money, incl. overdue), 'my paid invoices' (status:'paid'), 'overdue invoices' (status:'overdue'), 'my returns / credit notes' (status:'return'), 'my draft invoices' (status:'draft'), or 'all my invoices' (default). IMPORTANT: 'count' and the summary totals cover the WHOLE matched set (account-wide); the 'invoices' array is only one page — for 'how many / total' questions quote 'count' and the summary, never the number of returned rows. Always the signed-in user's own invoices, never another customer's.",
      inputSchema: z.object({
        status: z
          .enum(["all", "paid", "unpaid", "overdue", "return", "draft"])
          .optional()
          .describe("Filter by invoice status: 'paid', 'unpaid' (still owes money, incl. overdue), 'overdue', 'return', 'draft', or 'all' (default)."),
        limit: z.number().int().min(1).max(50).optional().describe("How many invoices to return (default 20)."),
      }),
      execute: async ({ status, limit }) => {
        const result = await fetchMyServiceInvoices(sid, { status, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        const s = result.data.summary;
        return {
          count: s.count,
          summary: {
            grand_total: formatMoney(s.grandTotal, s.currency),
            paid: formatMoney(s.paid, s.currency),
            outstanding: formatMoney(s.outstanding, s.currency),
          },
          invoices: result.data.rows.map((inv) => ({
            id: inv.id,
            customer: inv.customerName || undefined,
            date: inv.date,
            due_date: inv.dueDate || undefined,
            status: inv.status,
            grand_total: formatMoney(inv.grandTotal, inv.currency),
            paid: formatMoney(inv.paid, inv.currency),
            outstanding: formatMoney(inv.outstanding, inv.currency),
            project: inv.project || undefined,
            reference: inv.reference || undefined,
            is_return: inv.isReturn || undefined,
          })),
        };
      },
    }),

    getServiceBuildInvoice: tool({
      description:
        "Read ONE Service Build invoice (Sales Invoice) by id, including the billed line items. Use it after getMyServiceBuild returns an invoice id and the customer asks what was billed, the line items, or the exact amount on that invoice.",
      inputSchema: z.object({
        invoiceId: z.string().min(1).describe("The invoice id exactly as returned by getMyServiceBuild."),
      }),
      execute: async ({ invoiceId }) => {
        const result = await fetchServiceBuildInvoice(sid, invoiceId);
        if (!result.ok) return { error: result.reason, message: result.message };
        const inv = result.data;
        return {
          id: inv.id,
          date: inv.date,
          due_date: inv.dueDate || undefined,
          status: inv.status,
          amount: formatMoney(inv.amount, inv.currency),
          outstanding: inv.outstanding ? formatMoney(inv.outstanding, inv.currency) : undefined,
          project: inv.project || undefined,
          reference: inv.reference || undefined,
          remark: inv.remark || undefined,
          items: inv.items.map((it) => ({
            item: it.item,
            description: it.description || undefined,
            qty: it.qty,
            rate: formatMoney(it.rate, inv.currency),
            amount: formatMoney(it.amount, inv.currency),
          })),
        };
      },
    }),

    getTicketFormOptions: tool({
      description:
        "Call this FIRST whenever the customer asks to create / open / raise a new support ticket. It tells you whether the signed-in account is a customer account allowed to create tickets (a Website User / Customer role account — the same audience that can open the /clientDashboard/help-desk/new form; a pre-linked Customer record is NOT required, the ERP links the ticket to the customer on creation), the customer's prefilled name/email/mobile, and the ERP's configured ticket categories, priorities and departments. If can_create_ticket is false, tell the customer politely (using its message) and do NOT call createMyTicket.",
      inputSchema: z.object({}),
      execute: async () => {
        const [eligibility, options] = await Promise.all([fetchTicketEligibility(sid), fetchTicketFormOptions(sid)]);
        if (!eligibility.ok) {
          if (eligibility.reason !== "not_signed_in") {
            void reportAssistantFailure(sid, "assistant:ticket-eligibility", eligibility.message, {
              reason: eligibility.reason,
            });
          }
          return { error: eligibility.reason, message: eligibility.message };
        }
        if (!options.ok) {
          void reportAssistantFailure(sid, "assistant:ticket-options", options.message, { reason: options.reason });
          return { error: options.reason, message: options.message };
        }
        if (!eligibility.data.eligible) {
          const reason = eligibility.data.reason || "not_website_user";
          void reportAssistantFailure(
            sid,
            "assistant:ticket-eligibility",
            "Ticket creation declined: the signed-in account is not a customer account",
            { reason, user_type: eligibility.data.userType || "", roles: eligibility.data.roles || [], email: eligibility.data.email || "" }
          );
          return {
            can_create_ticket: false,
            reason,
            user_type: eligibility.data.userType || undefined,
            message:
              "This account is not a customer account (a Website User / Customer role account), so a ticket cannot be created through the assistant. Tell the customer politely that tickets here are created only from a customer account, then stop — do not call createMyTicket.",
          };
        }
        return {
          can_create_ticket: true,
          user_type: eligibility.data.userType,
          customer: eligibility.data.customer || undefined,
          customer_name: eligibility.data.customerName || undefined,
          prefill: {
            name: eligibility.data.fullName || undefined,
            email: eligibility.data.email || undefined,
            mobile: eligibility.data.mobile || undefined,
          },
          categories: options.data.types,
          priorities: options.data.priorities,
          departments: options.data.teams,
          labels: {
            bn: {
              name: "আপনার নাম",
              email: "ইমেইল",
              mobile: "মোবাইল নম্বর",
              preferredContact: "যোগাযোগের পছন্দের মাধ্যম",
              subject: "বিষয়",
              category: "ক্যাটাগরি",
              priority: "প্রায়োরিটি",
              department: "বিভাগ",
              description: "সমস্যার বিবরণ",
              additional: "অতিরিক্ত (ঐচ্ছিক)",
            },
            en: {
              name: "Your name",
              email: "Email",
              mobile: "Mobile number",
              preferredContact: "Preferred contact method",
              subject: "Subject",
              category: "Category",
              priority: "Priority",
              department: "Department",
              description: "Problem description",
              additional: "Additional (optional)",
            },
          },
          note: "Ask the New Ticket form (/clientDashboard/help-desk/new) questions ONE AT A TIME — one single question per message, then wait for the answer. Use the form's own field labels from `labels` for the customer's language: name, email, mobile, preferred contact (mobile|email|both), subject (4-140 chars), category, priority, department, description (15-8000 chars), then Additional (optional) as its own yes/no question. If the customer says yes to Additional (optional), ask two more questions one at a time — 'যে পেজে সমস্যা হয়েছে' (page where the problem happened) and 'স্ক্রিনশট / সংযুক্তি' (screenshot / attachment, 'none' allowed). The page is a REAL ticket field: pass it as relatedRoute. For the screenshot, tell the customer they can attach the file right here in this chat (paperclip button) — files attached in this chat are uploaded and attached to the ticket automatically; never send them to the Help Desk form for it. Pass any other extra text as additionalInfo. Offer ONLY the categories, priorities and departments listed here, verbatim.",
        };
      },
    }),

    createMyTicket: tool({
      description:
        "Create a real Help Desk ticket (HD Ticket) on the ERP for the signed-in customer (a Website User / Customer role account), linked to their customer account (the ERP creates/links the Contact + HD Customer when one does not exist yet; the ticket appears in the Help Desk ticket list). Call ONLY after getTicketFormOptions returned can_create_ticket: true, the customer answered the New Ticket form questions, and every value is confirmed. Never invent categories, priorities or departments — pass exactly the category, priority and department the customer themselves chose (the conversation is re-read server-side and the customer's own answers win over your picks).",
      inputSchema: z.object({
        subject: z.string().describe("Ticket subject in the customer's own words, 4-140 characters."),
        ticketType: z.string().describe("Category — exactly one of the categories returned by getTicketFormOptions."),
        priority: z.string().describe("Priority — exactly one of the priorities returned by getTicketFormOptions."),
        department: z.string().describe("Department — exactly one of the departments returned by getTicketFormOptions."),
        description: z.string().describe("Full description of the problem or request, 15-8000 characters."),
        preferredContact: z.enum(["mobile", "email", "both"]).describe("How support should contact the customer back."),
        contactName: z.string().optional().describe("Customer name for the ticket; omit to use the account profile name."),
        contactEmail: z.string().optional().describe("Contact email; omit to use the account email."),
        contactMobile: z.string().optional().describe("Contact mobile number; required when preferredContact is mobile or both (10+ digits); omit to use the profile mobile."),
        additionalInfo: z
          .string()
          .optional()
          .describe("Optional extra text from the form's 'Additional (optional)' section (anything the customer wants to add in their own words). Omit when they have nothing to add or say none."),
        relatedRoute: z
          .string()
          .optional()
          .describe("The form's 'যে পেজে সমস্যা হয়েছে' / 'Which page did the problem happen on' answer (a page name or link, max 255 chars) — stored as the ticket's related route/page. Omit when the customer says none or did not answer it."),
      }),
      execute: async (input) => {
        const eligibility = await fetchTicketEligibility(sid);
        if (!eligibility.ok) return { created: false, error: eligibility.reason, message: eligibility.message };
        if (!eligibility.data.eligible) {
          const reason = eligibility.data.reason || "not_website_user";
          void reportAssistantFailure(
            sid,
            "assistant:ticket-eligibility",
            "Ticket creation declined: the signed-in account is not a customer account",
            { reason, user_type: eligibility.data.userType || "", roles: eligibility.data.roles || [], email: eligibility.data.email || "" }
          );
          return {
            created: false,
            error: reason,
            message: "Only a customer account (Website User) can create a ticket through the assistant. Do not retry.",
          };
        }
        // Check the picks against the ERP's configured lists before writing so
        // the model can correct a value instead of getting a round-trip refusal.
        const options = await fetchTicketFormOptions(sid);
        if (!options.ok) {
          void reportAssistantFailure(sid, "assistant:ticket-options", options.message, { reason: options.reason });
          return { created: false, error: options.reason, message: options.message };
        }
        const problems: string[] = [];
        // The customer's OWN answers (category / priority / department) are
        // authoritative: re-read them from the transcript and override whatever
        // the model put in the tool call (it tends to drift to defaults — e.g.
        // customer said Priority: Low → Medium, ক্যাটাগরি Question → Bug).
        const spoken = resolveSpokenTicketChoices(context.turns ?? [], {
          types: options.data.types,
          priorities: options.data.priorities,
          teams: options.data.teams,
        });
        const chosenType = spoken.ticketType || input.ticketType;
        const chosenPriority = spoken.priority || input.priority;
        const chosenDepartment = spoken.department || input.department;
        if (options.data.types.length && !options.data.types.includes(chosenType)) {
          problems.push(`ticketType must be one of: ${options.data.types.join(", ")}`);
        }
        if (options.data.priorities.length && !options.data.priorities.includes(chosenPriority)) {
          problems.push(`priority must be one of: ${options.data.priorities.join(", ")}`);
        }
        if (options.data.teams.length && !options.data.teams.includes(chosenDepartment)) {
          problems.push(`department must be one of: ${options.data.teams.join(", ")}`);
        }
        if (problems.length) return { created: false, error: "validation", message: problems.join("; ") };

        // The form's "Additional (optional)" section: any extra text stays folded
        // into the description (the page becomes the ticket's route field and
        // files attached in this chat are uploaded as real ticket attachments).
        const extra = (input.additionalInfo || "").trim();
        const extraIsNone = /^(?:নেই|নাই|কিছু\s*নেই|না|none|no|n\/a|nil|-|—)$/i.test(extra);
        const extraLabel = /[\u0980-\u09FF]/.test(extra) ? "অতিরিক্ত" : "Additional";
        const description = extra && !extraIsNone ? `${input.description}\n\n${extraLabel}: ${extra}` : input.description;
        const relatedRoute = (input.relatedRoute || "").trim().slice(0, 255);

        // Upload the screenshot(s) the customer attached in this chat through
        // the same `help_desk.upload_attachment` the New Ticket form's paperclip
        // uses — so they land on the ticket's conversation with no form visit.
        const uploaded: Array<{ name: string; url: string }> = [];
        const attachedFiles: string[] = [];
        const failedFiles: string[] = [];
        for (const blob of (context.files ?? []).slice(0, 5)) {
          const upload = await uploadAssistantAttachment(sid, blob);
          if (upload.ok) {
            uploaded.push({ name: upload.data.name, url: upload.data.url });
            attachedFiles.push(blob.fileName);
          } else {
            failedFiles.push(blob.fileName);
          }
        }

        const result = await createMyTicket(sid, {
          subject: input.subject,
          ticketType: chosenType,
          priority: chosenPriority,
          department: chosenDepartment,
          description,
          preferredContact: input.preferredContact,
          contactName: input.contactName,
          contactEmail: input.contactEmail,
          contactMobile: input.contactMobile,
          relatedRoute: relatedRoute || undefined,
          attachments: uploaded,
        });
        if (!result.ok) return { created: false, error: result.reason, message: result.message };
        const t = result.data;
        return {
          created: true,
          ticket: {
            id: t.id,
            subject: t.subject,
            status: t.statusLabel || t.status,
            priority: t.priority,
            category: t.type,
            department: t.department,
            created: t.created || undefined,
            duplicate: t.duplicate || undefined,
            related_route: relatedRoute || undefined,
            attachments: attachedFiles.length ? attachedFiles : undefined,
            attachments_failed: failedFiles.length ? failedFiles : undefined,
            url: t.url,
          },
          message: t.duplicate
            ? "An identical open ticket already exists — tell the customer about that existing ticket id; do not create another."
            : failedFiles.length
              ? `Ticket created and linked to the customer account, but these attachments could not be uploaded: ${failedFiles.join(", ")}. Tell the customer to attach them again in the chat.`
              : "Ticket created and linked to the customer account. Quote the ticket id and status to the customer.",
        };
      },
    }),
  };
}

export type AssistantTools = ReturnType<typeof createAssistantTools>;
