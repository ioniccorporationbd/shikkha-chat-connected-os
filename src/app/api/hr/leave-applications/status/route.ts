import { callFrappe } from "@/lib/api/frappe";
import { clearSessionCookie, fromFrappeFailure, jsonFail, jsonOk } from "@/lib/api/respond";
import { readCookie, SESSION_COOKIE } from "@/lib/auth/session";
import type { LeaveApplicationStatusResult } from "@/lib/hr/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin proxy for approving / rejecting an Open Leave Application.
 *
 * The ERP sets `status` and submits the document (so `on_submit` runs the
 * leave ledger + attendance logic), enforcing its own validations and
 * permissions. Messages reach the UI as-is through the proxy convention.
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

  const result = await callFrappe<LeaveApplicationStatusResult>(
    "shikkha_os.api.v1.hr_leave.update_leave_application_status",
    { sid, httpMethod: "POST", body }
  );

  if (!result.ok) {
    if (result.status === 401) return clearSessionCookie(fromFrappeFailure(result));
    return fromFrappeFailure(result);
  }

  return jsonOk(result.data);
}
