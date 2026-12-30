"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FiArrowLeft, FiPlus, FiRefreshCw, FiPackage, FiTrash2, FiX } from "react-icons/fi";

import DashboardSelect from "@/components/dashboard/DashboardSelect";
import ShikkhaLoader from "./ShikkhaLoader";
import StaffPurchaseOrderHistoryPanel from "./StaffPurchaseOrderHistoryPanel";
import { RemoteSearchInput } from "./sales-order/RemoteSearchInput";
import { formatAmount } from "@/lib/expense-claim/format";
import { todayLocalIso } from "@/lib/format/datetime";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { reportClientError } from "@/lib/log/report-error";
import {
  createPurchaseOrder,
  fetchPurchaseOrderContext,
  fetchPurchaseOrderSuppliers,
  fetchPurchaseOrderItemDetail,
  fetchPurchaseOrderItems,
} from "@/lib/purchase-order/api";
import type {
  PurchaseOrderCreateInput,
  PurchaseOrderFormContext,
  SelectOption,
} from "@/lib/purchase-order/types";
import { toast } from "@/lib/ui/toast";

interface DraftItem {
  id: string;
  itemCode: string;
  itemLabel: string;
  uom: string;
  isStock: boolean;
  qty: string;
  rate: string;
  warehouse: string;
}

let itemSeq = 0;
function newItem(warehouse = ""): DraftItem {
  itemSeq += 1;
  return {
    id: `po-item-${itemSeq}`,
    itemCode: "",
    itemLabel: "",
    uom: "",
    isStock: true,
    qty: "1",
    rate: "",
    warehouse,
  };
}

