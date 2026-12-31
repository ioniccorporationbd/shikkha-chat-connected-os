"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FiCalendar, FiEye, FiLayers, FiRotateCcw, FiUser } from "react-icons/fi";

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
import { fetchHrLeaveApplications, updateHrLeaveApplicationStatus } from "@/lib/hr/api";
import { toast } from "@/lib/ui/toast";
import { hrLeaveListCopyFor, type HrLeaveListCopy } from "@/lib/hr/leave-list-copy";
import type { LeaveApplicationRow } from "@/lib/hr/types";
import { formatDate } from "@/lib/payment-entry/format";

function statusKey(status: string | undefined): string {
  return String(status || "").trim().toLowerCase();
}

function statusLabel(status: string | undefined, copy: HrLeaveListCopy): string {
  const key = statusKey(status);
  return copy.statuses[key] || status || "—";
}

function leaveTone(key: string): string {
  switch (key) {
    case "approved":
      return "var(--color-success)";
    case "rejected":
      return "var(--color-danger)";
    case "cancelled":
      return "var(--color-danger-strong)";
    case "open":
      return "var(--color-action)";
    default:
      return "color-mix(in srgb, var(--color-primary) 55%, var(--color-white))";
  }
}

function StatusBadge({ status, copy }: { status: string | undefined; copy: HrLeaveListCopy }) {
  const key = statusKey(status);
  const label = statusLabel(status, copy);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_16%,transparent)] bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))] px-2.5 py-1">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: leaveTone(key) }} />
      <span className="text-[11.5px] font-semibold text-[var(--color-primary)]">{label}</span>
    </span>
  );
}

function detailSections(
  row: LeaveApplicationRow,
  copy: HrLeaveListCopy,
  language: string
): DetailSection[] {
  const info: DetailRow[] = [
    { label: copy.dId, value: row.name },
    { label: copy.dEmployee, value: row.employee || "—" },
    { label: copy.dEmployeeName, value: row.employee_name || "—" },
    { label: copy.dLeaveType, value: row.leave_type || "—" },
    { label: copy.dFrom, value: row.from_date ? formatDate(row.from_date, language) : "—" },
    { label: copy.dTo, value: row.to_date ? formatDate(row.to_date, language) : "—" },
    {
      label: copy.dDays,
      value: row.total_leave_days === undefined || row.total_leave_days === null
        ? "—"
        : String(row.total_leave_days),
    },
    { label: copy.dHalfDay, value: row.half_day ? "1" : "0" },
  ];
  const approval: DetailRow[] = [
    { label: copy.dStatus, value: statusLabel(row.status, copy) },
    { label: copy.dApprover, value: row.leave_approver || "—" },
    { label: copy.dApproverName, value: row.leave_approver_name || "—" },
    {
      label: copy.dPostingDate,
      value: row.posting_date ? formatDate(row.posting_date, language) : "—",
    },
    { label: copy.dCompany, value: row.company || "—" },
    { label: copy.dCreated, value: row.creation ? formatDate(row.creation, language) : "—" },
  ];

  return [
    { key: "info", title: copy.dSecInfo, icon: <FiCalendar size={15} />, rows: info },
    { key: "approval", title: copy.dSecApproval, icon: <FiUser size={15} />, rows: approval },
  ];
}

/**
 * Right-side "ছুটির আবেদন তালিকা" panel on `/userDashboard/hr/leave-application`.
 *
 * Mirrors the Employee / Sales Order list panel: summary tiles, filter toolbar
 * (ফিল্টার), the table and the pagination footer, with a details sheet per row.
 * Rows come from `/api/hr/leave-applications` (the ERP Leave Application table —
 * the same records the Desk `/desk/leaves/leave-application` list shows).
 */
