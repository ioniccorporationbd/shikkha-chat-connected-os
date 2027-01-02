/**
 * Portal-side session constants and helpers.
 *
 * This module is imported from the Edge middleware, so it must stay free of
 * `next/headers`, `node:*` and any other server-only import.
 */

/** HttpOnly cookie that holds the ERP `sid` for the portal origin. */
export const SESSION_COOKIE = "shikkha_os_sid";

export const LOGIN_PATH = "/login";
/** Self-service sign-up route (referenced by the home-page register button). */
export const REGISTER_PATH = "/register";

/** Desk-style panel route — System Users land here. */
export const STAFF_DASHBOARD_PATH = "/userDashboard";
/** Client portal route — website/customer users land here. */
export const CLIENT_DASHBOARD_PATH = "/clientDashboard";
/**
 * Default landing route. This stays the *staff* route on purpose: it is the
 * fallback used while a session is still unknown, and the ERP's
 * `dashboard_route` / `user_type` override it as soon as the user is loaded.
 */
export const DASHBOARD_PATH = STAFF_DASHBOARD_PATH;

/**
 * Staff-only sub-route that renders the Create Customer form. It lives on its
 * own URL inside the dashboard shell so opening the form is a real navigation
 * (the address bar changes, Back works) instead of a silent in-place panel swap.
 */
export const CREATE_CUSTOMER_PATH = `${STAFF_DASHBOARD_PATH}/create-customer`;

/**
 * Staff-only sub-route that renders the Employee Check In / Out card, again on
 * its own URL inside the dashboard shell so opening it is a real navigation.
 */
export const CHECKIN_PATH = `${STAFF_DASHBOARD_PATH}/check-in-out`;

/**
 * Staff-only sub-route that lists the employee's own Expense Claims, again on
 * its own URL inside the dashboard shell so opening it is a real navigation.
 */
export const EXPENSE_CLAIM_PATH = `${STAFF_DASHBOARD_PATH}/expense-claim`;

/** The New Expense Claim form, a child route of the list. */
export const EXPENSE_CLAIM_NEW_PATH = `${EXPENSE_CLAIM_PATH}/new`;

/**
 * Staff-only sub-route that renders the Payment Entry form (`make a payment`),
 * directly below Expense Claim in the rail. A real navigation on its own URL so
 * the address bar changes and Back works.
 */
export const PAYMENT_ENTRY_PATH = `${STAFF_DASHBOARD_PATH}/payment-entry`;

/**
 * Staff Journal Entry creator (`/userDashboard/journal-entry`). Sits directly
 * below Payment Entry in the rail and renders inside the same dashboard shell.
 */
export const JOURNAL_ENTRY_PATH = `${STAFF_DASHBOARD_PATH}/journal-entry`;

/**
 * Staff Sales Order creator (`/userDashboard/sales-order`). Sits directly below
 * Journal Entry in the rail; the form creates and posts a Sales Order in the
 * ERP (`/desk/accounts/sales-order`) with customers from the Customer doctype
 * and items from the enabled Item list.
 */
export const SALES_ORDER_PATH = `${STAFF_DASHBOARD_PATH}/sales-order`;

/**
 * Staff Purchase Order creator (`/userDashboard/purchase-order`). Sits directly
 * below Proposal (Sales Order) in the rail; the form creates and posts a
 * Purchase Order (`/desk/buying/purchase-order`) and then its Purchase Invoice
 * (`/desk/accounts/purchase-invoice`) with suppliers from the Supplier doctype,
 * warehouses from the Warehouse tree and items from the enabled Item list.
 */
export const PURCHASE_ORDER_PATH = `${STAFF_DASHBOARD_PATH}/purchase-order`;

/**
 * Roles that must ALL be present on the login to see and open the staff
 * Purchase Order screen: Employee, Purchase User, Purchase Manager and
 * Purchase Master Manager. Extra roles are fine, but a login missing even one
 * of the four (e.g. Employee without Purchase User) does not get the route.
 */
