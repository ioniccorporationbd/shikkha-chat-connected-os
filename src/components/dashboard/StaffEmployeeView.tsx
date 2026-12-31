"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FiArrowLeft,
  FiChevronLeft,
  FiChevronRight,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiUserPlus,
  FiUsers,
  FiX,
} from "react-icons/fi";

import DashboardSelect from "./DashboardSelect";
import ShikkhaLoader from "./ShikkhaLoader";
import { todayLocalIso } from "@/lib/format/datetime";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { reportClientError } from "@/lib/log/report-error";
import { createHrEmployee, fetchHrEmployees, fetchHrFormOptions } from "@/lib/hr/api";
import { hrCopyFor, hrFormat } from "@/lib/hr/messages";
import type { EmployeeFormOptions, EmployeeRow } from "@/lib/hr/types";
import { formatDate } from "@/lib/payment-entry/format";
import { toast } from "@/lib/ui/toast";

const PAGE_SIZE = 10;

const EMPTY_FORM = {
  first_name: "",
  employee_name: "",
  email: "",
  gender: "",
  date_of_birth: "",
  date_of_joining: "",
  company: "",
  designation: "",
  department: "",
  cell_number: "",
  status: "Active",
};

type FormState = typeof EMPTY_FORM;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * HR → Employee panel (`/userDashboard/hr/employee`).
 *
 * Mirrors the right side of the Purchase Order screen: the employee list
 * (Desk `/desk/hr-setup/employee`) renders first, and the "Create Employee"
 * button opens the form. Saving creates the real ERPNext Employee
 * (`HR-EMP-#####`) AND its login User (role: Employee only) in one backend
 * transaction — every status message comes from the backend, never faked here.
 */
