/**
 * Read-only data access for the STAFF AI Assistant (`/userDashboard/assistant`).
 *
 * Same contract as `data.ts` on the customer side: every reader takes the
 * caller's own `sid`, calls the same whitelisted / core methods the User
 * dashboard pages already use, and returns a compact `AssistantDataResult<T>`
 * so one failed section never blocks the rest of the answer.
 *
 * Scoping:
 *  - leads / customers / attendance / expense claims → the site's own
 *    whitelisted methods, which scope to the session user (employee link).
 *  - payments / journal entries / proposals → `frappe.client.get_list` with
 *    `owner == <signed-in user>`, exactly like the staff history panels, so
 *    the rows are the documents THIS employee created and may Read.
 *
 * Nothing here accepts a user identity from the browser.
 */
import "server-only";

import { callFrappe } from "@/lib/api/frappe";
import { type AssistantDataResult, formatMoney } from "@/lib/assistant/data";

export type StaffRow = Record<string, unknown>;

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

function failureMessage(message: string): string {
  return message || "The ERP did not answer this request.";
}

export interface StaffOverview {
  name: string;
  email: string;
  roles: string[];
  stats: { label: string; value: string }[];
  lastActivity: string;
}

export interface StaffLead {
  id: string;
  name: string;
  organization: string;
  status: string;
  source: string;
  mobile: string;
  email: string;
  owner: string;
  created: string;
}

export interface StaffLeadDetail {
  id: string;
  name: string;
  organization: string;
  email: string;
  mobile: string;
  status: string;
  source: string;
  owner: string;
  created: string;
  modified: string;
  /** The lead's Data-tab field pairs (label/value), exactly as the desk detail page shows. */
  fields: { label: string; value: string }[];
}

export interface StaffCustomer {
  id: string;
  name: string;
  mobile: string;
  email: string;
  created: string;
}

export interface StaffAttendance {
  linked: boolean;
  employeeName: string;
  state: string;
  checkedIn: boolean;
  lastIn: string;
  lastOut: string;
}

export interface StaffClaim {
  id: string;
  date: string;
  status: string;
  currency: string;
  amount: number;
  docstatus: number;
  remark: string;
}

/** A desk Expense Claim list row — mirrors the /desk/expenses/expense-claim columns. */
export interface StaffExpenseClaim {
  id: string;
  employee: string;
  employeeName: string;
  date: string;
  claimed: number;
  sanctioned: number;
  reimbursed: number;
  status: string;
  approvalStatus: string;
  currency: string;
  company: string;
  paid: boolean;
}

/** A single expense line item on a claim (the desk claim detail's Expenses table). */
export interface StaffExpenseClaimItem {
  date: string;
  type: string;
  amount: number;
  sanctioned: number;
  description: string;
}

/** The full desk Expense Claim detail: header + line items. */
export interface StaffExpenseClaimDetail extends StaffExpenseClaim {
  department: string;
  costCenter: string;
  approver: string;
  remark: string;
  modified: string;
  items: StaffExpenseClaimItem[];
}

export interface StaffPayment {
  id: string;
  date: string;
  amount: number;
  currency: string;
  status: string;
  mode: string;
  party: string;
  docstatus: number;
}

/** One Payment Entry as the desk page /desk/expenses/payment-entry lists it. */
export interface StaffPaymentEntry {
  id: string;
  date: string;
  paymentType: string;
  partyType: string;
  party: string;
  partyName: string;
  paid: number;
  received: number;
  amount: number;
  currency: string;
  mode: string;
  referenceNo: string;
  referenceDate: string;
  status: string;
  docstatus: number;
  company: string;
}

/** One allocation row on a Payment Entry (Payment Entry Reference child). */
export interface StaffPaymentEntryRef {
  referenceDoctype: string;
  referenceName: string;
  totalAmount: number;
  outstandingAmount: number;
  allocatedAmount: number;
}

/** Full detail of ONE Payment Entry (the desk payment-entry form). */
export interface StaffPaymentEntryDetail extends StaffPaymentEntry {
  paidFrom: string;
  paidTo: string;
  totalAllocated: number;
  unallocated: number;
  remarks: string;
  modified: string;
  references: StaffPaymentEntryRef[];
}

/**
 * Desk payment-entry result: the display page PLUS the true totals over the
 * WHOLE matched set. `count` is the authoritative "how many payment entries"
 * number — never infer it from `entries.length`, which is only one page.
 */
export interface StaffPaymentEntrySummary {
  count: number;
  totalAmount: number;
  currency: string;
  pageSize: number;
  entries: StaffPaymentEntry[];
}

export interface StaffJournalEntry {
  id: string;
  date: string;
  voucherType: string;
  title: string;
  amount: number;
  docstatus: number;
}

/** One account line inside a desk journal entry (debit/credit/party). */
export interface StaffJournalAccountLine {
  account: string;
  debit: number;
  credit: number;
  partyType: string;
  party: string;
}

/** Desk-wide journal entry (`/desk/expenses/journal-entry`). */
export interface StaffDeskJournalEntry {
  id: string;
  date: string;
  voucherType: string;
  title: string;
  remark: string;
  totalDebit: number;
  totalCredit: number;
  amount: number;
  currency: string;
  status: string;
  docstatus: number;
  company: string;
  chequeNo: string;
  billNo: string;
  accountsCount: number;
}

export interface StaffDeskJournalEntryDetail extends StaffDeskJournalEntry {
  userRemark: string;
  modified: string;
  accounts: StaffJournalAccountLine[];
}

/** Desk-wide Sales Order / Proposal (`/desk/selling/sales-order`). */
export interface StaffDeskProposal {
  id: string;
  date: string;
  deliveryDate: string;
  amount: number;
  currency: string;
  status: string;
  docstatus: number;
  customer: string;
  customerName: string;
  company: string;
}

export interface StaffDeskProposalItem {
  itemCode: string;
  itemName: string;
  qty: number;
  rate: number;
  amount: number;
}

export interface StaffDeskProposalDetail extends StaffDeskProposal {
  created: string;
  modified: string;
  itemsCount: number;
  items: StaffDeskProposalItem[];
}

/** Desk-wide Helpdesk tickets (`/helpdesk/tickets`, HD Ticket doctype). */
export interface StaffDeskTicket {
  id: string;
  subject: string;
  status: string;
  priority: string;
  ticketType: string;
  raisedBy: string;
  customer: string;
  agent: string;
  created: string;
  modified: string;
}

export interface StaffDeskTicketDetail extends StaffDeskTicket {
  description: string;
  contact: string;
  company: string;
}

/**
 * Whole-set summary for the desk ticket master (`/helpdesk/tickets`). `count` is
 * the TOTAL number of matching HD Tickets across the whole desk; `entries` is
 * only one display page. Answer "how many / total tickets" from `count`.
 */
export interface StaffDeskTicketSummary {
  count: number;
  entries: StaffDeskTicket[];
}

/** Whole-set summary for the signed-in employee's assigned-ticket feed. */
export interface StaffAssignedTicketSummary {
  count: number;
  entries: StaffAssignedTicket[];
}

/** A ticket assigned to / queued for the signed-in staff member (`/userDashboard/help-desk`). */
export interface StaffAssignedTicket {
  id: string;
  subject: string;
  status: string;
  statusLabel: string;
  priority: string;
  customer: string;
  assignedAgent: string;
  lastMessage: string;
  lastMessageAt: string;
}

/** Desk-wide CRM Leads (`/crm/leads/view/list`, Frappe CRM `CRM Lead` doctype). */
export interface StaffCrmLead {
  id: string;
  name: string;
  email: string;
  mobile: string;
  organization: string;
  status: string;
  source: string;
  owner: string;
  temperature: string;
  score: number;
  created: string;
  modified: string;
}

export interface StaffCrmLeadDetail extends StaffCrmLead {
  jobTitle: string;
  industry: string;
  territory: string;
  website: string;
  converted: boolean;
}

/** Desk-wide CRM Tasks (`/crm/tasks/view/list`, Frappe CRM `CRM Task` doctype). */
export interface StaffCrmTask {
  id: string;
  title: string;
  status: string;
  priority: string;
  assignedTo: string;
  dueDate: string;
  reference: string;
  created: string;
  modified: string;
}

export interface StaffCrmTaskDetail extends StaffCrmTask {
  description: string;
  completedOn: string;
}