const toNumber = (value: string): number => {
  const parsed = Number((value || "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

export default function StaffPurchaseOrderView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = copyFor(language);

  const [context, setContext] = useState<PurchaseOrderFormContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [company, setCompany] = useState("");
  const [supplier, setSupplier] = useState("");
  const [supplierLabel, setSupplierLabel] = useState("");
  const [orderDate, setOrderDate] = useState(todayLocalIso());
  const [scheduleDate, setScheduleDate] = useState(todayLocalIso());
  const [priceList, setPriceList] = useState("");
  // Header-level warehouse — the desk field `set_warehouse`, picked from the
  // ERP warehouse tree. Every item row inherits it until overridden.
  const [setWarehouse, setSetWarehouse] = useState("");
  const [rows, setRows] = useState<DraftItem[]>(() => [newItem()]);
  const [submitting, setSubmitting] = useState(false);
  // Same create/close pattern as `/userDashboard/journal-entry`: the right
  // side opens on the history list and the form only appears after pressing
  // the "নতুন পারচেজ অর্ডার" button.
  const [formOpen, setFormOpen] = useState(false);
  const [historyToken, setHistoryToken] = useState(0);

  const loadContext = useCallback(
    async (targetCompany?: string) => {
      setLoading(true);
      setLoadError("");
      try {
        const data = await fetchPurchaseOrderContext(targetCompany, language);
        setContext(data);
        setCompany((prev) => prev || data.company);
        setPriceList((prev) => prev || data.buying_price_list);
        // Browser-console diagnostics (task clause 4): what the ERP actually
        // returned for every dropdown the moment the form loads.
        console.info("[purchase-order] context loaded", {
          company: data.company,
          currency: data.currency,
          price_lists: data.price_lists.length,
          warehouses: data.warehouses.length,
          buying_price_list: data.buying_price_list,
        });
        setSetWarehouse((prev) => prev || data.default_warehouse);
        setRows((prev) =>
          prev.map((row) => (row.warehouse ? row : { ...row, warehouse: data.default_warehouse }))
        );
      } catch (error) {
        setLoadError(copy.loadError);
        reportClientError({
          scope: "purchase-order:context",
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        setLoading(false);
      }
    },
    [language, copy.loadError]
  );

  useEffect(() => {
    // Deferred one tick so the initial context fetch is not a synchronous
    // setState inside the effect body (avoids cascading renders); also lets
    // StrictMode's double-mount settle before the request fires.
    const timer = window.setTimeout(() => void loadContext(), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  const fetchSuppliers = useCallback(
    async (txt: string): Promise<SelectOption[]> => {
      try {
        const options = await fetchPurchaseOrderSuppliers(txt, language);
        return options.map((option) => ({ value: option.value, label: option.label }));
      } catch (error) {
        reportClientError({
          scope: "purchase-order:suppliers",
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },
    [language]
  );

  const fetchItems = useCallback(
    async (txt: string): Promise<SelectOption[]> => {
      try {
        const options = await fetchPurchaseOrderItems(txt, language);
        return options.map((option) => ({ value: option.value, label: option.label }));
      } catch (error) {
        reportClientError({
          scope: "purchase-order:items",
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },
    [language]
  );

  const updateRow = (id: string, patch: Partial<DraftItem>) => {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  // Picking an Item Code loads its master fields, selling price and default
  // source warehouse — the same values the desk fills in when the Link is set.
  const onItemPick = (rowId: string, option: SelectOption | null) => {
    if (!option) {
      updateRow(rowId, { itemCode: "", itemLabel: "", uom: "" });
      return;
    }
    updateRow(rowId, { itemCode: option.value, itemLabel: option.label });

    void fetchPurchaseOrderItemDetail(
      option.value,
      company || context?.company || "",
      priceList || context?.buying_price_list || "",
      context?.currency || "BDT"
    )
      .then((detail) => {
        setRows((prev) =>
          prev.map((row) => {
            if (row.id !== rowId || row.itemCode !== option.value) return row;
            return {
              ...row,
              uom: detail.stock_uom || row.uom,
              isStock: detail.is_stock_item,
              rate: detail.rate > 0 ? String(detail.rate) : row.rate,
              warehouse:
                row.warehouse || detail.warehouse || context?.default_warehouse || "",
            };
          })
        );
        console.info("[purchase-order] item detail loaded", {
          item_code: option.value,
          rate: detail.rate,
          warehouse: detail.warehouse,
          stock_uom: detail.stock_uom,
        });
      })
      .catch((error) => {
        reportClientError({
          scope: "purchase-order:item-detail",
          message: `item=${option.value} ${error instanceof Error ? error.message : String(error)}`,
        });
      });
  };

  const onWarehouseChange = (value: string) => {
    const previous = setWarehouse;
    setSetWarehouse(value);
    setRows((prev) =>
      prev.map((row) => (row.warehouse ? row : { ...row, warehouse: value || previous }))
    );
  };

  const addRow = () => {
    setRows((prev) => [...prev, newItem(context?.default_warehouse || "")]);
  };

  const removeRow = (id: string) => {
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((row) => row.id !== id)));
  };

  const resetForm = () => {
    setSupplier("");
    setSupplierLabel("");
    setOrderDate(todayLocalIso());
    setScheduleDate(todayLocalIso());
    setPriceList(context?.buying_price_list || "");
    setSetWarehouse(context?.default_warehouse || "");
    setRows([newItem(context?.default_warehouse || "")]);
  };

  const totals = useMemo(() => {
    let qty = 0;
    let amount = 0;
    for (const row of rows) {
      if (!row.itemCode) continue;
      qty += toNumber(row.qty);
      amount += toNumber(row.qty) * toNumber(row.rate);
    }
    return { qty, amount };
  }, [rows]);

  const currency = context?.currency || "BDT";

  const companyOptions: SelectOption[] = useMemo(
    () => (context?.companies || []).map((option) => ({ value: option.value, label: option.label })),
    [context]
  );
  const priceListOptions: SelectOption[] = useMemo(
    () => (context?.price_lists || []).map((option) => ({ value: option.value, label: option.label })),
    [context]
  );
  const warehouseOptions: SelectOption[] = useMemo(
    () => (context?.warehouses || []).map((option) => ({ value: option.value, label: option.label })),
    [context]
  );

  const validate = (): string | null => {
    if (!company) return copy.errCompany;
    if (!supplier) return copy.errSupplier;
    if (!orderDate) return copy.errOrderDate;
    if (!scheduleDate) return copy.errScheduleDate;
    if (scheduleDate < orderDate) return copy.errScheduleBefore;
    if (!setWarehouse) return copy.errSetWarehouse;
    const filled = rows.filter((row) => row.itemCode);
    if (!filled.length) return copy.errRows;
    const seen = new Set<string>();
    for (const row of filled) {
      if (seen.has(row.itemCode)) return copy.errDuplicate.replace("{item}", row.itemCode);
      seen.add(row.itemCode);
      if (toNumber(row.qty) <= 0) return copy.errQty.replace("{item}", row.itemCode);
      if (toNumber(row.rate) < 0) return copy.errRate.replace("{item}", row.itemCode);
      if (!row.warehouse) return copy.errWarehouse.replace("{item}", row.itemCode);
    }
    return null;
  };

  const onSubmit = async () => {
    const problem = validate();
    if (problem) {
      toast.error(problem);
      return;
    }

    setSubmitting(true);
    try {
      const payload: PurchaseOrderCreateInput = {
        company,
        supplier,
        currency,
        transaction_date: orderDate,
        schedule_date: scheduleDate,
        buying_price_list: priceList || undefined,
        set_warehouse: setWarehouse,
        items: rows
          .filter((row) => row.itemCode)
          .map((row) => ({
            item_code: row.itemCode,
            qty: toNumber(row.qty),
            rate: toNumber(row.rate),
            uom: row.uom || undefined,
            warehouse: row.warehouse || undefined,
          })),
      };
      const result = await createPurchaseOrder(payload, language);
      // One plain line (not an object): the browser console keeps the whole
      // string, so it can be copied straight into a bug report.
      console.info(
        `[purchase-order] created order=${result.name} docstatus=${result.docstatus} status=${result.status}` +
          ` invoice=${result.purchase_invoice ?? ""} invoiceSubmitted=${result.purchase_invoice_submitted ?? false}` +
          ` invoiceSource=${result.purchase_invoice_source ?? ""} invoiceMessage=${result.purchase_invoice_message ?? ""}`
      );
      if (result.submitted) {
        toast.success(
          copy.success
            .replace("{name}", result.name)
            .replace("{status}", result.status)
            .replace("{total}", formatAmount(result.grand_total, result.currency || currency, language))
            .replace("{invoice}", result.purchase_invoice || "")
        );
        if (result.purchase_invoice_message) {
          toast.warning(result.purchase_invoice_message);
          reportClientError({
            scope: "purchase-order:invoice",
            message: `order=${result.name} invoice_refused=${result.purchase_invoice_message}`,
          });
        }
        resetForm();
        setHistoryToken((token) => token + 1);
        setFormOpen(false);
      } else {
        // The draft was created but posting was refused — surface the why.
        toast.warning(
          copy.draftOnly
            .replace("{name}", result.name)
            .replace("{reason}", result.submit_message || copy.submitError)
        );
        reportClientError({
          scope: "purchase-order:submit",
          message: `created=${result.name} submit_refused=${result.submit_message || "unknown"}`,
        });
        resetForm();
        setHistoryToken((token) => token + 1);
        setFormOpen(false);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : copy.submitError;
      toast.error(message);
      reportClientError({ scope: "purchase-order:create", message });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="grid min-h-[320px] place-items-center rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] px-6 py-10">
        <ShikkhaLoader label={copy.loading} size="md" />
      </div>
    );
  }

  if (loadError || !context) {
    return (
      <div className="grid min-h-[280px] place-items-center rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] px-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm text-[var(--color-muted)]">{loadError || copy.loadError}</p>
          <button
            type="button"
            onClick={() => void loadContext(company)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--color-action)] hover:bg-[var(--color-action-tint)]"
          >
            <FiRefreshCw size={13} /> {copy.retry}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-action-tint)] text-[var(--color-action)]">
            <FiPackage size={20} />
          </span>
        </div>
        <div className="flex items-center gap-2">
          {formOpen ? (
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-muted)] hover:bg-[var(--color-action-tint)] hover:text-[var(--color-action)]"
            >
              <FiX size={13} /> {copy.close}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setFormOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-action)] px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition hover:opacity-90"
            >
              <FiPlus size={14} /> {copy.newOrder}
            </button>
          )}
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-muted)] hover:bg-[var(--color-action-tint)] hover:text-[var(--color-action)]"
            >
              <FiArrowLeft size={13} /> {copy.back}
            </button>
          ) : null}
        </div>
      </div>

      {formOpen ? (
        <>
      {/* Order details */}
      <section className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5">
        <h2 className="mb-4 text-[15px] font-semibold text-[var(--color-ink)]">{copy.detailsHeading}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={copy.fSupplier} className="sm:col-span-2">
            <RemoteSearchInput
              value={supplier}
              selectedLabel={supplierLabel}
              fetchOptions={fetchSuppliers}
              onPick={(option) => {
                setSupplier(option?.value || "");
                setSupplierLabel(option?.label || "");
              }}
              placeholder={copy.selectSupplier}
              ariaLabel={copy.fSupplier}
              emptyLabel={copy.noSuppliers}
            />
          </Field>
          <Field label={copy.fCompany}>
            <DashboardSelect
              value={company}
              onChange={(value) => {
                setCompany(value);
                void loadContext(value);
              }}
              options={companyOptions}
              ariaLabel={copy.fCompany}
            />
          </Field>
          <Field label={copy.fPriceList}>
            <DashboardSelect
              value={priceList}
              onChange={setPriceList}
              options={priceListOptions}
              placeholder={copy.selectPriceList}
              ariaLabel={copy.fPriceList}
            />
          </Field>
          <Field label={copy.fSetWarehouse}>
            <DashboardSelect
              value={setWarehouse}
              onChange={onWarehouseChange}
              options={warehouseOptions}
              placeholder={copy.selectSetWarehouse}
              ariaLabel={copy.fSetWarehouse}
            />
          </Field>
          <Field label={copy.fOrderDate}>
            <input
              type="date"
              value={orderDate}
              onChange={(event) => setOrderDate(event.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label={copy.fScheduleDate}>
            <input
              type="date"
              value={scheduleDate}
              onChange={(event) => setScheduleDate(event.target.value)}
              className={inputClass}
            />
          </Field>
        </div>
      </section>

      {/* Items */}
      <section className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold text-[var(--color-ink)]">{copy.itemsHeading}</h2>
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-action)] transition hover:bg-[var(--color-action-tint)]"
          >
            <FiPlus size={13} /> {copy.addRow}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-muted)]">
                <th className="whitespace-nowrap px-2 py-2">{copy.colItem}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{copy.colQty}</th>
                <th className="whitespace-nowrap px-2 py-2">{copy.colUom}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{copy.colRate}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{copy.colAmount}</th>
                <th className="whitespace-nowrap px-2 py-2">{copy.colWarehouse}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{copy.colAction}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-[var(--color-line)] align-top">
                  <td className="min-w-[220px] px-2 py-2">
                    <RemoteSearchInput
                      value={row.itemCode}
                      selectedLabel={row.itemLabel}
                      fetchOptions={fetchItems}
                      onPick={(option) => onItemPick(row.id, option)}
                      placeholder={copy.selectItem}
                      ariaLabel={copy.colItem}
                      emptyLabel={copy.noItems}
                    />
                  </td>
                  <td className="min-w-[90px] px-2 py-2">
                    <input
                      inputMode="decimal"
                      value={row.qty}
                      onChange={(event) => updateRow(row.id, { qty: event.target.value })}
                      placeholder="0"
                      aria-label={copy.colQty}
                      className={`${inputClass} text-right`}
                    />
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-[13px] text-[var(--color-muted)]">
                    {row.uom || "—"}
                  </td>
                  <td className="min-w-[110px] px-2 py-2">
                    <input
                      inputMode="decimal"
                      value={row.rate}
                      onChange={(event) => updateRow(row.id, { rate: event.target.value })}
                      placeholder="0"
                      aria-label={copy.colRate}
                      className={`${inputClass} text-right`}
                    />
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right text-[13px] font-semibold text-[var(--color-ink)]">
                    {formatAmount(toNumber(row.qty) * toNumber(row.rate), currency, language)}
                  </td>
                  <td className="min-w-[160px] px-2 py-2">
                    <DashboardSelect
                      value={row.warehouse}
                      onChange={(value) => updateRow(row.id, { warehouse: value })}
                      options={warehouseOptions}
                      placeholder={copy.selectWarehouse}
                      ariaLabel={copy.colWarehouse}
                      portal
                    />
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => removeRow(row.id)}
                      disabled={rows.length <= 1}
                      title={copy.removeRow}
                      aria-label={copy.removeRow}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--color-muted)] transition hover:bg-[var(--color-action-tint)] hover:text-[var(--color-danger,#dc2626)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <FiTrash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-[var(--color-line)] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-[13px]">
            <span className="text-[var(--color-muted)]">
              {copy.totalQty} <b className="text-[var(--color-ink)]">{totals.qty}</b>
            </span>
            <span className="text-[var(--color-muted)]">
              {copy.totalAmount}{" "}
              <b className="text-[var(--color-ink)]">{formatAmount(totals.amount, currency, language)}</b>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetForm}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 rounded-full border border-[var(--color-line)] px-5 py-2.5 text-[13.5px] font-semibold text-[var(--color-action)] transition hover:bg-[var(--color-action-tint)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FiRefreshCw size={14} />
              {copy.reset}
            </button>
            <button
              type="button"
              onClick={() => void onSubmit()}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--color-action)] px-5 py-2.5 text-[13.5px] font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? copy.submitting : copy.submit}
            </button>
          </div>
        </div>
      </section>
        </>
      ) : (
        <StaffPurchaseOrderHistoryPanel refreshToken={historyToken} />
      )}
    </div>
  );
}

