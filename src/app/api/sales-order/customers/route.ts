import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { CustomerOption } from "@/lib/sales-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

/**
 * Same-origin proxy for the Customer Link field on the Sales Order form.
 *
 * Reads rows straight from the ERP's CORE API (`frappe.client.get_list`) — the
 * same Customer doctype the desk `selling/customer` list shows — so it works
 * with the caller's own Read permission.
 */
export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const params = new URL(request.url).searchParams;
  const txt = (params.get("txt") || "").trim();

  const query = new URLSearchParams();
  query.set("doctype", "Customer");
  query.set("fields", JSON.stringify(["name", "customer_name", "customer_group"]));
  query.set("order_by", "modified desc");
  query.set("limit_page_length", "20");
  if (txt) {
    const like = `%${txt}%`;
    query.set(
      "or_filters",
      JSON.stringify([
        ["name", "like", like],
        ["customer_name", "like", like],
        ["mobile_no", "like", like],
      ])
    );
  }

  const result = await callFrappe<Row[]>(`frappe.client.get_list?${query.toString()}`, { sid });
  if (!result.ok) {
    const response = fromFrappeFailure(result);
    return result.status === 401 ? clearSessionCookie(response) : response;
  }

  const rows = Array.isArray(result.data) ? result.data : [];
  const options: CustomerOption[] = rows
    .map((row) => ({
      value: String(row.name ?? ""),
      label: String(row.customer_name || row.name || ""),
      customer_name: row.customer_name ? String(row.customer_name) : undefined,
    }))
    .filter((option) => option.value);

  return jsonOk({ options });
}
