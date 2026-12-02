"use client";

import { getJson } from "@/lib/api/http";

import type { ClientSalesOrderDetails, ClientSalesOrderListPayload } from "./types";

/** `GET /api/client-sales-order` — the customer's own orders + summary. */
export function fetchSalesOrders(language: string): Promise<ClientSalesOrderListPayload> {
  const params = new URLSearchParams({ language });
  return getJson<ClientSalesOrderListPayload>(`/api/client-sales-order?${params.toString()}`);
}

/** `GET /api/client-sales-order/[name]` — one own order, with its item rows. */
export function fetchSalesOrderDetails(
  name: string,
  language: string
): Promise<ClientSalesOrderDetails> {
  const params = new URLSearchParams({ language });
  return getJson<ClientSalesOrderDetails>(
    `/api/client-sales-order/${encodeURIComponent(name)}?${params.toString()}`
  );
}
