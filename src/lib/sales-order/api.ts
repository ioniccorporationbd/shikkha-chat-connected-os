"use client";

import { getJson, postJson } from "@/lib/api/http";

import type {
  CustomerOption,
  ItemDetail,
  ItemOption,
  SalesOrderCreateInput,
  SalesOrderDetail,
  SalesOrderFormContext,
  SalesOrderListResult,
  SalesOrderResult,
} from "./types";

/** Load the form context (companies, currency, price lists, warehouses). */
export function fetchSalesOrderContext(
  company: string | undefined,
  language: string
): Promise<SalesOrderFormContext> {
  const params = new URLSearchParams({ language, _ts: String(Date.now()) });
  if (company) params.set("company", company);
  return getJson<SalesOrderFormContext>(`/api/sales-order/context?${params.toString()}`);
}

/** Debounced Link-style customer search (desk Customer list, `selling/customer`). */
export async function fetchSalesOrderCustomers(
  txt: string,
  language: string
): Promise<CustomerOption[]> {
  const params = new URLSearchParams({ txt, language, _ts: String(Date.now()) });
  const data = await getJson<{ options: CustomerOption[] }>(
    `/api/sales-order/customers?${params.toString()}`
  );
  return Array.isArray(data?.options) ? data.options : [];
}

/** Debounced Link-style item search over enabled items (`selling/item?disabled=0`). */
export async function fetchSalesOrderItems(
  txt: string,
  language: string
): Promise<ItemOption[]> {
  const params = new URLSearchParams({ txt, language, _ts: String(Date.now()) });
  const data = await getJson<{ options: ItemOption[] }>(
    `/api/sales-order/items?${params.toString()}`
  );
  return Array.isArray(data?.options) ? data.options : [];
}

/** One item's master fields, selling price and default warehouse. */
export function fetchSalesOrderItemDetail(
  itemCode: string,
  company: string,
  priceList: string,
  currency: string
): Promise<ItemDetail> {
  const params = new URLSearchParams({ item_code: itemCode });
  if (company) params.set("company", company);
  if (priceList) params.set("price_list", priceList);
  if (currency) params.set("currency", currency);
  return getJson<ItemDetail>(`/api/sales-order/item-detail?${params.toString()}`);
}

/** Create the Sales Order and submit (post) it in the ERP. */
export function createSalesOrder(
  values: SalesOrderCreateInput,
  language: string
): Promise<SalesOrderResult> {
  return postJson<SalesOrderResult>("/api/sales-order/create", { data: values, language });
}

/** The signed-in user's Sales Orders + totals block (right-side history table). */
export function fetchSalesOrders(language: string): Promise<SalesOrderListResult> {
  const params = new URLSearchParams({ language, _ts: String(Date.now()) });
  return getJson<SalesOrderListResult>(`/api/sales-order/list?${params.toString()}`);
}

/** One Sales Order with its item lines, for the details popup. */
export function fetchSalesOrderDetail(
  name: string,
  language: string
): Promise<SalesOrderDetail> {
  const params = new URLSearchParams({ name, language, _ts: String(Date.now()) });
  return getJson<SalesOrderDetail>(`/api/sales-order/detail?${params.toString()}`);
}
