import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { ItemOption } from "@/lib/purchase-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

/**
 * Same-origin proxy for the Item Code Link field on the Purchase Order form.
 *
 * Mirrors the desk `stock/item?disabled=0` list: only enabled items, searched
 * by code / name, so a disabled item can never be ordered by mistake.
 */
export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const params = new URL(request.url).searchParams;
  const txt = (params.get("txt") || "").trim();

  const query = new URLSearchParams();
  query.set("doctype", "Item");
  query.set("fields", JSON.stringify(["name", "item_name", "stock_uom", "is_stock_item"]));
  query.set("filters", JSON.stringify([["disabled", "=", 0]]));
  query.set("order_by", "modified desc");
  query.set("limit_page_length", "20");
  if (txt) {
    const like = `%${txt}%`;
    query.set(
      "or_filters",
      JSON.stringify([
        ["name", "like", like],
        ["item_name", "like", like],
      ])
    );
  }

  const result = await callFrappe<Row[]>(`frappe.client.get_list?${query.toString()}`, { sid });
  if (!result.ok) {
    const response = fromFrappeFailure(result);
    return result.status === 401 ? clearSessionCookie(response) : response;
  }

  const rows = Array.isArray(result.data) ? result.data : [];
  const options: ItemOption[] = rows
    .map((row) => ({
      value: String(row.name ?? ""),
      label: `${String(row.name ?? "")}${row.item_name ? ` · ${String(row.item_name)}` : ""}`,
      item_name: row.item_name ? String(row.item_name) : undefined,
      stock_uom: row.stock_uom ? String(row.stock_uom) : undefined,
      is_stock_item: Number(row.is_stock_item ?? 0) === 1,
    }))
    .filter((option) => option.value);

  return jsonOk({ options });
}
