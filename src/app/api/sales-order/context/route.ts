import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { SalesOrderFormContext, SelectOption } from "@/lib/sales-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

async function getList(
  doctype: string,
  fields: string[],
  filters: unknown[],
  sid: string,
  orderBy = "name asc",
  limit = "0"
) {
  const query = new URLSearchParams();
  query.set("doctype", doctype);
  query.set("fields", JSON.stringify(fields));
  if (filters.length) query.set("filters", JSON.stringify(filters));
  query.set("order_by", orderBy);
  query.set("limit_page_length", limit);
  return callFrappe<Row[]>(`frappe.client.get_list?${query.toString()}`, { sid });
}

/**
 * Same-origin proxy that feeds the staff Sales Order form.
 *
 * Reads everything straight from the ERP's CORE API with the caller's own
 * permissions, so it works without deploying any custom backend method:
 *  - Companies    -> the Company list + default currency
 *  - Price List   -> selling price lists the desk offers (`selling=1, enabled=1`)
 *  - Warehouse    -> the company's non-group warehouses (Source warehouse on each
 *                    sales order line, exactly as `/desk/stock/warehouse` lists them)
 *  - Defaults     -> Selling Settings.selling_price_list, first warehouse fallback
 */
export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const params = new URL(request.url).searchParams;
  const requestedCompany = (params.get("company") || "").trim();

  const companyRes = await getList("Company", ["name", "default_currency"], [], sid, "name asc");
  if (!companyRes.ok) {
    const response = fromFrappeFailure(companyRes);
    return companyRes.status === 401 ? clearSessionCookie(response) : response;
  }

  const companyRows = Array.isArray(companyRes.data) ? companyRes.data : [];
  const companies: SelectOption[] = companyRows
    .map((row) => ({ value: String(row.name ?? ""), label: String(row.name ?? "") }))
    .filter((option) => option.value);

  const company = requestedCompany || companies[0]?.value || "";
  if (!company) return jsonFail("No company is configured for this account.", "no_company", 200);

  const matchRow = companyRows.find((row) => String(row.name ?? "") === company);
  const currency = String((matchRow?.default_currency as string) || "BDT");

  // Selling price lists, restricted to the company currency (a different-currency
  // list would make ERPNext demand a conversion rate we do not collect here).
  let priceRes = await getList(
    "Price List",
    ["name", "currency"],
    [
      ["selling", "=", 1],
      ["enabled", "=", 1],
      ["currency", "=", currency],
    ],
    sid
  );
  if (!priceRes.ok && priceRes.status !== 401) {
    priceRes = await getList(
      "Price List",
      ["name", "currency"],
      [
        ["selling", "=", 1],
        ["enabled", "=", 1],
      ],
      sid
    );
  }
  if (!priceRes.ok) {
    const response = fromFrappeFailure(priceRes);
    return priceRes.status === 401 ? clearSessionCookie(response) : response;
  }
  const priceLists: SelectOption[] = (Array.isArray(priceRes.data) ? priceRes.data : [])
    .map((row) => ({ value: String(row.name ?? ""), label: String(row.name ?? "") }))
    .filter((option) => option.value);

  const sellingRes = await callFrappe<unknown>(
    "frappe.client.get_single_value?doctype=Selling%20Settings&field=selling_price_list",
    { sid }
  );
  const sellingDefault = sellingRes.ok && typeof sellingRes.data === "string" ? sellingRes.data : "";
  const sellingPriceList =
    (sellingDefault && priceLists.some((option) => option.value === sellingDefault)
      ? sellingDefault
      : "") ||
    (priceLists.some((option) => option.value === "Standard Selling")
      ? "Standard Selling"
      : priceLists[0]?.value || "");

  const warehouseRes = await getList(
    "Warehouse",
    ["name"],
    [
      ["company", "=", company],
      ["is_group", "=", 0],
      ["disabled", "=", 0],
    ],
    sid
  );
  if (!warehouseRes.ok) {
    const response = fromFrappeFailure(warehouseRes);
    return warehouseRes.status === 401 ? clearSessionCookie(response) : response;
  }
  const warehouses: SelectOption[] = (Array.isArray(warehouseRes.data) ? warehouseRes.data : [])
    .map((row) => ({ value: String(row.name ?? ""), label: String(row.name ?? "") }))
    .filter((option) => option.value);

  const payload: SalesOrderFormContext = {
    company,
    companies,
    currency,
    price_lists: priceLists,
    selling_price_list: sellingPriceList,
    warehouses,
    default_warehouse: warehouses[0]?.value || "",
    transaction_date: "",
  };

  return jsonOk(payload);
}
