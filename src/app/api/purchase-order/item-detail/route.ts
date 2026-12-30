import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { ItemDetail } from "@/lib/purchase-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

async function getList(
  doctype: string,
  fields: string[],
  filters: unknown[],
  sid: string,
  orderBy = "modified desc",
  limit = "1"
) {
  const query = new URLSearchParams();
  query.set("doctype", doctype);
  query.set("fields", JSON.stringify(fields));
  query.set("filters", JSON.stringify(filters));
  query.set("order_by", orderBy);
  query.set("limit_page_length", limit);
  return callFrappe<Row[]>(`frappe.client.get_list?${query.toString()}`, { sid });
}

/**
 * Item detail for the Purchase Order form: the item's UOM / stock flag plus the
 * BUYING rate from `Item Price` (buying price lists) and the company's default
 * warehouse from the item's defaults.
 *
 * The rate lookup falls back progressively (exact price list -> any buying list
 * in the company currency -> any buying list -> the item's last purchase rate)
 * so the form still pre-fills a sensible rate instead of dropping to zero.
 */
export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const params = new URL(request.url).searchParams;
  const itemCode = (params.get("item_code") || params.get("code") || "").trim();
  const priceList = (params.get("price_list") || "").trim();
  const currency = (params.get("currency") || "").trim();
  const company = (params.get("company") || "").trim();
  if (!itemCode) return jsonFail("Pick an item first.", "missing_item", 400);

  const itemRes = await getList(
    "Item",
    ["name", "item_name", "stock_uom", "is_stock_item", "last_purchase_rate"],
    [["name", "=", itemCode]],
    sid
  );
  if (!itemRes.ok) {
    const response = fromFrappeFailure(itemRes);
    return itemRes.status === 401 ? clearSessionCookie(response) : response;
  }
  const item = Array.isArray(itemRes.data) ? itemRes.data[0] : undefined;
  if (!item) return jsonFail("That item no longer exists in the ERP.", "item_not_found", 404);

  // Buying rate: exact price list first, then progressively wider fallbacks.
  const priceAttempts: unknown[][] = [];
  if (priceList && currency) {
    priceAttempts.push([
      ["item_code", "=", itemCode],
      ["buying", "=", 1],
      ["price_list", "=", priceList],
      ["currency", "=", currency],
    ]);
  }
  if (priceList) {
    priceAttempts.push([
      ["item_code", "=", itemCode],
      ["buying", "=", 1],
      ["price_list", "=", priceList],
    ]);
  }
  priceAttempts.push([
    ["item_code", "=", itemCode],
    ["buying", "=", 1],
  ]);

  let rate = 0;
  let rateSource = "";
  for (const filters of priceAttempts) {
    const priceRes = await getList(
      "Item Price",
      ["price_list_rate", "price_list"],
      filters,
      sid
    );
    if (!priceRes.ok && priceRes.status === 401) {
      return clearSessionCookie(fromFrappeFailure(priceRes));
    }
    if (!priceRes.ok) continue;
    const row = Array.isArray(priceRes.data) ? priceRes.data[0] : undefined;
    const candidate = Number(row?.price_list_rate ?? 0);
    if (candidate > 0) {
      rate = candidate;
      rateSource = String(row?.price_list ?? "");
      break;
    }
  }
  if (!rate) {
    const last = Number(item.last_purchase_rate ?? 0);
    if (last > 0) {
      rate = last;
      rateSource = "last_purchase_rate";
    }
  }

  // Default warehouse from the item's defaults for the chosen company.
  let warehouse = "";
  const attempts: unknown[][] = [];
  if (company) {
    attempts.push([
      ["parent", "=", itemCode],
      ["parenttype", "=", "Item"],
      ["company", "=", company],
    ]);
  }
  attempts.push([
    ["parent", "=", itemCode],
    ["parenttype", "=", "Item"],
  ]);
  for (const filters of attempts) {
    const whRes = await getList("Item Default", ["default_warehouse"], filters, sid);
    if (!whRes.ok && whRes.status === 401) {
      return clearSessionCookie(fromFrappeFailure(whRes));
    }
    if (!whRes.ok) continue;
    const row = Array.isArray(whRes.data) ? whRes.data[0] : undefined;
    const candidate = String(row?.default_warehouse ?? "").trim();
    if (candidate) {
      warehouse = candidate;
      break;
    }
  }

  const payload: ItemDetail = {
    item_code: String(item.name ?? itemCode),
    item_name: String(item.item_name ?? item.name ?? itemCode),
    stock_uom: String(item.stock_uom ?? ""),
    is_stock_item: Number(item.is_stock_item ?? 0) === 1,
    rate,
    warehouse,
  };

  return jsonOk({ ...payload, rate_source: rateSource });
}
