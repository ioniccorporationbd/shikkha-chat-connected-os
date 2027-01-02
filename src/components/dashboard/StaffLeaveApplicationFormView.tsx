"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FiArrowLeft, FiCalendar, FiCheckCircle, FiEdit3, FiX } from "react-icons/fi";

import DashboardSelect from "./DashboardSelect";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { reportClientError } from "@/lib/log/report-error";
import { createHrLeaveApplication, fetchHrLeaveFormOptions } from "@/lib/hr/api";
import { hrLeaveFormCopyFor } from "@/lib/hr/leave-form-copy";
import { hrFormat } from "@/lib/hr/messages";
import type { LeaveFormOptions } from "@/lib/hr/types";
import { toast } from "@/lib/ui/toast";

const EMPTY_FORM = {
  employee: "",
  leave_type: "",
  from_date: "",
  to_date: "",
  description: "",
};

type FormState = typeof EMPTY_FORM;

/**
 * Leave Application Form panel (`/userDashboard/leave-application-form`).
 *
 * Opens like the payment-entry screen: a heading card plus one primary action
 * ("ছুটির আবেদন করুন"). Clicking it swaps in the form — employee, leave type,
 * dates, reason — and submitting writes a real ERPNext Leave Application
 * (the same doctype as `/desk/leaves/leave-application`). Options come from
 * the backend: employees from the Employee master, leave types from the Leave
 * Type master, and the leave approver from the employee's Department
 * `leave_approvers` child table.
 */
