import type { ListFilterCopy, ListPaginationCopy } from "@/lib/dashboard/list-controls";
import { journalListCopyFor } from "@/lib/journal-entry/list-copy";

/**
 * Copy for the right-side Leave Application list panel on
 * `/userDashboard/hr/leave-application`.
 *
 * Mirrors the Employee / Sales Order list panels (filter toolbar → table →
 * pagination → details sheet), so shared filter and pagination labels come
 * from the journal copy and only leave-specific strings live here.
 */
export interface HrLeaveListCopy extends ListFilterCopy, ListPaginationCopy {
  heading: string;
  subtitle: string;
  loading: string;
  loadFailed: string;
  retry: string;
  emptyTitle: string;
  emptyHint: string;
  listHeading: string;
  noMatchTitle: string;
  noMatchHint: string;
  clearFilters: string;
  viewDetails: string;
  close: string;
  detailsHeading: string;
  filterInvalidDateRange: string;

  colSl: string;
  colId: string;
  colEmployee: string;
  colEmployeeName: string;
  colLeaveType: string;
  colFrom: string;
  colTo: string;
  colDays: string;
  colStatus: string;
  colAction: string;

  statuses: Record<string, string>;

  summaryHeading: string;
  summaryHint: string;
  summaryTotalRecords: string;
  summaryOpen: string;
  summaryApproved: string;
  summaryRejected: string;
  summaryTotalDays: string;
  summaryLatest: string;
  summaryNone: string;

  dSecInfo: string;
  dSecApproval: string;
  dId: string;
  dEmployee: string;
  dEmployeeName: string;
  dLeaveType: string;
  dFrom: string;
  dTo: string;
  dDays: string;
  dDescription: string;
  dHalfDay: string;
  dStatus: string;
  dApprover: string;
  dApproverName: string;
  dPostingDate: string;
  dCompany: string;
  dCreated: string;

  suHeading: string;
  suLabel: string;
  suSave: string;
  suSaving: string;
  suSuccess: string;
  suFailed: string;
  suLocked: string;
  suInvalid: string;
}

const BN: Omit<HrLeaveListCopy, keyof ListFilterCopy | keyof ListPaginationCopy> = {
  heading: "ছুটির আবেদন তালিকা",
  subtitle: "ERP-এর Leave Application — প্রতিটি আবেদনের বিস্তারিত দেখুন।",
  loading: "ছুটির আবেদন লোড হচ্ছে…",
  loadFailed: "ছুটির আবেদনের তালিকা লোড করা যায়নি।",
  retry: "আবার চেষ্টা করুন",
  emptyTitle: "এখনও কোনো ছুটির আবেদন নেই",
  emptyHint: "ERP-তে ছুটির আবেদন তৈরি হলে এখানে দেখা যাবে।",
  listHeading: "ছুটির আবেদন তালিকা",
  noMatchTitle: "কোনো ছুটির আবেদন মেলেনি",
  noMatchHint: "ফিল্টার বদলে আবার চেষ্টা করুন অথবা ফিল্টার মুছে দিন।",
  clearFilters: "ফিল্টার মুছুন",
  viewDetails: "বিস্তারিত দেখুন",
  close: "বন্ধ করুন",
  detailsHeading: "ছুটির আবেদন বিবরণ",
  filterInvalidDateRange: "শুরুর তারিখ শেষের তারিখের পরে হতে পারে না।",

  colSl: "ক্রম",
  colId: "আবেদন আইডি",
  colEmployee: "কর্মচারী",
  colEmployeeName: "কর্মচারীর নাম",
  colLeaveType: "ছুটির ধরন",
  colFrom: "শুরু",
  colTo: "শেষ",
  colDays: "দিন",
  colStatus: "স্ট্যাটাস",
  colAction: "অ্যাকশন",

  statuses: {
    open: "খোলা",
    approved: "অনুমোদিত",
    rejected: "প্রত্যাখ্যাত",
    cancelled: "বাতিল",
  },

  summaryHeading: "আবেদন সারসংক্ষেপ",
  summaryHint: "সর্বশেষ হিসাব",
  summaryTotalRecords: "মোট আবেদন",
  summaryOpen: "খোলা",
  summaryApproved: "অনুমোদিত",
  summaryRejected: "প্রত্যাখ্যাত",
  summaryTotalDays: "মোট ছুটির দিন",
  summaryLatest: "সর্বশেষ পোস্টিং",
  summaryNone: "—",

  dSecInfo: "আবেদনের তথ্য",
  dSecApproval: "অনুমোদন ও অন্যান্য",
  dId: "আবেদন আইডি",
  dEmployee: "কর্মচারী আইডি",
  dEmployeeName: "কর্মচারীর নাম",
  dLeaveType: "ছুটির ধরন",
  dFrom: "শুরুর তারিখ",
  dTo: "শেষের তারিখ",
  dDays: "মোট ছুটির দিন",
  dDescription: "বিবরণ",
  dHalfDay: "অর্ধদিবস",
  dStatus: "স্ট্যাটাস",
  dApprover: "অনুমোদনকারীর ইমেইল",
  dApproverName: "অনুমোদনকারীর নাম",
  dPostingDate: "পোস্টিং তারিখ",
  dCompany: "কোম্পানি",
  dCreated: "তৈরির তারিখ",

  suHeading: "স্ট্যাটাস আপডেট",
  suLabel: "নতুন স্ট্যাটাস",
  suSave: "স্ট্যাটাস আপডেট করুন",
  suSaving: "আপডেট হচ্ছে…",
  suSuccess: "স্ট্যাটাস আপডেট হয়েছে।",
  suFailed: "স্ট্যাটাস আপডেট করা যায়নি।",
  suLocked: "এই আবেদনটি জমা বা বাতিল হয়ে গেছে — স্ট্যাটাস আর বদলানো যাবে না।",
  suInvalid: "অনুমোদিত বা প্রত্যাখ্যাত নির্বাচন করুন।",
};

