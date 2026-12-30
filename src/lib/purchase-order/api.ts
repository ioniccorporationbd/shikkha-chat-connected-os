"use client";

import { getJson, postJson } from "@/lib/api/http";

import type {
  ItemDetail,
  ItemOption,
  PurchaseOrderCreateInput,
  PurchaseOrderDetail,
  PurchaseOrderFormContext,
  PurchaseOrderListResult,
  PurchaseOrderResult,
  SupplierOption,
} from "./types";

/** Load the form context (companies, currency, price lists, warehouses). */
export function fetchPurchaseOrderContext(
  company: string | undefined,
  language: string
): Promise<PurchaseOrderFormContext> {
  const params = new URLSearchParams({ language, _ts: String(Date.now()) });
  if (company) params.set("company", company);
  return getJson<PurchaseOrderFormContext>(`/api/purchase-order/context?${params.toString()}`);
}

/** Debounced Link-style supplier search (desk Supplier list, `stock/supplier`). */
export async function fetchPurchaseOrderSuppliers(
  txt: string,
  language: string
): Promise<SupplierOption[]> {
  const params = new URLSearchParams({ txt, language, _ts: String(Date.now()) });
  const data = await getJson<{ options: SupplierOption[] }>(
    `/api/purchase-order/suppliers?${params.toString()}`
  );
  return Array.isArray(data?.options) ? data.options : [];
}

/** Debounced Link-style item search over enabled items (`stock/item?disabled=0`). */
export async function fetchPurchaseOrderItems(
  txt: string,
  language: string
): Promise<ItemOption[]> {
  const params = new URLSearchParams({ txt, language, _ts: String(Date.now()) });
  const data = await getJson<{ options: ItemOption[] }>(
    `/api/purchase-order/items?${params.toString()}`
  );
  return Array.isArray(data?.options) ? data.options : [];
}

/** One item's master fields, buying rate and default warehouse. */
export function fetchPurchaseOrderItemDetail(
  itemCode: string,
  company: string,
  priceList: string,
  currency: string
): Promise<ItemDetail> {
  const params = new URLSearchParams({ item_code: itemCode });
  if (company) params.set("company", company);
  if (priceList) params.set("price_list", priceList);
  if (currency) params.set("currency", currency);
  return getJson<ItemDetail>(`/api/purchase-order/item-detail?${params.toString()}`);
}

/** Create the Purchase Order as a draft (docstatus 0). */
export function createPurchaseOrder(
  values: PurchaseOrderCreateInput,
  language: string
): Promise<PurchaseOrderResult> {
  return postJson<PurchaseOrderResult>("/api/purchase-order/create", { data: values, language });
}

/** Submit a draft Purchase Order and raise its linked Purchase Invoice as a draft. */
export function submitPurchaseOrder(
  name: string,
  language: string
): Promise<PurchaseOrderResult> {
  return postJson<PurchaseOrderResult>("/api/purchase-order/submit", { name, language });
}

/** Create (or fetch) the draft Purchase Invoice for an already submitted order. */
export function ensurePurchaseOrderInvoice(
  name: string,
  language: string
): Promise<PurchaseOrderResult> {
  return postJson<PurchaseOrderResult>("/api/purchase-order/ensure-invoice", { name, language });
}

/** The signed-in user's Purchase Orders + totals block (right-side history table). */
export function fetchPurchaseOrders(language: string): Promise<PurchaseOrderListResult> {
  const params = new URLSearchParams({ language, _ts: String(Date.now()) });
  return getJson<PurchaseOrderListResult>(`/api/purchase-order/list?${params.toString()}`);
}

/** One Purchase Order with its item lines, for the details popup. */
export function fetchPurchaseOrderDetail(
  name: string,
  language: string
): Promise<PurchaseOrderDetail> {
  const params = new URLSearchParams({ name, language, _ts: String(Date.now()) });
  return getJson<PurchaseOrderDetail>(`/api/purchase-order/detail?${params.toString()}`);
}
