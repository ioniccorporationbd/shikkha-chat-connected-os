import type { ListFilterCopy, ListPaginationCopy } from "@/lib/dashboard/list-controls";
import { journalListCopyFor } from "@/lib/journal-entry/list-copy";

/**
 * Copy for the right-side Purchase Order history panel on
 * `/userDashboard/purchase-order`.
 *
 * The panel mirrors the Journal Entry list (filter toolbar → table →
 * pagination → details sheet), so the shared filter/pagination labels come
 * straight from the journal copy and only the order-specific strings live
 * here.
 */
export interface PurchaseOrderListCopy extends ListFilterCopy, ListPaginationCopy {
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
  submitDraft: string;
  submittingDraft: string;
  submitDraftSuccess: string;
  submitDraftNoInvoice: string;
  submitDraftError: string;
  ensureInvoice: string;
  ensuringInvoice: string;
  ensureInvoiceSuccess: string;
  ensureInvoiceNoInvoice: string;
  ensureInvoiceError: string;
  close: string;
  detailsHeading: string;
  filterInvalidAmount: string;
  filterInvalidAmountRange: string;
  filterInvalidDateRange: string;

  colSl: string;
  colId: string;
  colDate: string;
  colSupplier: string;
  colSchedule: string;
  colAmount: string;
  colStatus: string;
  colAction: string;

  statuses: Record<string, string>;

  summaryHeading: string;
  summaryHint: string;
  summaryTotalRecords: string;
  summaryTotalAmount: string;
  summaryMonth: string;
  summaryMonthAmount: string;
  summarySubmitted: string;
  summaryLatest: string;
  summaryNone: string;

  dSecInfo: string;
  dSupplierSection: string;
  dSecItems: string;
  dSecAmount: string;
  dName: string;
  dOrderDate: string;
  dScheduleDate: string;
  dCompany: string;
  dPriceList: string;
  dStatus: string;
  dInvoice: string;
  dSupplier: string;
  dSupplierName: string;
  dGrandTotal: string;
  dTotalQty: string;

  colItem: string;
  colQty: string;
  colRate: string;
  colItemAmount: string;
  colUom: string;
  colWarehouse: string;
  itemsEmpty: string;

  detailLoading: string;
  detailError: string;
}

const BN: Omit<PurchaseOrderListCopy, keyof ListFilterCopy | keyof ListPaginationCopy> = {
  heading: "পারচেজ অর্ডার তালিকা",
  subtitle: "আপনার তৈরি করা পারচেজ অর্ডারগুলো এখানে দেখা যাবে — বিস্তারিত দেখুন বা নতুন পারচেজ অর্ডার তৈরি করুন।",
  loading: "পারচেজ অর্ডার লোড হচ্ছে…",
  loadFailed: "পারচেজ অর্ডার তালিকা লোড করা যায়নি।",
  retry: "আবার চেষ্টা করুন",
  emptyTitle: "এখনো কোনো পারচেজ অর্ডার নেই",
  emptyHint: "উপরের “নতুন পারচেজ অর্ডার” বাটনে চাপ দিয়ে প্রথম অর্ডারটি তৈরি করুন।",
  listHeading: "পারচেজ অর্ডার তালিকা",
  noMatchTitle: "কোনো অর্ডার মেলেনি",
  noMatchHint: "ফিল্টার বদলে আবার চেষ্টা করুন অথবা ফিল্টার মুছে দিন।",
  clearFilters: "ফিল্টার মুছুন",
  viewDetails: "বিস্তারিত দেখুন",
  submitDraft: "সাবমিট করুন",
  submittingDraft: "সাবমিট হচ্ছে…",
  submitDraftSuccess: "পারচেজ অর্ডার {name} সাবমিট হয়েছে — পারচেজ ইনভয়েস {invoice} খসড়া হিসেবে তৈরি হয়েছে।",
  submitDraftNoInvoice: "পারচেজ অর্ডার {name} সাবমিট হয়েছে, কিন্তু পারচেজ ইনভয়েস তৈরি হয়নি: {reason}",
  submitDraftError: "পারচেজ অর্ডার সাবমিট করা যায়নি।",
  ensureInvoice: "ইনভয়েস তৈরি করুন",
  ensuringInvoice: "ইনভয়েস তৈরি হচ্ছে…",
  ensureInvoiceSuccess: "পারচেজ অর্ডার {name} এর জন্য পারচেজ ইনভয়েস {invoice} খসড়া হিসেবে তৈরি হয়েছে।",
  ensureInvoiceNoInvoice: "পারচেজ ইনভয়েস তৈরি হয়নি: {reason}",
  ensureInvoiceError: "পারচেজ ইনভয়েস তৈরি করা যায়নি।",
  close: "বন্ধ করুন",
  detailsHeading: "পারচেজ অর্ডার বিবরণ",
  filterInvalidAmount: "সঠিক পরিমাণ লিখুন (০ বা তার বেশি)।",
  filterInvalidAmountRange: "সর্বনিম্ন পরিমাণ সর্বোচ্চের চেয়ে বড় হতে পারে না।",
  filterInvalidDateRange: "শুরুর তারিখ শেষের তারিখের পরে হতে পারে না।",

  colSl: "ক্রম",
  colId: "অর্ডার আইডি",
  colDate: "অর্ডার তারিখ",
  colSupplier: "সরবরাহকারী",
  colSchedule: "প্রাপ্তির তারিখ",
  colAmount: "মোট পরিমাণ",
  colStatus: "স্ট্যাটাস",
  colAction: "অ্যাকশন",

  statuses: {
    draft: "ড্রাফট",
    submitted: "সাবমিটেড",
    cancelled: "বাতিল",
    "to receive and bill": "প্রাপ্তি ও বিল বাকি",
    "to bill": "বিল বাকি",
    "to receive": "প্রাপ্তি বাকি",
    "delivered and paid": "প্রাপ্তি ও পেমেন্ট সম্পন্ন",
    completed: "সম্পন্ন",
    closed: "ক্লোজড",
    "on hold": "স্থগিত",
  },

  summaryHeading: "পারচেজ অর্ডার সারসংক্ষেপ",
  summaryHint: "সর্বশেষ হিসাব",
  summaryTotalRecords: "মোট অর্ডার",
  summaryTotalAmount: "মোট পরিমাণ",
  summaryMonth: "এই মাসের অর্ডার",
  summaryMonthAmount: "এই মাসের পরিমাণ",
  summarySubmitted: "সাবমিটেড পরিমাণ",
  summaryLatest: "সর্বশেষ অর্ডার",
  summaryNone: "—",

  dSecInfo: "অর্ডার তথ্য",
  dSupplierSection: "সরবরাহকারী",
  dSecItems: "আইটেম",
  dSecAmount: "পরিমাণ",
  dName: "অর্ডার আইডি",
  dOrderDate: "অর্ডার তারিখ",
  dScheduleDate: "প্রাপ্তির তারিখ",
  dCompany: "কোম্পানি",
  dPriceList: "প্রাইস লিস্ট",
  dStatus: "স্ট্যাটাস",
  dInvoice: "পারচেজ ইনভয়েস",
  dSupplier: "সরবরাহকারী আইডি",
  dSupplierName: "সরবরাহকারীর নাম",
  dGrandTotal: "সর্বমোট",
  dTotalQty: "মোট পরিমাণ",

  colItem: "আইটেম",
  colQty: "পরিমাণ",
  colRate: "রেট",
  colItemAmount: "মোট",
  colUom: "একক",
  colWarehouse: "ওয়্যারহাউস",
  itemsEmpty: "এই অর্ডারে কোনো আইটেম নেই।",

  detailLoading: "বিস্তারিত লোড হচ্ছে…",
  detailError: "বিস্তারিত লোড করা যায়নি।",
};