export const PURCHASE_ORDER_ROLES = [
  "Employee",
  "Purchase User",
  "Purchase Manager",
  "Purchase Master Manager",
] as const;

/** True when the signed-in user holds ALL FOUR purchasing roles. */
export function canUsePurchaseOrder(
  user: { roles?: readonly string[] } | null | undefined
): boolean {
  if (!user) return false;
  const roles = user.roles ?? [];
  return PURCHASE_ORDER_ROLES.every((role) => roles.includes(role));
}

/**
 * Staff-only sub-route that renders the CRM lead board (`/userDashboard/leads`),
 * the portal mirror of Desk's `/crm/leads/view/list`.
 */
export const LEADS_PATH = `${STAFF_DASHBOARD_PATH}/leads`;

/**
 * Staff-only HR module (`/userDashboard/hr`), directly below Leads in the rail.
 * Its landing page lists the module's sub-routes — currently `Employee`.
 */
export const HR_PATH = `${STAFF_DASHBOARD_PATH}/hr`;

/**
 * HR → Employee sub-route (`/userDashboard/hr/employee`): the employee list
 * (Desk `/desk/hr-setup/employee`) with the Create Employee form, which also
 * provisions the login User (role: Employee only).
 */
export const HR_EMPLOYEE_PATH = `${HR_PATH}/employee`;

/**
 * HR → Leave Application sub-route (`/userDashboard/hr/leave-application`):
 * the leave application list (Desk `/desk/leaves/leave-application`) with a
 * details sheet for each application.
 */
export const HR_LEAVE_APPLICATION_PATH = `${HR_PATH}/leave-application`;

/**
 * Staff-only Leave Application Form (`/userDashboard/leave-application-form`):
 * a payment-entry-style pane whose "Apply for Leave" button opens the Leave
 * Application form that posts a real ERPNext Leave Application (Desk
 * `/desk/leaves/leave-application`).
 */
export const LEAVE_APPLICATION_FORM_PATH = `${STAFF_DASHBOARD_PATH}/leave-application-form`;

/**
 * Customer-facing sub-route that renders the account's own Payment Entry
 * history, on its own URL inside the client dashboard shell so opening it is a
 * real navigation (the address bar changes, Back works) rather than an in-place
 * panel swap.
 */
export const PAYMENT_HISTORY_PATH = `${CLIENT_DASHBOARD_PATH}/payment-entry`;

/**
 * Customer-facing child of the Payment History route that confirms a
 * just-created Payment Entry. It carries the entry id in the query string
 * (`?payment=<name>`) so the page re-loads the real record on refresh, and it
 * renders inside the same client dashboard shell as the history it belongs to.
 */
export const PAYMENT_SUCCESS_PATH = `${PAYMENT_HISTORY_PATH}/success`;

/**
 * Customer-facing sub-route that renders the account's own Service Build
 * (Sales Invoice) history, on its own URL inside the client dashboard shell so
 * opening it is a real navigation (the address bar changes, Back works) rather
 * than an in-place panel swap.
 */
export const SERVICE_BUILD_PATH = `${CLIENT_DASHBOARD_PATH}/service-build`;

/**
 * Customer-facing sub-route that renders the account's own Sales Order history
 * (`/clientDashboard/sales-order`). It sits directly below Service Build in the
 * client rail and renders inside the same dashboard shell. The server resolves
 * the Customer from the session and scopes every query to it — the URL carries
 * no customer identity.
 */
export const CLIENT_SALES_ORDER_PATH = `${CLIENT_DASHBOARD_PATH}/sales-order`;

/**
 * Customer-facing AI Assistant (`/clientDashboard/assistant`).
 *
 * It sits directly below the client "Proposal" link in the rail and renders
 * inside the same dashboard shell. Every answer is produced server-side from
 * the caller's OWN records (tickets, payments, proposals) through the session
 * `sid` — the browser never sends a customer identity, and the chat endpoint
 * refuses to run without a live session.
 */
