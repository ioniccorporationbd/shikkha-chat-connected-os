import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { ItemDetail } from "@/lib/sales-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

/**
 * One item's master fields, its selling price for the chosen price list and its
 * default source warehouse — exactly the values the desk fetches when an Item
 * Code is picked on a Sales Order line.
 *
 * All via the CORE API (`frappe.client.get` + `frappe.client.get_list`), no
 * custom backend method needed. Every lookup is best-effort: a missing Item
 * Price or Item Default leaves `rate`/`warehouse` empty instead of failing.
 */
export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const params = new URL(request.url).searchParams;
  const itemCode = (params.get("item_code") || "").trim();
  const company = (params.get("company") || "").trim();
  const priceList = (params.get("price_list") || "").trim();
  const currency = (params.get("currency") || "").trim();

  if (!itemCode) return jsonFail("An item code is required.", "invalid_request", 400);

  const query = new URLSearchParams();
  query.set("doctype", "Item");
  query.set("name", itemCode);
  const itemDetailRes = await callFrappe<Row>(`frappe.client.get?${query.toString()}`, { sid });
  if (!itemDetailRes.ok) {
    const response = fromFrappeFailure(itemDetailRes);
    return itemDetailRes.status === 401 ? clearSessionCookie(response) : response;
  }

  const item = (itemDetailRes.data ?? {}) as Row;

  // Default source warehouse for this company, from the item's own defaults.
  let warehouse = "";
  const itemDefaults = Array.isArray(item.item_defaults) ? (item.item_defaults as Row[]) : [];
  const companyDefault = itemDefaults.find(
    (row) => String(row.company ?? "") === company && row.default_warehouse
  );
  if (companyDefault) warehouse = String(companyDefault.default_warehouse ?? "");
  if (!warehouse) {
    const anyDefault = itemDefaults.find((row) => row.default_warehouse);
    if (anyDefault) warehouse = String(anyDefault.default_warehouse ?? "");
  }

  // Selling price from Item Price: prefer the exact price list + currency, then
  // relax one filter at a time. A missing price is not an error (0).
  let rate = 0;
  const priceAttempts: unknown[][] = [];
  if (priceList && currency) {
    priceAttempts.push([
      ["item_code", "=", itemCode],
      ["selling", "=", 1],
      ["price_list", "=", priceList],
      ["currency", "=", currency],
    ]);
  }
  if (priceList) {
    priceAttempts.push([
      ["item_code", "=", itemCode],
      ["selling", "=", 1],
      ["price_list", "=", priceList],
    ]);
  }
  priceAttempts.push([
    ["item_code", "=", itemCode],
    ["selling", "=", 1],
  ]);

  for (const filters of priceAttempts) {
    const priceQuery = new URLSearchParams();
    priceQuery.set("doctype", "Item Price");
    priceQuery.set("fields", JSON.stringify(["price_list_rate"]));
    priceQuery.set("filters", JSON.stringify(filters));
    priceQuery.set("limit_page_length", "1");
    const priceRes = await callFrappe<Row[]>(`frappe.client.get_list?${priceQuery.toString()}`, {
      sid,
    });
    if (priceRes.ok && Array.isArray(priceRes.data) && priceRes.data.length) {
      rate = Number(priceRes.data[0].price_list_rate ?? 0) || 0;
      break;
    }
  }

  const payload: ItemDetail = {
    item_code: itemCode,
    item_name: String(item.item_name ?? ""),
    stock_uom: String(item.stock_uom ?? ""),
    is_stock_item: Number(item.is_stock_item ?? 0) === 1,
    rate,
    warehouse,
  };

  return jsonOk(payload);
}