const EN: Omit<PurchaseOrderListCopy, keyof ListFilterCopy | keyof ListPaginationCopy> = {
  heading: "Purchase Order list",
  subtitle: "Every purchase order you created — open the details or create a new one.",
  loading: "Loading purchase orders…",
  loadFailed: "Could not load the purchase order list.",
  retry: "Try again",
  emptyTitle: "No purchase orders yet",
  emptyHint: "Use the “New purchase order” button above to create your first order.",
  listHeading: "Purchase Order list",
  noMatchTitle: "No orders match",
  noMatchHint: "Adjust the filters or clear them and try again.",
  clearFilters: "Clear filters",
  viewDetails: "View details",
  submitDraft: "Submit",
  submittingDraft: "Submitting…",
  submitDraftSuccess: "Purchase Order {name} submitted — Purchase Invoice {invoice} created as a draft.",
  submitDraftNoInvoice: "Purchase Order {name} submitted, but the Purchase Invoice could not be created: {reason}",
  submitDraftError: "Could not submit the purchase order.",
  ensureInvoice: "Create invoice",
  ensuringInvoice: "Creating invoice…",
  ensureInvoiceSuccess: "Purchase Invoice {invoice} created as a draft for Purchase Order {name}.",
  ensureInvoiceNoInvoice: "The Purchase Invoice could not be created: {reason}",
  ensureInvoiceError: "Could not create the purchase invoice.",
  close: "Close",
  detailsHeading: "Purchase Order details",
  filterInvalidAmount: "Enter a valid amount (0 or more).",
  filterInvalidAmountRange: "The minimum amount cannot exceed the maximum.",
  filterInvalidDateRange: "The start date cannot be after the end date.",

  colSl: "Sl",
  colId: "Order ID",
  colDate: "Order date",
  colSupplier: "Supplier",
  colSchedule: "Schedule date",
  colAmount: "Amount",
  colStatus: "Status",
  colAction: "Action",

  statuses: {
    draft: "Draft",
    submitted: "Submitted",
    cancelled: "Cancelled",
    "to receive and bill": "To receive and bill",
    "to bill": "To bill",
    "to receive": "To receive",
    "delivered and paid": "Delivered and Paid",
    completed: "Completed",
    closed: "Closed",
    "on hold": "On hold",
  },

  summaryHeading: "Purchase Order summary",
  summaryHint: "Running totals",
  summaryTotalRecords: "Total orders",
  summaryTotalAmount: "Total amount",
  summaryMonth: "Orders this month",
  summaryMonthAmount: "This month's amount",
  summarySubmitted: "Submitted amount",
  summaryLatest: "Latest order",
  summaryNone: "—",

  dSecInfo: "Order information",
  dSupplierSection: "Supplier",
  dSecItems: "Items",
  dSecAmount: "Amount",
  dName: "Order ID",
  dOrderDate: "Order date",
  dScheduleDate: "Schedule date",
  dCompany: "Company",
  dPriceList: "Price list",
  dStatus: "Status",
  dInvoice: "Purchase Invoice",
  dSupplier: "Supplier ID",
  dSupplierName: "Supplier name",
  dGrandTotal: "Grand total",
  dTotalQty: "Total quantity",

  colItem: "Item",
  colQty: "Qty",
  colRate: "Rate",
  colItemAmount: "Amount",
  colUom: "UOM",
  colWarehouse: "Warehouse",
  itemsEmpty: "This order has no items.",

  detailLoading: "Loading details…",
  detailError: "Could not load the details.",
};

export function purchaseOrderListCopyFor(language: string): PurchaseOrderListCopy {
  const base = journalListCopyFor(language);
  const local = language === "en" ? EN : BN;
  return { ...base, ...local };
}
