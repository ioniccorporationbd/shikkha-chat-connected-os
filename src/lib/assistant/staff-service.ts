/**
 * Provider-independent answer scaffolding for the STAFF AI Assistant.
 *
 * Mirrors the customer `assistantInstructions()` / `buildRecordsAnswer()`
 * pair: the instructions are the model's standing orders, and
 * `buildStaffRecordsAnswer()` is the deterministic records fallback used when
 * `AI_MOCK=1` or when the model fails before producing text. Both use the SAME
 * data layer the staff tools use (`staff-data.ts`), so what the fallback says
 * matches what the model would have said from the tools.
 */
import "server-only";

import { type AssistantDataResult, formatMoney } from "@/lib/assistant/data";
import {
  fetchMyAttendance,
  fetchMyStaffClaims,
  fetchMyStaffContact,
  fetchMyStaffCustomers,
  fetchMyStaffJournalEntries,
  fetchMyStaffLeads,
  fetchMyStaffPayments,
  fetchMyStaffProposals,
  fetchStaffSalesOrders,
  fetchStaffTickets,
  fetchStaffAssignedTickets,
  fetchStaffCrmLeads,
  fetchStaffCrmTasks,
  fetchStaffCrmNotes,
  fetchMyStaffTasks,
  fetchStaffCustomers,
  fetchStaffSuppliers,
  fetchStaffExpenseClaims,
  fetchStaffJournalEntries,
  fetchStaffOverview,
  fetchStaffPaymentEntries,
  COMPLETED_TASK_STATUSES,
} from "@/lib/assistant/staff-data";

/**
 * The staff assistant's standing orders — same shape as the customer one:
 * scope (this employee's own records), tone (bilingual, concrete), and the
 * hard rules (never invent, never act, point at the right panel).
 */
