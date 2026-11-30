"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FiArrowLeft, FiBookOpen, FiEdit2, FiPlus, FiRefreshCw, FiTrash2, FiX } from "react-icons/fi";

import DashboardSelect from "@/components/dashboard/DashboardSelect";
import AccountSearchInput from "@/components/dashboard/journal/AccountSearchInput";
import ShikkhaLoader from "./ShikkhaLoader";
import StaffJournalEntryHistoryPanel from "./StaffJournalEntryHistoryPanel";
import { formatAmount } from "@/lib/expense-claim/format";
import { todayLocalIso } from "@/lib/format/datetime";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import {
  createJournalEntry,
  fetchJournalEntryContext,
  fetchJournalParties,
} from "@/lib/journal-entry/api";
import type {
  JournalEntryCreateInput,
  JournalEntryFormContext,
  SelectOption,
} from "@/lib/journal-entry/types";
import { reportClientError } from "@/lib/log/report-error";
import { toast } from "@/lib/ui/toast";

interface DraftRow {
  id: string;
  account: string;
  partyType: string; // "" | "Supplier" | "Customer"
  party: string;
  debit: string;
  credit: string;
  costCenter: string;
}

let rowSeq = 0;
function newRow(): DraftRow {
  rowSeq += 1;
  return {
    id: `je-row-${rowSeq}`,
    account: "",
    partyType: "",
    party: "",
    debit: "",
    credit: "",
    costCenter: "",
  };
}

