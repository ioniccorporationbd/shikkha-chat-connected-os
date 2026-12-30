import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type {
  PurchaseOrderCreateInput,
  PurchaseOrderCreateItem,
  PurchaseOrderResult,
} from "@/lib/purchase-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

function todayDhaka(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** Best-effort mirror of a portal-side failure into the ERP Error Log. */
async function reportServerError(
  sid: string,
  scope: string,
  message: string,
  detail: unknown
): Promise<void> {
  await callFrappe("shikkha_os.api.v1.client_log.report", {
    httpMethod: "POST",
    sid,
    body: {
      scope,
      message,
      detail: typeof detail === "string" ? detail : JSON.stringify(detail),
      page: "/userDashboard/purchase-order/new",
      user_agent: "server:shikkha-connected-os",
    },
  }).catch(() => undefined);
}

/**
 * Create a **Purchase Order** as a **DRAFT** (docstatus 0) — the same starting
 * point as pressing Save on `/desk/buying/purchase-order`.
 *
 * The order is NOT submitted here: the user submits it from the history table
 * (`POST /api/purchase-order/submit`), and only then is the linked Purchase
 * Invoice raised as a draft. Everything goes through the ERP's CORE API with
 * the caller's own session (`frappe.client.insert`), so no custom backend
 * method has to be deployed and the caller's permissions still apply.
 */
export async function POST(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const raw = (await request.json().catch(() => null)) as { data?: unknown } | null;
  const body = raw && typeof raw === "object" && "data" in raw ? raw.data : raw;
  const input = (body ?? {}) as Partial<PurchaseOrderCreateInput>;

  const company = String(input.company ?? "").trim();
  const supplier = String(input.supplier ?? "").trim();
  const scheduleDate = String(input.schedule_date ?? "").trim() || todayDhaka();
  const transactionDate = String(input.transaction_date ?? "").trim() || todayDhaka();
  const buyingPriceList = String(input.buying_price_list ?? "").trim();
  const setWarehouse = String(input.set_warehouse ?? "").trim();
  let currency = String((input as Row).currency ?? "").trim();

  if (!company) return jsonFail("Select a company.", "missing_company", 400);
  if (!supplier) return jsonFail("Select a supplier.", "missing_supplier", 400);
  if (!setWarehouse) return jsonFail("Select a warehouse (Set Warehouse).", "missing_warehouse", 400);

  const rawItems = Array.isArray(input.items) ? input.items : [];
  const items: PurchaseOrderCreateItem[] = [];
  for (const entry of rawItems) {
    const item = (entry ?? {}) as unknown as Row;
    const itemCode = String(item.item_code ?? "").trim();
    const qty = Number(item.qty ?? 0);
    const rate = Number(item.rate ?? 0);
    if (!itemCode) return jsonFail("Every row needs an item code.", "missing_item", 400);
    if (!Number.isFinite(qty) || qty <= 0) {
      return jsonFail(`Quantity must be greater than zero for ${itemCode}.`, "bad_qty", 400);
    }
    if (!Number.isFinite(rate) || rate < 0) {
      return jsonFail(`Rate must be zero or greater for ${itemCode}.`, "bad_rate", 400);
    }
    items.push({
      item_code: itemCode,
      qty,
      rate,
      uom: String(item.uom ?? "").trim() || undefined,
      warehouse: String(item.warehouse ?? "").trim() || setWarehouse,
    });
  }
  if (!items.length) return jsonFail("Add at least one item.", "no_items", 400);

  // The PO currency defaults to the company's currency when the form omits it.
  if (!currency) {
    const currencyRes = await callFrappe<unknown>(
      `frappe.client.get_value?doctype=Company&fieldname=default_currency&filters=${encodeURIComponent(
        JSON.stringify({ name: company })
      )}`,
      { sid }
    );
    if (!currencyRes.ok && currencyRes.status === 401) {
      return clearSessionCookie(fromFrappeFailure(currencyRes));
    }
    const value = currencyRes.ok ? (currencyRes.data as Row | null) : null;
    currency = String((value && (value.default_currency as string)) || "BDT");
  }

  // 1. Purchase Order (draft).
  const poDoc: Row = {
    doctype: "Purchase Order",
    company,
    supplier,
    transaction_date: transactionDate,
    schedule_date: scheduleDate,
    order_type: "Purchase",
    currency,
    conversion_rate: 1,
    plc_conversion_rate: 1,
    ignore_pricing_rule: 1,
    set_warehouse: setWarehouse,
    ...(buyingPriceList ? { buying_price_list: buyingPriceList } : {}),
    items: items.map((item) => ({
      item_code: item.item_code,
      qty: item.qty,
      rate: item.rate,
      price_list_rate: item.rate,
      conversion_factor: 1,
      warehouse: item.warehouse || setWarehouse,
      schedule_date: scheduleDate,
      ...(item.uom ? { uom: item.uom } : {}),
    })),
  };

  const insertRes = await callFrappe<Row>("frappe.client.insert", {
    httpMethod: "POST",
    body: { doc: poDoc },
    sid,
  });
  if (!insertRes.ok) {
    if (insertRes.status === 401) return clearSessionCookie(fromFrappeFailure(insertRes));
    await reportServerError(sid, "purchase-order:create", insertRes.message || "Purchase Order insert failed", {
      stage: "po-insert",
      supplier,
      company,
      error: insertRes.message,
      status: insertRes.status,
    });
    const response = fromFrappeFailure(insertRes);
    return response;
  }

  const created = (insertRes.data ?? {}) as Row;
  const name = String(created.name ?? "");
  if (!name) {
    await reportServerError(sid, "purchase-order:create", "Purchase Order insert returned no name", { stage: "po-insert" });
    return jsonFail("The ERP did not return the new Purchase Order name.", "no_name", 502);
  }

  // 2. Done — the order stays a draft until the user submits it from the list.
  const draftResult: PurchaseOrderResult = {
    name,
    docstatus: 0,
    status: String(created.status ?? "Draft"),
    grand_total: Number(created.grand_total ?? 0),
    currency: String(created.currency ?? currency),
    submitted: false,
    purchase_invoice: null,
  };
  return jsonOk(draftResult);
}
