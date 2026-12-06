/**
 * Tools the STAFF AI Assistant may call.
 *
 * Each tool reads the caller's OWN records through the session `sid` (see
 * `staff-data.ts`) and returns a SMALL, plain JSON result — the model never
 * receives GL names, account numbers, emails or file URLs, only the facts it
 * needs to answer the question. Tools are read-only; there is no tool that can
 * create, submit or cancel anything.
 */
import "server-only";

import { tool } from "ai";
import { z } from "zod";

import {
  fetchMyAttendance,
  fetchMyStaffClaims,
  fetchMyStaffCustomers,
  fetchMyStaffJournalEntries,
  fetchMyStaffLeads,
  fetchMyStaffPayments,
  fetchMyStaffProposals,
  fetchStaffOverview,
  formatMoney,
} from "@/lib/assistant/staff-data";

export function createStaffAssistantTools(sid: string) {
  return {
    getMyOverview: tool({
      description:
        "The signed-in employee's own account overview (the /userDashboard payload): profile name, roles, the dashboard figures (leads, orders, activity counts) and the latest successful sign-in. Use it for general 'my account / overview / dashboard' questions.",
      inputSchema: z.object({}),
      execute: async () => {
        const result = await fetchStaffOverview(sid);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          name: result.data.name,
          email: result.data.email,
          roles: result.data.roles,
          stats: result.data.stats,
          last_sign_in: result.data.lastActivity || undefined,
        };
      },
    }),

    getMyLeads: tool({
      description:
        "List leads (the /userDashboard/leads page): lead id, name, organization, status, source, last created first. Use it whenever the question is about leads or prospects.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional().describe("How many leads to return (default 8)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyStaffLeads(sid, limit ?? 8);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          leads: result.data.map((lead) => ({
            id: lead.id,
            name: lead.name,
            organization: lead.organization,
            status: lead.status,
            source: lead.source,
            created: lead.created,
          })),
        };
      },
    }),

    getMyCustomers: tool({
      description:
        "List the customers this employee created (the /userDashboard/create-customer page): customer id, name, mobile, created date. Only available when the account has the Customer Creator role; otherwise it returns a permission error.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many customers to return (default 8)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyStaffCustomers(sid, limit ?? 8);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          customers: result.data.map((row) => ({
            id: row.id,
            name: row.name,
            mobile: row.mobile,
            created: row.created,
          })),
        };
      },
    }),

    getMyAttendance: tool({
      description:
        "The employee's check-in / check-out state today (the /userDashboard/check-in-out page): whether checked in, last IN time, last OUT time. Use it for attendance, check-in and check-out questions.",
      inputSchema: z.object({}),
      execute: async () => {
        const result = await fetchMyAttendance(sid);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          employee: result.data.employeeName,
          state: result.data.state,
          checked_in: result.data.checkedIn,
          last_in: result.data.lastIn || undefined,
          last_out: result.data.lastOut || undefined,
        };
      },
    }),

    getMyExpenseClaims: tool({
      description:
        "List the employee's own expense claims (the /userDashboard/expense-claim page): claim id, date, amount, status (draft / approved / reimbursed / rejected), remark. Use it for expense or reimbursement questions.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many claims to return (default 8)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyStaffClaims(sid, limit ?? 8);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          claims: result.data.map((row) => ({
            id: row.id,
            date: row.date,
            amount: formatMoney(row.amount, row.currency),
            status: row.status,
            remark: row.remark,
          })),
        };
      },
    }),

    getMyPayments: tool({
      description:
        "List Payment Entries this employee created (the /userDashboard/payment-entry page): id, date, amount, currency, status, mode of payment. Use it for questions about payments the user recorded.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many payments to return (default 8)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyStaffPayments(sid, limit ?? 8);
        if (!result.ok) return { error: result.reason, message: result.message };
        const submitted = result.data.filter((row) => row.docstatus === 1);
        const total = submitted.reduce((sum, row) => sum + row.amount, 0);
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
            party: row.party,
          })),
        };
      },
    }),

    getMyJournalEntries: tool({
      description:
        "List Journal Entries this employee created (the /userDashboard/journal-entry page): id, date, voucher type, title/remark, total debit, status. Use it for journal or accounting-entry questions.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many entries to return (default 8)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyStaffJournalEntries(sid, limit ?? 8);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          entries: result.data.map((row) => ({
            id: row.id,
            date: row.date,
            voucher_type: row.voucherType,
            title: row.title,
            total_debit: formatMoney(row.amount, "BDT"),
            status: row.docstatus === 1 ? "Submitted" : "Draft",
          })),
        };
      },
    }),

    getMyProposals: tool({
      description:
        "List proposals (in the ERP the document is called Sales Order; the /userDashboard/sales-order page) created by this employee: id, date, amount, status, customer. Use it for questions about proposals, orders, quotes, delivery or billing status.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many proposals to return (default 8)."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchMyStaffProposals(sid, limit ?? 8);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          proposals: result.data.map((row) => ({
            id: row.id,
            date: row.date,
            amount: formatMoney(row.amount, row.currency),
            status: row.status,
            draft: row.docstatus === 0,
            customer: row.customer,
          })),
        };
      },
    }),
  };
}

export type StaffAssistantTools = ReturnType<typeof createStaffAssistantTools>;
