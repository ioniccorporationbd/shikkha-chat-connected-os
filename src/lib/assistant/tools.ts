/**
 * Tools the customer AI Assistant may call.
 *
 * Each tool reads the caller's OWN records through the session `sid` (see
 * `data.ts`) and returns a SMALL, plain JSON result — the model never receives
 * account numbers, GL names, emails or file URLs, only the facts it needs to
 * answer the question. Tools are read-only; there is no tool that can create,
 * submit or cancel anything.
 */
import "server-only";

import { tool } from "ai";
import { z } from "zod";

import {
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
  fetchTicketThread,
  fetchMyTicketDetail,
  formatMoney,
} from "@/lib/assistant/data";

export function createAssistantTools(sid: string) {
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
        "List this customer's OWN help-desk tickets from /helpdesk/tickets (ticket id, subject, type, status, priority, assigned agent, created date, last message, message count, open/closed). Use it whenever the question is about support tickets, complaints or issue status. Filter with status: 'open' (still open), 'solved' (Status is Resolved OR Closed), 'closed' (any non-open), or 'all'. For ONE ticket's full detail (description, all messages) call getMyTicketDetail.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional().describe("How many tickets to return (default 8)."),
        status: z
          .enum(["all", "open", "closed", "solved"])
          .optional()
          .describe(
            "Filter: 'open' (still open), 'solved' (Status = Resolved or Closed), 'closed' (any non-open), or 'all' (default)."
          ),
      }),
      execute: async ({ limit, status }) => {
        const result = await fetchMyTickets(sid, limit ?? 8, status ?? "all");
        if (!result.ok) return { error: result.reason, message: result.message };
        const page = result.data;
        return {
          total: page.total,
          returned: page.tickets.length,
          status: page.status,
          tickets: page.tickets.map((ticket) => ({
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
        "List this customer's own payment entries (id, date, amount, currency, status, mode of payment). Use it for questions about payments, how much was paid, and when.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many payments to return (default 10)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyPayments(sid, limit ?? 10);
        if (!result.ok) return { error: result.reason, message: result.message };
        const total = result.data
          .filter((row) => row.docstatus === 1)
          .reduce((sum, row) => sum + row.amount, 0);
        return {
          count: result.data.length,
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
        "List the signed-in customer's OWN Payment Entries — the ERP Payment Entry records behind the /desk/accounts/payment-entry page. Each entry has id, date, payment type, party name, amount, currency, status, mode of payment, reference no and company. Use it for ANY payment-entry question: 'my payment entries', 'my payments', 'how much did I pay', 'my submitted/paid payments'. IMPORTANT: a 'paid' payment entry means its STATUS field is SUBMITTED — pass status:'paid' to return only entries whose Status is Submitted; status:'draft' returns drafts; 'all' (default) returns both. These are always the signed-in user's own entries, never another customer's.",
      inputSchema: z.object({
        status: z
          .enum(["all", "paid", "draft"])
          .optional()
          .describe("Filter: 'paid' = only entries whose Status is Submitted, 'draft' = only Draft, 'all' = both (default)."),
        limit: z.number().int().min(1).max(50).optional().describe("How many entries to return (default 20)."),
      }),
      execute: async ({ status, limit }) => {
        const result = await fetchMyPaymentEntries(sid, { status, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        const s = result.data.summary;
        return {
          count: s.count,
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
  };
}

export type AssistantTools = ReturnType<typeof createAssistantTools>;