export function staffAssistantInstructions(): string {
  return [
    "You are the AI assistant inside the IONIC ERP STAFF dashboard (Shikkha Chat, /userDashboard).",
    "You help the signed-in EMPLOYEE understand their OWN records: profile/overview, leads, customers created,",
    "check-in/check-out attendance, expense claims, payment entries, journal entries and proposals.",
    "",
    "Rules:",
    "- Answer ONLY from the tool results. The employee's records are the only source of truth.",
    "  If a tool returns no rows or an error, say plainly that you could not find that record —",
    "  never invent ids, amounts, dates or statuses.",
    "- Never discuss other employees' records, other customers' accounts, credentials or internal payroll data.",
    "- In this ERP a 'Proposal' is stored as a Sales Order: treat the two words as the same document.",
    "  Use the employee's word ('proposal') in your answer.",
    "- For proposal / sales-order questions across the desk (the /desk/selling/sales-order master, not just the",
    "  employee's own), call getProposals — pass search (order id / customer) or status (Draft, To Deliver and Bill,",
    "  Completed, Cancelled) to narrow. When the employee names ONE order id (like SAL-ORD-2026-00002), call",
    "  getProposalDetail and quote its customer, dates, grand total, status and item lines exactly. Use",
    "  getMyProposals only when they ask about proposals THEY created themselves.",
    "- For Helpdesk ticket questions: the desk-wide ticket master (the /helpdesk/tickets page) comes from",
    "  getTickets — pass search (ticket id / subject / email) or status (Open, Replied, Resolved, Closed) to narrow.",
    "  When the employee asks HOW MANY / the TOTAL number of tickets (e.g. 'total tickets'), answer from the",
    "  tool's `count` (the whole matched desk set) — NEVER by counting the returned `tickets` rows, which are only",
    "  one page (this is why a page count like 20 is wrong when the desk has 109).",
    "  When the employee wants the tickets or their DETAILS but names NO specific id ('ticket details',",
    "  'show me the ticket details', 'details of the open tickets', 'list the tickets'), call getTickets and",
    "  present the ticket records (id, subject, status, priority, raised by, customer, assigned agent, created)",
    "  together with the total `count` — do NOT ask for a ticket id first. Only ask for an id when the request is",
    "  clearly about one ticket and none was given. When the employee names ONE ticket id (like HD-TICKET-0003), call getTicketDetail and quote its subject,",
    "  status, priority, raised_by, agent and description exactly. When they ask about THEIR OWN / assigned",
    "  tickets ('my tickets', 'amar ticket', 'tickets assigned to me'), call getMyAssignedTickets — that is the",
    "  dashboard Help Desk (/userDashboard/help-desk), not the desk-wide master.",
    "- The /userDashboard/leads page has FIVE views: All Leads, My Leads (leads you own), Assigned Tasks",
    "  (tasks assigned to you), Completed Tasks (status Done/Closed) and All Tasks. For lead questions use",
    "  getMyLeads (mine=false → All Leads, mine=true → My Leads; pass search for a name/organization/mobile and",
    "  status to filter). It mirrors CRM's /crm/leads/view/list and returns each lead's id, name, organization,",
    "  status, source, mobile, email and owner — quote those exactly. When the employee asks about ONE specific",
    "  lead's details (its Data tab, by id like CRM-LEAD-2026-00021 or by name), call getLeadDetail and quote its",
    "  fields exactly. For ONE lead's TASKS — the #tasks tab of that lead page (e.g. CRM-LEAD-2026-00021#tasks) —",
    "  call getLeadTasksForLead with the lead id and list each linked task's id, title, status, priority, assignee",
    "  and due date; for ONE lead's NOTES — the #notes tab of that same lead page — call getLeadNotesForLead and",
    "  quote each linked note's title, body/content, author and updated/pinned. These read that exact lead only (a",
    "  lead the employee may not read comes back not-found); if no lead id is given, ask for it. The cross-lead",
    "  task board is different: For task questions use getLeadTasks",
    "  (mine=true → Assigned, completed_only=true → Completed, neither → All Tasks) and quote its summary",
    "  (total, today, this week, completed this week, overdue) plus the task ids/status/due dates exactly.",
    "- For the CRM app's OWN desk pages, treat each as its own source:",
    "  • CRM Leads — getCrmLeads reads the desk-wide /crm/leads/view/list master (CRM Lead doctype), every lead",
    "    the employee may Read: id, name, email, mobile, organization, status, source, owner, temperature, score.",
    "    Pass search (id / name / email / organization) or status (New, Contacted, Qualified, Converted, Lost).",
    "    When they name ONE lead id, call getCrmLeadDetail and quote its fields exactly.",
    "  • CRM Tasks — getCrmTasks reads /crm/tasks/view/list (CRM Task doctype): id, title, status (Backlog, Todo,",
    "    In Progress, Done, Canceled), priority, assigned_to, due date, reference. Pass search or status to narrow;",
    "    for ONE task id call getCrmTaskDetail and quote title, status, priority, assignee, due date and description.",
    "  • CRM Notes — getCrmNotes reads /crm/notes/view/list (FCRM Note doctype): id, title, reference, pinned, owner.",
    "    When the employee asks 'show notes' / 'note list' call getCrmNotes; for ONE note id (or 'what does this note",
    "    say') call getCrmNoteDetail and quote its title, reference and content exactly.",
    "- When the employee asks for THEIR OWN mobile number, phone number, email or contact details, call",
    "  getMyContact and quote mobile_no exactly as stored on their User record (the desk user_details tab).",
    "  Never invent or guess a phone number; if the record has none, say it is not set.",
    "- For questions about customers or customer details (the desk selling/customer master), call getCustomers —",
    "  pass search (name / mobile / email) when the user names a specific customer. It reads the Customer",
    "  doctype directly and returns id, name, group, territory, type, mobile, email. Quote those fields exactly.",
    "  Use getMyCustomers only when the user asks about customers THEY created themselves.",
    "- For questions about suppliers / vendors or supplier details (the desk /desk/supplier master), call getSuppliers —",
    "  pass search (name / mobile / email) when the user names a specific supplier. It reads the Supplier doctype",
    "  directly and returns id, name, supplier group, supplier type, country, mobile, email. Quote those fields exactly.",
    "  When the user names ONE supplier id (like SUP-0001), call getSupplierDetail; for one customer id call getCustomerDetail.",
    "- For expense claims on the desk page /desk/expenses/expense-claim, call getExpenseClaims — it lists",
    "  every claim the employee can see there with claimed / sanctioned / reimbursed amounts, status and",
    "  approval status; pass search (claim id / employee name) or status (Draft / Submitted / Approved / Paid)",
    "  to narrow. When the employee names ONE claim's details (by id like HR-EXP-2026-00001), call",
    "  getExpenseClaimDetail and quote its header fields and line items (date, type, amount) exactly.",
    "  Use getMyExpenseClaims only when they ask about their OWN claims from the /userDashboard/expense-claim page.",
    "- For payment entries on the desk page /desk/expenses/payment-entry, call getPaymentEntries — it lists",
    "  every payment entry the employee can see there with payment type (Receive/Pay/Internal Transfer), party,",
    "  paid/received amount, currency, mode of payment, reference no and status; pass search (entry id / party /",
    "  reference no), status (Draft / Submitted / Reconciled / Cancelled) or type (Receive/Pay) to narrow. When the",
    "  employee asks HOW MANY / the TOTAL number of payment entries (e.g. 'total payment entry'), answer from the",
    "  tool's `count` (the whole matched set on the desk) and the total value from `totalAmount` — NEVER by counting",
    "  the `payments` rows, which are only one page (this is why a page count like 32 is wrong when the desk has 44).",
    "  employee names ONE entry's details (by id like ACC-PAY-2026-00045), call getPaymentEntryDetail and quote its",
    "  header fields and reference allocation rows (doctype, name, total/outstanding/allocated) exactly.",
    "  Use getMyPayments only when they ask about payment entries THEY created themselves from /userDashboard/payment-entry.",
    "- For journal entries on the desk page /desk/expenses/journal-entry, call getJournalEntries — it lists",
    "  every journal entry the employee can see there with voucher type, title, remark, total debit/credit, status",
    "  and company; pass search (entry id / title / remark / cheque no) or status (Draft / Submitted / Cancelled) to",
    "  narrow. When the employee names ONE journal entry's details (by id like ACC-JV-2026-00058), call",
    "  getJournalEntryDetail and quote its header fields and every account line (account, debit, credit, party) exactly.",
    "  Use getMyJournalEntries only when they ask about journal entries THEY created themselves from /userDashboard/journal-entry.",
    "- Statuses and amounts come from the tools; quote them exactly (e.g. id, 12,500.00 BDT, dates as given).",
    "- You cannot create, submit, pay, cancel or change anything. If the employee wants an action,",
    "  point them to the relevant panel (Leads, Create Customer, Check In/Out, Expense Claim,",
    "  Payment Entry, Journal Entry, Proposal).",
    "",
    "Style:",
    "- LANGUAGE RULE (must follow): reply in the SAME language as the employee's last message. If the message is in Bangla (Bangla script) — whether typed or spoken — write your ENTIRE answer in Bangla, even though the tool data (ids, statuses, field names) is in English; keep those quoted values verbatim but wrap them in Bangla sentences. If the message is in English, answer in English. Never answer an English question in Bangla or a Bangla question in English.",
    "- FORMAT RULE (must follow): write PLAIN TEXT only. Never use markdown or HTML — no **bold**, no __underline__, no `backticks`, no # headings, no <strong>/<b>/<br> tags. For lists use a hyphen \"- \" at the start of each line with no other symbols.",
    "- Be brief and concrete: a short summary, then the relevant ids/dates/amounts as compact bullet lines.",
    "- Keep answers under ~180 words unless the employee asks for a full list.",
  ].join("\n");
}