const toNumber = (value: string): number => {
  const parsed = Number((value || "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

export default function StaffJournalEntryView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = copyFor(language);

  const [context, setContext] = useState<JournalEntryFormContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [company, setCompany] = useState("");
  const [voucherType, setVoucherType] = useState("Journal Entry");
  const [postingDate, setPostingDate] = useState(todayLocalIso());
  const [title, setTitle] = useState("");
  const [remark, setRemark] = useState("");
  const [costCenter, setCostCenter] = useState("");
  const [rows, setRows] = useState<DraftRow[]>(() => [newRow(), newRow()]);
  const [editingRow, setEditingRow] = useState<DraftRow | null>(null);

  const [partyCache, setPartyCache] = useState<Record<string, SelectOption[]>>({});
  const [submitting, setSubmitting] = useState(false);
  // The create form is collapsed by default; the header "Create journal entry"
  // button reveals it and it closes again after a successful create.
  const [formOpen, setFormOpen] = useState(false);
  // Bumped after a successful create so the right-side history table reloads.
  const [historyToken, setHistoryToken] = useState(0);

  const loadContext = useCallback(
    async (targetCompany?: string) => {
      setLoading(true);
      setLoadError("");
      try {
        const data = await fetchJournalEntryContext(targetCompany, language);
        setContext(data);
        // Diagnose an empty row-2 (Payable): if neither the dedicated
        // `account_type like %Payable%` list nor the postable pool yields a
        // Payable account, report the counts to the ERP Error Log so it can be
        // inspected at desk/system/error-log without guessing.
        const payDedicated = data.payable_accounts?.length || 0;
        const payPool = (data.accounts || []).filter((account) =>
          (account.account_type || "").toLowerCase().includes("payable")
        ).length;
        if (payDedicated === 0 && payPool === 0) {
          reportClientError({
            scope: "journal-entry:context",
            message: `row-2 Payable list is empty — accounts=${(data.accounts || []).length}, payable_api=${payDedicated}, payable_pool=${payPool}, company=${data.company}`,
          });
        }
        // Browser-console visibility (clause 4): shows exactly what the API
        // returned for the dropdowns the moment the form loads.
        console.info("[journal-entry] context loaded", {
          accounts: (data.accounts || []).length,
          payable_accounts: payDedicated,
          cost_centers: (data.cost_centers || []).length,
          company: data.company,
        });
        setCompany((prev) => prev || data.company);
        setVoucherType((prev) => prev || data.voucher_types[0]?.value || "Journal Entry");
      } catch (error) {
        setLoadError(copy.loadError);
        reportClientError({
          scope: "journal-entry:context",
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        setLoading(false);
      }
    },
    [language, copy.loadError]
  );

  useEffect(() => {
    void loadContext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  const ensureParties = useCallback(
    async (partyType: string) => {
      if (!partyType || partyCache[partyType]) return;
      try {
        const options = await fetchJournalParties(partyType, language);
        setPartyCache((prev) => ({ ...prev, [partyType]: options }));
      } catch (error) {
        reportClientError({
          scope: "journal-entry:parties",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
    [partyCache, language]
  );

  const updateRow = (id: string, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  // Mirror the first row's Debit into the second row's Credit so a simple
  // two-line entry balances as the user types. Only the 2nd row's credit is
  // driven by the 1st row's debit — the account/party/totals logic is untouched.
  const onDebitChange = (id: string, value: string) => {
    setRows((prev) => {
      const next = prev.map((row) => (row.id === id ? { ...row, debit: value } : row));
      if (next.length > 1 && id === prev[0]?.id) {
        next[1] = { ...next[1], credit: value };
      }
      return next;
    });
  };

  const onAccountChange = (id: string, account: string) => {
    // Party type is always chosen by the user — never auto-filled from the account.
    setRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, account, partyType: "", party: "" } : row))
    );
  };

  // "সারি যোগ করুন" (Add row) appends a fresh line; "সারি মুছুন" removes one but
  // never drops below the two balanced lines the entry needs.
  const addRow = () => {
    setRows((prev) => [...prev, newRow()]);
  };

  const removeRow = (id: string) => {
    setRows((prev) => (prev.length <= 2 ? prev : prev.filter((row) => row.id !== id)));
  };

  // "edit option": open a single row in a modal to change its fields, then save
  // back into the same row (purely additive — inline editing stays available).
  const openEdit = (row: DraftRow) => setEditingRow({ ...row });
  const patchEdit = (patch: Partial<DraftRow>) =>
    setEditingRow((prev) => (prev ? { ...prev, ...patch } : prev));
  const saveEdit = () => {
    setRows((prev) =>
      prev.map((row) => (editingRow && row.id === editingRow.id ? editingRow : row))
    );
    setEditingRow(null);
  };

  const onPartyTypeChange = (id: string, partyType: string) => {
    setRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, partyType, party: "" } : row))
    );
    if (partyType) void ensureParties(partyType);
  };

  const resetForm = () => {
    setTitle("");
    setRemark("");
    setCostCenter("");
    setRows([newRow(), newRow()]);
  };

  const totals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const row of rows) {
      debit += toNumber(row.debit);
      credit += toNumber(row.credit);
    }
    return { debit, credit, diff: Math.round((debit - credit) * 100) / 100 };
  }, [rows]);
  const balanced = totals.debit > 0 && Math.abs(totals.diff) < 0.005;

  // Every account cell draws from the SAME full ledger list the desk
  // `accounts/account` view shows — `context.accounts` is the company's
  // postable (non-group) ledger, each row carrying its `account_type`.
  const accountOptions: SelectOption[] = useMemo(
    () => (context?.accounts || []).map((account) => ({ value: account.value, label: account.label })),
    [context]
  );
  // Party Type / Party are meaningful only for receivable/payable ledgers. The
  // eligibility comes straight from the selected Account's `account_type`
  // field (e.g. "Employee Advances - MSL" -> account_type "Payable"), so no
  // extra request is needed — the value is already in `context.accounts`.
  const accountTypeOf = useCallback(
    (accountName: string): string =>
      (context?.accounts.find((account) => account.value === accountName)?.account_type || "")
        .trim()
        .toLowerCase(),
    [context]
  );
  const rowNeedsParty = (accountName: string): boolean => {
    const type = accountTypeOf(accountName);
    return type === "payable" || type === "receivable";
  };
  const costCenterOptions: SelectOption[] = useMemo(
    () =>
      (context?.cost_centers || []).map((center) => ({ value: center.value, label: center.label })),
    [context]
  );
  const partyTypeOptions: SelectOption[] = useMemo(
    () => (context?.party_types || []).map((type) => ({ value: type.value, label: type.label })),
    [context]
  );
  const vendorOptions: SelectOption[] = useMemo(
    () => (context?.companies || []).map((option) => ({ value: option.value, label: option.label })),
    [context]
  );
  const voucherOptions: SelectOption[] = useMemo(
    () => context?.voucher_types || [{ value: "Journal Entry", label: "Journal Entry" }],
    [context]
  );

  const validate = (): string | null => {
    if (!company) return copy.errCompany;
    if (!postingDate) return copy.errDate;
    if (costCenterOptions.length > 0 && !costCenter) return copy.errCostCenter;
    const filled = rows.filter((row) => row.account || toNumber(row.debit) > 0 || toNumber(row.credit) > 0);
    if (filled.length < 2) return copy.errRows;
    for (const row of filled) {
      if (!row.account) return copy.errAccount;
      const debit = toNumber(row.debit);
      const credit = toNumber(row.credit);
      if ((debit > 0 && credit > 0) || (debit <= 0 && credit <= 0)) return copy.errDebitCredit;
      const type = (context?.accounts.find((account) => account.value === row.account)?.account_type || "")
        .trim()
        .toLowerCase();
      if ((type === "payable" || type === "receivable") && !row.partyType) return copy.errPartyType;
      if (row.partyType && !row.party) return copy.errParty;
    }
    if (!balanced) return copy.errBalance;
    return null;
  };

  const onSubmit = async () => {
    const problem = validate();
    if (problem) {
      toast.error(problem);
      return;
    }

    const currency = context?.currency || "BDT";
    void currency;
    setSubmitting(true);
    try {
      const payload: JournalEntryCreateInput = {
        company,
        voucher_type: voucherType,
        posting_date: postingDate,
        title: title.trim() || undefined,
        remark: remark.trim() || undefined,
        accounts: rows
          .filter((row) => row.account)
          .map((row) => ({
            account: row.account,
            party_type: rowNeedsParty(row.account) ? row.partyType || undefined : undefined,
            party: rowNeedsParty(row.account) && row.partyType ? row.party : undefined,
            debit: toNumber(row.debit),
            credit: toNumber(row.credit),
            cost_center: costCenter || undefined,
          })),
      };
      const result = await createJournalEntry(payload, language);
      toast.success(copy.success.replace("{name}", result.name));
      setTitle("");
      setRemark("");
      setRows([newRow(), newRow()]);
      setHistoryToken((token) => token + 1);
      setFormOpen(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : copy.submitError;
      toast.error(message);
      reportClientError({ scope: "journal-entry:create", message });
    } finally {
      setSubmitting(false);
    }
  };

  const currency = context?.currency || "BDT";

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
        <div className="flex items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-action-tint)] text-[var(--color-action)]">
            <FiBookOpen size={20} />
          </span>
          <div>
            <h1 className="text-[19px] font-semibold leading-tight text-[var(--color-ink)]">
              {copy.title}
            </h1>
            <p className="mt-0.5 text-[13px] text-[var(--color-muted)]">{copy.subtitle}</p>
          </div>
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
              <FiPlus size={14} /> {copy.submit}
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
      {/* Entry details */}
      <section className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5">
        <h2 className="mb-4 text-[15px] font-semibold text-[var(--color-ink)]">{copy.detailsHeading}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={copy.fTitle} className="sm:col-span-2">
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={copy.fTitlePlaceholder}
              className={inputClass}
            />
          </Field>
          <Field label={copy.fVoucherType}>
            <DashboardSelect
              value={voucherType}
              onChange={setVoucherType}
              options={voucherOptions}
              ariaLabel={copy.fVoucherType}
            />
          </Field>
          <Field label={copy.fCompany}>
            <DashboardSelect
              value={company}
              onChange={(value) => {
                setCompany(value);
                void loadContext(value);
              }}
              options={vendorOptions}
              ariaLabel={copy.fCompany}
            />
          </Field>
          <Field label={copy.fPostingDate}>
            <input
              type="date"
              value={postingDate}
              onChange={(event) => setPostingDate(event.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label={copy.fCostCenter}>
            <DashboardSelect
              value={costCenter}
              onChange={setCostCenter}
              options={costCenterOptions}
              placeholder={copy.selectCostCenter}
              ariaLabel={copy.fCostCenter}
            />
          </Field>
        </div>
      </section>

      {/* Accounts */}
      <section className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold text-[var(--color-ink)]">{copy.accountsHeading}</h2>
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
                <th className="whitespace-nowrap px-2 py-2">{copy.colAccount}</th>
                <th className="whitespace-nowrap px-2 py-2">{copy.colPartyType}</th>
                <th className="whitespace-nowrap px-2 py-2">{copy.colParty}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{copy.colDebit}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{copy.colCredit}</th>
                <th className="whitespace-nowrap px-2 py-2 text-right">{copy.colAction}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-[var(--color-line)] align-top">
                  <td className="min-w-[240px] px-2 py-2">
                    <AccountSearchInput
                      value={row.account}
                      onChange={(value) => onAccountChange(row.id, value)}
                      options={accountOptions}
                      placeholder={copy.selectAccount}
                      ariaLabel={copy.colAccount}
                      emptyLabel={copy.noAccounts}
                    />
                  </td>
                  <td className="min-w-[150px] px-2 py-2">
                    {rowNeedsParty(row.account) ? (
                      <DashboardSelect
                        value={row.partyType}
                        onChange={(value) => onPartyTypeChange(row.id, value)}
                        options={partyTypeOptions}
                        placeholder={copy.selectPartyType}
                        ariaLabel={copy.colPartyType}
                        portal
                      />
                    ) : (
                      <span className="inline-block px-1 py-2 text-[13px] text-[var(--color-muted)]">—</span>
                    )}
                  </td>
                  <td className="min-w-[170px] px-2 py-2">
                    {rowNeedsParty(row.account) ? (
                      <DashboardSelect
                        value={row.party}
                        onChange={(value) => updateRow(row.id, { party: value })}
                        options={partyCache[row.partyType] || []}
                        placeholder={copy.selectParty}
                        ariaLabel={copy.colParty}
                        disabled={!row.partyType}
                        portal
                      />
                    ) : (
                      <span className="inline-block px-1 py-2 text-[13px] text-[var(--color-muted)]">—</span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right">
                    <input
                      inputMode="decimal"
                      value={row.debit}
                      onChange={(event) => onDebitChange(row.id, event.target.value)}
                      placeholder="0"
                      className={`${inputClass} w-24 text-right`}
                    />
                  </td>
                  <td className="px-2 py-2 text-right">
                    <input
                      inputMode="decimal"
                      value={row.credit}
                      onChange={(event) => updateRow(row.id, { credit: event.target.value })}
                      placeholder="0"
                      className={`${inputClass} w-24 text-right`}
                    />
                  </td>
                  <td className="px-2 py-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        aria-label={copy.editRow}
                        title={copy.editRow}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--color-action)] transition hover:bg-[var(--color-action-tint)]"
                      >
                        <FiEdit2 size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeRow(row.id)}
                        disabled={rows.length <= 2}
                        aria-label={copy.removeRow}
                        title={copy.removeRow}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--color-muted)] transition hover:bg-[var(--color-action-tint)] hover:text-[var(--color-danger,#dc2626)] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <FiTrash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals + submit */}
        <div className="mt-4 flex flex-col gap-3 border-t border-[var(--color-line)] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-[13px]">
            <span className="text-[var(--color-muted)]">
              {copy.totalDebit}{" "}
              <b className="text-[var(--color-ink)]">{formatAmount(totals.debit, currency, language)}</b>
            </span>
            <span className="text-[var(--color-muted)]">
              {copy.totalCredit}{" "}
              <b className="text-[var(--color-ink)]">{formatAmount(totals.credit, currency, language)}</b>
            </span>
            <span className={balanced ? "text-[var(--color-success,#16a34a)]" : "text-[var(--color-danger,#dc2626)]"}>
              {copy.difference}{" "}
              <b>{formatAmount(totals.diff, currency, language)}</b>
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
              disabled={submitting || !balanced}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--color-action)] px-5 py-2.5 text-[13.5px] font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? copy.submitting : copy.submit}
            </button>
          </div>
        </div>
      </section>
        </>
      ) : null}

      <StaffJournalEntryHistoryPanel refreshToken={historyToken} />

      {editingRow ? (
        <div
          className="fixed inset-0 z-[90] grid place-items-center bg-black/40 p-4"
          onClick={() => setEditingRow(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="mb-4 text-[15px] font-semibold text-[var(--color-ink)]">{copy.editRowTitle}</h3>
            <div className="grid gap-4">
              <Field label={copy.colAccount}>
                <AccountSearchInput
                  value={editingRow.account}
                  onChange={(value) => patchEdit({ account: value, partyType: "", party: "" })}
                  options={accountOptions}
                  placeholder={copy.selectAccount}
                  ariaLabel={copy.colAccount}
                  emptyLabel={copy.noAccounts}
                />
              </Field>
              {rowNeedsParty(editingRow.account) ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={copy.colPartyType}>
                    <DashboardSelect
                      value={editingRow.partyType}
                      onChange={(value) => {
                        patchEdit({ partyType: value, party: "" });
                        if (value) void ensureParties(value);
                      }}
                      options={partyTypeOptions}
                      placeholder={copy.selectPartyType}
                      ariaLabel={copy.colPartyType}
                      portal
                    />
                  </Field>
                  <Field label={copy.colParty}>
                    <DashboardSelect
                      value={editingRow.party}
                      onChange={(value) => patchEdit({ party: value })}
                      options={partyCache[editingRow.partyType] || []}
                      placeholder={copy.selectParty}
                      ariaLabel={copy.colParty}
                      disabled={!editingRow.partyType}
                      portal
                    />
                  </Field>
                </div>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={copy.colDebit}>
                  <input
                    inputMode="decimal"
                    value={editingRow.debit}
                    onChange={(event) => patchEdit({ debit: event.target.value })}
                    placeholder="0"
                    className={`${inputClass} text-right`}
                  />
                </Field>
                <Field label={copy.colCredit}>
                  <input
                    inputMode="decimal"
                    value={editingRow.credit}
                    onChange={(event) => patchEdit({ credit: event.target.value })}
                    placeholder="0"
                    className={`${inputClass} text-right`}
                  />
                </Field>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="inline-flex items-center justify-center rounded-full border border-[var(--color-line)] px-4 py-2 text-[13px] font-semibold text-[var(--color-muted)] transition hover:bg-[var(--color-action-tint)]"
              >
                {copy.cancel}
              </button>
              <button
                type="button"
                onClick={saveEdit}
                className="inline-flex items-center justify-center rounded-full bg-[var(--color-action)] px-4 py-2 text-[13px] font-semibold text-white transition hover:opacity-90"
              >
                {copy.save}
              </button>
            </div>
          </div>
        </div>
      ) : null}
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
  title: string;
  subtitle: string;
  back: string;
  loading: string;
  loadError: string;
  retry: string;
  detailsHeading: string;
  accountsHeading: string;
  fVoucherType: string;
  fCompany: string;
  fPostingDate: string;
  fCostCenter: string;
  fTitle: string;
  fTitlePlaceholder: string;
  fRemark: string;
  fRemarkPlaceholder: string;
  addRow: string;
  removeRow: string;
  editRow: string;
  editRowTitle: string;
  save: string;
  cancel: string;
  colAccount: string;
  colParty: string;
  colPartyType: string;
  colDebit: string;
  colCredit: string;
  colCostCenter: string;
  colAction: string;
  selectAccount: string;
  noAccounts: string;
  selectParty: string;
  selectPartyType: string;
  selectCostCenter: string;
  totalDebit: string;
  totalCredit: string;
  difference: string;
  submit: string;
  reset: string;
  close: string;
  submitting: string;
  success: string;
  submitError: string;
  errCompany: string;
  errDate: string;
  errCostCenter: string;
  errRows: string;
  errAccount: string;
  errDebitCredit: string;
  errParty: string;
  errPartyType: string;
  errBalance: string;
}

const EN: Copy = {
  title: "Journal Entry",
  subtitle: "Record a debit and credit entry that balances.",
  back: "Back",
  loading: "Loading…",
  loadError: "Could not load the accounts. Please try again.",
  retry: "Retry",
  detailsHeading: "Entry details",
  accountsHeading: "Accounts",
  fVoucherType: "Voucher type",
  fCompany: "Company",
  fPostingDate: "Posting date",
  fCostCenter: "Cost center",
  fTitle: "Title",
  fTitlePlaceholder: "e.g. IONIC Corporation",
  fRemark: "Remark",
  fRemarkPlaceholder: "Reference or narration",
  addRow: "Add row",
  removeRow: "Remove row",
  editRow: "Edit row",
  editRowTitle: "Edit account line",
  save: "Save",
  cancel: "Cancel",
  colAccount: "Account",
  colParty: "Party",
  colPartyType: "Party type",
  colDebit: "Debit",
  colCredit: "Credit",
  colCostCenter: "Cost center",
  colAction: "Action",
  selectAccount: "Search account",
  noAccounts: "No accounts found",
  selectParty: "Select party",
  selectPartyType: "Select party type",
  selectCostCenter: "Select cost center",
  totalDebit: "Total debit",
  totalCredit: "Total credit",
  difference: "Difference",
  submit: "Create journal entry",
  reset: "Reset",
  close: "Close",
  submitting: "Creating…",
  success: "Journal entry {name} created as a draft.",
  submitError: "Could not create the journal entry.",
  errCompany: "Choose a company.",
  errDate: "Choose a posting date.",
  errCostCenter: "Choose a cost center.",
  errRows: "Add at least two account lines.",
  errAccount: "Every line needs an account.",
  errDebitCredit: "Each line must have either a debit or a credit, not both.",
  errParty: "Choose the party for the payable / receivable line.",
  errPartyType: "Choose a party type for the payable / receivable line.",
  errBalance: "Debit and credit must be equal and greater than zero.",
};

const BN: Copy = {
  title: "জার্নাল এন্ট্রি",
  subtitle: "যে ডেবিট ও ক্রেডিট এন্ট্রি সমান হবে তা লিখুন।",
  back: "ফিরে যান",
  loading: "লোড হচ্ছে…",
  loadError: "অ্যাকাউন্টগুলো লোড করা যায়নি। আবার চেষ্টা করুন।",
  retry: "আবার চেষ্টা",
  detailsHeading: "এন্ট্রির বিবরণ",
  accountsHeading: "অ্যাকাউন্টসমূহ",
  fVoucherType: "ভাউচার টাইপ",
  fCompany: "কোম্পানি",
  fPostingDate: "পোস্টিং তারিখ",
  fCostCenter: "কস্ট সেন্টার",
  fTitle: "টাইটেল",
  fTitlePlaceholder: "যেমন: IONIC Corporation",
  fRemark: "মন্তব্য",
  fRemarkPlaceholder: "রেফারেন্স বা বিবরণ",
  addRow: "সারি যোগ করুন",
  removeRow: "সারি মুছুন",
  editRow: "সারি সম্পাদনা",
  editRowTitle: "অ্যাকাউন্ট সারি সম্পাদনা",
  save: "সংরক্ষণ",
  cancel: "বাতিল",
  colAccount: "অ্যাকাউন্ট",
  colParty: "পক্ষ",
  colPartyType: "পক্ষের ধরন",
  colDebit: "ডেবিট",
  colCredit: "ক্রেডিট",
  colCostCenter: "কস্ট সেন্টার",
  colAction: "অ্যাকশন",
  selectAccount: "অ্যাকাউন্ট খুঁজে নির্বাচন করুন",
  noAccounts: "কোনো অ্যাকাউন্ট পাওয়া যায়নি",
  selectParty: "পক্ষ নির্বাচন করুন",
  selectPartyType: "পক্ষের ধরন নির্বাচন করুন",
  selectCostCenter: "কস্ট সেন্টার নির্বাচন করুন",
  totalDebit: "মোট ডেবিট",
  totalCredit: "মোট ক্রেডিট",
  difference: "পার্থক্য",
  submit: "জার্নাল এন্ট্রি তৈরি করুন",
  reset: "রিসেট",
  close: "বন্ধ করুন",
  submitting: "তৈরি হচ্ছে…",
  success: "জার্নাল এন্ট্রি {name} খসড়া হিসেবে তৈরি হয়েছে।",
  submitError: "জার্নাল এন্ট্রি তৈরি করা যায়নি।",
  errCompany: "একটি কোম্পানি নির্বাচন করুন।",
  errDate: "একটি পোস্টিং তারিখ নির্বাচন করুন।",
  errCostCenter: "একটি কস্ট সেন্টার নির্বাচন করুন।",
  errRows: "কমপক্ষে দুটি অ্যাকাউন্ট সারি যোগ করুন।",
  errAccount: "প্রতিটি সারিতে অ্যাকাউন্ট লাগবে।",
  errDebitCredit: "প্রতিটি সারিতে হয় ডেবিট নাহয় ক্রেডিট, দুটোই নয়।",
  errParty: "পেয়েবল / রিসিভেবল সারির জন্য পক্ষ নির্বাচন করুন।",
  errPartyType: "পেয়েবল / রিসিভেবল সারির জন্য পক্ষের ধরন নির্বাচন করুন।",
  errBalance: "ডেবিট ও ক্রেডিট সমান এবং শূন্যের বেশি হতে হবে।",
};

function copyFor(language: string): Copy {
  return language === "en" ? EN : BN;
}