export const CLIENT_ASSISTANT_PATH = `${CLIENT_DASHBOARD_PATH}/assistant`;

/**
 * Staff-facing AI Assistant (`/userDashboard/assistant`).
 *
 * It sits directly below the staff "Proposal" link in the rail and renders
 * inside the same dashboard shell. Every answer is produced server-side from
 * the signed-in employee's OWN records (leads, customers, attendance, expense
 * claims, payment entries, journal entries, proposals) through the session
 * `sid` — the browser never sends a user identity, and the chat endpoint
 * refuses to run without a live session.
 */
export const STAFF_ASSISTANT_PATH = `${STAFF_DASHBOARD_PATH}/assistant`;

/**
 * Public, login-free support centre. Unlike the dashboard routes these live at
 * the site root (not under a dashboard shell) and are reachable by guests,
 * customers, employees and system users alike — `proxy.ts` deliberately does
 * not match them, so they are never gated.
 */
export const HELP_DESK_PATH = "/help-desk";
export const HELP_DESK_NEW_PATH = `${HELP_DESK_PATH}/new`;
export const HELP_DESK_TICKETS_PATH = `${HELP_DESK_PATH}/tickets`;

/** Every route that renders the dashboard shell. */
export const DASHBOARD_PATHS: readonly string[] = [STAFF_DASHBOARD_PATH, CLIENT_DASHBOARD_PATH];

/** Mirrors the backend default; `login` returns the authoritative value. */
export const DEFAULT_SESSION_SECONDS = 24 * 60 * 60;

type HeaderCarrier = { headers: Headers; url?: string };

/** True when the browser reached the portal over HTTPS. */
export function isSecureRequest(request: HeaderCarrier): boolean {
  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) {
    return forwarded.split(",")[0].trim() === "https";
  }

  if (request.url) {
    try {
      return new URL(request.url).protocol === "https:";
    } catch {
      return false;
    }
  }

  return false;
}

export function sessionCookieOptions(request: HeaderCarrier, maxAge = DEFAULT_SESSION_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isSecureRequest(request),
    path: "/",
    maxAge,
  };
}

/** Minimal `Cookie:` header parser - avoids pulling `next/headers` into the Edge. */
export function readCookie(request: { headers: Headers }, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;

  for (const segment of header.split(";")) {
    const index = segment.indexOf("=");
    if (index === -1) continue;

    if (segment.slice(0, index).trim() === name) {
      return segment.slice(index + 1).trim() || null;
    }
  }

  return null;
}

/** Pull a cookie value out of one or more `Set-Cookie` headers. */
export function extractCookieValue(setCookies: string[], name: string): string | null {
  const pattern = new RegExp(`(?:^|[,\\s])${name}=([^;,\\s]+)`);

  for (const header of setCookies) {
    const match = header.match(pattern);
    if (match?.[1]) return match[1];
  }

  return null;
}

/**
 * Only ever return an internal path, so `?next=` cannot be used as an open
 * redirect.
 */
export function safeRedirectPath(candidate: string | null | undefined, fallback = DASHBOARD_PATH): string {
  if (!candidate) return fallback;

  const value = candidate.trim();
  if (!value.startsWith("/")) return fallback;
  if (value.startsWith("//")) return fallback;

  return value;
}

/**
 * The fields that decide which dashboard a session belongs to. Structural
 * rather than `SessionUser` on purpose: the Edge middleware imports this module,
 * so it must not pull in the payload types.
 */
export type DashboardPersona =
  | {
      dashboard_route?: string;
      user_type?: string;
      is_admin?: boolean;
      roles?: readonly string[];
    }
  | null
  | undefined;

/** True for any route that renders the dashboard shell. */
export function isDashboardPath(path: string | null | undefined): boolean {
  if (!path) return false;

  return DASHBOARD_PATHS.some((base) => path === base || path.startsWith(`${base}/`));
}