export default function StaffLeaveApplicationFormView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = hrLeaveFormCopyFor(language);

  const [options, setOptions] = useState<LeaveFormOptions | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsFailed, setOptionsFailed] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const loadOptions = useCallback(async () => {
    setOptionsLoading(true);
    setOptionsFailed(false);
    try {
      const data = await fetchHrLeaveFormOptions(language);
      setOptions(data);
    } catch {
      setOptions(null);
      setOptionsFailed(true);
    } finally {
      setOptionsLoading(false);
    }
  }, [language]);

  useEffect(() => {
    if (formOpen && !options && !optionsLoading) void loadOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formOpen, options]);

  const employeeOptions = useMemo(
    () =>
      (options?.employees ?? []).map((row) => ({
        value: row.name,
        label: `${row.employee_name || row.name} (${row.name})`,
      })),
    [options]
  );

  const leaveTypeOptions = useMemo(
    () => (options?.leave_types ?? []).map((row) => ({ value: row.name, label: row.name })),
    [options]
  );

  const selectedEmployee = useMemo(
    () => (options?.employees ?? []).find((row) => row.name === form.employee) || null,
    [options, form.employee]
  );

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async () => {
    if (submitting) return;

    if (!form.employee || !form.leave_type || !form.from_date || !form.to_date) {
      toast.error(copy.errRequired);
      return;
    }
    if (form.from_date > form.to_date) {
      toast.error(copy.errRange);
      return;
    }

    setSubmitting(true);
    try {
      const result = await createHrLeaveApplication(
        {
          employee: form.employee,
          leave_type: form.leave_type,
          from_date: form.from_date,
          to_date: form.to_date,
          description: form.description.trim(),
        },
        language
      );

      toast.success(hrFormat(copy.created, { name: result.row?.name || "" }));

      setForm(EMPTY_FORM);
      setFormOpen(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(message || copy.createFailed);
      reportClientError({ scope: "hr:leave-application-create", message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header — same idiom as the payment-entry / Sales Order screens. */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-action-tint)] text-[var(--color-action)]">
            <FiCalendar size={20} />
          </span>
          <div>
            <h1 className="text-[17px] font-semibold leading-tight text-[var(--color-ink)]">
              {copy.heading}
            </h1>
            <p className="text-[12.5px] text-[var(--color-muted)]">{copy.formHint}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {formOpen ? (
            <button
              type="button"
              data-leave-action="close"
              onClick={() => setFormOpen(false)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-muted)] hover:bg-[var(--color-action-tint)] hover:text-[var(--color-action)]"
            >
              <FiX size={13} /> {copy.back}
            </button>
          ) : null}
          {onBack ? (
            <button
              type="button"
              data-leave-action="back"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-muted)] hover:bg-[var(--color-action-tint)] hover:text-[var(--color-action)]"
            >
              <FiArrowLeft size={13} /> {copy.back}
            </button>
          ) : null}
        </div>
      </div>

      {formOpen ? (
        <section
          data-leave-form="create-leave-application"
          className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5"
        >
          <div className="mb-4 flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-2xl bg-[var(--color-action-tint)] text-[var(--color-action)]">
              <FiEdit3 size={16} aria-hidden />
            </span>
            <h2 className="text-[15px] font-semibold text-[var(--color-ink)]">{copy.formHeading}</h2>
          </div>

          {optionsLoading ? (
            <p data-leave-options="loading" className="py-6 text-center text-[13px] text-[var(--color-muted)]">
              {copy.loading}
            </p>
          ) : optionsFailed ? (
            <div data-leave-options="failed" className="flex flex-col items-center gap-2 py-6">
              <p className="text-[13px] text-[var(--color-muted)]">{copy.loadFailed}</p>
              <button
                type="button"
                data-leave-action="retry"
                onClick={() => void loadOptions()}
                className="rounded-full border border-[var(--color-line)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-muted)] hover:bg-[var(--color-action-tint)] hover:text-[var(--color-action)]"
              >
                {copy.retry}
              </button>
            </div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={`${copy.fEmployee} *`}>
                  <DashboardSelect
                    value={form.employee}
                    onChange={(value) => setField("employee", value)}
                    options={employeeOptions}
                    placeholder={copy.selectPlaceholder}
                    ariaLabel={copy.fEmployee}
                    portal
                  />
                  {!employeeOptions.length ? (
                    <span className="text-[11.5px] text-[var(--color-muted)]">{copy.noEmployees}</span>
                  ) : null}
                </Field>
                <Field label={`${copy.fLeaveType} *`}>
                  <DashboardSelect
                    value={form.leave_type}
                    onChange={(value) => setField("leave_type", value)}
                    options={leaveTypeOptions}
                    placeholder={copy.selectPlaceholder}
                    ariaLabel={copy.fLeaveType}
                    portal
                  />
                  {!leaveTypeOptions.length ? (
                    <span className="text-[11.5px] text-[var(--color-muted)]">{copy.noLeaveTypes}</span>
                  ) : null}
                </Field>
                <Field label={`${copy.fFrom} *`}>
                  <TextInput
                    value={form.from_date}
                    onChange={(value) => setField("from_date", value)}
                    ariaLabel={copy.fFrom}
                    type="date"
                  />
                </Field>
                <Field label={`${copy.fTo} *`}>
                  <TextInput
                    value={form.to_date}
                    onChange={(value) => setField("to_date", value)}
                    ariaLabel={copy.fTo}
                    type="date"
                  />
                </Field>
                <Field label={copy.fApprover} className="sm:col-span-2">
                  <div
                    data-leave-approver={selectedEmployee?.leave_approver || "none"}
                    className="flex flex-col gap-1 rounded-xl border border-dashed border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2"
                  >
                    {selectedEmployee?.leave_approver ? (
                      <span className="text-[13.5px] text-[var(--color-ink)]">
                        {selectedEmployee.leave_approver_name || selectedEmployee.leave_approver}
                        <span className="text-[12px] text-[var(--color-muted)]">
                          {" · "}
                          {selectedEmployee.leave_approver}
                        </span>
                      </span>
                    ) : (
                      <span className="text-[12.5px] text-[var(--color-muted)]">
                        {copy.fApproverNone}
                      </span>
                    )}
                  </div>
                  <span className="text-[11.5px] text-[var(--color-muted)]">{copy.fApproverHint}</span>
                </Field>
                <Field label={copy.fDescription} className="sm:col-span-2">
                  <textarea
                    value={form.description}
                    onChange={(event) => setField("description", event.target.value)}
                    placeholder={copy.fDescriptionPlaceholder}
                    aria-label={copy.fDescription}
                    rows={3}
                    className={inputClass}
                  />
                </Field>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-line)] pt-4">
                <p className="text-[11.5px] text-[var(--color-muted)]">{copy.requiredHint}</p>
                <button
                  type="button"
                  data-leave-action="submit"
                  onClick={() => void handleSubmit()}
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--color-action)] px-5 py-2.5 text-[13.5px] font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FiCheckCircle size={14} /> {submitting ? copy.submitting : copy.submit}
                </button>
              </div>
            </>
          )}
        </section>
      ) : (
        <section
          data-leave-intro=""
          className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-5 sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[var(--color-action-tint)] text-[var(--color-action)]">
              <FiEdit3 size={18} aria-hidden />
            </span>
            <div className="flex flex-col gap-1.5">
              <h2 className="text-[15px] font-semibold text-[var(--color-ink)]">{copy.introTitle}</h2>
              <p className="max-w-[62ch] text-[13px] leading-relaxed text-[var(--color-muted)]">
                {copy.introHint}
              </p>
            </div>
          </div>
          <div className="mt-4 flex justify-end border-t border-[var(--color-line)] pt-4">
            <button
              type="button"
              data-leave-action="apply"
              onClick={() => setFormOpen(true)}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--color-action)] px-5 py-2.5 text-[13.5px] font-semibold text-white transition hover:opacity-90"
            >
              <FiEdit3 size={14} /> {copy.apply}
            </button>
          </div>
        </section>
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
  ariaLabel,
  type = "text",
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  type?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      aria-label={ariaLabel}
      className={inputClass}
    />
  );
}