/** Desk-wide CRM Notes (`/crm/notes/view/list`, Frappe CRM `FCRM Note` doctype). */
export interface StaffCrmNote {
  id: string;
  title: string;
  reference: string;
  pinned: boolean;
  owner: string;
  created: string;
  modified: string;
}

export interface StaffCrmNoteDetail extends StaffCrmNote {
  content: string;
}

export interface StaffProposal {
  id: string;
  date: string;
  amount: number;
  currency: string;
  status: string;
  customer: string;
  docstatus: number;
}

/** `frappe.auth.get_logged_user` — the owner the staff history panels filter by. */
async function loggedUser(sid: string): Promise<AssistantDataResult<string>> {
  const result = await callFrappe<unknown>("frappe.auth.get_logged_user", { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const user = typeof result.data === "string" ? result.data : "";
  if (!user || user === "Guest") {
    return { ok: false, reason: "not_signed_in", message: "Please sign in." };
  }
  return { ok: true, data: user };
}

/** `frappe.client.get_list` with the same param encoding the dashboard proxies use. */
async function coreList(
  sid: string,
  doctype: string,
  fields: string[],
  filters: unknown[],
  orderBy: string,
  limit: number
): Promise<AssistantDataResult<StaffRow[]>> {
  const params = new URLSearchParams();
  params.set("doctype", doctype);
  params.set("fields", JSON.stringify(fields));
  if (filters.length) params.set("filters", JSON.stringify(filters));
  if (orderBy) params.set("order_by", orderBy);
  params.set("limit_page_length", String(Math.max(1, limit)));

  const result = await callFrappe<unknown>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const rows = Array.isArray(result.data) ? (result.data as StaffRow[]) : [];
  return { ok: true, data: rows };
}

/**
 * The signed-in employee's overview — the same `dashboard.overview` payload the
 * `/userDashboard` page renders. Unlike the client reader this KEEPS the
 * site-scope stats: desk users are allowed to see them, and they are the
 * "user information" the staff dashboard itself shows.
 */
export async function fetchStaffOverview(sid: string): Promise<AssistantDataResult<StaffOverview>> {
  const result = await callFrappe<{ user?: StaffRow; stats?: StaffRow[]; activity?: StaffRow[] }>(
    "shikkha_os.api.v1.dashboard.overview",
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const user = (result.data?.user ?? {}) as StaffRow;
  const stats = (Array.isArray(result.data?.stats) ? result.data.stats : [])
    .slice(0, 8)
    .map((row) => ({ label: clip(str(row.label), 48), value: clip(str(row.value), 48) }))
    .filter((row) => row.label);
  const roles = Array.isArray(user.roles) ? user.roles.map((role) => str(role)).filter(Boolean) : [];
  const activity = Array.isArray(result.data?.activity) ? result.data.activity : [];
  const lastLogin = activity.find((row) => str(row.event) === "login_success");

  return {
    ok: true,
    data: {
      name: clip(str(user.full_name) || str(user.name) || "User", 80),
      email: clip(str(user.email) || str(user.name), 120),
      roles,
      stats,
      lastActivity: str(lastLogin?.creation),
    },
  };
}

export interface StaffContact {
  name: string;
  email: string;
  mobile: string;
  phone: string;
  designation: string;
  department: string;
}

/**
 * The signed-in user's own contact details — the same `profile.details`
 * payload the profile page reads from the account's User record.
 * `mobile` is User.mobile_no (the field the desk #user_details_tab shows);
 * `phone` is the editable profile phone.
 */
export async function fetchMyStaffContact(sid: string): Promise<AssistantDataResult<StaffContact>> {
  const result = await callFrappe<{
    full_name?: string;
    email?: string;
    name?: string;
    mobile_no?: string;
    values?: StaffRow;
  }>("shikkha_os.api.v1.profile.details", { sid });

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const d = result.data ?? {};
  const values = (d.values ?? {}) as StaffRow;
  return {
    ok: true,
    data: {
      name: clip(str(d.full_name) || str(d.name) || "User", 80),
      email: clip(str(d.email) || str(d.name), 120),
      mobile: str(d.mobile_no),
      phone: str(values.phone),
      designation: clip(str(values.designation), 80),
      department: clip(str(values.department), 80),
    },
  };
}

/** Leads (`/userDashboard/leads` — `leads.list_leads`, permission-scoped). `mine` = the My Leads tab. */
export async function fetchMyStaffLeads(
  sid: string,
  limit = 8,
  mine = false,
  opts: { search?: string; status?: string } = {}
): Promise<AssistantDataResult<StaffLead[]>> {
  const pageSize = Math.min(Math.max(limit, 1), 20);
  const query = new URLSearchParams({ limit: String(pageSize) });
  if (mine) query.set("mine", "1");
  const search = (opts.search ?? "").trim();
  const status = (opts.status ?? "").trim();
  if (search) query.set("search", search);
  if (status) query.set("status", status);
  const result = await callFrappe<{ leads?: StaffRow[]; has_more?: boolean }>(
    `shikkha_os.api.v1.leads.list_leads?${query.toString()}`,
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const rows = Array.isArray(result.data?.leads) ? result.data.leads : [];
  const leads = rows.slice(0, limit).map((row): StaffLead => {
    return {
      id: str(row.name),
      name: clip(str(row.lead_name), 80),
      organization: clip(str(row.organization), 80),
      status: str(row.status),
      source: str(row.source),
      mobile: str(row.mobile),
      email: str(row.email),
      owner: clip(str(row.owner), 80),
      created: str(row.created),
    };
  });
  return { ok: true, data: leads };
}

/**
 * One lead's full detail (`/userDashboard/leads/<name>` — `leads.lead_detail`):
 * the lead's own fields plus its Data-tab label/value pairs, exactly as the desk
 * lead view renders them. `frappe.has_permission` decides visibility (a lead the
 * caller may not read comes back as `not_found`), so nothing is ever widened.
 */
export async function fetchStaffLeadDetail(
  sid: string,
  name: string,
  language = "bn"
): Promise<AssistantDataResult<StaffLeadDetail>> {
  const leadName = (name ?? "").trim();
  if (!leadName) return { ok: false, reason: "validation", message: "A lead name is required." };

  const query = new URLSearchParams({ name: leadName, language });
  const result = await callFrappe<{
    lead?: StaffRow & { owner_name?: string; image?: string };
    fields?: unknown;
  }>(`shikkha_os.api.v1.leads.lead_detail?${query.toString()}`, { sid });

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403 || result.status === 404) {
      return { ok: false, reason: "not_found", message: failureMessage(result.message) };
    }
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const lead = result.data?.lead;
  if (!lead) return { ok: false, reason: "not_found", message: "The lead was not found." };

  const rawFields = lead.fields;
  const fields = Array.isArray(rawFields)
    ? (rawFields as StaffRow[])
        .map((f) => ({ label: str(f.label), value: str(f.value) }))
        .filter((f) => f.label && f.value)
        .slice(0, 30)
    : [];

  return {
    ok: true,
    data: {
      id: str(lead.name),
      name: clip(str(lead.lead_name), 80),
      organization: clip(str(lead.organization), 80),
      email: str(lead.email),
      mobile: str(lead.mobile),
      status: str(lead.status),
      source: str(lead.source),
      owner: clip(str(lead.owner_name) || str(lead.owner), 80),
      created: str(lead.created),
      modified: str(lead.modified),
      fields,
    },
  };
}

export interface StaffLeadTaskRow {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  assignedTo: string;
  assignedLabel: string;
  dueDate: string;
  at: string;
}

export interface StaffLeadNoteRow {
  id: string;
  title: string;
  body: string;
  author: string;
  updated: string;
  pinned: boolean;
  at: string;
}

export interface StaffLeadActivity {
  id: string;
  name: string;
  tasks: StaffLeadTaskRow[];
  notes: StaffLeadNoteRow[];
}

/**
 * One lead's TASKS and NOTES — the `#tasks` and `#notes` tabs of the lead page
 * (`/crm/leads/<name>`): the same `leads.lead_detail` payload the Data tab uses,
 * reading its `tasks` (CRM Task rows linked to this lead) and `notes` (CRM Note
 * rows linked to this lead). `frappe.has_permission` decides visibility — a lead
 * the caller may not read comes back as `not_found`, so nothing is ever widened.
 */
export async function fetchStaffLeadTasksAndNotes(
  sid: string,
  name: string,
  language = "bn"
): Promise<AssistantDataResult<StaffLeadActivity>> {
  const leadName = (name ?? "").trim();
  if (!leadName) return { ok: false, reason: "validation", message: "A lead name is required." };

  const query = new URLSearchParams({ name: leadName, language });
  const result = await callFrappe<{
    lead?: StaffRow & { owner_name?: string };
    tasks?: StaffRow[];
    notes?: StaffRow[];
  }>(`shikkha_os.api.v1.leads.lead_detail?${query.toString()}`, { sid });

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403 || result.status === 404) {
      return { ok: false, reason: "not_found", message: failureMessage(result.message) };
    }
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const lead = result.data?.lead;
  if (!lead) return { ok: false, reason: "not_found", message: "The lead was not found." };

  const taskRows = Array.isArray(result.data?.tasks) ? result.data.tasks : [];
  const noteRows = Array.isArray(result.data?.notes) ? result.data.notes : [];

  const tasks = taskRows.slice(0, 100).map(
    (row): StaffLeadTaskRow => ({
      id: str(row.task) || str(row.name),
      title: clip(str(row.title), 140),
      description: clip(str(row.description), 500),
      status: str(row.status),
      priority: str(row.priority),
      assignedTo: str(row.assigned_to),
      assignedLabel: clip(str(row.assigned_label), 80),
      dueDate: str(row.due_date),
      at: str(row.at),
    })
  );

  const notes = noteRows.slice(0, 100).map(
    (row): StaffLeadNoteRow => ({
      id: str(row.note) || str(row.name),
      title: clip(str(row.title), 140),
      body: clip(str(row.body), 2000),
      author: clip(str(row.actor), 80),
      updated: str(row.updated) || str(row.at),
      pinned: Boolean(num(row.pinned)),
      at: str(row.at),
    })
  );

  return {
    ok: true,
    data: {
      id: str(lead.name),
      name: clip(str(lead.lead_name), 80),
      tasks,
      notes,
    },
  };
}

export interface StaffTask {
  id: string;
  title: string;
  status: string;
  priority: string;
  type: string;
  dueDate: string;
  assignedTo: string;
  assignedLabel: string;
  lead: string;
  created: string;
}

export interface StaffTasksSummary {
  today: number;
  week: number;
  completedWeek: number;
  overdue: number;
  all: number;
}

export interface StaffTasks {
  tasks: StaffTask[];
  summary: StaffTasksSummary;
}

/** Task statuses that count as "completed" — matches the Completed Tasks tab. */
export const COMPLETED_TASK_STATUSES = ["Done", "Closed"];

/** The Leads ▸ Tasks board (`/userDashboard/leads` — `leads.list_tasks`, permission-scoped). */
export async function fetchMyStaffTasks(
  sid: string,
  options: { mine?: boolean; limit?: number } = {}
): Promise<AssistantDataResult<StaffTasks>> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const query = options.mine ? "?mine=1" : "";
  const result = await callFrappe<{ tasks?: StaffRow[]; summary?: StaffRow }>(
    `shikkha_os.api.v1.leads.list_tasks${query}`,
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const rows = Array.isArray(result.data?.tasks) ? result.data.tasks : [];
  const tasks = rows.slice(0, limit).map((row): StaffTask => {
    return {
      id: str(row.name),
      title: clip(str(row.title), 100),
      status: str(row.status),
      priority: str(row.priority),
      type: str(row.type),
      dueDate: str(row.due_date),
      assignedTo: str(row.assigned_to),
      assignedLabel: clip(str(row.assigned_label), 60),
      lead: str(row.lead),
      created: str(row.created),
    };
  });

  const s = (result.data?.summary ?? {}) as StaffRow;
  return {
    ok: true,
    data: {
      tasks,
      summary: {
        today: num(s.today),
        week: num(s.week),
        completedWeek: num(s.completed_week),
        overdue: num(s.overdue),
        all: num(s.all) || tasks.length,
      },
    },
  };
}

/** Customers this user created (`/userDashboard/create-customer` — `customer.list_mine`). */
export async function fetchMyStaffCustomers(sid: string, limit = 8): Promise<AssistantDataResult<StaffCustomer[]>> {
  const result = await callFrappe<{ customers?: StaffRow[] }>(
    "shikkha_os.api.v1.customer.list_mine",
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const rows = Array.isArray(result.data?.customers) ? result.data.customers : [];
  const customers = rows.slice(0, limit).map((row): StaffCustomer => {
    return {
      id: str(row.name),
      name: clip(str(row.customer_name) || str(row.name), 80),
      mobile: str(row.mobile_no),
      email: str(row.email_id),
      created: str(row.creation),
    };
  });
  return { ok: true, data: customers };
}

export interface StaffCustomerRecord {
  id: string;
  name: string;
  group: string;
  territory: string;
  type: string;
  mobile: string;
  email: string;
  created: string;
}

/** A Supplier row from the desk `supplier` list (Supplier master). */
export interface StaffSupplierRecord {
  id: string;
  name: string;
  group: string;
  type: string;
  country: string;
  mobile: string;
  email: string;
  created: string;
}

/** Full single-record view for a Customer or Supplier (frappe.client.get). */
export interface StaffContactDetail {
  id: string;
  name: string;
  group: string;
  territory: string;
  type: string;
  country: string;
  mobile: string;
  email: string;
  created: string;
  modified: string;
}

/**
 * The Customer master the desk `selling/customer` list shows — read straight
 * from the Customer doctype with the caller's own Read permission via the core
 * `frappe.client.get_list` (the same source the Sales Order customer Link uses).
 * Unlike `fetchMyStaffCustomers` (only the caller's OWN created customers) this
 * is the full list every staff user may read. `search` matches name /
 * customer_name / mobile_no / email_id like the desk list search box.
 */
export async function fetchStaffCustomers(
  sid: string,
  opts: { limit?: number; search?: string } = {}
): Promise<AssistantDataResult<StaffCustomerRecord[]>> {
  const limit = Math.min(Math.max(1, opts.limit ?? 10), 25);
  const params = new URLSearchParams();
  params.set("doctype", "Customer");
  params.set(
    "fields",
    JSON.stringify([
      "name",
      "customer_name",
      "customer_group",
      "territory",
      "customer_type",
      "mobile_no",
      "email_id",
      "creation",
    ])
  );
  params.set("order_by", "modified desc");
  params.set("limit_page_length", String(limit));
  const search = (opts.search ?? "").trim();
  if (search) {
    const like = `%${search}%`;
    params.set(
      "or_filters",
      JSON.stringify([
        ["name", "like", like],
        ["customer_name", "like", like],
        ["mobile_no", "like", like],
        ["email_id", "like", like],
      ])
    );
  }

  const result = await callFrappe<unknown>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const rows = Array.isArray(result.data) ? (result.data as StaffRow[]) : [];
  const customers = rows.slice(0, limit).map((row): StaffCustomerRecord => {
    return {
      id: str(row.name),
      name: clip(str(row.customer_name) || str(row.name), 80),
      group: clip(str(row.customer_group), 60),
      territory: clip(str(row.territory), 60),
      type: clip(str(row.customer_type), 40),
      mobile: str(row.mobile_no),
      email: str(row.email_id),
      created: str(row.creation),
    };
  });
  return { ok: true, data: customers };
}

/**
 * The Supplier master the desk `supplier` list shows — read straight from the
 * Supplier doctype with the caller's own Read permission via the core
 * `frappe.client.get_list` method (list columns only). Pass search to narrow by
 * id / supplier name / mobile / email (the desk list search).
 */
export async function fetchStaffSuppliers(
  sid: string,
  opts: { limit?: number; search?: string } = {}
): Promise<AssistantDataResult<StaffSupplierRecord[]>> {
  const limit = Math.min(Math.max(1, opts.limit ?? 10), 25);
  const params = new URLSearchParams();
  params.set("doctype", "Supplier");
  params.set(
    "fields",
    JSON.stringify([
      "name",
      "supplier_name",
      "supplier_group",
      "supplier_type",
      "country",
      "mobile_no",
      "email_id",
      "creation",
    ])
  );
  params.set("order_by", "modified desc");
  params.set("limit_page_length", String(limit));
  const search = (opts.search ?? "").trim();
  if (search) {
    const like = `%${search}%`;
    params.set(
      "or_filters",
      JSON.stringify([
        ["name", "like", like],
        ["supplier_name", "like", like],
        ["mobile_no", "like", like],
        ["email_id", "like", like],
      ])
    );
  }

  const result = await callFrappe<unknown>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const rows = Array.isArray(result.data) ? (result.data as StaffRow[]) : [];
  const suppliers = rows.slice(0, limit).map((row): StaffSupplierRecord => {
    return {
      id: str(row.name),
      name: clip(str(row.supplier_name) || str(row.name), 80),
      group: clip(str(row.supplier_group), 60),
      type: clip(str(row.supplier_type), 40),
      country: clip(str(row.country), 40),
      mobile: str(row.mobile_no),
      email: str(row.email_id),
      created: str(row.creation),
    };
  });
  return { ok: true, data: suppliers };
}

function contactDetailFrom(doc: StaffRow, name: string): StaffContactDetail {
  return {
    id: str(doc.name) || name,
    name: clip(str(doc.customer_name) || str(doc.supplier_name) || str(doc.name) || name, 80),
    group: clip(str(doc.customer_group) || str(doc.supplier_group), 60),
    territory: clip(str(doc.territory), 60),
    type: clip(str(doc.customer_type) || str(doc.supplier_type), 40),
    country: clip(str(doc.country), 40),
    mobile: str(doc.mobile_no),
    email: str(doc.email_id),
    created: str(doc.creation),
    modified: str(doc.modified),
  };
}

/** Full detail of ONE customer (`/desk/selling/customer` record) by id. */
export async function fetchStaffCustomerDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffContactDetail>> {
  return fetchStaffContactDetail(sid, "Customer", name);
}

/** Full detail of ONE supplier (`/desk/supplier` record) by id. */
export async function fetchStaffSupplierDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffContactDetail>> {
  return fetchStaffContactDetail(sid, "Supplier", name);
}

async function fetchStaffContactDetail(
  sid: string,
  doctype: "Customer" | "Supplier",
  name: string
): Promise<AssistantDataResult<StaffContactDetail>> {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, reason: "validation", message: `A ${doctype} id is required.` };
  const params = new URLSearchParams();
  params.set("doctype", doctype);
  params.set("name", trimmed);
  const result = await callFrappe<StaffRow>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: `${doctype} ${trimmed} was not found.` };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  return { ok: true, data: contactDetailFrom((result.data ?? {}) as StaffRow, trimmed) };
}

/** Check-in / check-out state (`/userDashboard/check-in-out` — `checkin.status`). */
export async function fetchMyAttendance(sid: string): Promise<AssistantDataResult<StaffAttendance>> {
  const result = await callFrappe<StaffRow>("shikkha_os.api.v1.checkin.status", { sid });

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 403) return { ok: false, reason: "not_linked", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const data = (result.data ?? {}) as StaffRow;
  if (data.linked === false) {
    return { ok: false, reason: "not_linked", message: "No Employee is linked to this account." };
  }

  const employee = (data.employee ?? {}) as StaffRow;
  const lastIn = (data.last_in ?? null) as StaffRow | null;
  const lastOut = (data.last_out ?? null) as StaffRow | null;

  return {
    ok: true,
    data: {
      linked: true,
      employeeName: clip(str(employee.employee_name) || str(employee.name), 80),
      state: str(data.state),
      checkedIn: Boolean(data.checked_in),
      lastIn: str(lastIn?.time),
      lastOut: str(lastOut?.time),
    },
  };
}

/** Expense claims (`/userDashboard/expense-claim` — `expense_claim.list_mine`). */
export async function fetchMyStaffClaims(sid: string, limit = 8): Promise<AssistantDataResult<StaffClaim[]>> {
  const result = await callFrappe<{ linked?: boolean; claims?: StaffRow[] }>(
    "shikkha_os.api.v1.expense_claim.list_mine",
    { sid }
  );

  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  if (result.data?.linked === false) {
    return { ok: false, reason: "not_linked", message: "No Employee is linked to this account." };
  }

  const rows = Array.isArray(result.data?.claims) ? result.data.claims : [];
  const claims = rows.slice(0, limit).map((row): StaffClaim => {
    return {
      id: str(row.name),
      date: str(row.posting_date),
      status: str(row.display_status) || str(row.status),
      currency: str(row.currency) || "BDT",
      amount: num(row.grand_total) || num(row.total_claimed_amount),
      docstatus: num(row.docstatus),
      remark: clip(str(row.remark), 160),
    };
  });
  return { ok: true, data: claims };
}

/**
 * Expense claims visible to this user, exactly as the desk page
 * `/desk/expenses/expense-claim` lists them (`frappe.client.get_list` on the
 * `Expense Claim` doctype — permission-scoped, so it shows what the desk shows).
 */
export async function fetchStaffExpenseClaims(
  sid: string,
  opts: { limit?: number; search?: string; status?: string } = {}
): Promise<AssistantDataResult<StaffExpenseClaim[]>> {
  const limit = Math.min(Math.max(1, opts.limit ?? 10), 20);
  const params = new URLSearchParams();
  params.set("doctype", "Expense Claim");
  params.set(
    "fields",
    JSON.stringify([
      "name",
      "employee",
      "employee_name",
      "posting_date",
      "total_claimed_amount",
      "total_sanctioned_amount",
      "total_amount_reimbursed",
      "status",
      "approval_status",
      "currency",
      "company",
      "is_paid",
      "docstatus",
      "creation",
    ])
  );
  params.set("order_by", "posting_date desc, creation desc");
  params.set("limit_page_length", String(limit));

  const search = (opts.search ?? "").trim();
  const status = (opts.status ?? "").trim();
  const or: [string, string, string][] = [];
  if (search) {
    const like = `%${search}%`;
    or.push(["name", "like", like], ["employee_name", "like", like]);
  }
  if (status) {
    const like = `%${status}%`;
    or.push(["status", "like", like], ["approval_status", "like", like]);
  }
  if (or.length) params.set("or_filters", JSON.stringify(or));

  const result = await callFrappe<unknown>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const rows = Array.isArray(result.data) ? (result.data as StaffRow[]) : [];
  const claims = rows.slice(0, limit).map((row): StaffExpenseClaim => {
    return {
      id: str(row.name),
      employee: str(row.employee),
      employeeName: clip(str(row.employee_name), 80),
      date: str(row.posting_date),
      claimed: num(row.total_claimed_amount),
      sanctioned: num(row.total_sanctioned_amount),
      reimbursed: num(row.total_amount_reimbursed),
      status: str(row.status),
      approvalStatus: str(row.approval_status),
      currency: str(row.currency) || "BDT",
      company: clip(str(row.company), 80),
      paid: Boolean(num(row.is_paid)),
    };
  });
  return { ok: true, data: claims };
}

/**
 * Full detail of ONE expense claim (the desk Expense Claim detail form):
 * header fields plus its `expenses` line items (`frappe.client.get`).
 */
export async function fetchStaffExpenseClaimDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffExpenseClaimDetail>> {
  const claim = (name ?? "").trim();
  if (!claim) return { ok: false, reason: "validation", message: "A claim id is required." };

  const params = new URLSearchParams();
  params.set("doctype", "Expense Claim");
  params.set("name", claim);

  const result = await callFrappe<StaffRow>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: `Expense Claim ${claim} not found.` };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }

  const doc = (result.data ?? {}) as StaffRow;
  if (!str(doc.name)) return { ok: false, reason: "not_found", message: `Expense Claim ${claim} not found.` };

  const items = Array.isArray(doc.expenses) ? (doc.expenses as StaffRow[]) : [];
  return {
    ok: true,
    data: {
      id: str(doc.name),
      employee: str(doc.employee),
      employeeName: clip(str(doc.employee_name), 80),
      date: str(doc.posting_date),
      claimed: num(doc.total_claimed_amount),
      sanctioned: num(doc.total_sanctioned_amount),
      reimbursed: num(doc.total_amount_reimbursed),
      status: str(doc.status),
      approvalStatus: str(doc.approval_status),
      currency: str(doc.currency) || "BDT",
      company: clip(str(doc.company), 80),
      paid: Boolean(num(doc.is_paid)),
      department: clip(str(doc.department), 80),
      costCenter: clip(str(doc.cost_center), 80),
      approver: str(doc.expense_approver),
      remark: clip(str(doc.remark), 200),
      modified: str(doc.modified),
      items: items.slice(0, 20).map((row): StaffExpenseClaimItem => {
        return {
          date: str(row.expense_date),
          type: str(row.expense_type),
          amount: num(row.amount),
          sanctioned: num(row.sanctioned_amount),
          description: clip(str(row.description), 120),
        };
      }),
    },
  };
}