const inputClass =
  "w-full rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-[13.5px] text-[var(--color-ink)] outline-none transition focus:border-[var(--color-action)]";

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`flex flex-col gap-1.5 ${className || ""}`}>
      <span className="text-[12px] font-semibold text-[var(--color-muted)]">{label}</span>
      {children}
    </label>
  );
}

interface Copy {
  back: string;
  close: string;
  newOrder: string;
  loading: string;
  loadError: string;
  retry: string;
  detailsHeading: string;
  itemsHeading: string;
  fSupplier: string;
  selectSupplier: string;
  noSuppliers: string;
  fCompany: string;
  fPriceList: string;
  selectPriceList: string;
  fOrderDate: string;
  fScheduleDate: string;
  addRow: string;
  removeRow: string;
  colItem: string;
  selectItem: string;
  noItems: string;
  colQty: string;
  colUom: string;
  colRate: string;
  colAmount: string;
  colWarehouse: string;
  selectWarehouse: string;
  colAction: string;
  totalQty: string;
  totalAmount: string;
  submit: string;
  reset: string;
  submitting: string;
  success: string;
  draftOnly: string;
  submitError: string;
  errCompany: string;
  errSupplier: string;
  errOrderDate: string;
  errScheduleDate: string;
  errScheduleBefore: string;
  errRows: string;
  errDuplicate: string;
  errQty: string;
  errRate: string;
  errWarehouse: string;
  errSetWarehouse: string;
  fSetWarehouse: string;
  selectSetWarehouse: string;
}

