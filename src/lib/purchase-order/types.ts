/**
 * Shared shapes for the staff Purchase Order screen
 * (`/userDashboard/purchase-order` → `/userDashboard/purchase-order/new`).
 *
 * Mirrors the ERP desk data sources the user asked for:
 *  - Purchase Order  → `/desk/buying/purchase-order`
 *  - Supplier        → `/desk/stock/supplier`
 *  - Warehouse        → `/desk/stock/warehouse/view/tree`
 *  - Item            → `/desk/stock/item?disabled=0`
 *  - Purchase Invoice → `/desk/accounts/purchase-invoice`
 */

export interface SelectOption {
  value: string;
  label: string;
}

export interface SupplierOption extends SelectOption {
  supplier_name?: string;
}

export interface ItemOption extends SelectOption {
  item_name?: string;
  stock_uom?: string;
  is_stock_item?: boolean;
}

export interface ItemDetail {
  item_code: string;
  item_name: string;
  stock_uom: string;
  is_stock_item: boolean;
  /** Buying price from Item Price for the chosen price list (0 when missing). */
  rate: number;
  /** Default warehouse for the company (item defaults), '' when missing. */
  warehouse: string;
}

export interface PurchaseOrderFormContext {
  company: string;
  companies: SelectOption[];
  currency: string;
  price_lists: SelectOption[];
  buying_price_list: string;
  warehouses: SelectOption[];
  default_warehouse: string;
  transaction_date: string;
}

export interface PurchaseOrderCreateItem {
  item_code: string;
  qty: number;
  rate: number;
  uom?: string;
  warehouse?: string;
}

export interface PurchaseOrderCreateInput {
  company: string;
  supplier: string;
  /** Company currency; the ERP company default is used when omitted. */
  currency?: string;
  transaction_date?: string;
  schedule_date: string;
  buying_price_list?: string;
  set_warehouse?: string;
  items: PurchaseOrderCreateItem[];
}

export interface PurchaseOrderResult {
  name: string;
  docstatus: number;
  status: string;
  grand_total: number;
  currency: string;
  submitted: boolean;
  submit_message?: string;
  /** Purchase Invoice created against the submitted order (null on failure). */
  purchase_invoice?: string | null;
  purchase_invoice_submitted?: boolean;
  purchase_invoice_message?: string;
  /** Which builder produced the invoice payload (ERPNext mapper vs hand-built). */
  purchase_invoice_source?: "mapped" | "manual";
}

export interface PurchaseOrderListRow {
  name: string;
  supplier: string;
  supplier_name: string;
  transaction_date: string;
  schedule_date: string;
  amount: number;
  currency: string;
  status: string;
  docstatus: number;
  company: string;
  creation: string;
  /** Submitted Purchase Invoice raised against this order ('' when none). */
  purchase_invoice: string;
}

export interface PurchaseOrderSummary {
  total: number;
  total_amount: number;
  this_month_count: number;
  this_month_amount: number;
  submitted_count: number;
  submitted_amount: number;
  latest_date: string;
  currency: string;
}

export interface PurchaseOrderListResult {
  doctype: string;
  orders: PurchaseOrderListRow[];
  summary: PurchaseOrderSummary;
}

export interface PurchaseOrderDetailLine {
  item_code: string;
  item_name: string;
  qty: number;
  rate: number;
  amount: number;
  uom: string;
  warehouse: string;
}

export interface PurchaseOrderDetail {
  name: string;
  supplier: string;
  supplier_name: string;
  transaction_date: string;
  schedule_date: string;
  status: string;
  docstatus: number;
  grand_total: number;
  total_qty: number;
  currency: string;
  company: string;
  price_list: string;
  items: PurchaseOrderDetailLine[];
}