/** Payment Entries created by this user (`/userDashboard/payment-entry`). */
export async function fetchMyStaffPayments(sid: string, limit = 8): Promise<AssistantDataResult<StaffPayment[]>> {
  const user = await loggedUser(sid);
  if (!user.ok) return user;

  const fields = [
    "name",
    "posting_date",
    "party_type",
    "party_name",
    "paid_amount",
    "received_amount",
    "paid_from_account_currency",
    "mode_of_payment",
    "status",
    "docstatus",
    "creation",
  ];
  const rows = await coreList(
    sid,
    "Payment Entry",
    fields,
    [["owner", "=", user.data]],
    "posting_date desc, creation desc",
    limit
  );
  if (!rows.ok) return rows;

  const payments = rows.data
    .filter((row) => num(row.docstatus) !== 2)
    .slice(0, limit)
    .map((row): StaffPayment => {
      return {
        id: str(row.name),
        date: str(row.posting_date),
        amount: num(row.paid_amount) || num(row.received_amount),
        currency: str(row.paid_from_account_currency) || "BDT",
        status: str(row.status),
        mode: str(row.mode_of_payment),
        party: clip(str(row.party_name), 80),
        docstatus: num(row.docstatus),
      };
    });
  return { ok: true, data: payments };
}

/**
 * Desk-wide Payment Entries (`/desk/expenses/payment-entry`, permission-scoped).
 * Reads `frappe.client.get_list` on the Payment Entry doctype across the whole
 * desk (no `owner = me` filter, unlike fetchMyStaffPayments). Pass search
 * (entry id / party / reference no), status (Draft / Submitted / Reconciled /
 * Cancelled) or type (Receive / Pay / Internal Transfer) to narrow.
 */
