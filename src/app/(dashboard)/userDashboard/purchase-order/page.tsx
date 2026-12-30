import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import DashboardShell from "@/components/dashboard/DashboardShell";
import { callFrappe } from "@/lib/api/frappe";
import {
  canUsePurchaseOrder,
  CLIENT_DASHBOARD_PATH,
  dashboardPathFor,
  LOGIN_PATH,
  PURCHASE_ORDER_PATH,
  SESSION_COOKIE,
  STAFF_DASHBOARD_PATH,
} from "@/lib/auth/session";
import type { DashboardPayload } from "@/lib/auth/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Purchase Order · Shikkha Chat",
  description: "Create and post a purchase order against a supplier and its items.",
};

/**
 * The staff Purchase Order creator on its own URL (`/userDashboard/purchase-order`),
 * directly below Proposal (Sales Order) in the rail. Renders the same dashboard
 * shell as the overview; the form itself creates and posts the Purchase Order
 * (and its Purchase Invoice) in the ERP. A portal customer is bounced to
 * `/clientDashboard`.
 */
export default async function PurchaseOrderPage() {
  const cookieStore = await cookies();
  const sid = cookieStore.get(SESSION_COOKIE)?.value;

  if (!sid) {
    redirect(`${LOGIN_PATH}?next=${encodeURIComponent(PURCHASE_ORDER_PATH)}`);
  }

  const result = await callFrappe<DashboardPayload>("shikkha_os.api.v1.dashboard.overview", {
    sid,
  });

  if (!result.ok && result.status === 401) {
    redirect(`${LOGIN_PATH}?next=${encodeURIComponent(PURCHASE_ORDER_PATH)}&expired=1`);
  }

  if (result.ok && dashboardPathFor(result.data.user) === CLIENT_DASHBOARD_PATH) {
    redirect(CLIENT_DASHBOARD_PATH);
  }

  // Role gate: only a login holding Employee / Purchase User / Purchase Manager /
  // Purchase Master Manager (or a System Manager) may open the Purchase Order
  // screen. Anyone else lands back on the staff dashboard overview.
  if (result.ok && !canUsePurchaseOrder(result.data.user)) {
    redirect(STAFF_DASHBOARD_PATH);
  }

  return (
    <DashboardShell
      initialData={result.ok ? result.data : undefined}
      initialError={result.ok ? undefined : result.message}
    />
  );
}
