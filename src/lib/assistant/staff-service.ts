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
  fetchMyStaffCustomers,
  fetchMyStaffJournalEntries,
  fetchMyStaffLeads,
  fetchMyStaffPayments,
  fetchMyStaffProposals,
  fetchStaffOverview,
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
    "- Statuses and amounts come from the tools; quote them exactly (e.g. id, 12,500.00 BDT, dates as given).",
    "- You cannot create, submit, pay, cancel or change anything. If the employee wants an action,",
    "  point them to the relevant panel (Leads, Create Customer, Check In/Out, Expense Claim,",
    "  Payment Entry, Journal Entry, Proposal).",
    "",
    "Style:",
    "- Reply in the language of the employee's last message (Bangla in Bangla script, otherwise English).",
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
  const [overview, leads, customers, attendance, claims, payments, journals, proposals] = await Promise.all([
    fetchStaffOverview(sid),
    fetchMyStaffLeads(sid, 5),
    fetchMyStaffCustomers(sid, 5),
    fetchMyAttendance(sid),
    fetchMyStaffClaims(sid, 5),
    fetchMyStaffPayments(sid, 5),
    fetchMyStaffJournalEntries(sid, 5),
    fetchMyStaffProposals(sid, 5),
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

    section("লিড", leads, (rows) => {
      const out = [`লিড (${rows.length})`];
      if (!rows.length) out.push("- এখনো কোনো লিড নেই।");
      for (const row of rows) {
        out.push(
          `- ${row.id} — ${row.name || row.organization || "Lead"} — স্ট্যাটাস: ${row.status}${row.source ? ` — সোর্স: ${row.source}` : ""}`
        );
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

  section("Leads", leads, (rows) => {
    const out = [`Leads (${rows.length})`];
    if (!rows.length) out.push("- No leads yet.");
    for (const row of rows) {
      out.push(
        `- ${row.id} — ${row.name || row.organization || "Lead"} — status: ${row.status}${row.source ? ` — source: ${row.source}` : ""}`
      );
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
