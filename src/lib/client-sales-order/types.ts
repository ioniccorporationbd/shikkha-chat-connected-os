/** Shapes returned by the customer-scoped Sales Order portal API. */

export interface ClientSalesOrderRow {
  name: string;
  transaction_date: string;
  delivery_date: string;
  /** The document's own ERPNext `status` field, verbatim. */
  status: string;
  /** Normalised (lower-case) form of `status`, used for chips/filters.
   *  The backend overrides this with "delivered and paid" once a submitted
   *  Payment Entry referenced to this order covers it in full. */
  display_status: string;
  /** Σ allocated_amount of SUBMITTED Payment Entries referencing this order. */
  paid_amount?: number;
  /** "paid" | "partially paid" | "unpaid" — derived from `paid_amount`. */
  payment_state?: string;
  docstatus: number;
  grand_total: number;
  rounded_total: number;
  net_total: number;
  total: number;
  currency: string;
  company: string;
  customer: string;
  customer_name: string;
  po_no: string;
  project: string;
  per_delivered: number;
  per_billed: number;
  delivery_status?: string;
  billing_status?: string;
  /** The order's own grand total (what the list shows as পরিমাণ). */
  amount: number;
}

export interface ClientSalesOrderSummary {
  total: number;
  total_amount: number;
  submitted_count: number;
  submitted_amount: number;
  this_month_count: number;
  this_month_amount: number;
  latest_order_date: string;
  currency: string;
}

export interface ClientSalesOrderListPayload {
  doctype: string;
  /** False when no Customer record is linked to the logged-in account. */
  linked: boolean;
  customer?: { name: string; customer_name: string };
  orders: ClientSalesOrderRow[];
  summary: ClientSalesOrderSummary;
}

export interface ClientSalesOrderItem {
  item_code: string;
  item_name: string;
  description?: string;
  qty: number;
  uom: string;
  rate: number;
  amount: number;
  delivery_date?: string;
  warehouse?: string;
}

export interface ClientSalesOrderDetails extends ClientSalesOrderRow {
  base_grand_total?: number;
  base_net_total?: number;
  total_taxes_and_charges?: number;
  discount_amount?: number;
  set_warehouse?: string;
  contact_person?: string;
  contact_email?: string;
  territory?: string;
  tax_id?: string;
  order_type?: string;
  shipping_address?: string;
  remarks?: string;
  items: ClientSalesOrderItem[];
  verified?: boolean;
}

/**
 * Known ERPNext Sales Order statuses (lower-case). Unknown values still render
 * verbatim, so a new site status never breaks the panel.
 */
export type ClientSalesOrderStatusKey =
  | "draft"
  | "submitted"
  | "to deliver and bill"
  | "to bill"
  | "to deliver"
  | "completed"
  | "closed"
  | "on hold"
  | "cancelled"
  /** Not an ERPNext status: the portal's own — set when a SUBMITTED Payment
   *  Entry (references → Sales Order) has paid this order in full. */
  | "delivered and paid";
