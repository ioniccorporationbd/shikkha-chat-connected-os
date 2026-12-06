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
  fetchMyOverview,
  fetchMyPayments,
  fetchMyProposals,
  fetchMyServiceBuild,
  fetchMyTickets,
  fetchServiceBuildInvoice,
  fetchTicketThread,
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

    getMyTickets: tool({
      description:
        "List the help-desk tickets opened by this customer (ticket id, subject, status, priority, last message). Use it whenever the question is about support tickets, complaints or issue status.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional().describe("How many tickets to return (default 8)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyTickets(sid, limit ?? 8);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          tickets: result.data.map((ticket) => ({
            ticket: ticket.ticket,
            subject: ticket.subject,
            status: ticket.statusLabel || ticket.status,
            priority: ticket.priority,
            lastMessage: ticket.lastMessage,
            lastMessageAt: ticket.lastMessageAt,
          })),
        };
      },
    }),

    getTicketThread: tool({
      description:
        "Read one ticket's conversation: the last messages with who wrote them. Use it when the customer asks what was said on a specific ticket after getMyTickets gave the ticket id.",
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

    getMyProposals: tool({
      description:
        "List this customer's proposals (in the ERP the document is called Sales Order): id, date, amount, status. Use it for questions about orders, quotes, proposals, delivery or billing status.",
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
            amount: formatMoney(row.amount, row.currency),
            status: row.status,
            draft: row.docstatus === 0,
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
