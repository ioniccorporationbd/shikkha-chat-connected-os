"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FiDollarSign,
  FiEye,
  FiFilePlus,
  FiLayers,
  FiPackage,
  FiRotateCcw,
  FiSend,
  FiUser,
} from "react-icons/fi";

import DetailSheet, { type DetailRow, type DetailSection } from "./DetailSheet";
import ListFilterBar from "./ListFilterBar";
import ListPagination from "./ListPagination";
import ShikkhaLoader from "./ShikkhaLoader";
import {
  DEFAULT_ROWS_PER_PAGE,
  EMPTY_AMOUNT,
  EMPTY_APPLIED,
  ROWS_PER_PAGE_OPTIONS,
  matchesQuery,
  type AmountFilter,
  type AppliedFilters,
} from "@/lib/dashboard/list-controls";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { reportClientError } from "@/lib/log/report-error";
import { formatAmount, formatDate } from "@/lib/payment-entry/format";
import { statusTone } from "@/lib/payment-entry/status";
import { toast } from "@/lib/ui/toast";
import {
  ensurePurchaseOrderInvoice,
  fetchPurchaseOrderDetail,
  fetchPurchaseOrders,
  submitPurchaseOrder,
} from "@/lib/purchase-order/api";
import { purchaseOrderListCopyFor, type PurchaseOrderListCopy } from "@/lib/purchase-order/list-copy";
import type {
  PurchaseOrderDetail,
  PurchaseOrderListRow,
  PurchaseOrderSummary,
} from "@/lib/purchase-order/types";

function statusKey(status: string): string {
  return String(status || "").trim().toLowerCase();
}

function statusLabel(status: string, copy: PurchaseOrderListCopy): string {
  const key = statusKey(status);
  return copy.statuses[key] || status || "—";
}

function StatusBadge({ status, copy }: { status: string; copy: PurchaseOrderListCopy }) {
  const key = statusKey(status);
  const label = statusLabel(status, copy);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_16%,transparent)] bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))] px-2.5 py-1">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: statusTone(key) }} />
      <span className="text-[11.5px] font-semibold text-[var(--color-primary)]">{label}</span>
    </span>
  );
}

function detailSections(
  row: PurchaseOrderListRow,
  detail: PurchaseOrderDetail | null,
  copy: PurchaseOrderListCopy,
  language: string
): DetailSection[] {
  const currency = detail?.currency || row.currency || "BDT";
  const info: DetailRow[] = [
    { label: copy.dName, value: row.name },
    { label: copy.dOrderDate, value: row.transaction_date ? formatDate(row.transaction_date, language) : "—" },
    { label: copy.dScheduleDate, value: row.schedule_date ? formatDate(row.schedule_date, language) : "—" },
    { label: copy.dCompany, value: detail?.company || row.company || "—" },
    { label: copy.dPriceList, value: detail?.price_list || "—" },
    { label: copy.dStatus, value: statusLabel(row.status, copy) },
    ...(row.purchase_invoice
      ? [{ label: copy.dInvoice, value: row.purchase_invoice }]
      : []),
  ];
  const supplierRows: DetailRow[] = [
    { label: copy.dSupplier, value: row.supplier || "—" },
    { label: copy.dSupplierName, value: detail?.supplier_name || row.supplier_name || "—" },
  ];
  const amount: DetailRow[] = [
    {
      label: copy.dGrandTotal,
      value: formatAmount(detail?.grand_total ?? row.amount, currency, language),
      emphasis: true,
    },
    {
      label: copy.dTotalQty,
      value: String(detail?.total_qty ?? "—"),
    },
  ];

  return [
    { key: "info", title: copy.dSecInfo, icon: <FiPackage size={15} />, rows: info },
    { key: "supplier", title: copy.dSupplierSection, icon: <FiUser size={15} />, rows: supplierRows },
    { key: "amount", title: copy.dSecAmount, icon: <FiDollarSign size={15} />, rows: amount },
  ];
}