export async function fetchStaffPaymentEntries(
  sid: string,
  opts: { limit?: number; search?: string; status?: string; type?: string } = {}
): Promise<AssistantDataResult<StaffPaymentEntrySummary>> {
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 20);
  const fields = [
    "name",
    "posting_date",
    "payment_type",
    "party_type",
    "party",
    "party_name",
    "paid_amount",
    "received_amount",
    "paid_from_account_currency",
    "paid_to_account_currency",
    "mode_of_payment",
    "reference_no",
    "reference_date",
    "status",
    "docstatus",
    "company",
    "creation",
  ];
  const params = new URLSearchParams();
  params.set("doctype", "Payment Entry");
  params.set("fields", JSON.stringify(fields));
  params.set("order_by", "posting_date desc, creation desc");
  params.set("limit_page_length", "0");

  const or: unknown[][] = [];
  const search = opts.search?.trim();
  if (search) {
    for (const field of ["name", "party_name", "reference_no"]) or.push([field, "like", `%${search}%`]);
  }
  if (opts.type?.trim()) or.push(["payment_type", "like", `%${opts.type.trim()}%`]);
  if (opts.status?.trim()) {
    const status = opts.status.trim();
    for (const field of ["status", "payment_type"]) or.push([field, "like", `%${status}%`]);
  }
  if (or.length) params.set("or_filters", JSON.stringify(or));

  const result = await callFrappe<Record<string, unknown>[]>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const rows = Array.isArray(result.data) ? result.data : [];
  const all = rows.map((row): StaffPaymentEntry => {
    const type = str(row.payment_type).trim();
    const paid = num(row.paid_amount);
    const received = num(row.received_amount);
    const amount = type.toLowerCase() === "pay" ? received || paid : paid || received;
    const currency =
      type.toLowerCase() === "pay"
        ? str(row.paid_to_account_currency) || str(row.paid_from_account_currency) || "BDT"
        : str(row.paid_from_account_currency) || str(row.paid_to_account_currency) || "BDT";
    return {
      id: str(row.name),
      date: str(row.posting_date),
      paymentType: type,
      partyType: str(row.party_type),
      party: str(row.party),
      partyName: clip(str(row.party_name), 80),
      paid,
      received,
      amount,
      currency,
      mode: str(row.mode_of_payment),
      referenceNo: str(row.reference_no),
      referenceDate: str(row.reference_date),
      status: str(row.status),
      docstatus: num(row.docstatus),
      company: str(row.company),
    };
  });
  const totalAmount = all.reduce((sum, e) => sum + (Number.isFinite(e.amount) ? e.amount : 0), 0);
  const currency = all.find((e) => e.currency)?.currency || "BDT";
  return {
    ok: true,
    data: { count: all.length, totalAmount, currency, pageSize: limit, entries: all.slice(0, limit) },
  };
}