/**
 * Which dashboard a session belongs on.
 *
 * The ERP is authoritative (`dashboard_route`, mirrored in
 * `shikkha_os/utils/profiles.py`): a `System User` gets the desk panel, a
 * `Website User` (customer) gets the client dashboard. The local checks are the
 * fallback for an ERP that has not been updated yet, and they keep the two
 * routes from cross-rendering in either direction.
 */
export function dashboardPathFor(user: DashboardPersona): string {
  const route = (user?.dashboard_route ?? "").trim();
  if (isDashboardPath(route)) return route;

  const userType = (user?.user_type ?? "").trim().toLowerCase();
  if (userType === "system user") return STAFF_DASHBOARD_PATH;
  if (userType === "website user") return CLIENT_DASHBOARD_PATH;

  if (user?.is_admin) return STAFF_DASHBOARD_PATH;
  if ((user?.roles ?? []).includes("Customer")) return CLIENT_DASHBOARD_PATH;

  return STAFF_DASHBOARD_PATH;
}

/**
 * Resolve a post-login destination.
 *
 * The dashboard *panel* is always chosen by role, never by `?next=` — sending a
 * customer to `/userDashboard` (or staff to `/clientDashboard`) is exactly the
 * bug this guards against.
 *
 * A deep dashboard path keeps its tail and only the panel is swapped:
 * `?next=/clientDashboard/help-desk` signs a customer in on
 * `/clientDashboard/help-desk` (not on the dashboard home), and a staff account
 * following the same link lands on `/userDashboard/help-desk`. Without this the
 * login round-trip silently collapsed every module link back to the panel root,
 * which is what made `Help Desk` look like it "redirected to the dashboard".
 */
export function preferredRedirect(
  candidate: string | null | undefined,
  user?: DashboardPersona
): string {
  const target = safeRedirectPath(candidate);

  if (!isDashboardPath(target)) {
    // Retired public Help Desk links (`/help-desk`, `/help-desk/tickets`) are
    // forwarded straight into the visitor's own panel instead of bouncing
    // through the public redirect page - one hop, always the right dashboard.
    if (target === HELP_DESK_PATH || target.startsWith(`${HELP_DESK_PATH}/`)) {
      const tail = target.slice(HELP_DESK_PATH.length);

      return `${dashboardPathFor(user)}${HELP_DESK_PATH}${tail}`;
    }

    return target;
  }

  const panel = dashboardPathFor(user);
  const base = DASHBOARD_PATHS.find((path) => target === path || target.startsWith(`${path}/`));
  const tail = base ? target.slice(base.length) : "";

  return tail ? `${panel}${tail}` : panel;
}

/**
 * Which path a login/OTP form should hand to `preferredRedirect`.
 *
 * A deep dashboard link from `?next=` outranks the ERP's `redirect_to`, because
 * the ERP only knows the panel (`/clientDashboard`) and would drop the module
 * the visitor asked for. When `?next=` is absent or shallow the ERP wins (it is
 * authoritative about the panel), and anything non-internal is discarded by
 * `safeRedirectPath`.
 */
export function loginDestination(
  nextPath: string | null | undefined,
  erpRedirectTo?: string | null
): string {
  const raw = (nextPath ?? "").trim();
  const next = safeRedirectPath(nextPath);
  const erp = (erpRedirectTo ?? "").trim();
  const erpIsInternal = erp.startsWith("/") && !erp.startsWith("//");

  // No `?next=` (or it was rejected as unsafe): the ERP knows the panel.
  if (!raw) return erpIsInternal ? erp : next;

  // A bare panel root in `?next=` is only a hint about the panel, so the ERP's
  // role-aware `redirect_to` is better. Everything else - a module link, a
  // deep dashboard route, a plain page - is what the visitor asked for and must
  // survive the sign-in round-trip.
  if (DASHBOARD_PATHS.includes(next)) return erpIsInternal ? erp : next;

  return next;
}
