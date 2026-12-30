import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { PurchaseOrderResult } from "@/lib/purchase-order/types";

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
  // Nothing is received by posting the bill: the warehouse keeper posts the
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
      page: "/userDashboard/purchase-order",
      user_agent: "server:shikkha-connected-os",
    },
  }).catch(() => undefined);
}

function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/**
 * Ask the ERP's `shikkha_os.api.v1.purchase_order_invoice.ensure_purchase_invoice`
 * for the order's draft Purchase Invoice. The app raises the invoice from its
 * `Purchase Order.on_submit` doc_event while submitting, so this call normally
 * hands back the invoice that already exists (and creates it when that hook is
 * not deployed yet — the endpoint is idempotent). Returns null when the
 * endpoint itself is unavailable, so the caller keeps its own mapper fallback.
 */
async function ensureBackendInvoice(
  sid: string,
  poName: string
): Promise<{ invoice: string | null; message: string } | null> {
  const res = await callFrappe<Row>(
    `shikkha_os.api.v1.purchase_order_invoice.ensure_purchase_invoice?po_name=${encodeURIComponent(poName)}`,
    { sid }
  );
  if (!res.ok) return null;
  const data = (res.data ?? {}) as Row;
  return {
    invoice: str(data.invoice).trim() || null,
    message: str(data.message).trim(),
  };
}

