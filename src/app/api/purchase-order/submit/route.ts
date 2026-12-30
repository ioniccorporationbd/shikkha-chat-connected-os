import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import { ensureLinkedInvoice, num, reportServerError, str, type Row } from "@/lib/purchase-order/invoice";
import type { PurchaseOrderResult } from "@/lib/purchase-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
 * 3. `ensureLinkedInvoice` returns that invoice (creating it when the hook is
 *    not deployed yet — idempotent either way; mapper fallback last); left as
 *    a draft (docstatus 0) for the accounts user to review on
 *    `/desk/accounts/purchase-invoice`.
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

  // 3. Purchase Invoice as a DRAFT, linked to the submitted order.
  const poRows = Array.isArray(submitted.items)
    ? (submitted.items as Row[])
    : Array.isArray(poDoc.items)
      ? (poDoc.items as Row[])
      : [];
  const outcome = await ensureLinkedInvoice(sid, poResult.name, poDoc, poRows);
  if (outcome.unauthorized) {
    return clearSessionCookie(jsonFail("Please sign in to continue.", "not_authenticated", 401));
  }
  if (outcome.invoice) {
    return jsonOk({
      ...poResult,
      purchase_invoice: outcome.invoice,
      purchase_invoice_source: outcome.source,
      purchase_invoice_submitted: false,
    });
  }
  return jsonOk({
    ...poResult,
    purchase_invoice: null,
    purchase_invoice_source: outcome.source,
    purchase_invoice_message: outcome.message || "Purchase Invoice could not be created.",
  });
}
