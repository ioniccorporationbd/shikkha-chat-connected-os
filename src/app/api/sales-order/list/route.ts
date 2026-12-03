import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";

import type {
  SalesOrderListResult,
  SalesOrderListRow,
  SalesOrderSummary,
} from "@/lib/sales-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for the signed-in staff user's Sales Orders
 * (`frappe.client.get_list` on Sales Order), feeding the right-side history
 * table on `/userDashboard/sales-order` — the same shape as the Journal Entry
 * list proxy so both panels stay visually identical.
 */

type Row = Record<string, unknown>;

const LIST_FIELDS = [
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

async function coreList(
  sid: string,
  fields: string[],
  orderBy: string,
  filters: unknown[] = [],
  doctype = "Sales Order"
) {
  const params = new URLSearchParams();
  params.set("doctype", doctype);
  params.set("fields", JSON.stringify(fields));
  if (filters.length) params.set("filters", JSON.stringify(filters));
  if (orderBy) params.set("order_by", orderBy);
  params.set("limit_page_length", "0");
  return callFrappe<Row[]>(`frappe.client.get_list?${params.toString()}`, { sid });
}

function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function num(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(str(value) || "0");
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Sales Order always carries its workflow `status`; fall back to docstatus labels. */
function displayStatus(row: Row): string {
  const status = str(row.status).trim();
  if (status) return status;
  const docstatus = num(row.docstatus);
  if (docstatus === 2) return "Cancelled";
  if (docstatus === 1) return "Submitted";
  return "Draft";
}

export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  // Confirm the session maps to a real user before touching the doctype.
  const userRes = await callFrappe<unknown>("frappe.auth.get_logged_user", { sid });
  if (!userRes.ok) {
    const response = fromFrappeFailure(userRes);
    return userRes.status === 401 ? clearSessionCookie(response) : response;
  }
  const user = typeof userRes.data === "string" ? userRes.data : "";
  if (!user || user === "Guest") {
    const response = jsonFail("Please sign in to continue.", "not_authenticated", 401);
    return clearSessionCookie(response);
  }

  const rowsRes = await coreList(sid, LIST_FIELDS, "transaction_date desc, creation desc", [
    ["owner", "=", user],
  ]);
  if (!rowsRes.ok) {
    const response = fromFrappeFailure(rowsRes);
    return rowsRes.status === 401 ? clearSessionCookie(response) : response;
  }

  const records = Array.isArray(rowsRes.data) ? (rowsRes.data as Row[]) : [];
  const orders: SalesOrderListRow[] = records
    .map((row) => ({
      name: str(row.name),
      customer: str(row.customer),
      customer_name: str(row.customer_name),
      transaction_date: str(row.transaction_date),
      delivery_date: str(row.delivery_date),
      amount: num(row.grand_total),
      currency: str(row.currency) || "BDT",
      status: displayStatus(row),
      docstatus: num(row.docstatus),
      company: str(row.company),
      creation: str(row.creation),
    }))
    .filter((row) => Boolean(row.name));

  // স্ট্যাটাস says "delivered and paid" once a SUBMITTED Payment Entry whose
  // references row points at the order (reference_doctype "Sales Order") has
  // covered it in full — mirror of the client panel's overlay.
  //
  // The authoritative source is the site's own whitelisted aggregator: a staff
  // user need not hold read permission on the `Payment Entry Reference` child
  // table, so asking frappe.client.get_list for it can 403 and silently leave
  // every order looking unpaid. The whitelist computes the same amounts with
  // ignore_permissions and echoes only per-order totals. The child-table list
  // stays as a fallback for sites that do not run the updated backend yet.
  if (orders.length) {
    const names = orders.map((row) => row.name);
    const paid = new Map<string, number>();

    const mapRes = await callFrappe<{ paid?: Record<string, number> }>(
      "shikkha_os.api.v1.sales_order.paid_status_map",
      { sid, httpMethod: "POST", body: { names } }
    );
    if (mapRes.ok && mapRes.data && typeof mapRes.data.paid === "object" && mapRes.data.paid) {
      for (const [name, amount] of Object.entries(mapRes.data.paid)) {
        paid.set(str(name), num(amount));
      }
    } else {
      const refRes = await coreList(
        sid,
        ["reference_name", "allocated_amount", "parent", "docstatus"],
        "",
        [
          ["parenttype", "=", "Payment Entry"],
          ["reference_doctype", "=", "Sales Order"],
          ["reference_name", "in", names],
          ["docstatus", "=", 1],
        ],
        "Payment Entry Reference"
      );
      if (refRes.ok && Array.isArray(refRes.data)) {
        for (const ref of refRes.data as Row[]) {
          const name = str(ref.reference_name);
          if (!name) continue;
          paid.set(name, (paid.get(name) || 0) + num(ref.allocated_amount));
        }
      }
    }

    for (const row of orders) {
      const settled = paid.get(row.name) || 0;
      if (row.docstatus === 1 && row.amount > 0 && settled + 0.005 >= row.amount) {
        row.status = "delivered and paid";
      }
    }
  }

  const now = new Date();
  const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  let totalAmount = 0;
  let monthCount = 0;
  let monthAmount = 0;
  let submittedCount = 0;
  let submittedAmount = 0;
  for (const row of orders) {
    totalAmount += row.amount;
    if (row.transaction_date.startsWith(monthPrefix)) {
      monthCount += 1;
      monthAmount += row.amount;
    }
    if (row.docstatus === 1) {
      submittedCount += 1;
      submittedAmount += row.amount;
    }
  }

  const summary: SalesOrderSummary = {
    total: orders.length,
    total_amount: totalAmount,
    this_month_count: monthCount,
    this_month_amount: monthAmount,
    submitted_count: submittedCount,
    submitted_amount: submittedAmount,
    latest_date: orders[0]?.transaction_date || "",
    currency: "BDT",
  };

  const result: SalesOrderListResult = {
    doctype: "Sales Order",
    orders,
    summary,
  };
  return jsonOk(result);
}
