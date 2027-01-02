"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FiEye,
  FiLayers,
  FiRotateCcw,
  FiUser,
  FiUserCheck,
  FiUsers,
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
import { fetchHrEmployees } from "@/lib/hr/api";
import { hrListCopyFor, type HrListCopy } from "@/lib/hr/list-copy";
import type { EmployeeRow } from "@/lib/hr/types";
import { formatDate } from "@/lib/payment-entry/format";

function statusKey(status: string | undefined): string {
  return String(status || "").trim().toLowerCase();
}

function statusLabel(status: string | undefined, copy: HrListCopy): string {
  const key = statusKey(status);
  return copy.statuses[key] || status || "—";
}

function employeeTone(key: string): string {
  switch (key) {
    case "active":
      return "var(--color-success)";
    case "inactive":
      return "color-mix(in srgb, var(--color-primary) 42%, var(--color-white))";
    case "suspended":
      return "var(--color-danger)";
    case "left":
      return "var(--color-danger-strong)";
    default:
      return "color-mix(in srgb, var(--color-primary) 55%, var(--color-white))";
  }
}

function StatusBadge({ status, copy }: { status: string | undefined; copy: HrListCopy }) {
  const key = statusKey(status);
  const label = statusLabel(status, copy);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_16%,transparent)] bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))] px-2.5 py-1">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: employeeTone(key) }} />
      <span className="text-[11.5px] font-semibold text-[var(--color-primary)]">{label}</span>
    </span>
  );
}

function detailSections(row: EmployeeRow, copy: HrListCopy, language: string): DetailSection[] {
  const info: DetailRow[] = [
    { label: copy.dId, value: row.name },
    { label: copy.dName, value: row.employee_name || "—" },
    { label: copy.dDesignation, value: row.designation || "—" },
    { label: copy.dDepartment, value: row.department || "—" },
    { label: copy.dCompany, value: row.company || "—" },
    { label: copy.dStatus, value: statusLabel(row.status, copy) },
    { label: copy.dJoining, value: row.date_of_joining ? formatDate(row.date_of_joining, language) : "—" },
  ];
  const contact: DetailRow[] = [
    { label: copy.dCell, value: row.cell_number || "—" },
    { label: copy.dGender, value: row.gender || "—" },
    { label: copy.dUser, value: row.user_id || "—" },
    { label: copy.dCreated, value: row.creation ? formatDate(row.creation, language) : "—" },
  ];

  return [
    { key: "info", title: copy.dSecInfo, icon: <FiUserCheck size={15} />, rows: info },
    { key: "contact", title: copy.dSecContact, icon: <FiUser size={15} />, rows: contact },
  ];
}

/**
 * Right-side "কর্মচারী তালিকা" panel on `/userDashboard/hr/employee`.
 *
 * Mirrors the Sales Order / Journal Entry list panel exactly: summary tiles, a
 * filter toolbar (ফিল্টার), the table and the pagination footer. Rows come from
 * `/api/hr/employees` (the ERP Employee master — the same records the Desk
 * `/desk/hr-setup/employee/view/List` shows). Bump `refreshToken` after
 * creating a new employee to reload.
 */
