"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FiArrowLeft, FiPlus, FiUserPlus, FiUsers, FiX } from "react-icons/fi";

import DashboardSelect from "./DashboardSelect";
import StaffEmployeeHistoryPanel from "./StaffEmployeeHistoryPanel";
import { todayLocalIso } from "@/lib/format/datetime";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { reportClientError } from "@/lib/log/report-error";
import { createHrEmployee, fetchHrFormOptions } from "@/lib/hr/api";
import { hrCopyFor, hrFormat } from "@/lib/hr/messages";
import type { EmployeeFormOptions } from "@/lib/hr/types";
import { toast } from "@/lib/ui/toast";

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
 * Mirrors the right side of the Sales Order screen: the employee list panel
 * (summary tiles + filter toolbar + table + pagination, exactly like the
 * sales-order right side) renders first, and the "কর্মচারী তৈরি করুন" button
 * swaps in the Create Employee form. Saving creates the real ERPNext Employee
 * (`HR-EMP-#####`) AND its login User (role: Employee only) in one backend
 * transaction — every status message comes from the backend, never faked here.
 */
export default function StaffEmployeeView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = hrCopyFor(language);

  const [options, setOptions] = useState<EmployeeFormOptions | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [historyToken, setHistoryToken] = useState(0);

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

      setForm({ ...EMPTY_FORM, company: options?.default_company || "", date_of_joining: todayLocalIso() });
      setFormOpen(false);
      setHistoryToken((token) => token + 1);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(message || copy.createFailed);
      reportClientError({ scope: "hr:employee-create", message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header — same idiom as the Sales Order screen. */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-action-tint)] text-[var(--color-action)]">
            <FiUsers size={20} />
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
              data-hr-action="new-employee"
              onClick={() => setFormOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-action)] px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition hover:opacity-90"
            >
              <FiPlus size={14} /> {copy.newEmployee}
            </button>
          )}
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              data-hr-action="back"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-muted)] hover:bg-[var(--color-action-tint)] hover:text-[var(--color-action)]"
            >
              <FiArrowLeft size={13} /> {copy.back}
            </button>
          ) : null}
        </div>
      </div>

      {formOpen ? (
        <section
          data-hr-form="create-employee"
          className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5"
        >
          <div className="mb-4 flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-2xl bg-[var(--color-action-tint)] text-[var(--color-action)]">
              <FiUserPlus size={16} aria-hidden />
            </span>
            <h2 className="text-[15px] font-semibold text-[var(--color-ink)]">{copy.formHeading}</h2>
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
              <span className="text-[11.5px] text-[var(--color-muted)]">{copy.emailHint}</span>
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

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-line)] pt-4">
            <p className="text-[11.5px] text-[var(--color-muted)]">{copy.requiredHint}</p>
            <button
              type="button"
              data-hr-action="submit-employee"
              onClick={() => void handleSubmit()}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--color-action)] px-5 py-2.5 text-[13.5px] font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FiPlus size={14} /> {submitting ? copy.submitting : copy.submit}
            </button>
          </div>
        </section>
      ) : (
        <StaffEmployeeHistoryPanel refreshToken={historyToken} />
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
      className={inputClass}
    />
  );
}
