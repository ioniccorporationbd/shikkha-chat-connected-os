import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { PurchaseOrderFormContext, SelectOption } from "@/lib/purchase-order/types";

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
 * Same-origin proxy that feeds the staff Purchase Order form.
 *
 * Reads everything straight from the ERP's CORE API with the caller's own
 * permissions, so it works without deploying any custom backend method:
 *  - Companies    -> the Company list + default currency
 *  - Price List   -> buying price lists the desk offers (`buying=1, enabled=1`)
 *  - Warehouse    -> the company's warehouse TREE (`/desk/stock/warehouse/view/tree`)
 *                    as leaf options labelled with their parent path
 *  - Defaults     -> Buying Settings.buying_price_list, Stock Settings.default_warehouse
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

  // Buying price lists, restricted to the company currency (a different-currency
  // list would make ERPNext demand a conversion rate we do not collect here).
  let priceRes = await getList(
    "Price List",
    ["name", "currency"],
    [
      ["buying", "=", 1],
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
        ["buying", "=", 1],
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

  const buyingRes = await callFrappe<unknown>(
    "frappe.client.get_single_value?doctype=Buying%20Settings&field=buying_price_list",
    { sid }
  );
  const buyingDefault = buyingRes.ok && typeof buyingRes.data === "string" ? buyingRes.data : "";
  const buyingPriceList =
    (buyingDefault && priceLists.some((option) => option.value === buyingDefault)
      ? buyingDefault
      : "") ||
    (priceLists.some((option) => option.value === "Standard Buying")
      ? "Standard Buying"
      : priceLists[0]?.value || "");

  // The whole warehouse tree of the company (nested set order = lft), then only
  // the leaves are offered — exactly what the desk tree shows as selectable.
  const warehouseRes = await getList(
    "Warehouse",
    ["name", "parent_warehouse", "is_group", "lft", "disabled"],
    [["company", "=", company]],
    sid,
    "lft asc"
  );
  if (!warehouseRes.ok) {
    const response = fromFrappeFailure(warehouseRes);
    return warehouseRes.status === 401 ? clearSessionCookie(response) : response;
  }
  const warehouseRows = Array.isArray(warehouseRes.data) ? warehouseRes.data : [];
  const byName = new Map<string, Row>();
  for (const row of warehouseRows) {
    const name = String(row.name ?? "");
    if (name) byName.set(name, row);
  }
  const pathLabel = (name: string): string => {
    const parts: string[] = [];
    const seen = new Set<string>();
    let current: Row | undefined = byName.get(name);
    while (current) {
      const currentName = String(current.name ?? "");
      if (!currentName || seen.has(currentName)) break;
      seen.add(currentName);
      const parent = String(current.parent_warehouse ?? "");
      // The tree root ("All Warehouses - <abbr>") carries no parent: skip it.
      if (parent) parts.unshift(currentName);
      current = parent ? byName.get(parent) : undefined;
    }
    return parts.length ? parts.join(" › ") : name;
  };
  const warehouses: SelectOption[] = warehouseRows
    .filter((row) => Number(row.is_group ?? 0) === 0 && Number(row.disabled ?? 0) === 0)
    .map((row) => {
      const name = String(row.name ?? "");
      return { value: name, label: pathLabel(name) };
    })
    .filter((option) => option.value);

  const stockRes = await callFrappe<unknown>(
    "frappe.client.get_single_value?doctype=Stock%20Settings&field=default_warehouse",
    { sid }
  );
  const stockDefault = stockRes.ok && typeof stockRes.data === "string" ? stockRes.data : "";
  const defaultWarehouse =
    (stockDefault && warehouses.some((option) => option.value === stockDefault)
      ? stockDefault
      : "") || warehouses[0]?.value || "";

  const payload: PurchaseOrderFormContext = {
    company,
    companies,
    currency,
    price_lists: priceLists,
    buying_price_list: buyingPriceList,
    warehouses,
    default_warehouse: defaultWarehouse,
    transaction_date: "",
  };

  return jsonOk(payload);
}
