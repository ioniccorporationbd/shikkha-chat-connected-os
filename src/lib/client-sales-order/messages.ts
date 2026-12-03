/**
 * Bilingual copy for the customer Sales Order panel.
 *
 * Structural keys (`filter*`, `totalRecordsLabel`, …) satisfy the shared
 * `ListFilterBar` / `ListPagination` contracts (`ListFilterCopy` /
 * `ListPaginationCopy` in `@/lib/dashboard/list-controls`), so the toolbar and
 * footer read identically to Service Build / Payment Entry.
 */

import type { ClientSalesOrderStatusKey } from "./types";

export interface ClientSalesOrderCopy {
  heading: string;
  subtitle: string;
  loading: string;
  loadFailed: string;
  retry: string;
  back: string;
  signInAgain: string;
  sessionExpiredTitle: string;

  permissionTitle: string;
  permissionHint: string;

  /** Shown when the account has no linked Customer record. */
  noCustomerTitle: string;
  noCustomerHint: string;

  // ---- Summary (synced to the active filters) ----
  summaryHeading: string;
  summaryHint: string;
  summaryTotal: string;
  summaryAmount: string;
  summarySubmitted: string;
  summarySubmittedAmount: string;
  summaryMonth: string;
  summaryLatest: string;
  summaryNone: string;
  statusBreakdownHeading: string;
  statusBreakdownEmpty: string;

  listHeading: string;
  emptyTitle: string;
  emptyHint: string;
  noMatchTitle: string;
  noMatchHint: string;
  clearFilters: string;

  // ---- Table ----
  colSl: string;
  colId: string;
  colDate: string;
  colDelivery: string;
  colStatus: string;
  colAmount: string;
  colAction: string;
  viewDetails: string;

  // ---- Details popup ----
  detailsHeading: string;
  detailsLoading: string;
  dSubtitle: string;
  dSecInfo: string;
  dSecAmount: string;
  dSecReference: string;
  /** Payment block inside the details popup ("To Deliver and Bill" orders only). */
  dSecPayment: string;
  payNow: string;
  payAmountLabel: string;
  payMethodsLabel: string;
  payMethodsValue: string;
  payNote: string;
  payAdvanceNote: string;
  dOrderId: string;
  dOrderDate: string;
  dDeliveryDate: string;
  dStatus: string;
  dCompany: string;
  dCustomer: string;
  dPoNo: string;
  dProject: string;
  dContactPerson: string;
  dContactEmail: string;
  dRemark: string;
  dAmountTotal: string;
  dNetTotal: string;
  dTaxes: string;
  dDiscount: string;
  itemsHeading: string;
  itemsEmpty: string;
  iItem: string;
  iQty: string;
  iRate: string;
  iAmount: string;
  verified: string;
  close: string;

  // ---- Status labels (keyed by the lower-case ERPNext status) ----
  statuses: Record<ClientSalesOrderStatusKey, string>;

  // ---- Filters (ListFilterCopy) ----
  filterHeading: string;
  filterHint: string;
  filterSearchLabel: string;
  filterSearchPlaceholder: string;
  filterStatusLabel: string;
  filterStatusAll: string;
  filterAmountLabel: string;
  filterAmountAny: string;
  filterAmountExact: string;
  filterAmountRange: string;
  filterAmountExactPlaceholder: string;
  filterMinPlaceholder: string;
  filterMaxPlaceholder: string;
  filterFromLabel: string;
  filterToLabel: string;
  filterApply: string;
  filterClear: string;
  filterInvalidAmount: string;
  filterInvalidAmountRange: string;
  filterInvalidDateRange: string;

  // ---- Pagination (ListPaginationCopy) ----
  totalRecordsLabel: string;
  rowsPerPageShow: string;
  rowsPerPageSuffix: string;
  pagePrev: string;
  pageNext: string;
  pageLabel: string;
  pageOf: string;
  paginationRangeLabel: string;
  ofLabel: string;
}