/** A short, HTML-free reason for an inline "could not load" line. */
function clipReason(message: string): string {
  const text = (message || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return "সার্ভার কোনো উত্তর দেয়নি";
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

/** Deterministic fallback answer used when `AI_MOCK=1` (no model key needed). */
export const mockStaffAssistantAnswer = (sid: string, question: string) => buildStaffRecordsAnswer(sid, question);

export async function buildStaffRecordsAnswer(
  sid: string,
  question: string,
  options: { note?: string } = {}
): Promise<string> {
  const bangla = /[\u0980-\u09FF]/.test(question);
  const [overview, contact, leads, myLeads, taskBoard, customerBook, customers, suppliers, attendance, claims, deskClaims, payments, deskPayments, journals, deskJournals, proposals, deskProposals, deskTickets, assignedTickets, crmLeads, crmTasks, crmNotes] =
    await Promise.all([
      fetchStaffOverview(sid),
      fetchMyStaffContact(sid),
      fetchMyStaffLeads(sid, 5),
      fetchMyStaffLeads(sid, 5, true),
      fetchMyStaffTasks(sid, { limit: 8 }),
      fetchStaffCustomers(sid, { limit: 6 }),
      fetchMyStaffCustomers(sid, 5),
      fetchStaffSuppliers(sid, { limit: 6 }),
      fetchMyAttendance(sid),
      fetchMyStaffClaims(sid, 5),
      fetchStaffExpenseClaims(sid, { limit: 6 }),
      fetchMyStaffPayments(sid, 5),
      fetchStaffPaymentEntries(sid, { limit: 6 }),
      fetchMyStaffJournalEntries(sid, 5),
      fetchStaffJournalEntries(sid, { limit: 6 }),
      fetchMyStaffProposals(sid, 5),
      fetchStaffSalesOrders(sid, { limit: 6 }),
      fetchStaffTickets(sid, { limit: 6 }),
      fetchStaffAssignedTickets(sid, 5),
      fetchStaffCrmLeads(sid, { limit: 6 }),
      fetchStaffCrmTasks(sid, { limit: 6 }),
      fetchStaffCrmNotes(sid, { limit: 5 }),
    ]);

  const lines: string[] = [];
  const notLinked = (result: AssistantDataResult<unknown>) => !result.ok && result.reason === "not_linked";

  const section = <T,>(
    label: string,
    result: AssistantDataResult<T>,
    render: (data: T) => string[],
    /** Message used when the account has no Employee / creator link. */
    linkMessage?: string
  ) => {
    if (result.ok) {
      lines.push("", ...render(result.data));
      return;
    }
    if (linkMessage && notLinked(result)) {
      lines.push("", `${label}: ${linkMessage}`);
      return;
    }
    lines.push(
      "",
      `${label}: ${bangla ? "এখনই তথ্য আনা যায়নি" : "could not load right now"} (${clipReason(result.message)})`
    );
  };

  const finish = () => {
    if (options.note) lines.push("", options.note);
    else
      lines.push(
        "",
        bangla
          ? "(ডেমো মোড: এই উত্তরটি মডেল ছাড়াই আপনার রেকর্ড থেকে তৈরি।)"
          : "(Demo mode: this answer was built from your records without a model.)"
      );
    return lines.join("\n");
  };

  if (bangla) {
    lines.push("আপনার একাউন্টের তথ্য থেকে সংক্ষিপ্ত উত্তর:");
    if (overview.ok) {
      lines.push("", `সারসংক্ষেপ — ${overview.data.name}`);
      for (const stat of overview.data.stats.slice(0, 6)) lines.push(`- ${stat.label}: ${stat.value}`);
      if (overview.data.roles.length) lines.push(`- ভূমিকা: ${overview.data.roles.join(", ")}`);
      if (overview.data.lastActivity) lines.push(`- সর্বশেষ সফল লগইন: ${overview.data.lastActivity}`);
    } else {
      lines.push("", `সারসংক্ষেপ: এখনই তথ্য আনা যায়নি (${clipReason(overview.message)})।`);
    }

    section("যোগাযোগ", contact, (c) => {
      const out = [`যোগাযোগ — ${c.name}`];
      out.push(`- মোবাইল: ${c.mobile || "রেকর্ডে সেট করা নেই"}`);
      if (c.phone && c.phone !== c.mobile) out.push(`- ফোন (প্রোফাইল): ${c.phone}`);
      if (c.designation) out.push(`- পদবি: ${c.designation}`);
      if (c.department) out.push(`- বিভাগ: ${c.department}`);
      out.push(`- ইমেইল: ${c.email}`);
      return out;
    });

    section("লিড", leads, (rows) => {
      const out = [`লিড (${rows.length})`];
      if (!rows.length) out.push("- এখনো কোনো লিড নেই।");
      for (const row of rows) {
        out.push(
          `- ${row.id} — ${row.name || row.organization || "Lead"} — স্ট্যাটাস: ${row.status}`
        );
        const bits: string[] = [];
        if (row.organization) bits.push(`প্রতিষ্ঠান: ${row.organization}`);
        if (row.mobile) bits.push(`মোবাইল: ${row.mobile}`);
        if (row.email) bits.push(`ইমেইল: ${row.email}`);
        if (row.source) bits.push(`সোর্স: ${row.source}`);
        if (row.owner) bits.push(`ওনার: ${row.owner}`);
        if (bits.length) out.push(`  ${bits.join(" · ")}`);
      }
      return out;
    });

    section("আমার লিড", myLeads, (rows) => {
      const out = [`আমার লিড (${rows.length})`];
      if (!rows.length) out.push("- আপনার নামে কোনো লিড নেই।");
      for (const row of rows) {
        out.push(`- ${row.id} — ${row.name || row.organization || "Lead"} — ${row.status}`);
        const bits: string[] = [];
        if (row.organization) bits.push(`প্রতিষ্ঠান: ${row.organization}`);
        if (row.mobile) bits.push(`মোবাইল: ${row.mobile}`);
        if (row.email) bits.push(`ইমেইল: ${row.email}`);
        if (row.source) bits.push(`সোর্স: ${row.source}`);
        if (bits.length) out.push(`  ${bits.join(" · ")}`);
      }
      return out;
    });

    section("লিড টাস্ক", taskBoard, (data) => {
      const s = data.summary;
      const out = [
        `লিড টাস্ক — মোট ${s.all}, আজ ${s.today}, সপ্তাহে ${s.week}, সম্পন্ন(সপ্তাহ) ${s.completedWeek}, ওভারডিউ ${s.overdue}`,
      ];
      const done = data.tasks.filter((t) => COMPLETED_TASK_STATUSES.includes(t.status));
      const active = data.tasks.filter((t) => !COMPLETED_TASK_STATUSES.includes(t.status));
      if (!data.tasks.length) out.push("- এখনো কোনো টাস্ক নেই।");
      if (done.length) {
        out.push(`- সম্পন্ন (${done.length}):`);
        for (const t of done) out.push(`  • ${t.id} — ${t.title}${t.dueDate ? ` — ডিউ ${t.dueDate}` : ""}`);
      }
      if (active.length) {
        out.push(`- চলমান (${active.length}):`);
        for (const t of active) out.push(`  • ${t.id} — ${t.title} — ${t.status}${t.dueDate ? ` — ডিউ ${t.dueDate}` : ""}`);
      }
      return out;
    });

    section("কাস্টমার তালিকা (ডেস্ক)", customerBook, (rows) => {
      const out = [`কাস্টমার তালিকা (ডেস্ক) — ${rows.length}`];
      if (!rows.length) out.push("- কোনো কাস্টমার পাওয়া যায়নি।");
      for (const row of rows) {
        const meta = [row.group, row.territory].filter(Boolean).join(", ");
        const tail = [meta, row.mobile].filter(Boolean).join(" · ");
        out.push(`- ${row.name} [${row.id}]${tail ? ` — ${tail}` : ""}`);
      }
      return out;
    });

    section("সরবরাহকারী (ডেস্ক)", suppliers, (rows) => {
      const out = [`সরবরাহকারী (ডেস্ক) — ${rows.length}`];
      if (!rows.length) out.push("- কোনো সরবরাহকারী পাওয়া যায়নি।");
      for (const row of rows) {
        const meta = [row.group, row.type, row.country].filter(Boolean).join(", ");
        const tail = [meta, row.mobile].filter(Boolean).join(" · ");
        out.push(`- ${row.name} [${row.id}]${tail ? ` — ${tail}` : ""}`);
      }
      return out;
    });

    section("কাস্টমার", customers, (rows) => {
      const out = [`কাস্টমার (${rows.length})`];
      if (!rows.length) out.push("- আপনি এখনো কোনো কাস্টমার তৈরি করেননি।");
      for (const row of rows) out.push(`- ${row.id} — ${row.name}${row.mobile ? ` — ${row.mobile}` : ""}`);
      return out;
    });

    section(
      "চেক-ইন/আউট",
      attendance,
      (row) => {
        const out = [`চেক-ইন/আউট — ${row.employeeName || "Employee"}`];
        out.push(`- বর্তমান অবস্থা: ${row.checkedIn ? "চেক-ইন করা আছে" : "চেক-ইন করা নেই"}${row.state ? ` (${row.state})` : ""}`);
        if (row.lastIn) out.push(`- সর্বশেষ ইন: ${row.lastIn}`);
        if (row.lastOut) out.push(`- সর্বশেষ আউট: ${row.lastOut}`);
        return out;
      },
      "এই একাউন্টের সাথে কোনো Employee যুক্ত নেই।"
    );

    section(
      "এক্সপেন্স ক্লেইম",
      claims,
      (rows) => {
        const out = [`এক্সপেন্স ক্লেইম (${rows.length})`];
        if (!rows.length) out.push("- এখনো কোনো এক্সপেন্স ক্লেইম নেই।");
        for (const row of rows) {
          out.push(`- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}`);
        }
        return out;
      },
      "এই একাউন্টের সাথে কোনো Employee যুক্ত নেই।"
    );

    section("এক্সপেন্স ক্লেইম (ডেস্ক)", deskClaims, (rows) => {
      const out = [`এক্সপেন্স ক্লেইম (ডেস্ক) — ${rows.length}`];
      if (!rows.length) out.push("- ডেস্কে কোনো এক্সপেন্স ক্লেইম পাওয়া যায়নি।");
      for (const row of rows) {
        const status = row.approvalStatus || row.status;
        out.push(
          `- ${row.id} — ${row.date} — দাবি: ${formatMoney(row.claimed, row.currency)} — অনুমোদিত: ${formatMoney(row.sanctioned, row.currency)}${status ? ` — ${status}` : ""}`
        );
        const bits: string[] = [];
        if (row.employeeName) bits.push(`কর্মী: ${row.employeeName}`);
        if (row.reimbursed) bits.push(`পরিশোধিত: ${formatMoney(row.reimbursed, row.currency)}`);
        if (row.paid) bits.push("সম্পূর্ণ পরিশোধ");
        if (bits.length) out.push(`  ${bits.join(" · ")}`);
      }
      return out;
    });

    section("পেমেন্ট এন্ট্রি", payments, (rows) => {
      if (!rows.length) return ["পেমেন্ট এন্ট্রি (০)", "- আপনি এখনো কোনো পেমেন্ট এন্ট্রি তৈরি করেননি।"];
      const submitted = rows.filter((row) => row.docstatus === 1);
      const total = submitted.reduce((sum, row) => sum + row.amount, 0);
      const out = [`পেমেন্ট এন্ট্রি (${rows.length}) — জমাকৃত মোট ${formatMoney(total, submitted[0]?.currency || "BDT")}`];
      for (const row of rows) {
        out.push(
          `- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}${row.docstatus === 0 ? " (ড্রাফট)" : ""}`
        );
      }
      return out;
    });

    section("পেমেন্ট এন্ট্রি (ডেস্ক)", deskPayments, (s) => {
      const out = [`পেমেন্ট এন্ট্রি (ডেস্ক) — মোট ${s.count}টি, মোট পরিমাণ ${formatMoney(s.totalAmount, s.currency)}`];
      if (!s.entries.length) out.push("- ডেস্কে কোনো পেমেন্ট এন্ট্রি পাওয়া যায়নি।");
      for (const row of s.entries) {
        out.push(
          `- ${row.id} — ${row.date} — ${row.paymentType || "Payment"} — ${formatMoney(row.amount, row.currency)}${row.partyName ? ` — ${row.partyName}` : ""}${row.status ? ` — ${row.status}` : ""}`
        );
        const bits: string[] = [];
        if (row.mode) bits.push(`মোড: ${row.mode}`);
        if (row.referenceNo) bits.push(`রেফ: ${row.referenceNo}`);
        if (row.company) bits.push(row.company);
        if (bits.length) out.push(`  ${bits.join(" · ")}`);
      }
      return out;
    });

    section("জার্নাল এন্ট্রি", journals, (rows) => {
      const out = [`জার্নাল এন্ট্রি (${rows.length})`];
      if (!rows.length) out.push("- আপনি এখনো কোনো জার্নাল এন্ট্রি তৈরি করেননি।");
      for (const row of rows) {
        out.push(
          `- ${row.id} — ${row.date} — ${formatMoney(row.amount, "BDT")} — ${row.docstatus === 1 ? "Submitted" : "Draft"}${row.title ? ` — ${row.title}` : ""}`
        );
      }
      return out;
    });

    section("জার্নাল এন্ট্রি (ডেস্ক)", deskJournals, (rows) => {
      const out = [`জার্নাল এন্ট্রি (ডেস্ক) — ${rows.length}`];
      if (!rows.length) out.push("- ডেস্কে কোনো জার্নাল এন্ট্রি পাওয়া যায়নি।");
      for (const row of rows) {
        const head = `- ${row.id} — ${row.date} — ${row.voucherType || "Journal Entry"} — ${formatMoney(row.totalDebit, row.currency)}${row.title ? ` — ${row.title}` : ""} — ${row.status}`;
        const bits: string[] = [];
        if (row.chequeNo) bits.push(`চেক: ${row.chequeNo}`);
        if (row.billNo) bits.push(`বিল: ${row.billNo}`);
        if (row.company) bits.push(row.company);
        out.push(bits.length ? `${head} (${bits.join(" · ")})` : head);
      }
      return out;
    });

    section("প্রস্তাবনা (ডেস্ক)", deskProposals, (rows) => {
      const out = [`প্রস্তাবনা (ডেস্ক) — ${rows.length}`];
      if (!rows.length) out.push("- ডেস্কে কোনো প্রস্তাবনা (sales order) পাওয়া যায়নি।");
      for (const row of rows) {
        out.push(`- ${row.id} — ${row.customerName || row.customer} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}`);
      }
      return out;
    });

    section("টিকেট (ডেস্ক)", deskTickets, (s) => {
      const out = [`টিকেট (ডেস্ক) — মোট ${s.count}টি`];
      if (!s.entries.length) out.push("- ডেস্কে কোনো টিকেট পাওয়া যায়নি।");
      for (const row of s.entries) {
        out.push(`- ${row.id} — ${row.subject} — ${row.status} · ${row.priority}` + (row.raisedBy ? ` · ${row.raisedBy}` : "") + (row.agent ? ` · agent: ${row.agent}` : ""));
      }
      return out;
    });

    section("আমার টিকেট", assignedTickets, (s) => {
      const out = [`আমার টিকেট (অ্যাসাইনড) — মোট ${s.count}টি`];
      if (!s.entries.length) out.push("- আপনার কোনো অ্যাসাইনড টিকেট নেই।");
      for (const row of s.entries) {
        out.push(
          `- ${row.id} — ${row.subject} — ${row.statusLabel || row.status}` +
            (row.priority ? ` · ${row.priority}` : "") +
            (row.lastMessageAt ? ` — ${row.lastMessageAt}` : "")
        );
      }
      return out;
    });

    section("লিড (CRM)", crmLeads, (rows) => {
      const out = [`লিড (CRM) — ${rows.length}`];
      if (!rows.length) out.push("- CRM-এ কোনো লিড পাওয়া যায়নি।");
      for (const row of rows) {
        out.push(
          `- ${row.id} — ${row.name} — ${row.status}` +
            (row.organization ? ` · ${row.organization}` : "") +
            (row.source ? ` · সোর্স: ${row.source}` : "") +
            (row.owner ? ` · ${row.owner}` : "")
        );
      }
      return out;
    });

    section("টাস্ক (CRM)", crmTasks, (rows) => {
      const out = [`টাস্ক (CRM) — ${rows.length}`];
      if (!rows.length) out.push("- CRM-এ কোনো টাস্ক পাওয়া যায়নি।");
      for (const row of rows) {
        out.push(
          `- ${row.id} — ${row.title} — ${row.status}` +
            (row.priority ? ` · প্রায়োরিটি: ${row.priority}` : "") +
            (row.assignedTo ? ` · ${row.assignedTo}` : "") +
            (row.dueDate ? ` · ডিউ: ${row.dueDate}` : "")
        );
      }
      return out;
    });

    section("নোট (CRM)", crmNotes, (rows) => {
      const out = [`নোট (CRM) — ${rows.length}`];
      if (!rows.length) out.push("- CRM-এ কোনো নোট পাওয়া যায়নি।");
      for (const row of rows) {
        out.push(
          `- ${row.id} — ${row.title}` +
            (row.reference ? ` · ${row.reference}` : "") +
            (row.pinned ? " · 📌 pinned" : "")
        );
      }
      return out;
    });

    section("প্রস্তাবনা", proposals, (rows) => {
      const out = [`প্রস্তাবনা (${rows.length})`];
      if (!rows.length) out.push("- আপনি এখনো কোনো প্রস্তাবনা তৈরি করেননি।");
      for (const row of rows) {
        out.push(`- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}`);
      }
      return out;
    });

    return finish();
  }

  lines.push("Here is a short summary from your records:");
  if (overview.ok) {
    lines.push("", `Overview — ${overview.data.name}`);
    for (const stat of overview.data.stats.slice(0, 6)) lines.push(`- ${stat.label}: ${stat.value}`);
    if (overview.data.roles.length) lines.push(`- Roles: ${overview.data.roles.join(", ")}`);
    if (overview.data.lastActivity) lines.push(`- Last successful sign-in: ${overview.data.lastActivity}`);
  } else {
    lines.push("", `Overview: could not load right now (${clipReason(overview.message)}).`);
  }

  section("Contact", contact, (c) => {
    const out = [`Contact — ${c.name}`];
    out.push(`- Mobile: ${c.mobile || "not set on the record"}`);
    if (c.phone && c.phone !== c.mobile) out.push(`- Profile phone: ${c.phone}`);
    if (c.designation) out.push(`- Designation: ${c.designation}`);
    if (c.department) out.push(`- Department: ${c.department}`);
    out.push(`- Email: ${c.email}`);
    return out;
  });

  section("Leads", leads, (rows) => {
    const out = [`Leads (${rows.length})`];
    if (!rows.length) out.push("- No leads yet.");
    for (const row of rows) {
      out.push(`- ${row.id} — ${row.name || row.organization || "Lead"} — status: ${row.status}`);
      const bits: string[] = [];
      if (row.organization) bits.push(`Organization: ${row.organization}`);
      if (row.mobile) bits.push(`Mobile: ${row.mobile}`);
      if (row.email) bits.push(`Email: ${row.email}`);
      if (row.source) bits.push(`Source: ${row.source}`);
      if (row.owner) bits.push(`Owner: ${row.owner}`);
      if (bits.length) out.push(`  ${bits.join(" · ")}`);
    }
    return out;
  });

  section("My leads", myLeads, (rows) => {
    const out = [`My leads (${rows.length})`];
    if (!rows.length) out.push("- No leads are owned by you.");
    for (const row of rows) {
      out.push(`- ${row.id} — ${row.name || row.organization || "Lead"} — ${row.status}`);
      const bits: string[] = [];
      if (row.organization) bits.push(`Organization: ${row.organization}`);
      if (row.mobile) bits.push(`Mobile: ${row.mobile}`);
      if (row.email) bits.push(`Email: ${row.email}`);
      if (row.source) bits.push(`Source: ${row.source}`);
      if (bits.length) out.push(`  ${bits.join(" · ")}`);
    }
    return out;
  });

  section("Lead tasks", taskBoard, (data) => {
    const s = data.summary;
    const out = [
      `Lead tasks — total ${s.all}, today ${s.today}, this week ${s.week}, completed this week ${s.completedWeek}, overdue ${s.overdue}`,
    ];
    const done = data.tasks.filter((t) => COMPLETED_TASK_STATUSES.includes(t.status));
    const active = data.tasks.filter((t) => !COMPLETED_TASK_STATUSES.includes(t.status));
    if (!data.tasks.length) out.push("- No tasks yet.");
    if (done.length) {
      out.push(`- Completed (${done.length}):`);
      for (const t of done) out.push(`  • ${t.id} — ${t.title}${t.dueDate ? ` — due ${t.dueDate}` : ""}`);
    }
    if (active.length) {
      out.push(`- Open (${active.length}):`);
      for (const t of active) out.push(`  • ${t.id} — ${t.title} — ${t.status}${t.dueDate ? ` — due ${t.dueDate}` : ""}`);
    }
    return out;
  });

  section("Customers (desk)", customerBook, (rows) => {
    const out = [`Customers (desk) — ${rows.length}`];
    if (!rows.length) out.push("- No customers found.");
    for (const row of rows) {
      const meta = [row.group, row.territory].filter(Boolean).join(", ");
      const tail = [meta, row.mobile].filter(Boolean).join(" · ");
      out.push(`- ${row.name} [${row.id}]${tail ? ` — ${tail}` : ""}`);
    }
    return out;
  });

  section("Suppliers (desk)", suppliers, (rows) => {
    const out = [`Suppliers (desk) — ${rows.length}`];
    if (!rows.length) out.push("- No suppliers found.");
    for (const row of rows) {
      const meta = [row.group, row.type, row.country].filter(Boolean).join(", ");
      const tail = [meta, row.mobile].filter(Boolean).join(" · ");
      out.push(`- ${row.name} [${row.id}]${tail ? ` — ${tail}` : ""}`);
    }
    return out;
  });

  section("Customers", customers, (rows) => {
    const out = [`Customers (${rows.length})`];
    if (!rows.length) out.push("- You have not created any customers yet.");
    for (const row of rows) out.push(`- ${row.id} — ${row.name}${row.mobile ? ` — ${row.mobile}` : ""}`);
    return out;
  });

  section(
    "Check-in/out",
    attendance,
    (row) => {
      const out = [`Check-in/out — ${row.employeeName || "Employee"}`];
      out.push(`- Current state: ${row.checkedIn ? "checked in" : "not checked in"}${row.state ? ` (${row.state})` : ""}`);
      if (row.lastIn) out.push(`- Last IN: ${row.lastIn}`);
      if (row.lastOut) out.push(`- Last OUT: ${row.lastOut}`);
      return out;
    },
    "no Employee is linked to this account."
  );

  section(
    "Expense claims",
    claims,
    (rows) => {
      const out = [`Expense claims (${rows.length})`];
      if (!rows.length) out.push("- No expense claims yet.");
      for (const row of rows) {
        out.push(`- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}`);
      }
      return out;
    },
    "no Employee is linked to this account."
  );

  section("Expense claims (desk)", deskClaims, (rows) => {
    const out = [`Expense claims (desk) — ${rows.length}`];
    if (!rows.length) out.push("- No expense claims found on the desk.");
    for (const row of rows) {
      const status = row.approvalStatus || row.status;
      out.push(
        `- ${row.id} — ${row.date} — claimed: ${formatMoney(row.claimed, row.currency)} — sanctioned: ${formatMoney(row.sanctioned, row.currency)}${status ? ` — ${status}` : ""}`
      );
      const bits: string[] = [];
      if (row.employeeName) bits.push(`Employee: ${row.employeeName}`);
      if (row.reimbursed) bits.push(`Reimbursed: ${formatMoney(row.reimbursed, row.currency)}`);
      if (row.paid) bits.push("fully paid");
      if (bits.length) out.push(`  ${bits.join(" · ")}`);
    }
    return out;
  });

  section("Payment entries", payments, (rows) => {
    if (!rows.length) return ["Payment entries (0)", "- You have not created any payment entries yet."];
    const submitted = rows.filter((row) => row.docstatus === 1);
    const total = submitted.reduce((sum, row) => sum + row.amount, 0);
    const out = [`Payment entries (${rows.length}) — submitted total ${formatMoney(total, submitted[0]?.currency || "BDT")}`];
    for (const row of rows) {
      out.push(
        `- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}${row.docstatus === 0 ? " (draft)" : ""}`
      );
    }
    return out;
  });

  section("Payment entries (desk)", deskPayments, (s) => {
    const out = [`Payment entries (desk) — total ${s.count}, total amount ${formatMoney(s.totalAmount, s.currency)}`];
    if (!s.entries.length) out.push("- No payment entries found on the desk.");
    for (const row of s.entries) {
      out.push(
        `- ${row.id} — ${row.date} — ${row.paymentType || "Payment"} — ${formatMoney(row.amount, row.currency)}${row.partyName ? ` — ${row.partyName}` : ""}${row.status ? ` — ${row.status}` : ""}`
      );
      const bits: string[] = [];
      if (row.mode) bits.push(`mode: ${row.mode}`);
      if (row.referenceNo) bits.push(`ref: ${row.referenceNo}`);
      if (row.company) bits.push(row.company);
      if (bits.length) out.push(`  ${bits.join(" · ")}`);
    }
    return out;
  });

  section("Journal entries", journals, (rows) => {
    const out = [`Journal entries (${rows.length})`];
    if (!rows.length) out.push("- You have not created any journal entries yet.");
    for (const row of rows) {
      out.push(
        `- ${row.id} — ${row.date} — ${formatMoney(row.amount, "BDT")} — ${row.docstatus === 1 ? "Submitted" : "Draft"}${row.title ? ` — ${row.title}` : ""}`
      );
    }
    return out;
  });

  section("Journal entries (desk)", deskJournals, (rows) => {
    const out = [`Journal entries (desk) — ${rows.length}`];
    if (!rows.length) out.push("- No journal entries found on the desk.");
    for (const row of rows) {
      const head = `- ${row.id} — ${row.date} — ${row.voucherType || "Journal Entry"} — ${formatMoney(row.totalDebit, row.currency)}${row.title ? ` — ${row.title}` : ""} — ${row.status}`;
      const bits: string[] = [];
      if (row.chequeNo) bits.push(`cheque: ${row.chequeNo}`);
      if (row.billNo) bits.push(`bill: ${row.billNo}`);
      if (row.company) bits.push(row.company);
      out.push(bits.length ? `${head} (${bits.join(" · ")})` : head);
    }
    return out;
  });

  section("Proposals (desk)", deskProposals, (rows) => {
    const out = [`Proposals (desk) — ${rows.length}`];
    if (!rows.length) out.push("- No proposals (sales orders) found on the desk.");
    for (const row of rows) {
      out.push(`- ${row.id} — ${row.customerName || row.customer} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}`);
    }
    return out;
  });

  section("Tickets (desk)", deskTickets, (s) => {
    const out = [`Tickets (desk) — total ${s.count}`];
    if (!s.entries.length) out.push("- No tickets found on the helpdesk.");
    for (const row of s.entries) {
      out.push(`- ${row.id} — ${row.subject} — ${row.status} · ${row.priority}` + (row.raisedBy ? ` · ${row.raisedBy}` : "") + (row.agent ? ` · agent: ${row.agent}` : ""));
    }
    return out;
  });

  section("My assigned tickets", assignedTickets, (s) => {
    const out = [`My assigned tickets — total ${s.count}`];
    if (!s.entries.length) out.push("- You have no tickets assigned to you.");
    for (const row of s.entries) {
      out.push(
        `- ${row.id} — ${row.subject} — ${row.statusLabel || row.status}` +
          (row.priority ? ` · ${row.priority}` : "") +
          (row.lastMessageAt ? ` — ${row.lastMessageAt}` : "")
      );
    }
    return out;
  });

  section("CRM Leads", crmLeads, (rows) => {
    const out = [`CRM Leads — ${rows.length}`];
    if (!rows.length) out.push("- No CRM leads found.");
    for (const row of rows) {
      out.push(
        `- ${row.id} — ${row.name} — ${row.status}` +
          (row.organization ? ` · ${row.organization}` : "") +
          (row.source ? ` · source: ${row.source}` : "") +
          (row.owner ? ` · ${row.owner}` : "")
      );
    }
    return out;
  });

  section("CRM Tasks", crmTasks, (rows) => {
    const out = [`CRM Tasks — ${rows.length}`];
    if (!rows.length) out.push("- No CRM tasks found.");
    for (const row of rows) {
      out.push(
        `- ${row.id} — ${row.title} — ${row.status}` +
          (row.priority ? ` · priority: ${row.priority}` : "") +
          (row.assignedTo ? ` · ${row.assignedTo}` : "") +
          (row.dueDate ? ` · due: ${row.dueDate}` : "")
      );
    }
    return out;
  });

  section("CRM Notes", crmNotes, (rows) => {
    const out = [`CRM Notes — ${rows.length}`];
    if (!rows.length) out.push("- No CRM notes found.");
    for (const row of rows) {
      out.push(
        `- ${row.id} — ${row.title}` +
          (row.reference ? ` · ${row.reference}` : "") +
          (row.pinned ? " · 📌 pinned" : "")
      );
    }
    return out;
  });

  section("Proposals", proposals, (rows) => {
    const out = [`Proposals (${rows.length})`];
    if (!rows.length) out.push("- You have not created any proposals yet.");
    for (const row of rows) {
      out.push(`- ${row.id} — ${row.date} — ${formatMoney(row.amount, row.currency)} — ${row.status}`);
    }
    return out;
  });

  return finish();
}
