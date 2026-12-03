import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";

import type { SalesOrderDetail, SalesOrderDetailLine } from "@/lib/sales-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for one Sales Order with its item lines
 * (`frappe.client.get`), used by the right-side history table's
 * "বিস্তারিত দেখুন" popup on `/userDashboard/sales-order`.
 */

type Row = Record<string, unknown>;
type LineRow = Record<string, unknown>;

function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function num(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(str(value) || "0");
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const name = (url.searchParams.get("name") || "").trim();
  if (!name) return jsonFail("Missing order name.", "validation_error", 417);

  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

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

  const params = new URLSearchParams({ doctype: "Sales Order", name });
  const docRes = await callFrappe<Row>(`frappe.client.get?${params.toString()}`, { sid });
  if (!docRes.ok) {
    const response = fromFrappeFailure(docRes);
    return docRes.status === 401 ? clearSessionCookie(response) : response;
  }

  const doc = docRes.data ?? {};
  const items: SalesOrderDetailLine[] = (Array.isArray(doc.items) ? (doc.items as LineRow[]) : [])
    .map((line) => ({
      item_code: str(line.item_code),
      item_name: str(line.item_name),
      qty: num(line.qty),
      rate: num(line.rate),
      amount: num(line.amount),
      uom: str(line.uom),
      warehouse: str(line.warehouse),
    }))
    .filter((line) => Boolean(line.item_code));

  const detail: SalesOrderDetail = {
    name: str(doc.name) || name,
    customer: str(doc.customer),
    customer_name: str(doc.customer_name),
    transaction_date: str(doc.transaction_date),
    delivery_date: str(doc.delivery_date),
    status: str(doc.status),
    docstatus: num(doc.docstatus),
    grand_total: num(doc.grand_total),
    total_qty: num(doc.total_qty),
    currency: str(doc.currency) || "BDT",
    company: str(doc.company),
    price_list: str(doc.selling_price_list),
    items,
  };

  return jsonOk(detail);
}