const EN: Copy = {
  back: "Back",
  close: "Close",
  newOrder: "New purchase order",
  loading: "Loading…",
  loadError: "Could not load the purchase order form. Please try again.",
  retry: "Retry",
  detailsHeading: "Order details",
  itemsHeading: "Items",
  fSupplier: "Supplier",
  selectSupplier: "Search supplier",
  noSuppliers: "No suppliers found",
  fCompany: "Company",
  fPriceList: "Price list",
  selectPriceList: "Select price list",
  fSetWarehouse: "Set Warehouse",
  selectSetWarehouse: "Select warehouse",
  fOrderDate: "Order date",
  fScheduleDate: "Schedule date",
  addRow: "Add item",
  removeRow: "Remove item",
  colItem: "Item code",
  selectItem: "Search item code",
  noItems: "No items found",
  colQty: "Qty",
  colUom: "UOM",
  colRate: "Rate",
  colAmount: "Amount",
  colWarehouse: "Warehouse",
  selectWarehouse: "Select warehouse",
  colAction: "Action",
  totalQty: "Total qty",
  totalAmount: "Grand total",
  submit: "Create & post purchase order",
  reset: "Reset",
  submitting: "Posting…",
  success: "Purchase Order {name} posted ({status}) — total {total}. Purchase Invoice: {invoice}.",
  draftOnly:
    "Purchase Order {name} was saved as a DRAFT but could not be posted: {reason}. Check the Submit permission on Purchase Order for this login.",
  submitError: "Could not create the purchase order.",
  errCompany: "Choose a company.",
  errSupplier: "Choose a supplier.",
  errOrderDate: "Choose the order date.",
  errScheduleDate: "Choose the schedule date.",
  errScheduleBefore: "The schedule date cannot be before the order date.",
  errRows: "Add at least one item.",
  errDuplicate: "Item {item} is already on another line.",
  errQty: "Item {item} needs a quantity greater than zero.",
  errRate: "Item {item} has an invalid rate.",
  errWarehouse: "Choose a warehouse for item {item}.",
  errSetWarehouse: "Choose the Set Warehouse.",
};