const BN: ClientSalesOrderCopy = {
  heading: "সেলস অর্ডার",
  subtitle: "আপনার অ্যাকাউন্টের সব সেলস অর্ডার এক জায়গায় দেখুন।",
  loading: "সেলস অর্ডার লোড হচ্ছে…",
  loadFailed: "সেলস অর্ডার লোড করা যায়নি।",
  retry: "আবার চেষ্টা করুন",
  back: "ফিরে যান",
  signInAgain: "আবার সাইন ইন করুন",
  sessionExpiredTitle: "আপনার সেশন শেষ হয়ে গেছে",

  permissionTitle: "অনুমতি নেই",
  permissionHint: "এই তথ্য দেখার অনুমতি আপনার অ্যাকাউন্টে নেই।",

  noCustomerTitle: "কোনো গ্রাহক সংযুক্ত নেই",
  noCustomerHint:
    "আপনার অ্যাকাউন্টের সাথে কোনো Customer রেকর্ড সংযুক্ত নেই। সহায়তার জন্য অনুগ্রহ করে যোগাযোগ করুন।",

  summaryHeading: "সেলস অর্ডার সারসংক্ষেপ",
  summaryHint: "ফিল্টার অনুযায়ী",
  summaryTotal: "মোট অর্ডার",
  summaryAmount: "মোট পরিমাণ",
  // "total paid" wording: these two tiles count orders fully paid by a
  // submitted Payment Entry (the table's "ডেলিভারি ও পেমেন্ট সম্পন্ন" rows).
  summarySubmitted: "মোট পরিশোধিত অর্ডার",
  summarySubmittedAmount: "মোট পরিশোধিত পরিমাণ",
  summaryMonth: "এই মাসের অর্ডার",
  summaryLatest: "সর্বশেষ অর্ডার",
  summaryNone: "কোনো অর্ডার নেই",
  statusBreakdownHeading: "স্ট্যাটাস অনুযায়ী",
  statusBreakdownEmpty: "এখনো কোনো অর্ডার নেই।",

  listHeading: "অর্ডার তালিকা",
  emptyTitle: "এখনো কোনো সেলস অর্ডার নেই",
  emptyHint: "আপনার অ্যাকাউন্টে এখনো কোনো সেলস অর্ডার তৈরি হয়নি।",
  noMatchTitle: "কোনো অর্ডার মিলছে না",
  noMatchHint: "ফিল্টার বদলে আবার চেষ্টা করুন অথবা সব ফিল্টার মুছে দিন।",
  clearFilters: "ফিল্টার মুছুন",

  colSl: "ক্রম",
  colId: "অর্ডার আইডি",
  colDate: "অর্ডার তারিখ",
  colDelivery: "ডেলিভারি তারিখ",
  colStatus: "স্ট্যাটাস",
  colAmount: "পরিমাণ",
  colAction: "অ্যাকশন",
  viewDetails: "বিস্তারিত",

  detailsHeading: "অর্ডার বিস্তারিত",
  detailsLoading: "বিস্তারিত লোড হচ্ছে…",
  dSubtitle: "সেলস অর্ডার",
  dSecInfo: "অর্ডার তথ্য",
  dSecAmount: "পরিমাণ",
  dSecReference: "রেফারেন্স",
  dSecPayment: "পেমেন্ট",
  payNow: "পেমেন্ট করুন",
  payAmountLabel: "প্রদেয় পরিমাণ",
  payMethodsLabel: "পেমেন্ট মাধ্যম",
  payMethodsValue: "অনলাইন / বিকাশ / নগদ / রকেট / ব্যাংক",
  payNote: "বিল হওয়ার আগেই অগ্রিম হিসেবে জমা দিতে পারবেন।",
  payAdvanceNote: "হিসাব বিভাগ যাচাই করে বিলের সাথে সমন্বয় করবে।",
  dOrderId: "অর্ডার আইডি",
  dOrderDate: "অর্ডার তারিখ",
  dDeliveryDate: "ডেলিভারি তারিখ",
  dStatus: "স্ট্যাটাস",
  dCompany: "কোম্পানি",
  dCustomer: "গ্রাহক",
  dPoNo: "পিও নম্বর",
  dProject: "প্রজেক্ট",
  dContactPerson: "যোগাযোগ ব্যক্তি",
  dContactEmail: "যোগাযোগ ইমেইল",
  dRemark: "মন্তব্য",
  dAmountTotal: "সর্বমোট",
  dNetTotal: "নিট টোটাল",
  dTaxes: "ট্যাক্স",
  dDiscount: "ডিসকাউন্ট",
  itemsHeading: "আইটেম",
  itemsEmpty: "কোনো আইটেম নেই।",
  iItem: "আইটেম",
  iQty: "পরিমাণ",
  iRate: "দর",
  iAmount: "মোট",
  verified: "যাচাইকৃত",
  close: "বন্ধ করুন",

  statuses: {
    draft: "খসড়া",
    submitted: "সাবমিটেড",
    "to deliver and bill": "ডেলিভারি ও বিল বাকি",
    "to bill": "বিল বাকি",
    "to deliver": "ডেলিভারি বাকি",
    completed: "সম্পন্ন",
    closed: "ক্লোজড",
    "on hold": "হোল্ডে",
    cancelled: "বাতিল",
    "delivered and paid": "ডেলিভারি ও পেমেন্ট সম্পন্ন",
  },

  filterHeading: "ফিল্টার",
  filterHint: "অর্ডার খুঁজতে নিচের ফিল্টার ব্যবহার করুন",
  filterSearchLabel: "সার্চ",
  filterSearchPlaceholder: "অর্ডার আইডি, গ্রাহক বা পিও নম্বর…",
  filterStatusLabel: "স্ট্যাটাস",
  filterStatusAll: "সব স্ট্যাটাস",
  filterAmountLabel: "পরিমাণ",
  filterAmountAny: "যেকোনো",
  filterAmountExact: "নির্দিষ্ট",
  filterAmountRange: "রেঞ্জ",
  filterAmountExactPlaceholder: "যেমন ৫০০০",
  filterMinPlaceholder: "সর্বনিম্ন",
  filterMaxPlaceholder: "সর্বোচ্চ",
  filterFromLabel: "শুরুর তারিখ",
  filterToLabel: "শেষ তারিখ",
  filterApply: "প্রয়োগ করুন",
  filterClear: "মুছুন",
  filterInvalidAmount: "সঠিক পরিমাণ দিন।",
  filterInvalidAmountRange: "সর্বনিম্ন পরিমাণ সর্বোচ্চের চেয়ে বড় হতে পারবে না।",
  filterInvalidDateRange: "শুরুর তারিখ শেষ তারিখের পরে হতে পারবে না।",

  totalRecordsLabel: "মোট রেকর্ড",
  rowsPerPageShow: "দেখান",
  rowsPerPageSuffix: "টি",
  pagePrev: "আগের",
  pageNext: "পরের",
  pageLabel: "পৃষ্ঠা",
  pageOf: "/",
  paginationRangeLabel: "দেখানো হচ্ছে",
  ofLabel: "মোট",
};

