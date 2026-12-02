import { callFrappe } from "@/lib/api/frappe";

/**
 * Best-effort mirror of a portal-side failure into the ERP **Error Log**
 * (`https://dash.shikkhachat.com/desk/error-log`).
 *
 * The browser never talks to the ERP directly, so an unexpected shape or a
 * partial deploy is logged here and lands in the Desk Error Log instead of
 * dying with the tab. Never throws.
 *
 * `not_authenticated` / `not_permitted` are expected, actionable states and are
 * skipped (the panel already renders them).
 */
const SKIP_CODES = new Set(["not_authenticated", "not_permitted"]);

export async function reportSalesOrderError(
  sid: string,
  message: string,
  context: string,
  code?: string
): Promise<void> {
  if (code && SKIP_CODES.has(code)) return;

  try {
    await callFrappe("shikkha_os.api.v1.sales_order.report_error", {
      sid,
      httpMethod: "POST",
      body: { message, context },
    });
  } catch {
    /* best-effort: nothing to do if even the logger is unreachable */
  }
}