const EN: Omit<HrLeaveListCopy, keyof ListFilterCopy | keyof ListPaginationCopy> = {
  heading: "Leave Application list",
  subtitle: "The ERP Leave Application records — open the details of each application.",
  loading: "Loading leave applications…",
  loadFailed: "Could not load the leave application list.",
  retry: "Try again",
  emptyTitle: "No leave applications yet",
  emptyHint: "Leave applications created in the ERP will show up here.",
  listHeading: "Leave Application list",
  noMatchTitle: "No leave applications match",
  noMatchHint: "Adjust the filters or clear them and try again.",
  clearFilters: "Clear filters",
  viewDetails: "View details",
  close: "Close",
  detailsHeading: "Leave Application details",
  filterInvalidDateRange: "The start date cannot be after the end date.",

  colSl: "Sl",
  colId: "Application ID",
  colEmployee: "Employee",
  colEmployeeName: "Employee name",
  colLeaveType: "Leave type",
  colFrom: "From",
  colTo: "To",
  colDays: "Days",
  colStatus: "Status",
  colAction: "Action",

  statuses: {
    open: "Open",
    approved: "Approved",
    rejected: "Rejected",
    cancelled: "Cancelled",
  },

  summaryHeading: "Application summary",
  summaryHint: "Running totals",
  summaryTotalRecords: "Total applications",
  summaryOpen: "Open",
  summaryApproved: "Approved",
  summaryRejected: "Rejected",
  summaryTotalDays: "Total leave days",
  summaryLatest: "Latest posting",
  summaryNone: "—",

  dSecInfo: "Application information",
  dSecApproval: "Approval & other",
  dId: "Application ID",
  dEmployee: "Employee ID",
  dEmployeeName: "Employee name",
  dLeaveType: "Leave type",
  dFrom: "From date",
  dTo: "To date",
  dDays: "Total leave days",
  dDescription: "Description",
  dHalfDay: "Half day",
  dStatus: "Status",
  dApprover: "Approver email",
  dApproverName: "Approver name",
  dPostingDate: "Posting date",
  dCompany: "Company",
  dCreated: "Created on",

  suHeading: "Update status",
  suLabel: "New status",
  suSave: "Update status",
  suSaving: "Updating…",
  suSuccess: "Status updated.",
  suFailed: "Could not update the status.",
  suLocked: "This application is already submitted or cancelled — the status can no longer be changed.",
  suInvalid: "Select Approved or Rejected.",
};

export function hrLeaveListCopyFor(language: string): HrLeaveListCopy {
  const base = journalListCopyFor(language);
  const local = language === "en" ? EN : BN;
  return { ...base, ...local };
}