export default function StaffLeaveApplicationHistoryPanel({
  refreshToken = 0,
}: {
  refreshToken?: number;
}) {
  const { language } = useLanguage();
  const copy = hrLeaveListCopyFor(language);

  const [rows, setRows] = useState<LeaveApplicationRow[]>([]);
  const [summary, setSummary] = useState<{
    total: number;
    open: number;
    approved: number;
    rejected: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [detailRow, setDetailRow] = useState<LeaveApplicationRow | null>(null);
  const [statusDraft, setStatusDraft] = useState<string>("");
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState("");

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
      const result = await fetchHrLeaveApplications(language);
      const applications = (result.rows ?? []).filter((row) => Boolean(row?.name));
      setRows(applications);
      setSummary(result.summary ?? null);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      reportClientError({
        scope: "hr:leave-application-list",
        message: err?.message || "Leave application list load failed",
        detail: error,
      });
      setLoadError(err?.message || copy.loadFailed);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [language, copy.loadFailed]);

  const saveLeaveStatus = useCallback(async () => {
    if (!detailRow || statusSaving) return;
    if (statusDraft !== "Approved" && statusDraft !== "Rejected") {
      setStatusError(copy.suInvalid);
      return;
    }
    setStatusSaving(true);
    setStatusError("");
    try {
      const result = await updateHrLeaveApplicationStatus(
        { name: detailRow.name, status: statusDraft },
        language
      );
      const updated = result?.row;
      if (!updated?.name) throw new Error(copy.suFailed);
      setRows((prev) => prev.map((r) => (r.name === updated.name ? { ...r, ...updated } : r)));
      setDetailRow((prev) => (prev && prev.name === updated.name ? { ...prev, ...updated } : prev));
      setSummary((prev) => {
        if (!prev) return prev;
        const from = statusKey(detailRow.status);
        const to = statusKey(updated.status);
        const next = { ...prev };
        if (from === "open") next.open = Math.max(0, next.open - 1);
        if (from === "approved") next.approved = Math.max(0, next.approved - 1);
        if (from === "rejected") next.rejected = Math.max(0, next.rejected - 1);
        if (to === "open") next.open += 1;
        if (to === "approved") next.approved += 1;
        if (to === "rejected") next.rejected += 1;
        return next;
      });
      toast.success(copy.suSuccess);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      reportClientError({
        scope: "hr:leave-application-status",
        message: err?.message || "Leave status update failed",
        detail: error,
      });
      const message = err?.message || copy.suFailed;
      setStatusError(message);
      toast.error(message);
    } finally {
      setStatusSaving(false);
    }
  }, [detailRow, statusDraft, statusSaving, language, copy]);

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
    const order = ["open", "approved", "rejected", "cancelled"];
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
    const { fromDate, toDate, search } = applied;
    return rows.filter((row) => {
      if (statusFilter !== "all" && statusKey(row.status) !== statusFilter) return false;
      const date = String(row.from_date || "");
      if (fromDate && date < fromDate) return false;
      if (toDate && date > toDate) return false;
      if (
        !matchesQuery(
          [
            row.name,
            row.employee,
            row.employee_name,
            row.leave_type,
            row.leave_approver,
            row.leave_approver_name,
            row.company,
            row.description,
          ],
          search
        )
      ) {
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

  const summaryTotalDays = useMemo(
    () =>
      rows.reduce((total, row) => total + (Number(row.total_leave_days) || 0), 0),
    [rows]
  );
  const summaryLatest = useMemo(() => {
    const dates = rows.map((row) => String(row.posting_date || "")).filter(Boolean);
    if (!dates.length) return "";
    return dates.reduce((latest, current) => (current > latest ? current : latest), dates[0]);
  }, [rows]);

  const subTitle = summary
    ? `${copy.summaryTotalRecords}: ${summary.total} · ${copy.summaryOpen}: ${summary.open} · ${copy.summaryApproved}: ${summary.approved}`
    : copy.subtitle;

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-[var(--color-white)]">
          <FiCalendar size={20} aria-hidden />
        </span>
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold text-[var(--color-primary)]">{copy.heading}</h1>
          <p className="mt-0.5 truncate text-[13px] text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">
            {subTitle}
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
            <Stat label={copy.summaryOpen} value={String(summary.open ?? 0)} tone="violet" />
            <Stat label={copy.summaryApproved} value={String(summary.approved ?? 0)} tone="green" />
            <Stat label={copy.summaryRejected} value={String(summary.rejected ?? 0)} tone="red" />
            <Stat label={copy.summaryTotalDays} value={String(summaryTotalDays)} tone="blue" />
            <Stat
              label={copy.summaryLatest}
              value={summaryLatest ? formatDate(summaryLatest, language) : copy.summaryNone}
              tone="green"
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
              <FiCalendar size={22} aria-hidden />
            </span>
            <p className="text-[15px] font-semibold text-[var(--color-primary)]">{copy.emptyTitle}</p>
            <p className="text-[13px] text-[color-mix(in_srgb,var(--color-primary)_56%,transparent)]">{copy.emptyHint}</p>
          </div>
        </div>
      ) : (
        <>
          <ListFilterBar
            copy={copy}
            showAmount={false}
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
                  <table
                    className="w-full min-w-[980px] border-collapse text-left"
                    data-hr-table="leave-applications"
                  >
                    <thead>
                      <tr className="border-b border-[color-mix(in_srgb,var(--color-primary)_10%,transparent)] bg-[color-mix(in_srgb,var(--color-primary)_4%,var(--color-white))]">
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colSl}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colId}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colEmployee}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colEmployeeName}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colLeaveType}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colFrom}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colTo}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colDays}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colStatus}</th>
                        <th className="px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colAction}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((row, index) => (
                        <tr
                          key={row.name}
                          data-leave-row={row.name}
                          className="border-b border-[color-mix(in_srgb,var(--color-primary)_7%,transparent)] last:border-b-0 hover:bg-[color-mix(in_srgb,var(--color-primary)_3%,var(--color-white))]"
                        >
                          <td className="px-3 py-3 text-[12.5px] tabular-nums text-[color-mix(in_srgb,var(--color-primary)_60%,transparent)]">
                            {pageStart + index + 1}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-[12.5px] font-semibold text-[var(--color-primary)]">{row.name}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.employee || "—"}
                          </td>
                          <td className="max-w-[150px] truncate px-3 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]" title={row.employee_name || ""}>
                            {row.employee_name || "—"}
                          </td>
                          <td className="max-w-[150px] truncate px-3 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]" title={row.leave_type || ""}>
                            {row.leave_type || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.from_date ? formatDate(row.from_date, language) : "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.to_date ? formatDate(row.to_date, language) : "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-[12.5px] tabular-nums text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.total_leave_days === undefined || row.total_leave_days === null
                              ? "—"
                              : row.total_leave_days}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <StatusBadge status={row.status} copy={copy} />
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <button
                              type="button"
                              onClick={() => {
                                setDetailRow(row);
                                setStatusDraft(
                                  statusKey(row.status) === "rejected" ? "Rejected" : "Approved"
                                );
                                setStatusError("");
                              }}
                              className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-action)_30%,transparent)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--color-action)] transition hover:bg-[color-mix(in_srgb,var(--color-action)_7%,var(--color-white))]"
                            >
                              <span className="pointer-events-none">
                                <FiEye size={12} />
                              </span>
                              <span className="pointer-events-none">{copy.viewDetails}</span>
                            </button>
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
          onClose={() => setDetailRow(null)}
          closeLabel={copy.close}
          eyebrow={copy.detailsHeading}
          title={detailRow.name}
          subtitle={detailRow.employee_name || ""}
          icon={<FiCalendar size={20} />}
          badges={<StatusBadge status={detailRow.status} copy={copy} />}
          sections={detailSections(detailRow, copy, language)}
          document={{
            brand: "Shikkha Chat",
            badges: statusLabel(detailRow.status, copy) ? [statusLabel(detailRow.status, copy)] : [],
            filename: `leave-application-${detailRow.name}`,
            printLabel: language === "en" ? "Print" : "প্রিন্ট",
            downloadLabel: language === "en" ? "Download" : "ডাউনলোড",
            footerNote: language === "en" ? "Staff copy" : "স্টাফ কপি",
            locale: language === "en" ? "en-GB" : "bn-BD",
          }}
        >
          <section className="rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_5%,var(--color-white))] px-4 py-3">
            <h3 className="text-[10px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">
              {copy.dDescription}
            </h3>
            <p
              data-leave-description=""
              className="mt-1 whitespace-pre-wrap break-words text-[13px] font-medium text-[var(--color-primary)]"
            >
              {detailRow.description?.trim() ? detailRow.description : "—"}
            </p>
          </section>

          <section
            data-leave-status-form=""
            className="rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--color-secondary)_5%,var(--color-white))] px-4 py-3"
          >
            <h3 className="text-[10px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">
              {copy.suHeading}
            </h3>
            {Number(detailRow.docstatus ?? 0) === 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor="leave-status-select">
                  {copy.suLabel}
                </label>
                <select
                  id="leave-status-select"
                  data-leave-status-select=""
                  value={statusDraft}
                  disabled={statusSaving}
                  onChange={(event) => setStatusDraft(event.target.value)}
                  className="h-9 min-w-[150px] rounded-xl border border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] bg-[var(--color-white)] px-3 text-[12.5px] font-semibold text-[var(--color-primary)] outline-none focus:border-[var(--color-action)] disabled:opacity-60"
                >
                  <option value="Approved">{copy.statuses.approved}</option>
                  <option value="Rejected">{copy.statuses.rejected}</option>
                </select>
                <button
                  type="button"
                  data-leave-status-submit=""
                  disabled={statusSaving}
                  onClick={() => void saveLeaveStatus()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--color-action)] px-3.5 text-[12.5px] font-semibold text-[var(--color-white)] transition hover:opacity-90 disabled:opacity-60"
                >
                  {statusSaving ? copy.suSaving : copy.suSave}
                </button>
              </div>
            ) : (
              <p className="mt-1 text-[12.5px] font-medium text-[color-mix(in_srgb,var(--color-primary)_60%,transparent)]">
                {copy.suLocked}
              </p>
            )}
            {statusError ? (
              <p
                data-leave-status-error=""
                role="alert"
                className="mt-2 text-[12px] font-semibold text-[var(--color-danger)]"
              >
                {statusError}
              </p>
            ) : null}
          </section>
        </DetailSheet>
      ) : null}
    </section>
  );
}

/** Soft tinted summary tiles (mirrors the Employee / Sales Order cards). */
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