/** Full detail of ONE desk Payment Entry (header + allocation reference rows). */
export async function fetchStaffPaymentEntryDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffPaymentEntryDetail>> {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, reason: "validation", message: "A Payment Entry id is required." };
  const params = new URLSearchParams();
  params.set("doctype", "Payment Entry");
  params.set("name", trimmed);
  const result = await callFrappe<Record<string, unknown>>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) {
      return { ok: false, reason: "not_found", message: `Payment Entry ${trimmed} was not found.` };
    }
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Record<string, unknown>;
  const type = str(doc.payment_type).trim();
  const paid = num(doc.paid_amount);
  const received = num(doc.received_amount);
  const amount = type.toLowerCase() === "pay" ? received || paid : paid || received;
  const currency =
    type.toLowerCase() === "pay"
      ? str(doc.paid_to_account_currency) || str(doc.paid_from_account_currency) || "BDT"
      : str(doc.paid_from_account_currency) || str(doc.paid_to_account_currency) || "BDT";
  const refs = Array.isArray(doc.references) ? (doc.references as Record<string, unknown>[]) : [];
  const detail: StaffPaymentEntryDetail = {
    id: str(doc.name) || trimmed,
    date: str(doc.posting_date),
    paymentType: type,
    partyType: str(doc.party_type),
    party: str(doc.party),
    partyName: clip(str(doc.party_name), 80),
    paid,
    received,
    amount,
    currency,
    mode: str(doc.mode_of_payment),
    referenceNo: str(doc.reference_no),
    referenceDate: str(doc.reference_date),
    status: str(doc.status),
    docstatus: num(doc.docstatus),
    company: str(doc.company),
    paidFrom: str(doc.paid_from),
    paidTo: str(doc.paid_to),
    totalAllocated: num(doc.total_allocated_amount),
    unallocated: num(doc.unallocated_amount),
    remarks: clip(str(doc.remarks), 200),
    modified: str(doc.modified),
    references: refs.map((r): StaffPaymentEntryRef => ({
      referenceDoctype: str(r.reference_doctype),
      referenceName: str(r.reference_name),
      totalAmount: num(r.total_amount),
      outstandingAmount: num(r.outstanding_amount),
      allocatedAmount: num(r.allocated_amount),
    })),
  };
  return { ok: true, data: detail };
}

/** Journal Entries created by this user (`/userDashboard/journal-entry`). */
export async function fetchMyStaffJournalEntries(
  sid: string,
  limit = 8
): Promise<AssistantDataResult<StaffJournalEntry[]>> {
  const user = await loggedUser(sid);
  if (!user.ok) return user;

  const fields = [
    "name",
    "posting_date",
    "voucher_type",
    "title",
    "total_debit",
    "total_credit",
    "docstatus",
    "creation",
  ];
  const rows = await coreList(
    sid,
    "Journal Entry",
    fields,
    [["owner", "=", user.data]],
    "posting_date desc, creation desc",
    limit
  );
  if (!rows.ok) return rows;

  const entries = rows.data
    .filter((row) => num(row.docstatus) !== 2)
    .slice(0, limit)
    .map((row): StaffJournalEntry => {
      return {
        id: str(row.name),
        date: str(row.posting_date),
        voucherType: str(row.voucher_type),
        title: clip(str(row.title), 120),
        amount: num(row.total_debit) || num(row.total_credit),
        docstatus: num(row.docstatus),
      };
    });
  return { ok: true, data: entries };
}

/** Draft / Submitted / Cancelled from docstatus (Journal Entry has no status field). */
function journalEntryStatus(docstatus: number): string {
  if (docstatus === 2) return "Cancelled";
  if (docstatus === 1) return "Submitted";
  return "Draft";
}

