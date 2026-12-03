import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import { reportSalesOrderError } from "@/lib/client-sales-order/report";
import type { ClientSalesOrderDetails } from "@/lib/client-sales-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for one of the customer's own Sales Orders.
 *
 * The `name` is passed straight through, but ownership is enforced on the
 * server: the ERP refuses any order whose customer is not the logged-in
 * customer (and any Cancelled order), so a name picked from the URL can never
 * select someone else's order.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ name: string }> }
) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const { name } = await context.params;
  if (!name) return jsonFail("An order name is required.", "validation_error", 200);

  const language = new URL(request.url).searchParams.get("language") || "bn";
  const forwarded = new URLSearchParams({ name, language });

  const result = await callFrappe<ClientSalesOrderDetails>(
    `shikkha_os.api.v1.sales_order.details?${forwarded.toString()}`,
    { sid }
  );

  if (!result.ok) {
    console.error(
      `[client-sales-order] details failed: status=${result.status} code=${result.code} name=${name}`
    );
    await reportSalesOrderError(sid, result.message, `details:${name}`, result.code);
    const response = fromFrappeFailure(result);
    return result.status === 401 ? clearSessionCookie(response) : response;
  }

  return jsonOk(result.data);
}
