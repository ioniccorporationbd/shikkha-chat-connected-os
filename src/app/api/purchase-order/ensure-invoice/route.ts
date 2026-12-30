import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import { ensureLinkedInvoice, num, reportServerError, str, type Row } from "@/lib/purchase-order/invoice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Create (or fetch) the **draft** Purchase Invoice linked to an **already
 * submitted** Purchase Order — the repair path for an order that was submitted
 * without its invoice (desk form, bulk submit, or a site where the shikkha_os
 * `Purchase Order.on_submit` hook was not active yet).
 *
 * Same rules as the submit route: the invoice stays a draft (docstatus 0),
 * idempotent (an existing linked invoice is returned, never a second one) and
 * the ERP app's `ensure_purchase_invoice` endpoint is tried first; the route's
 * own mapper fallback only runs when that endpoint is missing.
 */
export async function POST(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const raw = (await request.json().catch(() => null)) as { data?: unknown; name?: unknown } | null;
  const body = raw && typeof raw === "object" && "data" in raw ? raw.data : raw;
  const input = (body ?? {}) as Row;
  const name = str(input.name).trim();
  if (!name) return jsonFail("Pick the Purchase Order.", "missing_name", 400);

  const poRes = await callFrappe<Row>(
    `frappe.client.get?doctype=${encodeURIComponent("Purchase Order")}&name=${encodeURIComponent(name)}`,
    { sid }
  );
  if (!poRes.ok) {
    if (poRes.status === 401) return clearSessionCookie(fromFrappeFailure(poRes));
    if (poRes.status === 404) {
      return jsonFail(`Purchase Order ${name} was not found.`, "not_found", 404);
    }
    return fromFrappeFailure(poRes);
  }
  const poDoc = (poRes.data ?? {}) as Row;
  const docstatus = num(poDoc.docstatus);
  if (docstatus === 2) {
    return jsonFail(`Purchase Order ${name} is cancelled.`, "cancelled", 409);
  }
  if (docstatus !== 1) {
    return jsonFail(`Purchase Order ${name} must be submitted first.`, "not_submitted", 409);
  }

  const poItems = Array.isArray(poDoc.items) ? (poDoc.items as Row[]) : [];
  const outcome = await ensureLinkedInvoice(sid, name, poDoc, poItems);
  if (outcome.unauthorized) {
    return clearSessionCookie(jsonFail("Please sign in to continue.", "not_authenticated", 401));
  }
  if (outcome.invoice) {
    return jsonOk({
      name,
      docstatus: 1,
      status: str(poDoc.status) || "To Receive and Bill",
      grand_total: num(poDoc.grand_total),
      currency: str(poDoc.currency) || "BDT",
      submitted: true,
      purchase_invoice: outcome.invoice,
      purchase_invoice_source: outcome.source,
      purchase_invoice_submitted: false,
    });
  }
  await reportServerError(sid, "purchase-order:ensure-invoice", outcome.message || "Purchase Invoice not created", {
    purchase_order: name,
    source: outcome.source,
  });
  return jsonOk({
    name,
    docstatus: 1,
    status: str(poDoc.status) || "To Receive and Bill",
    grand_total: num(poDoc.grand_total),
    currency: str(poDoc.currency) || "BDT",
    submitted: true,
    purchase_invoice: null,
    purchase_invoice_source: outcome.source,
    purchase_invoice_message: outcome.message || "Purchase Invoice could not be created.",
  });
}
