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
  fetchMyStaffContact,
  fetchMyStaffCustomers,
  fetchMyStaffJournalEntries,
  fetchMyStaffLeads,
  fetchMyStaffPayments,
  fetchMyStaffProposals,
  fetchMyStaffTasks,
  fetchStaffCustomers,
  fetchStaffCustomerDetail,
  fetchStaffCrmLeads,
  fetchStaffCrmLeadDetail,
  fetchStaffCrmTasks,
  fetchStaffCrmTaskDetail,
  fetchStaffCrmNotes,
  fetchStaffCrmNoteDetail,
  fetchStaffSuppliers,
  fetchStaffSupplierDetail,
  fetchStaffSalesOrders,
  fetchStaffSalesOrderDetail,
  fetchStaffTickets,
  fetchStaffTicketDetail,
  fetchStaffAssignedTickets,
  fetchStaffExpenseClaimDetail,
  fetchStaffExpenseClaims,
  fetchStaffLeadDetail,
  fetchStaffLeadTasksAndNotes,
  fetchStaffJournalEntries,
  fetchStaffJournalEntryDetail,
  fetchStaffOverview,
  fetchStaffPaymentEntries,
  fetchStaffPaymentEntryDetail,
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

    getMyContact: tool({
      description:
        "The signed-in employee's OWN contact details from their User record (the desk User page ▸ user_details tab): full name, email, mobile_no (their mobile number) and the editable profile phone. Use it whenever the question is about the user's own mobile number, phone number, email or contact details — quote the number exactly, never invent one.",
      inputSchema: z.object({}),
      execute: async () => {
        const result = await fetchMyStaffContact(sid);
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          name: result.data.name,
          email: result.data.email,
          mobile_no: result.data.mobile || undefined,
          phone: result.data.phone || undefined,
          designation: result.data.designation || undefined,
          department: result.data.department || undefined,
        };
      },
    }),

    getMyLeads: tool({
      description:
        "List leads (the /userDashboard/leads ▸ Leads board, which mirrors CRM's /crm/leads/view/list): for each lead returns id, name, organization, status, source, mobile, email, owner and created date. Two views match the page tabs: mine=false/omit = 'All Leads', mine=true = 'My Leads' (leads owned by the signed-in employee). Pass search to match a name/organization/mobile, or status to filter (e.g. 'Qualified', 'Lead', 'Converted'). Use it for any question about leads, prospects, their contact info or lead counts.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional().describe("How many leads to return (default 8)."),
        mine: z.boolean().optional().describe("true = My Leads (owned by me); false/omit = All Leads."),
        search: z.string().trim().optional().describe("Match a customer name, organization, mobile or email."),
        status: z.string().trim().optional().describe("Filter by lead status, e.g. 'Qualified', 'Lead', 'Converted'."),
      }),
      execute: async ({ limit, mine, search, status }) => {
        const result = await fetchMyStaffLeads(sid, limit ?? 8, Boolean(mine), {
          search: search ?? "",
          status: status ?? "",
        });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          scope: mine ? "my_leads" : "all_leads",
          count: result.data.length,
          leads: result.data.map((lead) => ({
            id: lead.id,
            name: lead.name,
            organization: lead.organization,
            status: lead.status,
            source: lead.source,
            mobile: lead.mobile || undefined,
            email: lead.email || undefined,
            owner: lead.owner || undefined,
            created: lead.created,
          })),
        };
      },
    }),

    getLeadDetail: tool({
      description:
        "Full detail of ONE lead (the /userDashboard/leads/<lead-id> view — the lead's Data tab, opened by 'View details' on the leads board). Pass the lead id (e.g. 'CRM-LEAD-2026-00021') or its exact name. Returns the lead's name, organization, status, source, owner, email, mobile and every Data-tab field (label/value), quoted exactly. Use it when the user asks about a specific lead's details, contact, owner or fields — not for the whole list.",
      inputSchema: z.object({
        lead: z.string().trim().min(1).describe("The lead id (e.g. CRM-LEAD-2026-00021) or its exact name."),
        language: z.enum(["bn", "en"]).optional().describe("Field-label language (default bn)."),
      }),
      execute: async ({ lead, language }) => {
        const result = await fetchStaffLeadDetail(sid, lead, language ?? "bn");
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          id: result.data.id,
          name: result.data.name,
          organization: result.data.organization || undefined,
          status: result.data.status,
          source: result.data.source || undefined,
          owner: result.data.owner || undefined,
          email: result.data.email || undefined,
          mobile: result.data.mobile || undefined,
          created: result.data.created,
          modified: result.data.modified,
          fields: result.data.fields,
        };
      },
    }),

    getLeadTasksForLead: tool({
      description:
        "The TASKS that belong to ONE specific lead — the Tasks tab (#tasks) of the lead page /crm/leads/<lead-id>. Pass the lead id (e.g. 'CRM-LEAD-2026-00021'). Returns each linked CRM Task's id, title, description, status, priority, assignee and due date. Use it when the user asks 'what tasks are on this lead', 'tasks of lead X', 'show the tasks for CRM-LEAD-...' — i.e. tasks attached to ONE lead. This is NOT the global tasks board; use getLeadTasks for the cross-lead Assigned/All/Completed board.",
      inputSchema: z.object({
        lead: z.string().trim().min(1).describe("The lead id, e.g. CRM-LEAD-2026-00021."),
        language: z.enum(["bn", "en"]).optional().describe("Language for lead name labels (default bn)."),
      }),
      execute: async ({ lead, language }) => {
        const result = await fetchStaffLeadTasksAndNotes(sid, lead, language ?? "bn");
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          lead: result.data.id,
          name: result.data.name || undefined,
          count: result.data.tasks.length,
          tasks: result.data.tasks.map((task) => ({
            id: task.id,
            title: task.title,
            status: task.status || undefined,
            priority: task.priority || undefined,
            assigned_to: task.assignedLabel || task.assignedTo || undefined,
            due_date: task.dueDate || undefined,
            description: task.description || undefined,
          })),
        };
      },
    }),

    getLeadNotesForLead: tool({
      description:
        "The NOTES that belong to ONE specific lead — the Notes tab (#notes) of the lead page /crm/leads/<lead-id>. Pass the lead id (e.g. 'CRM-LEAD-2026-00021'). Returns each linked CRM Note's id, title, body/content, author, updated time and pinned flag. Use it when the user asks 'what notes are on this lead', 'notes of lead X', 'show the notes for CRM-LEAD-...' — i.e. notes attached to ONE lead. This is NOT the desk-wide notes list; use getCrmNotes for the CRM /crm/notes/view/list master.",
      inputSchema: z.object({
        lead: z.string().trim().min(1).describe("The lead id, e.g. CRM-LEAD-2026-00021."),
        language: z.enum(["bn", "en"]).optional().describe("Language for lead name labels (default bn)."),
      }),
      execute: async ({ lead, language }) => {
        const result = await fetchStaffLeadTasksAndNotes(sid, lead, language ?? "bn");
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          lead: result.data.id,
          name: result.data.name || undefined,
          count: result.data.notes.length,
          notes: result.data.notes.map((note) => ({
            id: note.id,
            title: note.title || undefined,
            body: note.body || undefined,
            author: note.author || undefined,
            updated: note.updated || undefined,
            pinned: note.pinned || undefined,
          })),
        };
      },
    }),

    getLeadTasks: tool({
      description:
        "List CRM tasks from the /userDashboard/leads ▸ Tasks board, with the board summary. The board has three task tabs: 'Assigned Tasks' (mine=true → tasks assigned to me), 'All Tasks' (mine=false/omit), and 'Completed Tasks' (completed_only=true → only Done/Closed tasks). The summary reports total, due today, due this week, completed this week and overdue counts. Use it for any question about tasks, to-dos, assigned work or completed work.",
      inputSchema: z.object({
        mine: z.boolean().optional().describe("true = Assigned Tasks (assigned to me); false/omit = All Tasks."),
        completed_only: z.boolean().optional().describe("true = only completed (Done/Closed) tasks — the Completed Tasks tab."),
        limit: z.number().int().min(1).max(50).optional().describe("How many task rows to return (default 20)."),
      }),
      execute: async ({ mine, completed_only, limit }) => {
        const result = await fetchMyStaffTasks(sid, { mine: Boolean(mine), limit: limit ?? 20 });
        if (!result.ok) return { error: result.reason, message: result.message };
        const isDone = (status: string) => ["Done", "Closed"].includes(status);
        const rows = (completed_only ? result.data.tasks.filter((t) => isDone(t.status)) : result.data.tasks).slice(
          0,
          limit ?? 20
        );
        return {
          scope: completed_only ? "completed_tasks" : mine ? "assigned_tasks" : "all_tasks",
          summary: {
            all: result.data.summary.all,
            due_today: result.data.summary.today,
            due_this_week: result.data.summary.week,
            completed_this_week: result.data.summary.completedWeek,
            overdue: result.data.summary.overdue,
          },
          count: rows.length,
          tasks: rows.map((task) => ({
            id: task.id,
            title: task.title,
            status: task.status,
            priority: task.priority || undefined,
            type: task.type || undefined,
            due_date: task.dueDate || undefined,
            assigned_to: task.assignedLabel || task.assignedTo || undefined,
            lead: task.lead || undefined,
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

    getCustomers: tool({
      description:
        "The Customer master the desk selling/customer list shows — every Customer the signed-in user may Read, read straight from the Customer doctype. Returns id, name, customer group, territory, customer type, mobile, email and created date. Use it for questions about customers, customer details, a specific customer (pass search with their name/mobile), counts and contact info. For customers the user CREATED themselves use getMyCustomers instead.",
      inputSchema: z.object({
        search: z
          .string()
          .trim()
          .optional()
          .describe("Optional text to match a customer by name, id, mobile or email (like the desk list search)."),
        limit: z.number().int().min(1).max(25).optional().describe("How many customers to return (default 10)."),
      }),
      execute: async ({ search, limit }) => {
        const result = await fetchStaffCustomers(sid, { search, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          search: search || null,
          customers: result.data.map((row) => ({
            id: row.id,
            name: row.name,
            customer_group: row.group || undefined,
            territory: row.territory || undefined,
            customer_type: row.type || undefined,
            mobile: row.mobile || undefined,
            email: row.email || undefined,
            created: row.created || undefined,
          })),
        };
      },
    }),

    getSuppliers: tool({
      description:
        "The Supplier master the desk /desk/supplier list shows — every Supplier the signed-in user may Read, read straight from the Supplier doctype. Returns id, name, supplier group, supplier type, country, mobile, email and created date. Use it for questions about suppliers / vendors, supplier details, a specific supplier (pass search with their name/mobile), counts and contact info.",
      inputSchema: z.object({
        search: z
          .string()
          .trim()
          .optional()
          .describe("Optional text to match a supplier by name, id, mobile or email (like the desk list search)."),
        limit: z.number().int().min(1).max(25).optional().describe("How many suppliers to return (default 10)."),
      }),
      execute: async ({ search, limit }) => {
        const result = await fetchStaffSuppliers(sid, { search, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          search: search || null,
          suppliers: result.data.map((row) => ({
            id: row.id,
            name: row.name,
            supplier_group: row.group || undefined,
            supplier_type: row.type || undefined,
            country: row.country || undefined,
            mobile: row.mobile || undefined,
            email: row.email || undefined,
            created: row.created || undefined,
          })),
        };
      },
    }),

    getSupplierDetail: tool({
      description:
        "Full detail of ONE supplier from the desk /desk/supplier page (frappe.client.get on Supplier): name, supplier group, supplier type, country, mobile, email, created/modified. Use it when the employee names a specific supplier id (like SUP-0001).",
      inputSchema: z.object({
        name: z.string().trim().min(1).describe("The supplier id, e.g. SUP-0001."),
      }),
      execute: async ({ name }) => {
        const result = await fetchStaffSupplierDetail(sid, name);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          name: d.name,
          supplier_group: d.group || undefined,
          supplier_type: d.type || undefined,
          country: d.country || undefined,
          mobile: d.mobile || undefined,
          email: d.email || undefined,
          created: d.created || undefined,
          modified: d.modified || undefined,
        };
      },
    }),

    getCustomerDetail: tool({
      description:
        "Full detail of ONE customer from the desk /desk/selling/customer page (frappe.client.get on Customer): name, customer group, territory, customer type, country, mobile, email, created/modified. Use it when the employee names a specific customer id (like CUST-0001). For a list of customers use getCustomers instead.",
      inputSchema: z.object({
        name: z.string().trim().min(1).describe("The customer id, e.g. CUST-0001."),
      }),
      execute: async ({ name }) => {
        const result = await fetchStaffCustomerDetail(sid, name);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          name: d.name,
          customer_group: d.group || undefined,
          territory: d.territory || undefined,
          customer_type: d.type || undefined,
          country: d.country || undefined,
          mobile: d.mobile || undefined,
          email: d.email || undefined,
          created: d.created || undefined,
          modified: d.modified || undefined,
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
        "List the employee's OWN expense claims only (the /userDashboard/expense-claim page): claim id, date, amount, status (draft / approved / reimbursed / rejected), remark. For the desk-wide list (all claims visible on /desk/expenses/expense-claim, richer columns) use getExpenseClaims instead.",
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

    getExpenseClaims: tool({
      description:
        "List expense claims exactly as the desk page /desk/expenses/expense-claim shows them (frappe.client.get_list on the Expense Claim doctype, permission-scoped). Returns each claim's id, employee name, posting date, claimed amount, sanctioned amount, reimbursed amount, status, approval status and paid flag. Use it for desk expense-claim questions ('all expense claims', 'approved claims', 'claims of <employee>'). Pass search (claim id or employee name) or status (Draft / Submitted / Approved / Paid) to narrow. For a single claim's full detail with line items, call getExpenseClaimDetail.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional().describe("How many claims to return (default 10)."),
        search: z.string().optional().describe("Filter by claim id or employee name."),
        status: z.string().optional().describe("Filter by status, e.g. Draft, Submitted, Approved, Paid."),
      }),
      execute: async ({ limit, search, status }) => {
        const result = await fetchStaffExpenseClaims(sid, { limit: limit ?? 10, search, status });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          claims: result.data.map((row) => ({
            id: row.id,
            employee: row.employeeName || row.employee,
            date: row.date,
            claimed: formatMoney(row.claimed, row.currency),
            sanctioned: formatMoney(row.sanctioned, row.currency),
            reimbursed: formatMoney(row.reimbursed, row.currency),
            status: row.status || undefined,
            approval_status: row.approvalStatus || undefined,
            paid: row.paid,
          })),
        };
      },
    }),

    getExpenseClaimDetail: tool({
      description:
        "Full detail of ONE expense claim (the desk Expense Claim detail form): employee, department, cost center, approver, posting date, claimed / sanctioned / reimbursed amounts, status, approval status, remark, and its line items (date, expense type, amount, sanctioned amount, description). Use when the employee names a specific claim id such as HR-EXP-2026-00001. Quote ids and amounts exactly.",
      inputSchema: z.object({
        claim: z.string().min(1).describe("The expense claim id, e.g. HR-EXP-2026-00001."),
      }),
      execute: async ({ claim }) => {
        const result = await fetchStaffExpenseClaimDetail(sid, claim);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          employee: d.employeeName || d.employee,
          employee_id: d.employee,
          department: d.department || undefined,
          cost_center: d.costCenter || undefined,
          approver: d.approver || undefined,
          posting_date: d.date,
          claimed: formatMoney(d.claimed, d.currency),
          sanctioned: formatMoney(d.sanctioned, d.currency),
          reimbursed: formatMoney(d.reimbursed, d.currency),
          status: d.status || undefined,
          approval_status: d.approvalStatus || undefined,
          paid: d.paid,
          currency: d.currency,
          remark: d.remark || undefined,
          modified: d.modified || undefined,
          items: d.items.map((it) => ({
            date: it.date,
            type: it.type,
            amount: formatMoney(it.amount, d.currency),
            sanctioned: formatMoney(it.sanctioned, d.currency),
            description: it.description || undefined,
          })),
        };
      },
    }),

    getMyPayments: tool({
      description:
        "List Payment Entries this employee created themselves (the /userDashboard/payment-entry page): id, date, amount, currency, status, mode of payment. Use it only for payments the user recorded personally. For the desk-wide list (all payment entries on /desk/expenses/payment-entry) use getPaymentEntries instead.",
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

    getPaymentEntries: tool({
      description:
        "List payment entries exactly as the desk page /desk/expenses/payment-entry shows them (frappe.client.get_list on the Payment Entry doctype, permission-scoped). Returns `count` = the TOTAL number of matching payment entries across the whole desk (NOT the page size), `totalAmount` = the summed amount over that whole set, and up to `limit` entries each with id, posting date, payment type (Receive/Pay/Internal Transfer), party, paid/received amount, currency, mode of payment, reference no, status and company. ALWAYS answer 'how many payment entries / total payment entries' from `count` and 'total amount' from `totalAmount` — NEVER by counting the `payments` array, which is only one page. Pass search (entry id / party / reference no), status (Draft / Submitted / Reconciled / Cancelled) or type (Receive/Pay) to narrow the whole set. For a single entry's full detail with references, call getPaymentEntryDetail.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(20).optional().describe("How many entries to display (default 8). Does NOT affect count/totalAmount, which always cover the whole set."),
        search: z.string().trim().optional().describe("Free text: entry id, party name or reference no."),
        status: z.string().trim().optional().describe("Status filter, e.g. Draft, Submitted, Reconciled, Cancelled."),
        type: z.string().trim().optional().describe("Payment type filter: Receive or Pay."),
      }),
      execute: async ({ limit, search, status, type }) => {
        const result = await fetchStaffPaymentEntries(sid, { limit: limit ?? 8, search, status, type });
        if (!result.ok) return { error: result.reason, message: result.message };
        const s = result.data;
        return {
          count: s.count,
          totalAmount: formatMoney(s.totalAmount, s.currency),
          currency: s.currency,
          showing: s.entries.length,
          note: "`count` and `totalAmount` cover the WHOLE matched set; `payments` is only the first page. Use `count` for how-many answers.",
          payments: s.entries.map((row) => ({
            id: row.id,
            date: row.date,
            type: row.paymentType,
            party: row.partyName || row.party,
            amount: formatMoney(row.amount, row.currency),
            mode: row.mode,
            reference_no: row.referenceNo || undefined,
            status: row.status,
            company: row.company || undefined,
          })),
        };
      },
    }),

    getPaymentEntryDetail: tool({
      description:
        "Full detail of ONE payment entry (the desk Payment Entry form): posting date, payment type, party, paid-from / paid-to accounts, paid / received / allocated / unallocated amounts, mode of payment, reference no & date, status, company, remarks, and its reference allocation rows (reference doctype, reference name, total, outstanding, allocated). Use when the user names a specific entry id such as ACC-PAY-2026-00045. Quote ids and amounts exactly.",
      inputSchema: z.object({
        entry: z.string().min(1).describe("The payment entry id, e.g. ACC-PAY-2026-00045."),
      }),
      execute: async ({ entry }) => {
        const result = await fetchStaffPaymentEntryDetail(sid, entry);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          date: d.date,
          type: d.paymentType,
          party_type: d.partyType || undefined,
          party: d.partyName || d.party,
          party_id: d.party || undefined,
          paid_from: d.paidFrom || undefined,
          paid_to: d.paidTo || undefined,
          paid: formatMoney(d.paid, d.currency),
          received: formatMoney(d.received, d.currency),
          total_allocated: formatMoney(d.totalAllocated, d.currency),
          unallocated: formatMoney(d.unallocated, d.currency),
          mode: d.mode || undefined,
          reference_no: d.referenceNo || undefined,
          reference_date: d.referenceDate || undefined,
          status: d.status || undefined,
          company: d.company || undefined,
          remarks: d.remarks || undefined,
          modified: d.modified || undefined,
          references: d.references.map((r) => ({
            doctype: r.referenceDoctype,
            name: r.referenceName,
            total: formatMoney(r.totalAmount, d.currency),
            outstanding: formatMoney(r.outstandingAmount, d.currency),
            allocated: formatMoney(r.allocatedAmount, d.currency),
          })),
        };
      },
    }),

    getMyJournalEntries: tool({
      description:
        "List Journal Entries this employee created themselves (the /userDashboard/journal-entry page): id, date, voucher type, title/remark, total debit, status. Use it only for journals the user made personally. For the desk-wide list (all journal entries on /desk/expenses/journal-entry) use getJournalEntries instead.",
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

    getJournalEntries: tool({
      description:
        "List journal entries exactly as the desk page /desk/expenses/journal-entry shows them (frappe.client.get_list on the Journal Entry doctype, permission-scoped): id, posting date, voucher type, title, remark, total debit/credit, status and company. Use this for 'journal entries / accounting entries / journal vouchers on the desk' questions. Pass search (entry id / title / remark / cheque no) or status (Draft / Submitted / Cancelled) to narrow. When the employee names ONE journal entry's details (by id like ACC-JV-2026-00058), call getJournalEntryDetail instead.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe("How many journal entries to return (default 8)."),
        search: z.string().optional().describe("Free-text search over entry id, title, remark or cheque no."),
        status: z.enum(["Draft", "Submitted", "Cancelled"]).optional().describe("Filter by document status."),
      }),
      execute: async ({ limit, search, status }) => {
        const result = await fetchStaffJournalEntries(sid, { limit: limit ?? 8, search, status });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          entries: result.data.map((row) => ({
            id: row.id,
            date: row.date,
            voucher_type: row.voucherType,
            title: row.title,
            remark: row.remark,
            total_debit: formatMoney(row.totalDebit, row.currency),
            total_credit: formatMoney(row.totalCredit, row.currency),
            status: row.status,
            company: row.company,
          })),
        };
      },
    }),

    getJournalEntryDetail: tool({
      description:
        "Full detail of ONE journal entry from the desk (frappe.client.get on Journal Entry): posting date, voucher type, title, remarks, total debit/credit, status, company, cheque/bill no, and every account line (account, debit, credit, party). Use it when the employee asks for the details of a specific journal entry id.",
      inputSchema: z.object({
        name: z.string().trim().min(1).describe("The journal entry id, e.g. ACC-JV-2026-00058."),
      }),
      execute: async ({ name }) => {
        const result = await fetchStaffJournalEntryDetail(sid, name);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          date: d.date,
          voucher_type: d.voucherType,
          title: d.title,
          remark: d.remark,
          user_remark: d.userRemark,
          total_debit: formatMoney(d.totalDebit, d.currency),
          total_credit: formatMoney(d.totalCredit, d.currency),
          status: d.status,
          company: d.company,
          cheque_no: d.chequeNo,
          bill_no: d.billNo,
          account_lines: d.accounts.map((a) => ({
            account: a.account,
            debit: formatMoney(a.debit, d.currency),
            credit: formatMoney(a.credit, d.currency),
            party_type: a.partyType,
            party: a.party,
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

    getProposals: tool({
      description:
        "The desk-wide Sales Order / proposal master (the /desk/selling/sales-order page) — every Sales Order the signed-in user may Read, not just their own. Returns id, date, delivery date, amount, status, customer. Use it for questions about proposals, sales orders, order details or delivery/billing status across the desk. Pass search (order id / customer) to narrow, status to filter, or an id to getProposalDetail.",
      inputSchema: z.object({
        search: z
          .string()
          .trim()
          .optional()
          .describe("Optional text to match an order by id or customer (like the desk list search)."),
        status: z
          .string()
          .trim()
          .optional()
          .describe("Optional status filter, e.g. Draft, To Deliver and Bill, Completed, Cancelled."),
        limit: z.number().int().min(1).max(20).optional().describe("How many proposals to return (default 8)."),
      }),
      execute: async ({ search, status, limit }) => {
        const result = await fetchStaffSalesOrders(sid, { search, status, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          search: search || null,
          status: status || null,
          proposals: result.data.map((row) => ({
            id: row.id,
            date: row.date,
            delivery_date: row.deliveryDate || undefined,
            amount: formatMoney(row.amount, row.currency),
            status: row.status,
            draft: row.docstatus === 0,
            customer: row.customerName || row.customer || undefined,
          })),
        };
      },
    }),

    getProposalDetail: tool({
      description:
        "Full detail of ONE sales order / proposal from the desk /desk/selling/sales-order page (frappe.client.get on Sales Order): id, customer, date, delivery date, grand total, status, company, created/modified and the item lines (item code, name, qty, rate, amount). Use it when the employee names a specific order id (like SAL-ORD-2026-00002).",
      inputSchema: z.object({
        name: z.string().trim().min(1).describe("The Sales Order id, e.g. SAL-ORD-2026-00002."),
      }),
      execute: async ({ name }) => {
        const result = await fetchStaffSalesOrderDetail(sid, name);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          customer: d.customerName || d.customer || undefined,
          date: d.date || undefined,
          delivery_date: d.deliveryDate || undefined,
          grand_total: formatMoney(d.amount, d.currency),
          status: d.status,
          draft: d.docstatus === 0,
          company: d.company || undefined,
          created: d.created || undefined,
          modified: d.modified || undefined,
          items_count: d.itemsCount,
          items: d.items.map((it) => ({
            item_code: it.itemCode,
            item_name: it.itemName || undefined,
            qty: it.qty,
            rate: formatMoney(it.rate, d.currency),
            amount: formatMoney(it.amount, d.currency),
          })),
        };
      },
    }),

    getTickets: tool({
      description:
        "The desk-wide Helpdesk ticket master (the /helpdesk/tickets page, HD Ticket doctype) — every ticket the signed-in user may Read across the helpdesk, not only their own. Use it whenever the employee wants the tickets or their DETAILS (\"show me the ticket details\", \"list tickets\", \"details of the open tickets\") even without naming a specific id — present the rows. `count` is the TOTAL number of matching tickets across the whole desk (NOT the page size); `tickets` is only the first page. ALWAYS answer 'how many / total tickets' from `count` — NEVER by counting the `tickets` array (that was the 20-vs-109 bug). Each ticket returns id, subject, status, priority, ticket type, raised_by, customer, assigned agent, created/modified. Use it for questions about support tickets in general, by status (Open, Replied, Resolved, Closed) or raised_by. Pass search (ticket id / subject / email) or status to narrow, or an id to getTicketDetail for the full body.",
      inputSchema: z.object({
        search: z.string().trim().optional().describe("Optional text to match a ticket by id, subject or raised_by email."),
        status: z.string().trim().optional().describe("Optional status filter, e.g. Open, Replied, Resolved, Closed."),
        limit: z.number().int().min(1).max(20).optional().describe("How many tickets to display (default 8). Does NOT affect count, which always covers the whole set."),
      }),
      execute: async ({ search, status, limit }) => {
        const result = await fetchStaffTickets(sid, { search, status, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        const s = result.data;
        return {
          count: s.count,
          search: search || null,
          status: status || null,
          showing: s.entries.length,
          note: "`count` covers the WHOLE matched desk set; `tickets` is only the first page. Use `count` for how-many/total answers.",
          tickets: s.entries.map((row) => ({
            id: row.id,
            subject: row.subject,
            status: row.status,
            priority: row.priority,
            ticket_type: row.ticketType || undefined,
            raised_by: row.raisedBy || undefined,
            customer: row.customer || undefined,
            agent: row.agent || undefined,
            created: row.created || undefined,
          })),
        };
      },
    }),

    getTicketDetail: tool({
      description:
        "Full detail of ONE desk Helpdesk ticket from /helpdesk/tickets (frappe.client.get on HD Ticket): subject, status, priority, ticket type, raised_by, customer, contact, assigned agent, company, created/modified and the description/body. Use it when the employee names a specific ticket id (like HD-TICKET-0003).",
      inputSchema: z.object({
        name: z.string().trim().min(1).describe("The Helpdesk ticket id, e.g. HD-TICKET-0003."),
      }),
      execute: async ({ name }) => {
        const result = await fetchStaffTicketDetail(sid, name);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          subject: d.subject,
          status: d.status,
          priority: d.priority,
          ticket_type: d.ticketType || undefined,
          raised_by: d.raisedBy || undefined,
          customer: d.customer || undefined,
          contact: d.contact || undefined,
          agent: d.agent || undefined,
          company: d.company || undefined,
          created: d.created || undefined,
          modified: d.modified || undefined,
          description: d.description || undefined,
        };
      },
    }),

    getMyAssignedTickets: tool({
      description:
        "The tickets assigned to / queued for the signed-in employee on the dashboard Help Desk (the /userDashboard/help-desk page). Use this when the employee asks about THEIR OWN tickets / assigned tickets / 'my tickets' / 'amar ticket'. Session-scoped server-side, so it only ever returns the caller's own tickets — never another system user's. `count` is the TOTAL for the caller's feed (NOT the page size); `tickets` is only the first page — answer how-many from `count`. Distinct from getTickets (the desk-wide /helpdesk/tickets master). Returns id, subject, status, priority, customer, assigned agent, last message + time.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(25).optional().describe("How many assigned tickets to display (default 8). Does NOT affect count."),
      }),
      execute: async ({ limit }) => {
        const result = await fetchStaffAssignedTickets(sid, limit);
        if (!result.ok) return { error: result.reason, message: result.message };
        const s = result.data;
        return {
          count: s.count,
          showing: s.entries.length,
          note: "`count` covers the caller's whole assigned set; `tickets` is only the first page.",
          tickets: s.entries.map((row) => ({
            id: row.id,
            subject: row.subject,
            status: row.statusLabel || row.status,
            priority: row.priority || undefined,
            customer: row.customer || undefined,
            assigned_agent: row.assignedAgent || undefined,
            last_message: row.lastMessage || undefined,
            last_message_at: row.lastMessageAt || undefined,
          })),
        };
      },
    }),

    getCrmLeads: tool({
      description:
        "The desk-wide CRM lead master (the CRM app's /crm/leads/view/list page, Frappe CRM 'CRM Lead' doctype) — every lead the signed-in user may Read, NOT just their own assigned leads. Use it for questions about CRM leads in general, by status (New, Contacted, Qualified, Converted, Lost, ...) or lead owner. Returns id, name, email, mobile, organization, status, source, owner, temperature, score, created/modified. Pass search (id / name / email / organization) or status to narrow, or an id to getCrmLeadDetail. Distinct from the employee's OWN leads feed.",
      inputSchema: z.object({
        search: z.string().trim().optional().describe("Optional text to match a lead by id, name, email or organization."),
        status: z.string().trim().optional().describe("Optional CRM lead status filter, e.g. New, Contacted, Qualified, Converted, Lost."),
        limit: z.number().int().min(1).max(20).optional().describe("How many leads to return (default 8)."),
      }),
      execute: async ({ search, status, limit }) => {
        const result = await fetchStaffCrmLeads(sid, { search, status, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          search: search || null,
          status: status || null,
          leads: result.data.map((row) => ({
            id: row.id,
            name: row.name,
            email: row.email || undefined,
            mobile: row.mobile || undefined,
            organization: row.organization || undefined,
            status: row.status,
            source: row.source || undefined,
            owner: row.owner || undefined,
            temperature: row.temperature || undefined,
            score: row.score || undefined,
            created: row.created || undefined,
          })),
        };
      },
    }),

    getCrmLeadDetail: tool({
      description:
        "Full detail of ONE CRM lead from /crm/leads/view/list (frappe.client.get on CRM Lead): name, email, mobile, organization, status, source, owner, temperature, score, job title, industry, territory, website, converted flag, created/modified. Use it when the employee names a specific CRM lead id (like CRM-LEAD-0001).",
      inputSchema: z.object({
        name: z.string().trim().min(1).describe("The CRM lead id, e.g. CRM-LEAD-0001."),
      }),
      execute: async ({ name }) => {
        const result = await fetchStaffCrmLeadDetail(sid, name);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          name: d.name,
          email: d.email || undefined,
          mobile: d.mobile || undefined,
          organization: d.organization || undefined,
          status: d.status,
          source: d.source || undefined,
          owner: d.owner || undefined,
          temperature: d.temperature || undefined,
          score: d.score || undefined,
          job_title: d.jobTitle || undefined,
          industry: d.industry || undefined,
          territory: d.territory || undefined,
          website: d.website || undefined,
          converted: d.converted,
          created: d.created || undefined,
          modified: d.modified || undefined,
        };
      },
    }),

    getCrmTasks: tool({
      description:
        "The desk-wide CRM task master (the CRM app's /crm/tasks/view/list page, Frappe CRM 'CRM Task' doctype) — every task the signed-in user may Read, NOT just their own. Use it for questions about CRM tasks in general, by status (Backlog, Todo, In Progress, Done, Canceled) or assignee. Returns id, title, status, priority, assigned_to, due date, reference, created/modified. Pass search (id / title / assignee) or status to narrow, or an id to getCrmTaskDetail.",
      inputSchema: z.object({
        search: z.string().trim().optional().describe("Optional text to match a task by id, title or assignee email."),
        status: z.string().trim().optional().describe("Optional task status filter, e.g. Backlog, Todo, In Progress, Done, Canceled."),
        limit: z.number().int().min(1).max(20).optional().describe("How many tasks to return (default 8)."),
      }),
      execute: async ({ search, status, limit }) => {
        const result = await fetchStaffCrmTasks(sid, { search, status, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          search: search || null,
          status: status || null,
          tasks: result.data.map((row) => ({
            id: row.id,
            title: row.title,
            status: row.status,
            priority: row.priority || undefined,
            assigned_to: row.assignedTo || undefined,
            due_date: row.dueDate || undefined,
            reference: row.reference || undefined,
            created: row.created || undefined,
          })),
        };
      },
    }),

    getCrmTaskDetail: tool({
      description:
        "Full detail of ONE CRM task from /crm/tasks/view/list (frappe.client.get on CRM Task): title, status, priority, assigned_to, due date, reference document, completed_on, created/modified and the description. Use it when the employee names a specific CRM task id.",
      inputSchema: z.object({
        name: z.string().trim().min(1).describe("The CRM task id."),
      }),
      execute: async ({ name }) => {
        const result = await fetchStaffCrmTaskDetail(sid, name);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          title: d.title,
          status: d.status,
          priority: d.priority || undefined,
          assigned_to: d.assignedTo || undefined,
          due_date: d.dueDate || undefined,
          reference: d.reference || undefined,
          completed_on: d.completedOn || undefined,
          created: d.created || undefined,
          modified: d.modified || undefined,
          description: d.description || undefined,
        };
      },
    }),

    getCrmNotes: tool({
      description:
        "The desk-wide CRM note master (the CRM app's /crm/notes/view/list page, Frappe CRM 'FCRM Note' doctype) — every note the signed-in user may Read. Use it for questions about CRM notes in general, by title or the document they are attached to. Returns id, title, reference, pinned, owner, created/modified. Pass search (id / title / content) to narrow, or an id to getCrmNoteDetail.",
      inputSchema: z.object({
        search: z.string().trim().optional().describe("Optional text to match a note by id, title or content."),
        limit: z.number().int().min(1).max(20).optional().describe("How many notes to return (default 8)."),
      }),
      execute: async ({ search, limit }) => {
        const result = await fetchStaffCrmNotes(sid, { search, limit });
        if (!result.ok) return { error: result.reason, message: result.message };
        return {
          count: result.data.length,
          search: search || null,
          notes: result.data.map((row) => ({
            id: row.id,
            title: row.title,
            reference: row.reference || undefined,
            pinned: row.pinned,
            owner: row.owner || undefined,
            created: row.created || undefined,
          })),
        };
      },
    }),

    getCrmNoteDetail: tool({
      description:
        "Full detail of ONE CRM note from /crm/notes/view/list (frappe.client.get on FCRM Note): title, reference document, pinned, owner, created/modified and the note body/content. Use it when the employee names a specific CRM note id or asks what a note says.",
      inputSchema: z.object({
        name: z.string().trim().min(1).describe("The CRM note id."),
      }),
      execute: async ({ name }) => {
        const result = await fetchStaffCrmNoteDetail(sid, name);
        if (!result.ok) return { error: result.reason, message: result.message };
        const d = result.data;
        return {
          id: d.id,
          title: d.title,
          reference: d.reference || undefined,
          pinned: d.pinned,
          owner: d.owner || undefined,
          created: d.created || undefined,
          modified: d.modified || undefined,
          content: d.content || undefined,
        };
      },
    }),

  };
}

export type StaffAssistantTools = ReturnType<typeof createStaffAssistantTools>;
