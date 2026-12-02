import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { SalesOrderCreateInput } from "@/lib/sales-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

function isoDate(value: unknown): string {
  const text = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

/**
 * Create AND post (submit) a Sales Order on the ERP's desk
 * (`/desk/accounts/sales-order`), straight through the CORE API:
 *
 *  1. `frappe.client.insert` — the Sales Order doctype's own `validate` runs,
 *     so ERPNext enforces customer, warehouse-per-stock-item, UOM/quantity and
 *     duplicate-item rules; we only shape the payload. Draft (docstatus 0).
 *  2. `frappe.client.submit` — the draft is submitted, so the order lands in
 *     the desk exactly like a hand-made one (status "To Deliver and Bill").
 *
 * If the submit step is refused (e.g. the login lacks Submit permission on
 * Sales Order) the order is still created as a draft and the reason is
 * returned, so the UI can say what happened instead of losing the work.
 */
export async function POST(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonFail("Invalid request body.", "invalid_request", 400);
  }

  const data = (body?.data ?? body) as SalesOrderCreateInput;
  const customer = String(data?.customer ?? "").trim();
  const company = String(data?.company ?? "").trim();

  if (!customer) return jsonFail("Select a customer.", "invalid_request", 400);
  if (!company) return jsonFail("A company is required.", "invalid_request", 400);

  const deliveryDate = isoDate(data?.delivery_date);
  if (!deliveryDate) return jsonFail("A delivery date is required.", "invalid_request", 400);

  const transactionDate = isoDate(data?.transaction_date) || deliveryDate;

  const rows = Array.isArray(data?.items) ? data.items : [];
  const items = rows
    .filter((row) => row && String(row.item_code ?? "").trim())
    .map((row) => {
      const line: Row = {
        item_code: String(row.item_code).trim(),
        qty: Number(row.qty) || 0,
        rate: Number(row.rate) || 0,
        price_list_rate: Number(row.rate) || 0,
        delivery_date: deliveryDate,
        conversion_factor: 1,
      };
      if (row.uom) {
        line.uom = String(row.uom);
        line.stock_uom = String(row.uom);
      }
      if (row.warehouse) line.warehouse = String(row.warehouse);
      return line;
    });

  if (!items.length) return jsonFail("Add at least one item.", "invalid_request", 400);
  if (items.some((line) => Number(line.qty) <= 0)) {
    return jsonFail("Every item needs a quantity greater than zero.", "invalid_request", 400);
  }

  const doc: Row = {
    doctype: "Sales Order",
    customer,
    company,
    transaction_date: transactionDate,
    delivery_date: deliveryDate,
    order_type: "Sales",
    // Rates are typed (or prefilled from Item Price) in the portal; never let a
    // pricing rule silently re-price the line behind the user's back.
    ignore_pricing_rule: 1,
    conversion_rate: 1,
    plc_conversion_rate: 1,
    items,
  };
  if (data.selling_price_list) doc.selling_price_list = String(data.selling_price_list);

  const insertRes = await callFrappe<Row>("frappe.client.insert", {
    httpMethod: "POST",
    body: { doc },
    sid,
  });
  if (!insertRes.ok) {
    const response = fromFrappeFailure(insertRes);
    return insertRes.status === 401 ? clearSessionCookie(response) : response;
  }

  const created = (insertRes.data ?? {}) as Row;
  const name = String(created.name ?? "");
  if (!name) {
    return jsonFail(
      "The ERP did not return the new Sales Order name. Check the desk list before retrying.",
      "upstream_error",
      502
    );
  }

  // Post it: submit the draft so the order is a real, ledger-visible Sales Order.
  const submitRes = await callFrappe<Row>("frappe.client.submit", {
    httpMethod: "POST",
    body: { doc: { doctype: "Sales Order", name } },
    sid,
  });

  if (!submitRes.ok) {
    if (submitRes.status === 401) {
      const response = fromFrappeFailure(submitRes);
      return clearSessionCookie(response);
    }
    // Creation worked, posting did not. Report the draft + the refusal reason.
    return jsonOk({
      name,
      docstatus: 0,
      status: String(created.status ?? "Draft"),
      grand_total: Number(created.grand_total ?? 0),
      currency: String(created.currency ?? "BDT"),
      submitted: false,
      submit_message: submitRes.message,
    });
  }

  const submitted = (submitRes.data ?? {}) as Row;
  return jsonOk({
    name: String(submitted.name ?? name),
    docstatus: Number(submitted.docstatus ?? 1),
    status: String(submitted.status ?? "To Deliver and Bill"),
    grand_total: Number(submitted.grand_total ?? created.grand_total ?? 0),
    currency: String(submitted.currency ?? created.currency ?? "BDT"),
    submitted: Number(submitted.docstatus ?? 1) === 1,
  });
}