const EN: ClientSalesOrderCopy = {
  heading: "Sales Orders",
  subtitle: "Every sales order recorded against your account, in one place.",
  loading: "Loading sales orders…",
  loadFailed: "Sales orders could not be loaded.",
  retry: "Try again",
  back: "Back",
  signInAgain: "Sign in again",
  sessionExpiredTitle: "Your session has expired",

  permissionTitle: "No permission",
  permissionHint: "Your account is not permitted to view this information.",

  noCustomerTitle: "No customer linked",
  noCustomerHint:
    "No Customer record is linked to your account. Please contact support for help.",

  summaryHeading: "Sales Order Summary",
  summaryHint: "Matches filters",
  summaryTotal: "Total Orders",
  summaryAmount: "Total Amount",
  summarySubmitted: "Total Paid Orders",
  summarySubmittedAmount: "Total Paid Amount",
  summaryMonth: "This Month",
  summaryLatest: "Latest Order",
  summaryNone: "No orders",
  statusBreakdownHeading: "By status",
  statusBreakdownEmpty: "No orders yet.",

  listHeading: "Order List",
  emptyTitle: "No sales orders yet",
  emptyHint: "No sales order has been recorded against your account yet.",
  noMatchTitle: "No orders match",
  noMatchHint: "Adjust the filters and try again, or clear all filters.",
  clearFilters: "Clear filters",

  colSl: "SL",
  colId: "Order ID",
  colDate: "Order Date",
  colDelivery: "Delivery Date",
  colStatus: "Status",
  colAmount: "Amount",
  colAction: "Action",
  viewDetails: "Details",

  detailsHeading: "Order Details",
  detailsLoading: "Loading details…",
  dSubtitle: "Sales Order",
  dSecInfo: "Order Info",
  dSecAmount: "Amounts",
  dSecReference: "Reference",
  dSecPayment: "Payment",
  payNow: "Pay Now",
  payAmountLabel: "Payable amount",
  payMethodsLabel: "Payment methods",
  payMethodsValue: "Online / bKash / Nagad / Rocket / Bank",
  payNote: "You can pay an advance before this order is billed.",
  payAdvanceNote: "Accounts verifies it and reconciles it against the bill.",
  dOrderId: "Order ID",
  dOrderDate: "Order Date",
  dDeliveryDate: "Delivery Date",
  dStatus: "Status",
  dCompany: "Company",
  dCustomer: "Customer",
  dPoNo: "PO No",
  dProject: "Project",
  dContactPerson: "Contact Person",
  dContactEmail: "Contact Email",
  dRemark: "Remarks",
  dAmountTotal: "Grand Total",
  dNetTotal: "Net Total",
  dTaxes: "Taxes",
  dDiscount: "Discount",
  itemsHeading: "Items",
  itemsEmpty: "No items.",
  iItem: "Item",
  iQty: "Qty",
  iRate: "Rate",
  iAmount: "Amount",
  verified: "Verified",
  close: "Close",

  statuses: {
    draft: "Draft",
    submitted: "Submitted",
    "to deliver and bill": "To Deliver and Bill",
    "to bill": "To Bill",
    "to deliver": "To Deliver",
    completed: "Completed",
    closed: "Closed",
    "on hold": "On Hold",
    cancelled: "Cancelled",
    "delivered and paid": "Delivered and Paid",
  },

  filterHeading: "Filter",
  filterHint: "Use the filters below to find orders",
  filterSearchLabel: "Search",
  filterSearchPlaceholder: "Order ID, customer or PO number…",
  filterStatusLabel: "Status",
  filterStatusAll: "All statuses",
  filterAmountLabel: "Amount",
  filterAmountAny: "Any",
  filterAmountExact: "Exact",
  filterAmountRange: "Range",
  filterAmountExactPlaceholder: "e.g. 5000",
  filterMinPlaceholder: "Min",
  filterMaxPlaceholder: "Max",
  filterFromLabel: "From date",
  filterToLabel: "To date",
  filterApply: "Apply",
  filterClear: "Clear",
  filterInvalidAmount: "Enter a valid amount.",
  filterInvalidAmountRange: "Minimum amount cannot exceed the maximum.",
  filterInvalidDateRange: "The from date cannot be after the to date.",

  totalRecordsLabel: "Total Records",
  rowsPerPageShow: "Show",
  rowsPerPageSuffix: "rows",
  pagePrev: "Prev",
  pageNext: "Next",
  pageLabel: "Page",
  pageOf: "of",
  paginationRangeLabel: "Showing",
  ofLabel: "of",
};

export function clientSalesOrderCopyFor(language: string): ClientSalesOrderCopy {
  return language === "en" ? EN : BN;
}
