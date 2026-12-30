import { callFrappe } from "@/lib/api/frappe";

export type Row = Record<string, unknown>;

export function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

export function num(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(str(value) || "0");
  return Number.isFinite(parsed) ? parsed : 0;
}

export function todayDhaka(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** Best-effort mirror of a portal-side failure into the ERP Error Log. */
export async function reportServerError(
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

/**
 * ERPNext's own "Create > Purchase Invoice" mapping for a submitted order
 * (`erpnext.buying.doctype.purchase_order.purchase_order.make_purchase_invoice`,
 * whitelisted in v16). It fills credit_to, cost_center, expense accounts and the
 * per-row `purchase_order` / `po_detail` links exactly like the desk does, so the
 * invoice validates the same way it would for a user clicking Create on the desk.
 * Returns null when the mapper is unavailable or produced no rows.
 */
export async function fetchMappedInvoice(sid: string, poName: string): Promise<Row | null> {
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

/**
 * Ask the ERP's `shikkha_os.api.v1.purchase_order_invoice.ensure_purchase_invoice`
 * for the order's draft Purchase Invoice. The app raises the invoice from its
 * `Purchase Order.on_submit` doc_event while submitting, so this call normally
 * hands back the invoice that already exists (and creates it when that hook is
 * not deployed yet — the endpoint is idempotent). Returns null when the
 * endpoint itself is unavailable, so the caller keeps its own mapper fallback.
 */
export async function ensureBackendInvoice(
  sid: string,
  poName: string
): Promise<{ invoice: string | null; message: string } | null> {
  const res = await callFrappe<Row>(
    `shikkha_os.api.v1.purchase_order_invoice.ensure_purchase_invoice?po_name=${encodeURIComponent(poName)}`,
    // POST, not GET: the endpoint may create the invoice, and Frappe rolls
    // back writes made during safe HTTP methods (GET/HEAD) — a GET call left
    // the invoice rolled back after its name was already returned.
    { sid, httpMethod: "POST" }
  );
  if (!res.ok) return null;
  const data = (res.data ?? {}) as Row;
  return {
    invoice: str(data.invoice).trim() || null,
    message: str(data.message).trim(),
  };
}

export interface LinkedInvoiceOutcome {
  invoice: string | null;
  source: "mapped" | "manual";
  message: string;
  unauthorized?: boolean;
}

/**
 * Confirm the ERP really holds this Purchase Invoice. The portal must never
 * toast "invoice created" for a document the backend cannot show — every
 * invoice name the routes report is read back from the ERP first. A failed
 * verification call itself (permission, network) never blocks a real success:
 * only an explicit "no such document" answer does.
 */
export async function invoiceExists(sid: string, name: string): Promise<boolean> {
  const clean = str(name).trim();
  if (!clean) return false;
  const filters = encodeURIComponent(JSON.stringify({ name: clean }));
  const res = await callFrappe<Row>(
    `frappe.client.get_value?doctype=${encodeURIComponent("Purchase Invoice")}` +
      `&fieldname=${encodeURIComponent("name")}&filters=${filters}`,
    { sid }
  );
  if (!res.ok) return true;
  const data = res.data as Row | null | undefined;
  return str(data?.name).trim() === clean;
}

/** A submitted order with this backend status still owes its Purchase Invoice. */
export const BILLABLE_STATUS = "to receive and bill";

const HEAL_THROTTLE_MS = 5 * 60 * 1000;
const healAttempts = new Map<string, number>();

/**
 * Self-heal for the requirement "when the Purchase Order status is *To Receive
 * and Bill*, its draft Purchase Invoice exists": for every such submitted
 * order that has no linked invoice yet, ask the ERP endpoint for it right now
 * (desk submit before the on_submit hook was active, bulk submit, older
 * orders). Idempotent server-side; bounded per call and throttled per order so
 * a listing can never loop on one failing order. Only the deployed endpoint is
 * used here — failures stay silent (the panel's explicit button reports them).
 */
export async function healMissingInvoices(
  sid: string,
  orders: { name: string; docstatus: number; status: string; purchase_invoice: string }[]
): Promise<void> {
  const targets = orders
    .filter(
      (order) =>
        order.docstatus === 1 &&
        !order.purchase_invoice &&
        order.status.trim().toLowerCase() === BILLABLE_STATUS
    )
    .slice(0, 5);
  if (!targets.length) return;
  if (healAttempts.size > 500) healAttempts.clear();
  for (const order of targets) {
    const last = healAttempts.get(order.name) ?? 0;
    if (Date.now() - last < HEAL_THROTTLE_MS) continue;
    healAttempts.set(order.name, Date.now());
    const ensured = await ensureBackendInvoice(sid, order.name);
    if (ensured && ensured.invoice && (await invoiceExists(sid, ensured.invoice))) {
      order.purchase_invoice = ensured.invoice;
    }
  }
}

/**
 * Make sure the submitted order has its linked **draft** Purchase Invoice
 * (docstatus 0) — never submits it. The ERP app's `Purchase Order.on_submit`
 * hook normally raised it already, so `ensure_purchase_invoice` returns that
 * invoice (idempotent; also creates it when the hook is absent). Only when the
 * endpoint is missing entirely does this fall back to building the invoice
 * here: ERPNext's PO->PI mapper first, then a hand-built payload — inserted via
 * `frappe.client.insert` as a draft.
 */
export async function ensureLinkedInvoice(
  sid: string,
  poName: string,
  poDoc: Row,
  poItems: Row[]
): Promise<LinkedInvoiceOutcome> {
  const ensured = await ensureBackendInvoice(sid, poName);
  if (ensured) {
    if (ensured.invoice) {
      if (await invoiceExists(sid, ensured.invoice)) {
        return { invoice: ensured.invoice, source: "mapped", message: "" };
      }
      const missing = `Purchase Invoice ${ensured.invoice} was reported by the ERP but no such document exists.`;
      await reportServerError(sid, "purchase-order:invoice", missing, {
        stage: "pi-verify",
        purchase_order: poName,
        invoice: ensured.invoice,
      });
      return { invoice: null, source: "mapped", message: missing };
    }
    await reportServerError(sid, "purchase-order:invoice", ensured.message || "Purchase Invoice not created", {
      stage: "pi-ensure",
      purchase_order: poName,
    });
    return {
      invoice: null,
      source: "mapped",
      message: ensured.message || "Purchase Invoice could not be created.",
    };
  }

  const mappedPi = await fetchMappedInvoice(sid, poName);
  const source: "mapped" | "manual" = mappedPi ? "mapped" : "manual";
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
    currency: str(poDoc.currency) || "BDT",
    conversion_rate: 1,
    plc_conversion_rate: 1,
    ...(str(poDoc.buying_price_list) ? { buying_price_list: str(poDoc.buying_price_list) } : {}),
    items: poItems.map((row) => ({
      item_code: str(row.item_code),
      qty: num(row.qty),
      rate: num(row.rate) || num(row.price_list_rate),
      price_list_rate: num(row.price_list_rate) || num(row.rate),
      conversion_factor: 1,
      warehouse: str(row.warehouse) || str(poDoc.set_warehouse),
      uom: str(row.uom) || str(row.stock_uom) || undefined,
      purchase_order: poName,
      ...(str(row.name) ? { po_detail: str(row.name) } : {}),
    })),
  };

  const piInsertRes = await callFrappe<Row>("frappe.client.insert", {
    httpMethod: "POST",
    body: { doc: piDoc },
    sid,
  });
  if (!piInsertRes.ok) {
    if (piInsertRes.status === 401) {
      return { invoice: null, source, message: "Please sign in to continue.", unauthorized: true };
    }
    await reportServerError(sid, "purchase-order:invoice", piInsertRes.message || "Purchase Invoice insert failed", {
      stage: "pi-insert",
      purchase_order: poName,
      error: piInsertRes.message,
      status: piInsertRes.status,
    });
    return {
      invoice: null,
      source,
      message: piInsertRes.message || "Purchase Invoice could not be created.",
    };
  }

  const piCreated = (piInsertRes.data ?? {}) as Row;
  const piName = str(piCreated.name);
  if (!piName) {
    await reportServerError(sid, "purchase-order:invoice", "Purchase Invoice insert returned no name", {
      stage: "pi-insert",
      purchase_order: poName,
    });
    return {
      invoice: null,
      source,
      message: "The ERP did not return the new Purchase Invoice name.",
    };
  }
  if (!(await invoiceExists(sid, piName))) {
    const missing = `Insert answered with Purchase Invoice ${piName} but the ERP has no such document.`;
    await reportServerError(sid, "purchase-order:invoice", missing, {
      stage: "pi-verify",
      purchase_order: poName,
      invoice: piName,
    });
    return { invoice: null, source, message: missing };
  }
  return { invoice: piName, source, message: "" };
}