/**
 * Desk-wide Journal Entries (`/desk/expenses/journal-entry`, permission-scoped).
 * Reads `frappe.client.get_list` on the Journal Entry doctype across the whole
 * desk (no `owner = me` filter, unlike fetchMyStaffJournalEntries). Pass search
 * (entry id / title / remark / cheque no) to narrow the OR search; `status`
 * (Draft / Submitted / Cancelled) is applied after the read from docstatus.
 *
 * A catch-all or_filter is always sent so the mock (and the desk read) are
 * distinguishable from the owner-scoped panel read that must stay unchanged.
 */
export async function fetchStaffJournalEntries(
  sid: string,
  opts: { limit?: number; search?: string; status?: string } = {}
): Promise<AssistantDataResult<StaffDeskJournalEntry[]>> {
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const fields = [
    "name",
    "posting_date",
    "voucher_type",
    "title",
    "remark",
    "total_debit",
    "total_credit",
    "docstatus",
    "company",
    "cheque_no",
    "bill_no",
    "creation",
  ];
  const params = new URLSearchParams();
  params.set("doctype", "Journal Entry");
  params.set("fields", JSON.stringify(fields));
  params.set("order_by", "posting_date desc, creation desc");

  const or: unknown[][] = [];
  const search = opts.search?.trim();
  if (search) {
    for (const field of ["name", "title", "remark", "cheque_no"]) or.push([field, "like", `%${search}%`]);
  }
  if (!or.length) or.push(["name", "like", "%"]); // catch-all marker for desk reads
  params.set("or_filters", JSON.stringify(or));

  const wantStatus = opts.status?.trim();
  params.set("limit_page_length", String(wantStatus ? Math.min(limit * 3, 60) : limit));

  const result = await callFrappe<Record<string, unknown>[]>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const rows = Array.isArray(result.data) ? result.data : [];
  let entries = rows.map((row): StaffDeskJournalEntry => {
    const debit = num(row.total_debit);
    const credit = num(row.total_credit);
    const docstatus = num(row.docstatus);
    return {
      id: str(row.name),
      date: str(row.posting_date),
      voucherType: str(row.voucher_type),
      title: clip(str(row.title), 120),
      remark: clip(str(row.remark), 160),
      totalDebit: debit,
      totalCredit: credit,
      amount: debit || credit,
      currency: "BDT",
      status: journalEntryStatus(docstatus),
      docstatus,
      company: str(row.company),
      chequeNo: str(row.cheque_no),
      billNo: str(row.bill_no),
      accountsCount: Array.isArray(row.accounts) ? (row.accounts as unknown[]).length : 0,
    };
  });
  if (wantStatus) {
    const target = wantStatus.toLowerCase();
    entries = entries.filter((e) => e.status.toLowerCase().includes(target) || String(e.docstatus) === wantStatus);
  }
  return { ok: true, data: entries.slice(0, limit) };
}

/** Full detail of ONE desk journal entry (header + account lines). */
export async function fetchStaffJournalEntryDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffDeskJournalEntryDetail>> {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, reason: "validation", message: "A Journal Entry id is required." };
  const params = new URLSearchParams();
  params.set("doctype", "Journal Entry");
  params.set("name", trimmed);
  const result = await callFrappe<Record<string, unknown>>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: `Journal Entry ${trimmed} was not found.` };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Record<string, unknown>;
  const debit = num(doc.total_debit);
  const credit = num(doc.total_credit);
  const docstatus = num(doc.docstatus);
  const accountsRaw = Array.isArray(doc.accounts) ? (doc.accounts as Record<string, unknown>[]) : [];
  const accounts = accountsRaw.map((a): StaffJournalAccountLine => ({
    account: str(a.account),
    debit: num(a.debit_in_account_currency),
    credit: num(a.credit_in_account_currency),
    partyType: str(a.party_type),
    party: str(a.party),
  }));
  const detail: StaffDeskJournalEntryDetail = {
    id: str(doc.name) || trimmed,
    date: str(doc.posting_date),
    voucherType: str(doc.voucher_type),
    title: clip(str(doc.title), 120),
    remark: clip(str(doc.remark), 160),
    totalDebit: debit,
    totalCredit: credit,
    amount: debit || credit,
    currency: "BDT",
    status: journalEntryStatus(docstatus),
    docstatus,
    company: str(doc.company),
    chequeNo: str(doc.cheque_no),
    billNo: str(doc.bill_no),
    accountsCount: accounts.length,
    userRemark: clip(str(doc.user_remark), 160),
    modified: str(doc.modified),
    accounts,
  };
  return { ok: true, data: detail };
}

function proposalStatus(status: string, docstatus: number): string {
  if (docstatus === 2) return "Cancelled";
  const s = (status || "").trim();
  if (s) return s;
  return docstatus === 1 ? "Submitted" : "Draft";
}

/**
 * Desk-wide Sales Orders / Proposals (`/desk/selling/sales-order`, permission
 * scoped). Reads `frappe.client.get_list` on the Sales Order doctype across the
 * whole desk — no `owner = me` filter, unlike fetchMyStaffProposals. Pass search
 * (order id / customer) to narrow; `status` filters after the read.
 *
 * A catch-all or_filter is always sent so a desk read is distinguishable from
 * the owner-scoped panel read that must keep its behaviour.
 */
export async function fetchStaffSalesOrders(
  sid: string,
  opts: { limit?: number; search?: string; status?: string } = {}
): Promise<AssistantDataResult<StaffDeskProposal[]>> {
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const fields = [
    "name",
    "customer",
    "customer_name",
    "transaction_date",
    "delivery_date",
    "grand_total",
    "currency",
    "status",
    "docstatus",
    "company",
    "creation",
  ];
  const params = new URLSearchParams();
  params.set("doctype", "Sales Order");
  params.set("fields", JSON.stringify(fields));
  params.set("order_by", "transaction_date desc, creation desc");

  const or: unknown[][] = [];
  const search = opts.search?.trim();
  if (search) {
    for (const field of ["name", "customer", "customer_name"]) or.push([field, "like", `%${search}%`]);
  }
  if (!or.length) or.push(["name", "like", "%"]); // catch-all marker for desk reads
  params.set("or_filters", JSON.stringify(or));

  const wantStatus = opts.status?.trim();
  params.set("limit_page_length", String(wantStatus ? Math.min(limit * 3, 60) : limit));

  const result = await callFrappe<Record<string, unknown>[]>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const rows = Array.isArray(result.data) ? result.data : [];
  let proposals = rows.map((row): StaffDeskProposal => {
    const docstatus = num(row.docstatus);
    return {
      id: str(row.name),
      date: str(row.transaction_date),
      deliveryDate: str(row.delivery_date),
      amount: num(row.grand_total),
      currency: str(row.currency) || "BDT",
      status: proposalStatus(str(row.status), docstatus),
      docstatus,
      customer: str(row.customer),
      customerName: clip(str(row.customer_name) || str(row.customer), 80),
      company: str(row.company),
    };
  });
  if (wantStatus) {
    const target = wantStatus.toLowerCase();
    proposals = proposals.filter((p) => p.status.toLowerCase().includes(target) || String(p.docstatus) === wantStatus);
  }
  return { ok: true, data: proposals.slice(0, limit) };
}

/** Full detail of ONE desk sales order / proposal (header + item lines). */
export async function fetchStaffSalesOrderDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffDeskProposalDetail>> {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, reason: "validation", message: "A Sales Order id is required." };
  const params = new URLSearchParams();
  params.set("doctype", "Sales Order");
  params.set("name", trimmed);
  const result = await callFrappe<Record<string, unknown>>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: `Sales Order ${trimmed} was not found.` };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Record<string, unknown>;
  const docstatus = num(doc.docstatus);
  const itemsRaw = Array.isArray(doc.items) ? (doc.items as Record<string, unknown>[]) : [];
  const items = itemsRaw.map((it): StaffDeskProposalItem => ({
    itemCode: str(it.item_code),
    itemName: clip(str(it.item_name) || str(it.item_code), 80),
    qty: num(it.qty),
    rate: num(it.rate),
    amount: num(it.amount),
  }));
  const detail: StaffDeskProposalDetail = {
    id: str(doc.name) || trimmed,
    date: str(doc.transaction_date),
    deliveryDate: str(doc.delivery_date),
    amount: num(doc.grand_total),
    currency: str(doc.currency) || "BDT",
    status: proposalStatus(str(doc.status), docstatus),
    docstatus,
    customer: str(doc.customer),
    customerName: clip(str(doc.customer_name) || str(doc.customer), 80),
    company: str(doc.company),
    created: str(doc.creation),
    modified: str(doc.modified),
    itemsCount: items.length,
    items,
  };
  return { ok: true, data: detail };
}

