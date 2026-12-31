import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { callFrappe } from "@/lib/api/frappe";
import {
  CLIENT_DASHBOARD_PATH,
  dashboardPathFor,
  LOGIN_PATH,
  SESSION_COOKIE,
  STAFF_DASHBOARD_PATH,
} from "@/lib/auth/session";
import type { DashboardPayload } from "@/lib/auth/types";

export const dynamic = "force-dynamic";

/**
 * The staff AI Assistant was removed from `/userDashboard` on request.
 * `/userDashboard/assistant` lingers as a deep link: it keeps the same auth
 * guards and then redirects to the staff dashboard overview. The client
 * assistant at `/clientDashboard/assistant` is untouched.
 */
export default async function StaffAssistantPage() {
  const cookieStore = await cookies();
  const sid = cookieStore.get(SESSION_COOKIE)?.value;

  if (!sid) {
    redirect(`${LOGIN_PATH}?next=${encodeURIComponent(STAFF_DASHBOARD_PATH)}`);
  }

  const result = await callFrappe<DashboardPayload>("shikkha_os.api.v1.dashboard.overview", {
    sid,
  });

  if (!result.ok && result.status === 401) {
    redirect(`${LOGIN_PATH}?next=${encodeURIComponent(STAFF_DASHBOARD_PATH)}&expired=1`);
  }

  if (result.ok && dashboardPathFor(result.data.user) === CLIENT_DASHBOARD_PATH) {
    redirect(CLIENT_DASHBOARD_PATH);
  }

  redirect(STAFF_DASHBOARD_PATH);
}