function num(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(str(value) || "0");
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Submit a **Purchase Order** draft and make sure its linked **Purchase
 * Invoice** exists as a **draft** — the two steps the desk user would take by
 * hand (`/desk/buying/purchase-order` -> Submit, then Create > Purchase
 * Invoice).
 *
 * 1. Load the order fresh. `frappe.client.submit` builds the doc from the dict
 *    you send (`Document.init_from_dict` never reads the DB), so the payload
 *    must carry the current `modified` — otherwise Frappe's optimistic lock
 *    refuses with "has been modified after you have opened it".
 * 2. Submit the order with that fresh document. The shikkha_os
 *    `Purchase Order.on_submit` hook raises the linked draft invoice during
 *    this very call, so a desk-side submit produces the same invoice.
 * 3. `ensure_purchase_invoice` returns that invoice (creating it when the hook
 *    is not deployed yet); left as a draft (docstatus 0) for the accounts user
 *    to review on `/desk/accounts/purchase-invoice`.
 * 4. Only if that endpoint is missing entirely: build the invoice from
 *    ERPNext's PO->PI mapper (then a hand-built payload) and insert it here.
 *
 * The invoice failure never loses the submit: the PO stays submitted and the
 * response carries `purchase_invoice: null` plus the refusal reason, which the
 * panel surfaces and mirrors into the ERP Error Log.
 */
export async function POST(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const raw = (await request.json().catch(() => null)) as { data?: unknown; name?: unknown } | null;
  const body = raw && typeof raw === "object" && "data" in raw ? raw.data : raw;
  const input = (body ?? {}) as Row;
  const name = str(input.name).trim();
  if (!name) return jsonFail("Pick the Purchase Order to submit.", "missing_name", 400);

  // 1. Fresh order — submit needs the current `modified` (optimistic lock).
  const freshRes = await callFrappe<Row>(
    `frappe.client.get?doctype=${encodeURIComponent("Purchase Order")}&name=${encodeURIComponent(name)}`,
    { sid }
  );
  if (!freshRes.ok) {
    if (freshRes.status === 401) return clearSessionCookie(fromFrappeFailure(freshRes));
    await reportServerError(sid, "purchase-order:submit", freshRes.message || "Purchase Order load failed", {
      stage: "po-load",
      name,
      error: freshRes.message,
      status: freshRes.status,
    });
    if (freshRes.status === 404) {
      return jsonFail(`Purchase Order ${name} was not found.`, "not_found", 404);
    }
    return fromFrappeFailure(freshRes);
  }
  const poDoc = (freshRes.data ?? {}) as Row;
  const poStatus = num(poDoc.docstatus);
  if (poStatus === 1) {
    return jsonFail(`Purchase Order ${name} is already submitted.`, "already_submitted", 409);
  }
  if (poStatus === 2) {
    return jsonFail(`Purchase Order ${name} is cancelled and cannot be submitted.`, "cancelled", 409);
  }

  // 2. Submit the order with the document we just loaded.
  const submitRes = await callFrappe<Row>("frappe.client.submit", {
    httpMethod: "POST",
    body: { doc: poDoc },
    sid,
  });
  if (!submitRes.ok) {
    if (submitRes.status === 401) return clearSessionCookie(fromFrappeFailure(submitRes));
    await reportServerError(sid, "purchase-order:submit", submitRes.message || "Purchase Order submit failed", {
      stage: "po-submit",
      name,
      error: submitRes.message,
      status: submitRes.status,
    });
    return fromFrappeFailure(submitRes);
  }

  const submitted = (submitRes.data ?? {}) as Row;
  const poResult: PurchaseOrderResult = {
    name: str(submitted.name) || name,
    docstatus: 1,
    status: str(submitted.status) || "To Receive and Bill",
    grand_total: num(submitted.grand_total ?? poDoc.grand_total),
    currency: str(submitted.currency) || str(poDoc.currency) || "BDT",
    submitted: true,
    purchase_invoice: null,
  };

  // 3. Purchase Invoice as a DRAFT, linked to the submitted order. The app's
  //    `Purchase Order.on_submit` hook normally raised it during the submit
  //    itself, so `ensure_purchase_invoice` just returns that invoice (it also
  //    raises one when the hook is not deployed yet — idempotent either way).
  const ensured = await ensureBackendInvoice(sid, poResult.name);
  if (ensured) {
    if (ensured.invoice) {
      return jsonOk({
        ...poResult,
        purchase_invoice: ensured.invoice,
        purchase_invoice_source: "mapped",
        purchase_invoice_submitted: false,
      });
    }
    await reportServerError(sid, "purchase-order:submit", ensured.message || "Purchase Invoice not created", {
      stage: "pi-ensure",
      purchase_order: poResult.name,
    });
    return jsonOk({
      ...poResult,
      purchase_invoice: null,
      purchase_invoice_source: "mapped",
      purchase_invoice_message: ensured.message || "Purchase Invoice could not be created.",
    });
  }

  // 4. Fallback for a site where the shikkha_os endpoint is not deployed yet:
  //    build the invoice here exactly like before — ERPNext's PO->PI mapper
  //    first, then the hand-built payload.
  const mappedPi = await fetchMappedInvoice(sid, poResult.name);
  const invoiceSource: "mapped" | "manual" = mappedPi ? "mapped" : "manual";

  const poRows = Array.isArray(submitted.items)
    ? (submitted.items as Row[])
    : Array.isArray(poDoc.items)
      ? (poDoc.items as Row[])
      : [];
  const postingDate = str(poDoc.transaction_date) || todayDhaka();
  const piDoc: Row = mappedPi ?? {
    doctype: "Purchase Invoice",
    company: str(poDoc.company),
    supplier: str(poDoc.supplier),
    posting_date: postingDate,
    bill_date: postingDate,
    update_stock: 0,
    update_billed_amount_in_purchase_order: 1,
    ignore_pricing_rule: 1,
    currency: poResult.currency,
    conversion_rate: 1,
    plc_conversion_rate: 1,
    ...(str(poDoc.buying_price_list) ? { buying_price_list: str(poDoc.buying_price_list) } : {}),
    items: poRows.map((row) => ({
      item_code: str(row.item_code),
      qty: num(row.qty),
      rate: num(row.rate) || num(row.price_list_rate),
      price_list_rate: num(row.price_list_rate) || num(row.rate),
      conversion_factor: 1,
      warehouse: str(row.warehouse) || str(poDoc.set_warehouse),
      uom: str(row.uom) || str(row.stock_uom) || undefined,
      purchase_order: poResult.name,
      ...(str(row.name) ? { po_detail: str(row.name) } : {}),
    })),
  };

  const piInsertRes = await callFrappe<Row>("frappe.client.insert", {
    httpMethod: "POST",
    body: { doc: piDoc },
    sid,
  });
  if (!piInsertRes.ok) {
    if (piInsertRes.status === 401) return clearSessionCookie(fromFrappeFailure(piInsertRes));
    await reportServerError(
      sid,
      "purchase-order:submit",
      piInsertRes.message || "Purchase Invoice insert failed",
      {
        stage: "pi-insert",
        purchase_order: poResult.name,
        error: piInsertRes.message,
        status: piInsertRes.status,
      }
    );
    return jsonOk({
      ...poResult,
      purchase_invoice: null,
      purchase_invoice_source: invoiceSource,
      purchase_invoice_message: piInsertRes.message || "Purchase Invoice could not be created.",
    });
  }

  const piCreated = (piInsertRes.data ?? {}) as Row;
  const piName = str(piCreated.name);
  if (!piName) {
    await reportServerError(sid, "purchase-order:submit", "Purchase Invoice insert returned no name", {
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

  return jsonOk({
    ...poResult,
    purchase_invoice: piName,
    purchase_invoice_source: invoiceSource,
    purchase_invoice_submitted: false,
  });
}
