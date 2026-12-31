"use client";

import { FiArrowLeft, FiCalendar } from "react-icons/fi";

import StaffLeaveApplicationHistoryPanel from "./StaffLeaveApplicationHistoryPanel";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { hrCopyFor } from "@/lib/hr/messages";

/**
 * HR → Leave Application panel (`/userDashboard/hr/leave-application`).
 *
 * The right side mirrors the Employee / Sales Order list panel: summary
 * tiles, filter toolbar, the Leave Application table and a details sheet per
 * row (Desk `/desk/leaves/leave-application` records).
 */
export default function StaffLeaveApplicationView({ onBack }: { onBack?: () => void }) {
  const { language } = useLanguage();
  const copy = hrCopyFor(language);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--color-action-tint)] text-[var(--color-action)]">
            <FiCalendar size={20} />
          </span>
        </div>
        <div className="flex items-center gap-2">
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

      <StaffLeaveApplicationHistoryPanel />
    </div>
  );
}