const BN: Copy = {
  back: "ফিরে যান",
  close: "বন্ধ করুন",
  newOrder: "নতুন পারচেজ অর্ডার",
  loading: "লোড হচ্ছে…",
  loadError: "পারচেজ অর্ডার ফর্ম লোড করা যায়নি। আবার চেষ্টা করুন।",
  retry: "আবার চেষ্টা",
  detailsHeading: "অর্ডারের বিবরণ",
  itemsHeading: "আইটেমসমূহ",
  fSupplier: "সরবরাহকারী",
  selectSupplier: "সরবরাহকারী খুঁজুন",
  noSuppliers: "কোনো সরবরাহকারী পাওয়া যায়নি",
  fCompany: "কোম্পানি",
  fPriceList: "প্রাইস লিস্ট",
  selectPriceList: "প্রাইস লিস্ট নির্বাচন করুন",
  fSetWarehouse: "সেট ওয়্যারহাউস",
  selectSetWarehouse: "ওয়্যারহাউস নির্বাচন করুন",
  fOrderDate: "অর্ডারের তারিখ",
  fScheduleDate: "প্রাপ্তির তারিখ",
  addRow: "আইটেম যোগ করুন",
  removeRow: "আইটেম মুছুন",
  colItem: "আইটেম কোড",
  selectItem: "আইটেম কোড খুঁজুন",
  noItems: "কোনো আইটেম পাওয়া যায়নি",
  colQty: "পরিমাণ",
  colUom: "একক",
  colRate: "রেট",
  colAmount: "মোট",
  colWarehouse: "ওয়্যারহাউস",
  selectWarehouse: "ওয়্যারহাউস নির্বাচন করুন",
  colAction: "অ্যাকশন",
  totalQty: "মোট পরিমাণ",
  totalAmount: "সর্বমোট",
  submit: "পারচেজ অর্ডার তৈরি ও পোস্ট করুন",
  reset: "রিসেট",
  submitting: "পোস্ট হচ্ছে…",
  success: "পারচেজ অর্ডার {name} পোস্ট হয়েছে ({status}) — মোট {total}। পারচেজ ইনভয়েস: {invoice}।",
  draftOnly:
    "পারচেজ অর্ডার {name} খসড়া হিসেবে সেভ হয়েছে কিন্তু পোস্ট করা যায়নি: {reason}। এই লগিনের Purchase Order সাবমিট পারমিশন যাচাই করুন।",
  submitError: "পারচেজ অর্ডার তৈরি করা যায়নি।",
  errCompany: "একটি কোম্পানি নির্বাচন করুন।",
  errSupplier: "একটি সরবরাহকারী নির্বাচন করুন।",
  errOrderDate: "অর্ডারের তারিখ নির্বাচন করুন।",
  errScheduleDate: "প্রাপ্তির তারিখ নির্বাচন করুন।",
  errScheduleBefore: "প্রাপ্তির তারিখ অর্ডারের তারিখের আগে হতে পারবে না।",
  errRows: "কমপক্ষে একটি আইটেম যোগ করুন।",
  errDuplicate: "আইটেম {item} ইতিমধ্যে অন্য সারিতে আছে।",
  errQty: "আইটেম {item}-এর পরিমাণ শূন্যের বেশি হতে হবে।",
  errRate: "আইটেম {item}-এর রেট সঠিক নয়।",
  errWarehouse: "আইটেম {item}-এর জন্য ওয়্যারহাউস নির্বাচন করুন।",
  errSetWarehouse: "সেট ওয়্যারহাউস নির্বাচন করুন।",
};

function copyFor(language: string): Copy {
  return language === "en" ? EN : BN;
}