/**
 * Desk-wide Helpdesk tickets (`/helpdesk/tickets`, `frappe.client.get_list` on the
 * HD Ticket doctype, permission scoped). Pass search (ticket id / subject /
 * raised_by) to narrow, status to filter. This is the full helpdesk master, not
 * only the tickets assigned to the signed-in employee (see fetchStaffAssignedTickets).
 */
export async function fetchStaffTickets(
  sid: string,
  opts: { limit?: number; search?: string; status?: string } = {}
): Promise<AssistantDataResult<StaffDeskTicketSummary>> {
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const fields = ["name", "subject", "status", "priority", "ticket_type", "raised_by", "customer", "agent", "creation", "modified"];
  const params = new URLSearchParams();
  params.set("doctype", "HD Ticket");
  params.set("fields", JSON.stringify(fields));
  params.set("order_by", "modified desc");

  const or: unknown[][] = [];
  const search = opts.search?.trim();
  if (search) {
    for (const field of ["name", "subject", "raised_by"]) or.push([field, "like", `%${search}%`]);
  }
  if (!opts.status?.trim()) {
    if (!or.length) or.push(["name", "like", "%"]); // catch-all so an unfiltered desk read always has an or_filter
  }
  if (or.length) params.set("or_filters", JSON.stringify(or));

  // Fetch the WHOLE matched set (0 = unlimited) so the total and status counts
  // are exact — never a single capped page (this was the "20 vs 109" bug). Status
  // is filtered client-side over the full set, so a status count is exact too.
  params.set("limit_page_length", "0");

  const result = await callFrappe<Record<string, unknown>[]>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const rows = Array.isArray(result.data) ? result.data : [];
  let tickets = rows.map((row): StaffDeskTicket => ({
    id: str(row.name),
    subject: clip(str(row.subject) || "(no subject)", 120),
    status: str(row.status) || "Open",
    priority: str(row.priority) || "Medium",
    ticketType: str(row.ticket_type),
    raisedBy: str(row.raised_by),
    customer: str(row.customer),
    agent: str(row.agent),
    created: str(row.creation),
    modified: str(row.modified),
  }));
  const wantStatus = opts.status?.trim();
  if (wantStatus) {
    const target = wantStatus.toLowerCase();
    tickets = tickets.filter((t) => t.status.toLowerCase().includes(target));
  }
  return { ok: true, data: { count: tickets.length, entries: tickets.slice(0, limit) } };
}

/** Full detail of ONE desk Helpdesk ticket (`frappe.client.get` on HD Ticket). */
export async function fetchStaffTicketDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffDeskTicketDetail>> {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, reason: "validation", message: "A ticket id is required." };
  const params = new URLSearchParams();
  params.set("doctype", "HD Ticket");
  params.set("name", trimmed);
  const result = await callFrappe<Record<string, unknown>>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: `Ticket ${trimmed} was not found.` };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Record<string, unknown>;
  const detail: StaffDeskTicketDetail = {
    id: str(doc.name) || trimmed,
    subject: clip(str(doc.subject) || "(no subject)", 140),
    status: str(doc.status) || "Open",
    priority: str(doc.priority) || "Medium",
    ticketType: str(doc.ticket_type),
    raisedBy: str(doc.raised_by),
    created: str(doc.creation),
    modified: str(doc.modified),
    description: clip(str(doc.description) || "", 600),
    customer: str(doc.customer),
    contact: str(doc.contact),
    agent: str(doc.agent) || str(doc.agent_name) || str(doc._assign),
    company: str(doc.company),
  };
  return { ok: true, data: detail };
}

/**
 * The tickets assigned to / queued for the signed-in employee on the dashboard
 * Help Desk (`/userDashboard/help-desk`) — the same session-scoped
 * `list_conversations` feed that page reads, so "your assigned tickets" matches
 * what the employee sees there.
 */
export async function fetchStaffAssignedTickets(
  sid: string,
  limit = 8
): Promise<AssistantDataResult<StaffAssignedTicketSummary>> {
  const pageSize = Math.min(Math.max(limit, 1), 25);
  const result = await callFrappe<{ conversations?: Record<string, unknown>[]; total?: number }>(
    `shikkha_os.api.v1.help_desk_messages.list_conversations?page=1&page_size=${pageSize}`,
    { sid }
  );
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const conversations = Array.isArray(result.data?.conversations) ? result.data.conversations : [];
  const entries = conversations.slice(0, limit).map((row): StaffAssignedTicket => ({
    id: str(row.ticketId) || str(row.name),
    subject: clip(str(row.subject) || "(no subject)", 120),
    status: str(row.status),
    statusLabel: str(row.statusLabel) || str(row.currentStatus) || str(row.status),
    priority: str(row.priority),
    customer: str(row.customer) || str(row.counterpart),
    assignedAgent: str(row.assignedAgent),
    lastMessage: clip(str(row.lastMessage), 180),
    lastMessageAt: str(row.lastMessageAt) || str(row.submittedAt),
  }));
  // `total` from the endpoint is the whole matched set (independent of the page),
  // so "my tickets: N" is exact even when entries is only one page. This feed is
  // session-scoped server-side (the caller's own conversations), so one system
  // user never sees another's tickets here.
  const rawTotal = result.data?.total;
  const count = typeof rawTotal === "number" && rawTotal >= 0 ? rawTotal : entries.length;
  return { ok: true, data: { count, entries } };
}

/** Sales Orders (Proposal) created by this user (`/userDashboard/sales-order`). */
export async function fetchMyStaffProposals(sid: string, limit = 8): Promise<AssistantDataResult<StaffProposal[]>> {
  const user = await loggedUser(sid);
  if (!user.ok) return user;

  const fields = [
    "name",
    "customer",
    "customer_name",
    "transaction_date",
    "grand_total",
    "currency",
    "status",
    "docstatus",
    "creation",
  ];
  const rows = await coreList(
    sid,
    "Sales Order",
    fields,
    [["owner", "=", user.data]],
    "transaction_date desc, creation desc",
    limit
  );
  if (!rows.ok) return rows;

  const proposals = rows.data
    .filter((row) => num(row.docstatus) !== 2)
    .slice(0, limit)
    .map((row): StaffProposal => {
      return {
        id: str(row.name),
        date: str(row.transaction_date),
        amount: num(row.grand_total),
        currency: str(row.currency) || "BDT",
        status: str(row.status),
        customer: clip(str(row.customer_name) || str(row.customer), 80),
        docstatus: num(row.docstatus),
      };
    });
  return { ok: true, data: proposals };
}

/**
 * Desk-wide CRM Leads (`/crm/leads/view/list`, Frappe CRM `CRM Lead` via
 * `frappe.client.get_list`, permission-scoped). Pass search (id / name / email /
 * organization) or status to narrow. This is the full CRM lead master, not the
 * own-scoped `leads.list_leads` feed behind fetchMyStaffLeads.
 */
export async function fetchStaffCrmLeads(
  sid: string,
  opts: { limit?: number; search?: string; status?: string } = {}
): Promise<AssistantDataResult<StaffCrmLead[]>> {
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const fields = [
    "name", "first_name", "last_name", "email", "mobile_no", "organization",
    "status", "source", "lead_owner", "lead_temperature", "lead_score", "creation", "modified",
  ];
  const params = new URLSearchParams();
  params.set("doctype", "CRM Lead");
  params.set("fields", JSON.stringify(fields));
  params.set("order_by", "modified desc");

  const or: unknown[][] = [];
  const search = opts.search?.trim();
  if (search) {
    for (const field of ["name", "first_name", "last_name", "email", "organization"]) {
      or.push([field, "like", `%${search}%`]);
    }
  }
  if (!opts.status?.trim()) {
    if (!or.length) or.push(["name", "like", "%"]); // catch-all for an unfiltered desk read
  }
  if (or.length) params.set("or_filters", JSON.stringify(or));

  const wantStatus = opts.status?.trim();
  params.set("limit_page_length", String(wantStatus ? Math.min(limit * 3, 60) : limit));

  const result = await callFrappe<Record<string, unknown>[]>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const rows = Array.isArray(result.data) ? result.data : [];
  let leads = rows.map((row): StaffCrmLead => {
    const person = `${str(row.first_name)} ${str(row.last_name)}`.trim();
    return {
      id: str(row.name),
      name: clip(person || str(row.organization) || str(row.email) || "(unnamed lead)", 120),
      email: str(row.email),
      mobile: str(row.mobile_no),
      organization: str(row.organization),
      status: str(row.status) || "New",
      source: str(row.source),
      owner: str(row.lead_owner),
      temperature: str(row.lead_temperature),
      score: num(row.lead_score),
      created: str(row.creation),
      modified: str(row.modified),
    };
  });
  if (wantStatus) {
    const target = wantStatus.toLowerCase();
    leads = leads.filter((l) => l.status.toLowerCase().includes(target));
  }
  return { ok: true, data: leads.slice(0, limit) };
}

