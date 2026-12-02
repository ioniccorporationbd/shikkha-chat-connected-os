/** Shared types for the staff Sales Order creator (`/userDashboard/sales-order`). */

export interface SelectOption {
  value: string;
  label: string;
}

export interface SalesOrderFormContext {
  company: string;
  companies: SelectOption[];
  currency: string;
  /** Selling price lists enabled for the company currency. */
  price_lists: SelectOption[];
  /** The price list the desk would default to (Selling Settings / Standard Selling). */
  selling_price_list: string;
  /** Non-group warehouses of the company (the Source warehouse on each line). */
  warehouses: SelectOption[];
  /** Best-effort default source warehouse (first warehouse when the ERP sends none). */
  default_warehouse: string;
  transaction_date: string;
}

export interface CustomerOption extends SelectOption {
  customer_name?: string;
}

export interface ItemOption extends SelectOption {
  item_name?: string;
  stock_uom?: string;
  is_stock_item?: boolean;
}

/** One item's master + price + warehouse defaults, loaded when it is picked. */
export interface ItemDetail {
  item_code: string;
  item_name: string;
  stock_uom: string;
  is_stock_item: boolean;
  /** Selling price from Item Price for the chosen price list (0 when none). */
  rate: number;
  /** The item's default source warehouse for the company (when set). */
  warehouse: string;
}

/** One line of the items grid as the browser sends it. */
export interface SalesOrderItemInput {
  item_code: string;
  qty: number;
  rate: number;
  uom?: string;
  warehouse?: string;
}

export interface SalesOrderCreateInput {
  company: string;
  customer: string;
  transaction_date?: string;
  delivery_date: string;
  selling_price_list?: string;
  items: SalesOrderItemInput[];
}

export interface SalesOrderResult {
  name: string;
  docstatus: number;
  status: string;
  grand_total: number;
  currency: string;
  /** True when the order was submitted to the ledger (docstatus 1). */
  submitted: boolean;
  /** Present when creation succeeded but the submit step did not. */
  submit_message?: string;
}
