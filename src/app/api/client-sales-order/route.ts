import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import { reportSalesOrderError } from "@/lib/client-sales-order/report";
import type { ClientSalesOrderListPayload } from "@/lib/client-sales-order/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for the customer's own Sales Orders.
 *
 * GET -> list_mine (the ERP resolves the Customer from the session and filters
 *        the query by customer=that customer, docstatus in (0, 1)).
 *
 * The browser never talks to the ERP directly and can never ask about another
 * customer: ownership lives entirely on the server.
 */
export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const language = new URL(request.url).searchParams.get("language") || "bn";
  const method = `shikkha_os.api.v1.sales_order.list_mine?language=${encodeURIComponent(language)}`;

  const result = await callFrappe<ClientSalesOrderListPayload>(method, { sid });

  if (!result.ok) {
    // A method-not-found after a partial deploy / an upstream error must be
    // visible: server log now, ERP Error Log via the report_error endpoint.
    console.error(
      `[client-sales-order] list_mine failed: status=${result.status} code=${result.code}`
    );
    await reportSalesOrderError(sid, result.message, "list_mine", result.code);
    const response = fromFrappeFailure(result);
    return result.status === 401 ? clearSessionCookie(response) : response;
  }

  return jsonOk(result.data);
}