export default function StaffEmployeeView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = hrCopyFor(language);

  const [rows, setRows] = useState<EmployeeRow[]>([]);
  const [summary, setSummary] = useState<{ total: number; active: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [options, setOptions] = useState<EmployeeFormOptions | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await fetchHrEmployees(language);
      setRows(data.rows ?? []);
      setSummary(data.summary ?? null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setLoadError(message || copy.listError);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  const loadOptions = useCallback(async () => {
    try {
      const data = await fetchHrFormOptions(language);
      setOptions(data);
      setForm((prev) => ({
        ...prev,
        company: prev.company || data.default_company || "",
        date_of_joining: prev.date_of_joining || todayLocalIso(),
      }));
    } catch {
      // The form still works with free-text fallbacks where possible; the
      // backend re-validates every value on submit.
      setOptions(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (formOpen && !options) void loadOptions();
  }, [formOpen, options, loadOptions]);

  const companyOptions = useMemo(
    () => (options?.companies ?? []).map((name) => ({ value: name, label: name })),
    [options]
  );
  const designationOptions = useMemo(
    () => (options?.designations ?? []).map((name) => ({ value: name, label: name })),
    [options]
  );
  const departmentOptions = useMemo(
    () => (options?.departments ?? []).map((name) => ({ value: name, label: name })),
    [options]
  );
  const genderOptions = useMemo(
    () => (options?.genders ?? ["Male", "Female", "Other"]).map((name) => ({ value: name, label: name })),
    [options]
  );
  const statusOptions = useMemo(
    () => (options?.statuses ?? ["Active", "Inactive", "Suspended", "Left"]).map((name) => ({ value: name, label: name })),
    [options]
  );

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) =>
      [row.name, row.employee_name, row.designation, row.department, row.user_id]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query))
    );
  }, [rows, search]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async () => {
    if (submitting) return;

    if (
      !form.first_name.trim() ||
      !form.gender ||
      !form.date_of_birth ||
      !form.date_of_joining ||
      !form.company ||
      !form.email.trim()
    ) {
      toast.error(copy.errRequired);
      return;
    }
    if (!EMAIL_RE.test(form.email.trim())) {
      toast.error(copy.errEmail);
      return;
    }

    setSubmitting(true);
    try {
      const result = await createHrEmployee(
        {
          first_name: form.first_name.trim(),
          employee_name: form.employee_name.trim(),
          gender: form.gender,
          date_of_birth: form.date_of_birth,
          date_of_joining: form.date_of_joining,
          company: form.company,
          email: form.email.trim(),
          designation: form.designation,
          department: form.department,
          cell_number: form.cell_number.trim(),
          status: form.status || "Active",
        },
        language
      );

      toast.success(
        hrFormat(result.user.created ? copy.createdWithUser : copy.createdLinked, {
          employee: result.employee?.name || "",
          email: result.user?.name || form.email.trim(),
        })
      );

      if (result.employee?.name) {
        const created = result.employee;
        setRows((prev) => [created, ...prev.filter((row) => row.name !== created.name)]);
        setSummary((prev) =>
          prev
            ? {
                total: prev.total + 1,
                active: prev.active + (created.status === "Active" ? 1 : 0),
              }
            : prev
        );
      }

      setForm({ ...EMPTY_FORM, company: options?.default_company || "", date_of_joining: todayLocalIso() });
      setFormOpen(false);
      void load();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(message || copy.createFailed);
      reportClientError({ scope: "hr:employee-create", message });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && rows.length === 0) {
    return (
      <div className="grid min-h-[320px] place-items-center rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] px-6 py-10">
        <ShikkhaLoader label={copy.loading} size="md" />
      </div>
    );
  }

  if (loadError && rows.length === 0) {
    return (
      <div className="grid min-h-[280px] place-items-center rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] px-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">{loadError}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_20%,transparent)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--color-primary)] hover:bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))]"
          >
            <FiRefreshCw size={13} /> {copy.retry}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header — icon + actions, same idiom as the Purchase Order screen. */}
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-[var(--color-white)]">
            <FiUsers size={20} aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold text-[var(--color-primary)]">{copy.employeeHeading}</h1>
            <p className="mt-0.5 truncate text-[13px] text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">
              {summary
                ? `${copy.summaryTotal}: ${summary.total} · ${copy.summaryActive}: ${summary.active}`
                : copy.hrSubtitle}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {formOpen ? (
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_20%,transparent)] px-3 py-1.5 text-[12.5px] font-semibold text-[color-mix(in_srgb,var(--color-primary)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))]"
            >
              <FiX size={13} /> {copy.close}
            </button>
          ) : (
            <button
              type="button"
              data-hr-action="new-employee"
              onClick={() => setFormOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-primary)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--color-white)] transition hover:opacity-90"
            >
              <FiPlus size={14} /> {copy.newEmployee}
            </button>
          )}
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              data-hr-action="back"
              className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_20%,transparent)] px-3 py-1.5 text-[12.5px] font-semibold text-[color-mix(in_srgb,var(--color-primary)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))]"
            >
              <FiArrowLeft size={13} /> {copy.back}
            </button>
          ) : null}
        </div>
      </header>

      {formOpen ? (
        <section
          data-hr-form="create-employee"
          className="rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] p-4 sm:p-5"
        >
          <div className="mb-4 flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--color-primary)_8%,var(--color-white))] text-[var(--color-primary)]">
              <FiUserPlus size={16} aria-hidden />
            </span>
            <h2 className="text-[15px] font-semibold text-[var(--color-primary)]">{copy.formHeading}</h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`${copy.fFirstName} *`}>
              <TextInput
                value={form.first_name}
                onChange={(value) => setField("first_name", value)}
                placeholder={copy.fFirstName}
                ariaLabel={copy.fFirstName}
              />
            </Field>
            <Field label={copy.fEmployeeName}>
              <TextInput
                value={form.employee_name}
                onChange={(value) => setField("employee_name", value)}
                placeholder={copy.fEmployeeName}
                ariaLabel={copy.fEmployeeName}
              />
            </Field>
            <Field label={`${copy.fEmail} *`} className="sm:col-span-2">
              <TextInput
                value={form.email}
                onChange={(value) => setField("email", value)}
                placeholder="name@company.com"
                ariaLabel={copy.fEmail}
                type="email"
              />
              <span className="text-[11.5px] text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">
                {copy.emailHint}
              </span>
            </Field>
            <Field label={`${copy.fGender} *`}>
              <DashboardSelect
                value={form.gender}
                onChange={(value) => setField("gender", value)}
                options={genderOptions}
                placeholder={copy.selectPlaceholder}
                ariaLabel={copy.fGender}
              />
            </Field>
            <Field label={`${copy.fDob} *`}>
              <TextInput
                value={form.date_of_birth}
                onChange={(value) => setField("date_of_birth", value)}
                ariaLabel={copy.fDob}
                type="date"
              />
            </Field>
            <Field label={`${copy.fDoj} *`}>
              <TextInput
                value={form.date_of_joining}
                onChange={(value) => setField("date_of_joining", value)}
                ariaLabel={copy.fDoj}
                type="date"
              />
            </Field>
            <Field label={`${copy.fCompany} *`}>
              <DashboardSelect
                value={form.company}
                onChange={(value) => setField("company", value)}
                options={companyOptions}
                placeholder={copy.selectPlaceholder}
                ariaLabel={copy.fCompany}
              />
            </Field>
            <Field label={copy.fDesignation}>
              <DashboardSelect
                value={form.designation}
                onChange={(value) => setField("designation", value)}
                options={designationOptions}
                placeholder={copy.selectPlaceholder}
                ariaLabel={copy.fDesignation}
              />
            </Field>
            <Field label={copy.fDepartment}>
              <DashboardSelect
                value={form.department}
                onChange={(value) => setField("department", value)}
                options={departmentOptions}
                placeholder={copy.selectPlaceholder}
                ariaLabel={copy.fDepartment}
              />
            </Field>
            <Field label={copy.fCell}>
              <TextInput
                value={form.cell_number}
                onChange={(value) => setField("cell_number", value)}
                placeholder="01XXXXXXXXX"
                ariaLabel={copy.fCell}
              />
            </Field>
            <Field label={copy.fStatus}>
              <DashboardSelect
                value={form.status}
                onChange={(value) => setField("status", value)}
                options={statusOptions}
                placeholder={copy.selectPlaceholder}
                ariaLabel={copy.fStatus}
              />
            </Field>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11.5px] text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">
              {copy.requiredHint}
            </p>
            <button
              type="button"
              data-hr-action="submit-employee"
              onClick={() => void handleSubmit()}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-primary)] px-4 py-2 text-[13px] font-semibold text-[var(--color-white)] transition hover:opacity-90 disabled:opacity-60"
            >
              <FiPlus size={14} /> {submitting ? copy.submitting : copy.submit}
            </button>
          </div>
        </section>
      ) : null}

      {/* Employee list */}
      <section className="rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:max-w-xs">
            <FiSearch
              size={14}
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color-mix(in_srgb,var(--color-primary)_45%,transparent)]"
            />
            <input
              type="text"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder={copy.searchPlaceholder}
              aria-label={copy.searchPlaceholder}
              className="h-9 w-full rounded-full border border-[color-mix(in_srgb,var(--color-primary)_15%,transparent)] bg-[var(--color-white)] pl-9 pr-3 text-[13px] text-[var(--color-primary)] outline-none placeholder:text-[color-mix(in_srgb,var(--color-primary)_40%,transparent)] focus:border-[color-mix(in_srgb,var(--color-primary)_40%,transparent)]"
            />
          </div>
          <p className="text-[12px] font-medium text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">
            {hrFormat(copy.showingCount, { shown: String(filtered.length), total: String(rows.length) })}
          </p>
        </div>

        {filtered.length === 0 ? (
          <div className="mt-4 grid min-h-[180px] place-items-center rounded-2xl border border-dashed border-[color-mix(in_srgb,var(--color-primary)_15%,transparent)] px-6 py-8 text-center">
            <div className="flex max-w-sm flex-col items-center gap-2">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--color-primary)_8%,var(--color-white))] text-[var(--color-primary)]">
                <FiUsers size={22} aria-hidden />
              </span>
              <p className="text-[14px] font-semibold text-[var(--color-primary)]">{copy.empty}</p>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left" data-hr-table="employees">
                <thead>
                  <tr className="text-[11.5px] font-semibold uppercase tracking-wide text-[color-mix(in_srgb,var(--color-primary)_52%,transparent)]">
                    <th className="px-2 py-2">{copy.colId}</th>
                    <th className="px-2 py-2">{copy.colName}</th>
                    <th className="px-2 py-2">{copy.colDesignation}</th>
                    <th className="px-2 py-2">{copy.colDepartment}</th>
                    <th className="px-2 py-2">{copy.colCompany}</th>
                    <th className="px-2 py-2">{copy.colJoining}</th>
                    <th className="px-2 py-2">{copy.colStatus}</th>
                    <th className="px-2 py-2">{copy.colUser}</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr
                      key={row.name}
                      data-employee-row={row.name}
                      className="border-t border-[color-mix(in_srgb,var(--color-primary)_8%,transparent)] text-[13px] text-[var(--color-primary)]"
                    >
                      <td className="whitespace-nowrap px-2 py-2.5 font-semibold">{row.name}</td>
                      <td className="px-2 py-2.5">{row.employee_name || "—"}</td>
                      <td className="px-2 py-2.5">{row.designation || "—"}</td>
                      <td className="px-2 py-2.5">{row.department || "—"}</td>
                      <td className="px-2 py-2.5">{row.company || "—"}</td>
                      <td className="whitespace-nowrap px-2 py-2.5">
                        {row.date_of_joining ? formatDate(row.date_of_joining, language) : "—"}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5">{row.status || "—"}</td>
                      <td className="whitespace-nowrap px-2 py-2.5">
                        {row.user_id || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pageCount > 1 ? (
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  disabled={safePage <= 1}
                  aria-label="previous page"
                  className="grid h-8 w-8 place-items-center rounded-full border border-[color-mix(in_srgb,var(--color-primary)_20%,transparent)] text-[var(--color-primary)] disabled:opacity-40"
                >
                  <FiChevronLeft size={14} />
                </button>
                <span className="text-[12.5px] font-semibold text-[var(--color-primary)]">
                  {safePage} / {pageCount}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((prev) => Math.min(pageCount, prev + 1))}
                  disabled={safePage >= pageCount}
                  aria-label="next page"
                  className="grid h-8 w-8 place-items-center rounded-full border border-[color-mix(in_srgb,var(--color-primary)_20%,transparent)] text-[var(--color-primary)] disabled:opacity-40"
                >
                  <FiChevronRight size={14} />
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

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
      <span className="text-[12px] font-semibold text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">
        {label}
      </span>
      {children}
    </label>
  );
}

function TextInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  type = "text",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel: string;
  type?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className="h-10 w-full rounded-xl border border-[color-mix(in_srgb,var(--color-primary)_15%,transparent)] bg-[var(--color-white)] px-3 text-[13px] text-[var(--color-primary)] outline-none placeholder:text-[color-mix(in_srgb,var(--color-primary)_40%,transparent)] focus:border-[color-mix(in_srgb,var(--color-primary)_40%,transparent)]"
    />
  );
}
