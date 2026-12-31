import type { ListFilterCopy, ListPaginationCopy } from "@/lib/dashboard/list-controls";
import { journalListCopyFor } from "@/lib/journal-entry/list-copy";

/**
 * Copy for the right-side Employee list panel on `/userDashboard/hr/employee`.
 *
 * The panel mirrors the Sales Order / Journal Entry list panels (filter
 * toolbar → table → pagination → details sheet), so the shared filter and
 * pagination labels come straight from the journal copy and only the
 * employee-specific strings live here.
 */
export interface HrListCopy extends ListFilterCopy, ListPaginationCopy {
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
  colName: string;
  colDesignation: string;
  colDepartment: string;
  colCompany: string;
  colJoining: string;
  colStatus: string;
  colUser: string;
  colAction: string;

  statuses: Record<string, string>;

  summaryHeading: string;
  summaryHint: string;
  summaryTotalRecords: string;
  summaryActive: string;
  summaryInactive: string;
  summaryDepartments: string;
  summaryCompanies: string;
  summaryLatest: string;
  summaryNone: string;

  dSecInfo: string;
  dSecContact: string;
  dId: string;
  dName: string;
  dDesignation: string;
  dDepartment: string;
  dCompany: string;
  dStatus: string;
  dJoining: string;
  dGender: string;
  dCell: string;
  dUser: string;
  dCreated: string;
}

const BN: Omit<HrListCopy, keyof ListFilterCopy | keyof ListPaginationCopy> = {
  heading: "কর্মচারী তালিকা",
  subtitle: "ERP-এর Employee মাস্টার — বিস্তারিত দেখুন বা নতুন কর্মচারী তৈরি করুন।",
  loading: "কর্মচারী লোড হচ্ছে…",
  loadFailed: "কর্মচারীর তালিকা লোড করা যায়নি।",
  retry: "আবার চেষ্টা করুন",
  emptyTitle: "এখনও কোনো কর্মচারী নেই",
  emptyHint: "উপরের “কর্মচারী তৈরি করুন” বাটনে চাপ দিয়ে প্রথম কর্মচারী যোগ করুন।",
  listHeading: "কর্মচারী তালিকা",
  noMatchTitle: "কোনো কর্মচারী মেলেনি",
  noMatchHint: "ফিল্টার বদলে আবার চেষ্টা করুন অথবা ফিল্টার মুছে দিন।",
  clearFilters: "ফিল্টার মুছুন",
  viewDetails: "বিস্তারিত দেখুন",
  close: "বন্ধ করুন",
  detailsHeading: "কর্মচারী বিবরণ",
  filterInvalidDateRange: "শুরুর তারিখ শেষের তারিখের পরে হতে পারে না।",

  colSl: "ক্রম",
  colId: "আইডি",
  colName: "নাম",
  colDesignation: "পদবি",
  colDepartment: "বিভাগ",
  colCompany: "কোম্পানি",
  colJoining: "যোগদান",
  colStatus: "স্ট্যাটাস",
  colUser: "ইউজার",
  colAction: "অ্যাকশন",

  statuses: {
    active: "সক্রিয়",
    inactive: "নিষ্ক্রিয়",
    suspended: "স্থগিত",
    left: "বাম",
  },

  summaryHeading: "কর্মচারী সারসংক্ষেপ",
  summaryHint: "সর্বশেষ হিসাব",
  summaryTotalRecords: "মোট কর্মচারী",
  summaryActive: "সক্রিয়",
  summaryInactive: "নিষ্ক্রিয় / অন্যান্য",
  summaryDepartments: "বিভাগ",
  summaryCompanies: "কোম্পানি",
  summaryLatest: "সর্বশেষ যোগদান",
  summaryNone: "—",

  dSecInfo: "কর্মচারী তথ্য",
  dSecContact: "যোগাযোগ ও ইউজার",
  dId: "কর্মচারী আইডি",
  dName: "নাম",
  dDesignation: "পদবি",
  dDepartment: "বিভাগ",
  dCompany: "কোম্পানি",
  dStatus: "স্ট্যাটাস",
  dJoining: "যোগদানের তারিখ",
  dGender: "লিঙ্গ",
  dCell: "মোবাইল নম্বর",
  dUser: "ইউজার",
  dCreated: "তৈরির তারিখ",
};

const EN: Omit<HrListCopy, keyof ListFilterCopy | keyof ListPaginationCopy> = {
  heading: "Employee list",
  subtitle: "The ERP Employee master — open the details or create a new employee.",
  loading: "Loading employees…",
  loadFailed: "Could not load the employee list.",
  retry: "Try again",
  emptyTitle: "No employees yet",
  emptyHint: "Use the “Create Employee” button above to add your first employee.",
  listHeading: "Employee list",
  noMatchTitle: "No employees match",
  noMatchHint: "Adjust the filters or clear them and try again.",
  clearFilters: "Clear filters",
  viewDetails: "View details",
  close: "Close",
  detailsHeading: "Employee details",
  filterInvalidDateRange: "The start date cannot be after the end date.",

  colSl: "Sl",
  colId: "ID",
  colName: "Name",
  colDesignation: "Designation",
  colDepartment: "Department",
  colCompany: "Company",
  colJoining: "Joined",
  colStatus: "Status",
  colUser: "User",
  colAction: "Action",

  statuses: {
    active: "Active",
    inactive: "Inactive",
    suspended: "Suspended",
    left: "Left",
  },

  summaryHeading: "Employee summary",
  summaryHint: "Running totals",
  summaryTotalRecords: "Total employees",
  summaryActive: "Active",
  summaryInactive: "Inactive / other",
  summaryDepartments: "Departments",
  summaryCompanies: "Companies",
  summaryLatest: "Latest joining",
  summaryNone: "—",

  dSecInfo: "Employee information",
  dSecContact: "Contact & user",
  dId: "Employee ID",
  dName: "Name",
  dDesignation: "Designation",
  dDepartment: "Department",
  dCompany: "Company",
  dStatus: "Status",
  dJoining: "Date of joining",
  dGender: "Gender",
  dCell: "Cell number",
  dUser: "User",
  dCreated: "Created on",
};

export function hrListCopyFor(language: string): HrListCopy {
  const base = journalListCopyFor(language);
  const local = language === "en" ? EN : BN;
  return { ...base, ...local };
}
