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

/**
 * ERPNext's own "Create > Purchase Invoice" mapping for a submitted order
 * (`erpnext.buying.doctype.purchase_order.purchase_order.make_purchase_invoice`,
 * whitelisted in v16). It fills credit_to, cost_center, expense accounts and the
 * per-row `purchase_order` / `po_detail` links exactly like the desk does, so the
 * invoice validates the same way it would for a user clicking Create on the desk.
 * Returns null when the mapper is unavailable or produced no rows.
 */
async function fetchMappedInvoice(sid: string, poName: string): Promise<Row | null> {
  const res = await callFrappe<Row>(
    `erpnext.buying.doctype.purchase_order.purchase_order.make_purchase_invoice?source_name=${encodeURIComponent(
      poName
    )}`,
    { sid }
  );
  if (!res.ok || !res.data || typeof res.data !== "object") return null;
  const source = res.data as Row;
  const rawItems = Array.isArray(source.items) ? (source.items as Row[]) : [];
  if (!rawItems.length) return null;

  const doc: Row = { doctype: "Purchase Invoice" };
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith("__")) continue;
    if (key === "name" || key === "idx" || key === "parent" || key === "parentfield" || key === "parenttype") continue;
    doc[key] = value;
  }
  // The portal never receives goods itself: the warehouse keeper posts the
  // receipt. The billed amount on the order is always updated.
  doc.update_stock = 0;
  doc.update_billed_amount_in_purchase_order = 1;
  doc.items = rawItems.map((line) => {
    const item: Row = {};
    for (const [key, value] of Object.entries(line)) {
      if (key.startsWith("__")) continue;
      if (key === "name" || key === "idx" || key === "parent" || key === "parentfield" || key === "parenttype") continue;
      item[key] = value;
    }
    if (!item.purchase_order) item.purchase_order = poName;
    return item;
  });
  return doc;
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
 * Create a **Purchase Order** and, from the submitted order, its **Purchase
 * Invoice** — the two documents the desk user would otherwise create by hand
 * (`/desk/buying/purchase-order` then `/desk/accounts/purchase-invoice`).
 *
 * Everything goes through the ERP's CORE API with the caller's own session
 * (`frappe.client.insert` / `frappe.client.submit`), so no custom backend method
 * has to be deployed and the caller's permissions still apply.
 *
 * Flow: insert PO (draft) -> submit PO -> insert PI linked to the PO
 * (`purchase_order` + `po_detail`, qty/rate taken from the PO) -> submit PI.
 * If the PO cannot be posted the draft is returned with the refusal reason; if
 * the PO posts but the invoice does not, the PO result comes back with
 * `purchase_invoice: null` and the invoice refusal reason, and the failure is
 * written to the ERP Error Log (`/desk/system/error-log`).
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

  // 2. Submit the order — a Purchase Invoice can only be raised against a
  //    submitted order, and the desk user expects the finished documents.
  const submitRes = await callFrappe<Row>("frappe.client.submit", {
    httpMethod: "POST",
    body: { doc: { doctype: "Purchase Order", name } },
    sid,
  });

  if (!submitRes.ok) {
    if (submitRes.status === 401) return clearSessionCookie(fromFrappeFailure(submitRes));
    await reportServerError(sid, "purchase-order:create", submitRes.message || "Purchase Order submit failed", {
      stage: "po-submit",
      name,
      error: submitRes.message,
      status: submitRes.status,
    });
    // Creation worked, posting did not: report the draft + the refusal reason.
    const draftResult: PurchaseOrderResult = {
      name,
      docstatus: 0,
      status: String(created.status ?? "Draft"),
      grand_total: Number(created.grand_total ?? 0),
      currency: String(created.currency ?? currency),
      submitted: false,
      submit_message: submitRes.message,
      purchase_invoice: null,
      purchase_invoice_message: "Purchase Invoice was not created because the order is still a draft.",
    };
    return jsonOk(draftResult);
  }

  const submitted = (submitRes.data ?? {}) as Row;
  const poResult: PurchaseOrderResult = {
    name: String(submitted.name ?? name),
    docstatus: Number(submitted.docstatus ?? 1),
    status: String(submitted.status ?? "To Receive and Bill"),
    grand_total: Number(submitted.grand_total ?? created.grand_total ?? 0),
    currency: String(submitted.currency ?? created.currency ?? currency),
    submitted: Number(submitted.docstatus ?? 1) === 1,
    purchase_invoice: null,
  };

  // 3. Purchase Invoice linked to the submitted order.
  const poRows = Array.isArray(submitted.items) ? (submitted.items as Row[]) : [];
  const usedRows = new Set<number>();
  const poItemNames: string[] = items.map((item, index) => {
    let matchIndex = poRows.findIndex(
      (row, rowIndex) => !usedRows.has(rowIndex) && String(row.item_code ?? "") === item.item_code
    );
    if (matchIndex < 0) {
      matchIndex = poRows.findIndex((row, rowIndex) => !usedRows.has(rowIndex) && Number(row.idx ?? 0) === index + 1);
    }
    if (matchIndex < 0) return "";
    usedRows.add(matchIndex);
    return String(poRows[matchIndex].name ?? "");
  });

  const mappedPi = await fetchMappedInvoice(sid, poResult.name);
  const invoiceSource: "mapped" | "manual" = mappedPi ? "mapped" : "manual";
  const piDoc: Row = mappedPi ?? {
    doctype: "Purchase Invoice",
    company,
    supplier,
    posting_date: transactionDate,
    bill_date: transactionDate,
    update_stock: 0,
    update_billed_amount_in_purchase_order: 1,
    ignore_pricing_rule: 1,
    currency,
    conversion_rate: 1,
    plc_conversion_rate: 1,
    ...(buyingPriceList ? { buying_price_list: buyingPriceList } : {}),
    items: items.map((item, index) => ({
      item_code: item.item_code,
      qty: item.qty,
      rate: item.rate,
      price_list_rate: item.rate,
      conversion_factor: 1,
      warehouse: item.warehouse || setWarehouse,
      purchase_order: poResult.name,
      ...(poItemNames[index] ? { po_detail: poItemNames[index] } : {}),
      ...(item.uom ? { uom: item.uom } : {}),
    })),
  };

  const piInsertRes = await callFrappe<Row>("frappe.client.insert", {
    httpMethod: "POST",
    body: { doc: piDoc },
    sid,
  });
  if (!piInsertRes.ok) {
    if (piInsertRes.status === 401) return clearSessionCookie(fromFrappeFailure(piInsertRes));
    await reportServerError(sid, "purchase-order:create", piInsertRes.message || "Purchase Invoice insert failed", {
      stage: "pi-insert",
      purchase_order: poResult.name,
      error: piInsertRes.message,
      status: piInsertRes.status,
    });
    return jsonOk({
      ...poResult,
      purchase_invoice: null,
      purchase_invoice_source: invoiceSource,
      purchase_invoice_message: piInsertRes.message || "Purchase Invoice could not be created.",
    });
  }

  const piCreated = (piInsertRes.data ?? {}) as Row;
  const piName = String(piCreated.name ?? "");
  if (!piName) {
    await reportServerError(sid, "purchase-order:create", "Purchase Invoice insert returned no name", {
      stage: "pi-insert",
      purchase_order: poResult.name,
    });
    return jsonOk({
      ...poResult,
      purchase_invoice: null,
      purchase_invoice_source: invoiceSource,
      purchase_invoice_message: "The ERP did not return the new Purchase Invoice name.",
    });
  }

  const piSubmitRes = await callFrappe<Row>("frappe.client.submit", {
    httpMethod: "POST",
    body: { doc: { doctype: "Purchase Invoice", name: piName } },
    sid,
  });
  if (!piSubmitRes.ok) {
    if (piSubmitRes.status === 401) return clearSessionCookie(fromFrappeFailure(piSubmitRes));
    await reportServerError(sid, "purchase-order:create", piSubmitRes.message || "Purchase Invoice submit failed", {
      stage: "pi-submit",
      purchase_order: poResult.name,
      purchase_invoice: piName,
      error: piSubmitRes.message,
      status: piSubmitRes.status,
    });
    return jsonOk({
      ...poResult,
      purchase_invoice: piName,
      purchase_invoice_source: invoiceSource,
      purchase_invoice_submitted: false,
      purchase_invoice_message: piSubmitRes.message || "Purchase Invoice was created as a draft but could not be submitted.",
    });
  }

  return jsonOk({
    ...poResult,
    purchase_invoice: piName,
    purchase_invoice_source: invoiceSource,
    purchase_invoice_submitted: true,
  });
}