/**
 * Right-side "পারচেজ অর্ডার তালিকা" panel on `/userDashboard/purchase-order`.
 *
 * Mirrors the Journal Entry list panel exactly: summary tiles, a filter
 * toolbar (ফিল্টার), the table and the pagination footer. Rows come from
 * `/api/purchase-order/list` (the signed-in user's own Purchase Orders). Bump
 * `refreshToken` after creating a new order to reload.
 */
export default function StaffPurchaseOrderHistoryPanel({
  refreshToken = 0,
}: {
  refreshToken?: number;
}) {
  const { language } = useLanguage();
  const copy = purchaseOrderListCopyFor(language);

  const [rows, setRows] = useState<PurchaseOrderListRow[]>([]);
  const [currency, setCurrency] = useState("BDT");
  const [summary, setSummary] = useState<PurchaseOrderSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [detailRow, setDetailRow] = useState<PurchaseOrderListRow | null>(null);
  const [detailMeta, setDetailMeta] = useState<PurchaseOrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [submittingName, setSubmittingName] = useState("");
  const [ensuringName, setEnsuringName] = useState("");

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [amountDraft, setAmountDraft] = useState<AmountFilter>(EMPTY_AMOUNT);
  const [fromDraft, setFromDraft] = useState("");
  const [toDraft, setToDraft] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [applied, setApplied] = useState<AppliedFilters>(EMPTY_APPLIED);
  const [filterError, setFilterError] = useState("");
  const [rowsPerPage, setRowsPerPage] = useState<number>(DEFAULT_ROWS_PER_PAGE);
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const result = await fetchPurchaseOrders(language);
      const orders = (result.orders ?? []).filter((row) => Boolean(row?.name));
      setRows(orders);
      setCurrency(result.summary?.currency || "BDT");
      setSummary(result.summary ?? null);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      console.error("[purchase-order:list] load failed", {
        code: err?.code ?? null,
        message: err?.message ?? null,
      });
      reportClientError({
        scope: "purchase-order:list",
        message: err?.message || "Purchase order history load failed",
        detail: error,
      });
      setLoadError(err?.message || copy.loadFailed);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [language, copy.loadFailed]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load, refreshToken]);

  const statusOptions = useMemo(() => {
    const order = ["draft", "to deliver and bill", "to deliver", "to bill", "completed", "closed", "cancelled"];
    const seen = new Set<string>();
    for (const row of rows) {
      const key = statusKey(row.status);
      if (key) seen.add(key);
    }
    const known = order.filter((key) => seen.has(key));
    const extra = [...seen].filter((key) => !order.includes(key));
    return [...known, ...extra].map((key) => ({
      value: key,
      label: copy.statuses[key] || key,
    }));
  }, [rows, copy]);

  const filtered = useMemo(() => {
    const { amount, fromDate, toDate, search } = applied;
    return rows.filter((row) => {
      if (statusFilter !== "all" && statusKey(row.status) !== statusFilter) return false;
      const value = Number(row.amount) || 0;
      if (amount.mode === "exact" && amount.exact !== "") {
        if (Math.abs(value - Number(amount.exact)) > 0.005) return false;
      }
      if (amount.mode === "range") {
        if (amount.min !== "" && value < Number(amount.min)) return false;
        if (amount.max !== "" && value > Number(amount.max)) return false;
      }
      const date = String(row.transaction_date || "");
      if (fromDate && date < fromDate) return false;
      if (toDate && date > toDate) return false;
      if (!matchesQuery([row.name, row.supplier, row.supplier_name, row.company], search)) {
        return false;
      }
      return true;
    });
  }, [rows, statusFilter, applied]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / rowsPerPage));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * rowsPerPage;
  const pageRows = useMemo(
    () => filtered.slice(pageStart, pageStart + rowsPerPage),
    [filtered, pageStart, rowsPerPage]
  );
  const rangeStart = filtered.length === 0 ? 0 : pageStart + 1;
  const rangeEnd = Math.min(pageStart + rowsPerPage, filtered.length);

  const onAmountChange = useCallback((field: keyof AmountFilter, value: string) => {
    setAmountDraft((prev) => ({ ...prev, [field]: value }));
  }, []);

  const applyFilters = useCallback(() => {
    if (amountDraft.mode === "exact" && amountDraft.exact !== "") {
      const value = Number(amountDraft.exact);
      if (!Number.isFinite(value) || value < 0) {
        setFilterError(copy.filterInvalidAmount);
        return;
      }
    }
    if (amountDraft.mode === "range") {
      const min = amountDraft.min === "" ? null : Number(amountDraft.min);
      const max = amountDraft.max === "" ? null : Number(amountDraft.max);
      if (
        (min !== null && (!Number.isFinite(min) || min < 0)) ||
        (max !== null && (!Number.isFinite(max) || max < 0))
      ) {
        setFilterError(copy.filterInvalidAmount);
        return;
      }
      if (min !== null && max !== null && min > max) {
        setFilterError(copy.filterInvalidAmountRange);
        return;
      }
    }
    if (fromDraft && toDraft && fromDraft > toDraft) {
      setFilterError(copy.filterInvalidDateRange);
      return;
    }
    setFilterError("");
    setApplied({
      amount: { ...amountDraft },
      fromDate: fromDraft,
      toDate: toDraft,
      search: searchDraft,
    });
    setPage(1);
  }, [amountDraft, fromDraft, toDraft, searchDraft, copy]);

  const resetFilters = useCallback(() => {
    setStatusFilter("all");
    setAmountDraft(EMPTY_AMOUNT);
    setFromDraft("");
    setToDraft("");
    setSearchDraft("");
    setApplied(EMPTY_APPLIED);
    setFilterError("");
    setRowsPerPage(DEFAULT_ROWS_PER_PAGE);
    setPage(1);
  }, []);

  const openDetails = useCallback(
    async (row: PurchaseOrderListRow) => {
      setDetailRow(row);
      setDetailMeta(null);
      setDetailError("");
      setDetailLoading(true);
      try {
        const detail = await fetchPurchaseOrderDetail(row.name, language);
        setDetailMeta(detail);
      } catch (error) {
        const err = error as { message?: string };
        console.error("[purchase-order:detail] load failed", { message: err?.message ?? null });
        reportClientError({
          scope: "purchase-order:detail",
          message: err?.message || "Purchase order detail load failed",
          detail: error,
        });
        setDetailError(err?.message || copy.detailError);
      } finally {
        setDetailLoading(false);
      }
    },
    [language, copy.detailError]
  );

  /**
   * Submit a draft Purchase Order; the server then raises its linked Purchase
   * Invoice as a draft. Logs one plain console line and reports failures the
   * same way as the rest of the portal (console + Error Log).
   */
  const submitDraft = useCallback(
    async (row: PurchaseOrderListRow) => {
      if (submittingName) return;
      setSubmittingName(row.name);
      try {
        const result = await submitPurchaseOrder(row.name, language);
        console.info(
          `[purchase-order] submitted order=${result.name} docstatus=${result.docstatus} status=${result.status}` +
            ` invoice=${result.purchase_invoice ?? ""} invoiceSubmitted=${result.purchase_invoice_submitted ?? false}` +
            ` invoiceSource=${result.purchase_invoice_source ?? ""} invoiceMessage=${result.purchase_invoice_message ?? ""}`
        );
        if (result.purchase_invoice) {
          toast.success(
            copy.submitDraftSuccess
              .replace("{name}", result.name)
              .replace("{invoice}", result.purchase_invoice)
          );
        } else {
          toast.warning(
            copy.submitDraftNoInvoice
              .replace("{name}", result.name)
              .replace("{reason}", result.purchase_invoice_message || copy.submitDraftError)
          );
          reportClientError({
            scope: "purchase-order:invoice",
            message: `order=${result.name} invoice_refused=${result.purchase_invoice_message || "unknown"}`,
          });
        }
        await load();
      } catch (error) {
        const message = error instanceof Error ? error.message : copy.submitDraftError;
        toast.error(message);
        reportClientError({ scope: "purchase-order:submit", message });
      } finally {
        setSubmittingName("");
      }
    },
    [language, copy, load, submittingName]
  );

  /**
   * Repair path: a submitted order that has no linked Purchase Invoice yet
   * (desk submit before the ERP hook was active, bulk submit, or an older
   * order) gets its draft invoice created from the panel. Server-side the call
   * is idempotent — an existing linked invoice is returned, never a second one.
   */
  const ensureInvoice = useCallback(
    async (row: PurchaseOrderListRow) => {
      if (ensuringName || submittingName) return;
      setEnsuringName(row.name);
      try {
        const result = await ensurePurchaseOrderInvoice(row.name, language);
        console.info(
          `[purchase-order] ensure-invoice order=${result.name} invoice=${result.purchase_invoice ?? ""}` +
            ` invoiceSource=${result.purchase_invoice_source ?? ""} invoiceMessage=${result.purchase_invoice_message ?? ""}`
        );
        if (result.purchase_invoice) {
          toast.success(
            copy.ensureInvoiceSuccess
              .replace("{name}", result.name)
              .replace("{invoice}", result.purchase_invoice)
          );
        } else {
          toast.warning(
            copy.ensureInvoiceNoInvoice.replace(
              "{reason}",
              result.purchase_invoice_message || copy.ensureInvoiceError
            )
          );
          reportClientError({
            scope: "purchase-order:invoice",
            message: `order=${result.name} invoice_refused=${result.purchase_invoice_message || "unknown"}`,
          });
        }
        await load();
      } catch (error) {
        const message = error instanceof Error ? error.message : copy.ensureInvoiceError;
        toast.error(message);
        reportClientError({ scope: "purchase-order:ensure-invoice", message });
      } finally {
        setEnsuringName("");
      }
    },
    [language, copy, load, ensuringName, submittingName]
  );

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-[var(--color-white)]">
          <FiPackage size={20} aria-hidden />
        </span>
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold text-[var(--color-primary)]">{copy.heading}</h1>
          <p className="mt-0.5 truncate text-[13px] text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">
            {copy.subtitle}
          </p>
        </div>
      </header>

      {summary ? (
        <div className="rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <span className="text-[var(--color-primary)]">
              <FiLayers size={16} />
            </span>
            <h2 className="text-[14px] font-semibold text-[var(--color-primary)]">{copy.summaryHeading}</h2>
            <span className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-medium text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-success)]" />
              {copy.summaryHint}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-3">
            <Stat label={copy.summaryTotalRecords} value={String(summary.total ?? rows.length)} tone="blue" />
            <Stat
              label={copy.summaryTotalAmount}
              value={formatAmount(summary.total_amount, currency, language)}
              tone="violet"
            />
            <Stat label={copy.summaryMonth} value={String(summary.this_month_count ?? 0)} tone="green" />
            <Stat
              label={copy.summaryMonthAmount}
              value={formatAmount(summary.this_month_amount, currency, language)}
              tone="blue"
            />
            <Stat
              label={copy.summarySubmitted}
              value={formatAmount(summary.submitted_amount ?? 0, currency, language)}
              tone="green"
            />
            <Stat
              label={copy.summaryLatest}
              value={summary.latest_date ? formatDate(summary.latest_date, language) : copy.summaryNone}
              tone="violet"
            />
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className="grid min-h-[220px] place-items-center rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] px-6 py-10">
          <ShikkhaLoader label={copy.loading} size="md" />
        </div>
      ) : loadError ? (
        <div className="grid min-h-[200px] place-items-center rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] px-6 text-center">
          <div className="flex flex-col items-center gap-3">
            <p className="text-sm text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">{loadError}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_20%,transparent)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--color-primary)] hover:bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))]"
            >
              <FiRotateCcw size={13} /> {copy.retry}
            </button>
          </div>
        </div>
      ) : rows.length === 0 ? (
        <div className="grid min-h-[200px] place-items-center rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] px-6 py-10 text-center">
          <div className="flex max-w-sm flex-col items-center gap-2">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--color-primary)_8%,var(--color-white))] text-[var(--color-primary)]">
              <FiPackage size={22} aria-hidden />
            </span>
            <p className="text-[15px] font-semibold text-[var(--color-primary)]">{copy.emptyTitle}</p>
            <p className="text-[13px] text-[color-mix(in_srgb,var(--color-primary)_56%,transparent)]">{copy.emptyHint}</p>
          </div>
        </div>
      ) : (
        <>
          <ListFilterBar
            copy={copy}
            search={searchDraft}
            onSearchChange={setSearchDraft}
            statusValue={statusFilter}
            statusOptions={statusOptions}
            onStatusChange={(value) => {
              setStatusFilter(value);
              setPage(1);
            }}
            amount={amountDraft}
            onAmountChange={onAmountChange}
            fromDate={fromDraft}
            toDate={toDraft}
            onFromDateChange={setFromDraft}
            onToDateChange={setToDraft}
            onApply={applyFilters}
            onReset={resetFilters}
            error={filterError}
          />

          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3 px-1">
              <h2 className="text-[14px] font-semibold text-[var(--color-primary)]">{copy.listHeading}</h2>
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-[color-mix(in_srgb,var(--color-primary)_8%,var(--color-white))] px-3 py-1.5 text-[11.5px] font-semibold text-[color-mix(in_srgb,var(--color-primary)_64%,transparent)]">
                {copy.totalRecordsLabel}: <b className="text-[var(--color-primary)]">{filtered.length}</b>
              </span>
            </div>

            {filtered.length === 0 ? (
              <div className="grid min-h-[160px] place-items-center rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] px-6 py-8 text-center">
                <div className="flex max-w-sm flex-col items-center gap-2">
                  <p className="text-[14px] font-semibold text-[var(--color-primary)]">{copy.noMatchTitle}</p>
                  <p className="text-[13px] text-[color-mix(in_srgb,var(--color-primary)_56%,transparent)]">{copy.noMatchHint}</p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_20%,transparent)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--color-primary)] hover:bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))]"
                  >
                    <FiRotateCcw size={13} /> {copy.clearFilters}
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-hidden rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] shadow-[0_20px_44px_-34px_color-mix(in_srgb,var(--color-primary)_50%,transparent)]">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[color-mix(in_srgb,var(--color-primary)_10%,transparent)] bg-[color-mix(in_srgb,var(--color-primary)_4%,var(--color-white))]">
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colSl}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colId}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colDate}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colSupplier}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colSchedule}</th>
                        <th className="px-3 py-3 text-right text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colAmount}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colStatus}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colAction}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((row, index) => (
                        <tr
                          key={row.name}
                          className="border-b border-[color-mix(in_srgb,var(--color-primary)_7%,transparent)] last:border-b-0 hover:bg-[color-mix(in_srgb,var(--color-primary)_3%,var(--color-white))]"
                        >
                          <td className="px-3 py-3 text-[12.5px] tabular-nums text-[color-mix(in_srgb,var(--color-primary)_60%,transparent)]">
                            {pageStart + index + 1}
                          </td>
                          <td className="px-3 py-3 text-[12.5px] font-semibold text-[var(--color-primary)]">{row.name}</td>
                          <td className="px-3 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.transaction_date ? formatDate(row.transaction_date, language) : "—"}
                          </td>
                          <td className="max-w-[220px] truncate px-3 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]" title={row.supplier_name || row.supplier || ""}>
                            {row.supplier_name || row.supplier || "—"}
                          </td>
                          <td className="px-3 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.schedule_date ? formatDate(row.schedule_date, language) : "—"}
                          </td>
                          <td className="px-3 py-3 text-right text-[12.5px] tabular-nums text-[var(--color-primary)]">
                            {formatAmount(row.amount, currency, language)}
                          </td>
                          <td className="px-3 py-3">
                            <StatusBadge status={row.status} copy={copy} />
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <div className="flex items-center gap-2">
                              {Number(row.docstatus) === 0 ? (
                                <button
                                  type="button"
                                  onClick={() => void submitDraft(row)}
                                  disabled={submittingName === row.name}
                                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-action)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--color-white)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  <span className="pointer-events-none">
                                    <FiSend size={12} />
                                  </span>
                                  <span className="pointer-events-none">
                                    {submittingName === row.name ? copy.submittingDraft : copy.submitDraft}
                                  </span>
                                </button>
                              ) : null}
                              {Number(row.docstatus) === 1 && !row.purchase_invoice ? (
                                <button
                                  type="button"
                                  onClick={() => void ensureInvoice(row)}
                                  disabled={ensuringName === row.name}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-action)_30%,transparent)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--color-action)] transition hover:bg-[color-mix(in_srgb,var(--color-action)_7%,var(--color-white))] disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  <span className="pointer-events-none">
                                    <FiFilePlus size={12} />
                                  </span>
                                  <span className="pointer-events-none">
                                    {ensuringName === row.name ? copy.ensuringInvoice : copy.ensureInvoice}
                                  </span>
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => void openDetails(row)}
                                className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-action)_30%,transparent)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--color-action)] transition hover:bg-[color-mix(in_srgb,var(--color-action)_7%,var(--color-white))]"
                              >
                                <span className="pointer-events-none">
                                  <FiEye size={12} />
                                </span>
                                <span className="pointer-events-none">{copy.viewDetails}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="border-t border-[color-mix(in_srgb,var(--color-primary)_8%,transparent)]">
                  <ListPagination
                    copy={copy}
                    page={currentPage}
                    pageCount={totalPages}
                    onPageChange={setPage}
                    rangeStart={rangeStart}
                    rangeEnd={rangeEnd}
                    total={filtered.length}
                    rowsPerPage={rowsPerPage}
                    rowsPerPageOptions={ROWS_PER_PAGE_OPTIONS}
                    onRowsPerPageChange={(value) => {
                      setRowsPerPage(value);
                      setPage(1);
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {detailRow ? (
        <DetailSheet
          open
          onClose={() => {
            setDetailRow(null);
            setDetailMeta(null);
            setDetailError("");
          }}
          closeLabel={copy.close}
          eyebrow={copy.detailsHeading}
          title={detailRow.name}
          subtitle={detailMeta?.supplier_name || detailRow.supplier_name || detailRow.supplier || ""}
          icon={<FiPackage size={20} />}
          badges={<StatusBadge status={detailRow.status} copy={copy} />}
          loading={detailLoading}
          loadingText={copy.detailLoading}
          error={detailError}
          errorTitle={copy.detailError}
          sections={detailSections(detailRow, detailMeta, copy, language)}
          document={{
            brand: "Shikkha Chat",
            badges: statusLabel(detailRow.status, copy) ? [statusLabel(detailRow.status, copy)] : [],
            filename: `purchase-order-${detailRow.name}`,
            printLabel: language === "en" ? "Print" : "প্রিন্ট",
            downloadLabel: language === "en" ? "Download" : "ডাউনলোড",
            footerNote: language === "en" ? "Staff copy" : "স্টাফ কপি",
            locale: language === "en" ? "en-GB" : "bn-BD",
            tables:
              detailMeta && detailMeta.items.length
                ? [
                    {
                      title: copy.dSecItems,
                      columns: [copy.colItem, copy.colQty, copy.colRate, copy.colItemAmount, copy.colUom, copy.colWarehouse],
                      rows: detailMeta.items.map((line) => [
                        line.item_name ? `${line.item_code} — ${line.item_name}` : line.item_code,
                        String(line.qty),
                        formatAmount(line.rate, detailMeta.currency || currency, language),
                        formatAmount(line.amount, detailMeta.currency || currency, language),
                        line.uom || "—",
                        line.warehouse || "—",
                      ]),
                    },
                  ]
                : undefined,
          }}
        >
          {detailMeta ? (
            <section className="rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_7%,var(--color-white))] p-4">
              <div className="flex items-center gap-2">
                <span className="text-[var(--color-primary)]">
                  <FiPackage size={15} />
                </span>
                <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">
                  {copy.dSecItems}
                </h3>
              </div>
              {detailMeta.items.length === 0 ? (
                <p className="mt-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_56%,transparent)]">
                  {copy.itemsEmpty}
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[520px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[color-mix(in_srgb,var(--color-primary)_10%,transparent)]">
                        <th className="px-2 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">{copy.colItem}</th>
                        <th className="px-2 py-2 text-right text-[10.5px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">{copy.colQty}</th>
                        <th className="px-2 py-2 text-right text-[10.5px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">{copy.colRate}</th>
                        <th className="px-2 py-2 text-right text-[10.5px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">{copy.colItemAmount}</th>
                        <th className="px-2 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">{copy.colWarehouse}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailMeta.items.map((line, i) => (
                        <tr key={`${line.item_code}-${i}`} className="border-b border-[color-mix(in_srgb,var(--color-primary)_7%,transparent)] last:border-b-0">
                          <td className="px-2 py-2 text-[12px] font-medium text-[var(--color-primary)]">
                            {line.item_code}
                            {line.item_name ? (
                              <span className="ml-1 text-[11.5px] text-[color-mix(in_srgb,var(--color-primary)_60%,transparent)]">
                                {line.item_name}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-2 text-right text-[12px] tabular-nums">{line.qty}</td>
                          <td className="px-2 py-2 text-right text-[12px] tabular-nums">
                            {formatAmount(line.rate, detailMeta.currency || currency, language)}
                          </td>
                          <td className="px-2 py-2 text-right text-[12px] tabular-nums font-semibold">
                            {formatAmount(line.amount, detailMeta.currency || currency, language)}
                          </td>
                          <td className="px-2 py-2 text-[11.5px] text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">{line.warehouse || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}
        </DetailSheet>
      ) : null}
    </section>
  );
}

/** Soft tinted summary tiles (mirrors the Journal Entry / payment-entry cards). */
type StatTone = "violet" | "blue" | "green" | "red";

const STAT_TONES: Record<StatTone, { bg: string; border: string }> = {
  violet: {
    bg: "bg-[color-mix(in_srgb,#7c3aed_10%,var(--color-white))]",
    border: "border-[color-mix(in_srgb,#7c3aed_20%,transparent)]",
  },
  blue: {
    bg: "bg-[color-mix(in_srgb,#2f9bff_10%,var(--color-white))]",
    border: "border-[color-mix(in_srgb,#2f9bff_20%,transparent)]",
  },
  green: {
    bg: "bg-[color-mix(in_srgb,#22c55e_10%,var(--color-white))]",
    border: "border-[color-mix(in_srgb,#22c55e_20%,transparent)]",
  },
  red: {
    bg: "bg-[color-mix(in_srgb,#ef4444_10%,var(--color-white))]",
    border: "border-[color-mix(in_srgb,#ef4444_20%,transparent)]",
  },
};

/** A single summary tile. */
function Stat({ label, value, tone = "blue" }: { label: string; value: string; tone?: StatTone }) {
  const t = STAT_TONES[tone];
  return (
    <div className={`flex flex-col gap-1 rounded-2xl border px-3.5 py-3 ${t.border} ${t.bg}`}>
      <span className="text-[10px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">
        {label}
      </span>
      <span className="truncate text-[14px] font-semibold" title={value}>
        {value}
      </span>
    </div>
  );
}