/** Full detail of ONE desk CRM Lead (`frappe.client.get` on CRM Lead). */
export async function fetchStaffCrmLeadDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffCrmLeadDetail>> {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, reason: "validation", message: "A lead id is required." };
  const params = new URLSearchParams();
  params.set("doctype", "CRM Lead");
  params.set("name", trimmed);
  const result = await callFrappe<Record<string, unknown>>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: `Lead ${trimmed} was not found.` };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Record<string, unknown>;
  const person = `${str(doc.first_name)} ${str(doc.last_name)}`.trim();
  const detail: StaffCrmLeadDetail = {
    id: str(doc.name) || trimmed,
    name: clip(person || str(doc.organization) || str(doc.email) || "(unnamed lead)", 140),
    email: str(doc.email),
    mobile: str(doc.mobile_no),
    organization: str(doc.organization),
    status: str(doc.status) || "New",
    source: str(doc.source),
    owner: str(doc.lead_owner),
    temperature: str(doc.lead_temperature),
    score: num(doc.lead_score),
    created: str(doc.creation),
    modified: str(doc.modified),
    jobTitle: str(doc.job_title),
    industry: str(doc.industry),
    territory: str(doc.territory),
    website: str(doc.website),
    converted: Boolean(doc.converted),
  };
  return { ok: true, data: detail };
}

/**
 * Desk-wide CRM Tasks (`/crm/tasks/view/list`, Frappe CRM `CRM Task` via
 * `frappe.client.get_list`, permission-scoped). Pass search (id / title /
 * assignee) or status to narrow.
 */
export async function fetchStaffCrmTasks(
  sid: string,
  opts: { limit?: number; search?: string; status?: string } = {}
): Promise<AssistantDataResult<StaffCrmTask[]>> {
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const fields = [
    "name", "title", "status", "priority", "assigned_to", "due_date",
    "reference_doctype", "reference_docname", "creation", "modified",
  ];
  const params = new URLSearchParams();
  params.set("doctype", "CRM Task");
  params.set("fields", JSON.stringify(fields));
  params.set("order_by", "modified desc");

  const or: unknown[][] = [];
  const search = opts.search?.trim();
  if (search) {
    for (const field of ["name", "title", "assigned_to"]) or.push([field, "like", `%${search}%`]);
  }
  if (!opts.status?.trim()) {
    if (!or.length) or.push(["name", "like", "%"]); // catch-all for an unfiltered desk read
  }
  if (or.length) params.set("or_filters", JSON.stringify(or));

  const wantStatus = opts.status?.trim();
  params.set("limit_page_length", String(wantStatus ? Math.min(limit * 3, 60) : limit));

  const result = await callFrappe<Record<string, unknown>[]>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const rows = Array.isArray(result.data) ? result.data : [];
  let tasks = rows.map((row): StaffCrmTask => ({
    id: str(row.name),
    title: clip(str(row.title) || "(untitled task)", 120),
    status: str(row.status) || "Todo",
    priority: str(row.priority) || "Medium",
    assignedTo: str(row.assigned_to),
    dueDate: str(row.due_date),
    reference: str(row.reference_docname),
    created: str(row.creation),
    modified: str(row.modified),
  }));
  if (wantStatus) {
    const target = wantStatus.toLowerCase();
    tasks = tasks.filter((t) => t.status.toLowerCase().includes(target));
  }
  return { ok: true, data: tasks.slice(0, limit) };
}

/** Full detail of ONE desk CRM Task (`frappe.client.get` on CRM Task). */
export async function fetchStaffCrmTaskDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffCrmTaskDetail>> {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, reason: "validation", message: "A task id is required." };
  const params = new URLSearchParams();
  params.set("doctype", "CRM Task");
  params.set("name", trimmed);
  const result = await callFrappe<Record<string, unknown>>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: `Task ${trimmed} was not found.` };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Record<string, unknown>;
  const detail: StaffCrmTaskDetail = {
    id: str(doc.name) || trimmed,
    title: clip(str(doc.title) || "(untitled task)", 140),
    status: str(doc.status) || "Todo",
    priority: str(doc.priority) || "Medium",
    assignedTo: str(doc.assigned_to),
    dueDate: str(doc.due_date),
    reference: str(doc.reference_docname),
    created: str(doc.creation),
    modified: str(doc.modified),
    description: clip(str(doc.description) || "", 600),
    completedOn: str(doc.completed_on),
  };
  return { ok: true, data: detail };
}

/**
 * Desk-wide CRM Notes (`/crm/notes/view/list`, Frappe CRM `FCRM Note` via
 * `frappe.client.get_list`, permission-scoped). Pass search (id / title /
 * content) to narrow.
 */
export async function fetchStaffCrmNotes(
  sid: string,
  opts: { limit?: number; search?: string } = {}
): Promise<AssistantDataResult<StaffCrmNote[]>> {
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const fields = ["name", "title", "reference_doctype", "reference_docname", "pinned", "owner", "creation", "modified"];
  const params = new URLSearchParams();
  params.set("doctype", "FCRM Note");
  params.set("fields", JSON.stringify(fields));
  params.set("order_by", "modified desc");

  const or: unknown[][] = [];
  const search = opts.search?.trim();
  if (search) {
    for (const field of ["name", "title", "content"]) or.push([field, "like", `%${search}%`]);
  }
  if (!or.length) or.push(["name", "like", "%"]); // catch-all for an unfiltered desk read
  params.set("or_filters", JSON.stringify(or));
  params.set("limit_page_length", String(limit));

  const result = await callFrappe<Record<string, unknown>[]>(`frappe.client.get_list?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const rows = Array.isArray(result.data) ? result.data : [];
  const notes = rows.map((row): StaffCrmNote => ({
    id: str(row.name),
    title: clip(str(row.title) || "(untitled note)", 120),
    reference: str(row.reference_docname),
    pinned: Boolean(row.pinned),
    owner: str(row.owner),
    created: str(row.creation),
    modified: str(row.modified),
  }));
  return { ok: true, data: notes.slice(0, limit) };
}

/** Full detail of ONE desk CRM Note (`frappe.client.get` on FCRM Note). */
export async function fetchStaffCrmNoteDetail(
  sid: string,
  name: string
): Promise<AssistantDataResult<StaffCrmNoteDetail>> {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, reason: "validation", message: "A note id is required." };
  const params = new URLSearchParams();
  params.set("doctype", "FCRM Note");
  params.set("name", trimmed);
  const result = await callFrappe<Record<string, unknown>>(`frappe.client.get?${params.toString()}`, { sid });
  if (!result.ok) {
    if (result.status === 401) return { ok: false, reason: "not_signed_in", message: result.message };
    if (result.status === 404) return { ok: false, reason: "not_found", message: `Note ${trimmed} was not found.` };
    return { ok: false, reason: "upstream", message: failureMessage(result.message) };
  }
  const doc = (result.data ?? {}) as Record<string, unknown>;
  const detail: StaffCrmNoteDetail = {
    id: str(doc.name) || trimmed,
    title: clip(str(doc.title) || "(untitled note)", 140),
    reference: str(doc.reference_docname),
    pinned: Boolean(doc.pinned),
    owner: str(doc.owner),
    created: str(doc.creation),
    modified: str(doc.modified),
    content: clip(str(doc.content) || "", 1200),
  };
  return { ok: true, data: detail };
}

export { formatMoney };
