"use client";

import { useRouter } from "next/navigation";
import { FiArrowLeft, FiCalendar, FiChevronRight, FiUserPlus, FiUsers } from "react-icons/fi";

import { HR_EMPLOYEE_PATH, HR_LEAVE_APPLICATION_PATH } from "@/lib/auth/session";
import { hrCopyFor } from "@/lib/hr/messages";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

/**
 * HR module landing page (`/userDashboard/hr`).
 *
 * The rail item HR opens this page, which lists the HR sub-routes — currently
 * `Employee`. Clicking Employee navigates to `/userDashboard/hr/employee`,
 * where the right side mirrors the Purchase Order screen (list + create form).
 */
export default function StaffHrView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = hrCopyFor(language);
  const router = useRouter();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-[var(--color-white)]">
            <FiUsers size={20} aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold text-[var(--color-primary)]">{copy.hrTitle}</h1>
            <p className="mt-0.5 truncate text-[13px] text-[color-mix(in_srgb,var(--color-primary)_62%,transparent)]">
              {copy.hrSubtitle}
            </p>
          </div>
        </div>
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--color-primary)_20%,transparent)] px-3 py-1.5 text-[12.5px] font-semibold text-[color-mix(in_srgb,var(--color-primary)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_6%,var(--color-white))]"
          >
            <FiArrowLeft size={13} /> {copy.back}
          </button>
        ) : null}
      </header>

      <section className="rounded-3xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] bg-[var(--color-white)] p-4 sm:p-5">
        <h2 className="text-[14px] font-semibold text-[var(--color-primary)]">{copy.routesHeading}</h2>

        <div className="mt-3 flex flex-col gap-2">
          <button
            type="button"
            data-hr-route="employee"
            onClick={() => router.push(HR_EMPLOYEE_PATH)}
            className="flex w-full items-center gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] px-3.5 py-3 text-left transition hover:border-[color-mix(in_srgb,var(--color-primary)_30%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_5%,var(--color-white))]"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--color-primary)_8%,var(--color-white))] text-[var(--color-primary)]">
              <FiUserPlus size={18} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-[var(--color-primary)]">
                {copy.employeeRoute}
              </span>
              <span className="mt-0.5 block truncate text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_56%,transparent)]">
                {copy.employeeRouteHint}
              </span>
            </span>
            <FiChevronRight size={16} className="shrink-0 text-[color-mix(in_srgb,var(--color-primary)_45%,transparent)]" aria-hidden />
          </button>

          <button
            type="button"
            data-hr-route="leave-application"
            onClick={() => router.push(HR_LEAVE_APPLICATION_PATH)}
            className="flex w-full items-center gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] px-3.5 py-3 text-left transition hover:border-[color-mix(in_srgb,var(--color-primary)_30%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-primary)_5%,var(--color-white))]"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--color-primary)_8%,var(--color-white))] text-[var(--color-primary)]">
              <FiCalendar size={18} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-[var(--color-primary)]">
                {copy.leaveRoute}
              </span>
              <span className="mt-0.5 block truncate text-[12.5px] text-[color-mix(in_srgb,var(--color-primary)_56%,transparent)]">
                {copy.leaveRouteHint}
              </span>
            </span>
            <FiChevronRight size={16} className="shrink-0 text-[color-mix(in_srgb,var(--color-primary)_45%,transparent)]" aria-hidden />
          </button>
        </div>
      </section>
    </div>
  );
}
