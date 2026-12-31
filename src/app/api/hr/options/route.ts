import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { EmployeeFormOptions } from "@/lib/hr/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Same-origin proxy for the Create Employee form's Select options. */
export async function GET(request: Request) {
  const sid = readCookie(request, SESSION_COOKIE);
  if (!sid) return jsonFail("Please sign in to continue.", "not_authenticated", 401);

  const result = await callFrappe<EmployeeFormOptions>(
    "shikkha_os.api.v1.hr_employee.form_options",
    { sid }
  );

  if (!result.ok) {
    const response = fromFrappeFailure(result);
    return result.status === 401 ? clearSessionCookie(response) : response;
  }

  return jsonOk(result.data);
}
