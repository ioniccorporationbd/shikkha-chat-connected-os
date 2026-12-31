import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { EmployeeCreateResult } from "@/lib/hr/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for creating an Employee AND its login User.
 *
 * The ERP inserts the Employee (`HR-EMP-#####`) and then the User with ONLY
 * the `Employee` role in one transaction, enforcing its own mandatory fields
 * and permissions on standard `insert()` calls — a direct call cannot forge a
 * document. Validation messages reach the UI as-is through the proxy
 * convention.
 */
export async function POST(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  let body: Record<string, unknown> = {};
  try {
    const parsed = await request.json();
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }

  const result = await callFrappe<EmployeeCreateResult>(
    "shikkha_os.api.v1.hr_employee.create_employee",
    { sid, httpMethod: "POST", body }
  );

  if (!result.ok) {
    if (result.status === 401) return clearSessionCookie(fromFrappeFailure(result));
    return fromFrappeFailure(result);
  }

  return jsonOk(result.data);
}
