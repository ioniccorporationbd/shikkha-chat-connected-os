import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import { healMissingInvoices } from "@/lib/purchase-order/invoice";

import type {
  PurchaseOrderListResult,
  PurchaseOrderListRow,
  PurchaseOrderSummary,
} from "@/lib/purchase-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

const LIST_FIELDS = [
  "name",
  "supplier",
  "supplier_name",
  "transaction_date",
  "schedule_date",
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
  doctype = "Purchase Order"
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

/** The order's status always comes from the backend document (`Purchase Order.status`). */
function displayStatus(row: Row): string {
  return str(row.status).trim();
}

/**
 * Same-origin proxy for the desk's Purchase Order list
 * (`/desk/buying/purchase-order` — `frappe.client.get_list` on Purchase Order,
 * scoped only by the login's ERP read permission, not by owner), feeding the
 * right-side history table on `/userDashboard/purchase-order`. The row also
 * carries the Purchase Invoice raised against the order (from `Purchase Invoice
 * Item` `purchase_order`) so the panel can show both documents, the same way the
 * desk does.
 */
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

  const rowsRes = await coreList(sid, LIST_FIELDS, "transaction_date desc, creation desc");
  if (!rowsRes.ok) {
    const response = fromFrappeFailure(rowsRes);
    return rowsRes.status === 401 ? clearSessionCookie(response) : response;
  }

  const records = Array.isArray(rowsRes.data) ? (rowsRes.data as Row[]) : [];
  const orders: PurchaseOrderListRow[] = records
    .map((row) => ({
      name: str(row.name),
      supplier: str(row.supplier),
      supplier_name: str(row.supplier_name),
      transaction_date: str(row.transaction_date),
      schedule_date: str(row.schedule_date),
      amount: num(row.grand_total),
      currency: str(row.currency) || "BDT",
      status: displayStatus(row),
      docstatus: num(row.docstatus),
      company: str(row.company),
      creation: str(row.creation),
      purchase_invoice: "",
    }))
    .filter((row) => Boolean(row.name));

  // Link each order to the Purchase Invoice raised against it (cancelled ones
  // ignored, a submitted invoice winning over a draft). The link lives on the
  // `Purchase Invoice Item` child table (`purchase_order`), so a login without
  // read permission on child tables just gets no badge here instead of an error.
  if (orders.length) {
    const names = orders.map((row) => row.name);
    const invoiceRes = await coreList(
      sid,
      ["parent", "purchase_order", "docstatus"],
      "",
      [
        ["purchase_order", "in", names],
        ["docstatus", "!=", 2],
      ],
      "Purchase Invoice Item"
    );
    if (invoiceRes.ok && Array.isArray(invoiceRes.data)) {
      const byOrder = new Map<string, { name: string; docstatus: number }>();
      for (const row of invoiceRes.data as Row[]) {
        const order = str(row.purchase_order);
        const invoice = str(row.parent);
        if (!order || !invoice) continue;
        const docstatus = num(row.docstatus);
        const current = byOrder.get(order);
        if (!current || (current.docstatus !== 1 && docstatus === 1)) {
          byOrder.set(order, { name: invoice, docstatus });
        }
      }
      for (const row of orders) {
        row.purchase_invoice = byOrder.get(row.name)?.name || "";
      }
    }
  }

  // Self-heal: every submitted order whose backend status is "To Receive and
  // Bill" must have its linked draft Purchase Invoice. Orders missing it are
  // healed on the spot through the shikkha_os endpoint (idempotent, bounded,
  // throttled) — so simply opening this panel is enough.
  await healMissingInvoices(sid, orders);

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

  const summary: PurchaseOrderSummary = {
    total: orders.length,
    total_amount: totalAmount,
    this_month_count: monthCount,
    this_month_amount: monthAmount,
    submitted_count: submittedCount,
    submitted_amount: submittedAmount,
    latest_date: orders[0]?.transaction_date || "",
    currency: "BDT",
  };

  const result: PurchaseOrderListResult = {
    doctype: "Purchase Order",
    orders,
    summary,
  };
  return jsonOk(result);
}
