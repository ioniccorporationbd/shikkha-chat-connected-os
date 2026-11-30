import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { InvoiceOption, InvoiceOptionsPayload } from "@/lib/staff-payment/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for the "Reference invoice" picker on the Payment Entry
 * form. Given a party type + party, returns the outstanding Sales (Customer) /
 * Purchase (Supplier) invoices that a Receive/Pay can be allocated to, with the
 * amount still available (outstanding minus whatever Draft Payment Entries
 * already claim against the same invoice).
 *
 * Primary source is the elevated `staff_payment.invoice_options` method — it can
 * read invoices the caller's own permission would hide AND it can net off draft
 * allocations. If that method is not deployed yet we fall back to the ERP's CORE
 * API (`frappe.client.get_list`) so the picker still works with the caller's own
 * Read permission (no draft netting in that path).
 */

type Row = Record<string, unknown>;

const INVOICE_DOCTYPE: Record<string, string> = {
  Customer: "Sales Invoice",
  Supplier: "Purchase Invoice",
};
const PARTY_FIELD: Record<string, string> = {
  "Sales Invoice": "customer",
  "Purchase Invoice": "supplier",
};

export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const params = new URL(request.url).searchParams;
  const partyType = (params.get("party_type") || "").trim();
  const party = (params.get("party") || "").trim();
  const language = params.get("language") || "bn";

  if (!partyType) return jsonFail("A party type is required.", "invalid_request", 400);

  const doctype = INVOICE_DOCTYPE[partyType] || "";
  if (!doctype) {
    // Employee / Shareholder etc. carry no invoice ledger the form can settle.
    const empty: InvoiceOptionsPayload = { reference_doctype: "", party_type: partyType, invoices: [] };
    return jsonOk(empty);
  }
  if (!party) return jsonFail("A party is required.", "invalid_request", 400);

  const query = new URLSearchParams({ party_type: partyType, party, language });
  const primary = await callFrappe<InvoiceOptionsPayload>(
    `shikkha_os.api.v1.staff_payment.invoice_options?${query.toString()}`,
    { sid }
  );
  if (primary.ok) return jsonOk(primary.data);
  if (primary.status === 401) return clearSessionCookie(fromFrappeFailure(primary));
  // Anything else (method not deployed yet, validation, upstream) → core fallback.

  const partyField = PARTY_FIELD[doctype] || "customer";
  const listQuery = new URLSearchParams();
  listQuery.set("doctype", doctype);
  listQuery.set(
    "fields",
    JSON.stringify(["name", "grand_total", "outstanding_amount", "posting_date", "due_date", "currency"])
  );
  listQuery.set(
    "filters",
    JSON.stringify([
      [partyField, "=", party],
      ["docstatus", "=", 1],
      ["outstanding_amount", ">", 0],
    ])
  );
  listQuery.set("order_by", "posting_date asc, name asc");
  listQuery.set("limit_page_length", "500");

  const result = await callFrappe<Row[]>(`frappe.client.get_list?${listQuery.toString()}`, { sid });
  if (!result.ok) {
    const response = fromFrappeFailure(result);
    return result.status === 401 ? clearSessionCookie(response) : response;
  }

  const rows = Array.isArray(result.data) ? result.data : [];
  const invoices: InvoiceOption[] = rows
    .map((row) => {
      const outstanding = Number(row.outstanding_amount) || 0;
      return {
        name: String(row.name ?? ""),
        reference_doctype: doctype,
        grand_total: Number(row.grand_total) || 0,
        outstanding_amount: outstanding,
        // No draft netting in the fallback path: the raw outstanding is the best
        // we can show; the backend re-validates the true available on submit.
        available_amount: outstanding,
        posting_date: String(row.posting_date ?? ""),
        due_date: String(row.due_date ?? ""),
        currency: String(row.currency ?? ""),
      };
    })
    .filter((invoice) => invoice.name && invoice.available_amount > 0);

  const payload: InvoiceOptionsPayload = { reference_doctype: doctype, party_type: partyType, invoices };
  return jsonOk(payload);
}
