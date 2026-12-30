import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { SupplierOption } from "@/lib/purchase-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

/**
 * Same-origin proxy for the Supplier Link field on the Purchase Order form.
 *
 * Reads rows straight from the ERP's CORE API (`frappe.client.get_list`) — the
 * same Supplier doctype the desk `stock/supplier` list shows — so it works with
 * the caller's own Read permission.
 */
export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const params = new URL(request.url).searchParams;
  const txt = (params.get("txt") || "").trim();

  const query = new URLSearchParams();
  query.set("doctype", "Supplier");
  query.set("fields", JSON.stringify(["name", "supplier_name", "supplier_group"]));
  query.set("order_by", "modified desc");
  query.set("limit_page_length", "20");
  if (txt) {
    const like = `%${txt}%`;
    query.set(
      "or_filters",
      JSON.stringify([
        ["name", "like", like],
        ["supplier_name", "like", like],
      ])
    );
  }

  const result = await callFrappe<Row[]>(`frappe.client.get_list?${query.toString()}`, { sid });
  if (!result.ok) {
    const response = fromFrappeFailure(result);
    return result.status === 401 ? clearSessionCookie(response) : response;
  }

  const rows = Array.isArray(result.data) ? result.data : [];
  const options: SupplierOption[] = rows
    .map((row) => ({
      value: String(row.name ?? ""),
      label:
        row.supplier_name && String(row.supplier_name) !== String(row.name ?? "")
          ? `${String(row.supplier_name)} · ${String(row.name ?? "")}`
          : String(row.name ?? ""),
      supplier_name: row.supplier_name ? String(row.supplier_name) : undefined,
    }))
    .filter((option) => option.value);

  return jsonOk({ options });
}
