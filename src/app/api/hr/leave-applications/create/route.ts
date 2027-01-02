import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { LeaveApplicationCreateResult } from "@/lib/hr/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for filing a Leave Application.
 *
 * Creates a real ERPNext Leave Application (the document behind the Desk list
 * at `/desk/leaves/leave-application`) with the Leave Approver resolved from
 * the employee's Department `leave_approvers`. The ERP enforces its own
 * validations/permissions; messages reach the UI as-is.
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

  const result = await callFrappe<LeaveApplicationCreateResult>(
    "shikkha_os.api.v1.hr_leave.create_leave_application",
    { sid, httpMethod: "POST", body }
  );

  if (!result.ok) {
    if (result.status === 401) return clearSessionCookie(fromFrappeFailure(result));
    return fromFrappeFailure(result);
  }

  return jsonOk(result.data);
}