export default function StaffEmployeeHistoryPanel({
  refreshToken = 0,
}: {
  refreshToken?: number;
}) {
  const { language } = useLanguage();
  const copy = hrListCopyFor(language);

  const [rows, setRows] = useState<EmployeeRow[]>([]);
  const [summary, setSummary] = useState<{ total: number; active: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [detailRow, setDetailRow] = useState<EmployeeRow | null>(null);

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
      const result = await fetchHrEmployees(language);
      const employees = (result.rows ?? []).filter((row) => Boolean(row?.name));
      setRows(employees);
      setSummary(result.summary ?? null);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      reportClientError({
        scope: "hr:employee-list",
        message: err?.message || "Employee list load failed",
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
    const order = ["active", "inactive", "suspended", "left"];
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
      const date = String(row.date_of_joining || "");
      if (fromDate && date < fromDate) return false;
      if (toDate && date > toDate) return false;
      if (
        !matchesQuery(
          [
            row.name,
            row.employee_name,
            row.designation,
            row.department,
            row.company,
            row.user_id,
            row.cell_number,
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

  const summaryDepartments = useMemo(
    () => new Set(rows.map((row) => row.department || "").filter(Boolean)).size,
    [rows]
  );
  const summaryCompanies = useMemo(
    () => new Set(rows.map((row) => row.company || "").filter(Boolean)).size,
    [rows]
  );
  const summaryLatest = useMemo(() => {
    const dates = rows.map((row) => String(row.date_of_joining || "")).filter(Boolean);
    if (!dates.length) return "";
    return dates.reduce((latest, current) => (current > latest ? current : latest), dates[0]);
  }, [rows]);

  const subTitle = summary
    ? `${copy.summaryTotalRecords}: ${summary.total} · ${copy.summaryActive}: ${summary.active}`
    : copy.subtitle;

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-[var(--color-white)]">
          <FiUsers size={20} aria-hidden />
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
            <Stat label={copy.summaryActive} value={String(summary.active ?? 0)} tone="green" />
            <Stat
              label={copy.summaryInactive}
              value={String(Math.max(0, (summary.total ?? 0) - (summary.active ?? 0)))}
              tone="violet"
            />
            <Stat label={copy.summaryDepartments} value={String(summaryDepartments)} tone="blue" />
            <Stat label={copy.summaryCompanies} value={String(summaryCompanies)} tone="green" />
            <Stat
              label={copy.summaryLatest}
              value={summaryLatest ? formatDate(summaryLatest, language) : copy.summaryNone}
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
              <FiUsers size={22} aria-hidden />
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
                <div className="no-scrollbar overflow-x-auto">
                  <table
                    className="w-full min-w-[820px] border-collapse text-left"
                    data-hr-table="employees"
                  >
                    <thead>
                      <tr className="border-b border-[color-mix(in_srgb,var(--color-primary)_10%,transparent)] bg-[color-mix(in_srgb,var(--color-primary)_4%,var(--color-white))]">
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colSl}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colId}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colName}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colDesignation}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colDepartment}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colCompany}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colJoining}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colStatus}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colUser}</th>
                        <th className="px-2 py-3 text-[11px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)]">{copy.colAction}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((row, index) => (
                        <tr
                          key={row.name}
                          data-employee-row={row.name}
                          className="border-b border-[color-mix(in_srgb,var(--color-primary)_7%,transparent)] last:border-b-0 hover:bg-[color-mix(in_srgb,var(--color-primary)_3%,var(--color-white))]"
                        >
                          <td className="px-2 py-3 text-[12.5px] tabular-nums text-[color-mix(in_srgb,var(--color-primary)_60%,transparent)]">
                            {pageStart + index + 1}
                          </td>
                          <td className="whitespace-nowrap px-2 py-3 text-[12.5px] font-semibold text-[var(--color-primary)]">{row.name}</td>
                          <td className="max-w-[150px] truncate px-2 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]" title={row.employee_name || ""}>
                            {row.employee_name || "—"}
                          </td>
                          <td className="px-2 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.designation || "—"}
                          </td>
                          <td className="px-2 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.department || "—"}
                          </td>
                          <td className="max-w-[150px] truncate px-2 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]" title={row.company || ""}>
                            {row.company || "—"}
                          </td>
                          <td className="whitespace-nowrap px-2 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]">
                            {row.date_of_joining ? formatDate(row.date_of_joining, language) : "—"}
                          </td>
                          <td className="whitespace-nowrap px-2 py-3">
                            <StatusBadge status={row.status} copy={copy} />
                          </td>
                          <td className="max-w-[150px] truncate px-2 py-3 text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_72%,transparent)]" title={row.user_id || ""}>
                            {row.user_id || "—"}
                          </td>
                          <td className="whitespace-nowrap px-2 py-3">
                            <button
                              type="button"
                              onClick={() => setDetailRow(row)}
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
          icon={<FiUsers size={20} />}
          badges={<StatusBadge status={detailRow.status} copy={copy} />}
          sections={detailSections(detailRow, copy, language)}
          document={{
            brand: "Shikkha Chat",
            badges: statusLabel(detailRow.status, copy) ? [statusLabel(detailRow.status, copy)] : [],
            filename: `employee-${detailRow.name}`,
            printLabel: language === "en" ? "Print" : "প্রিন্ট",
            downloadLabel: language === "en" ? "Download" : "ডাউনলোড",
            footerNote: language === "en" ? "Staff copy" : "স্টাফ কপি",
            locale: language === "en" ? "en-GB" : "bn-BD",
          }}
        />
      ) : null}
    </section>
  );
}

/** Soft tinted summary tiles (mirrors the Sales Order / Journal Entry cards). */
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
