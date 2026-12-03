import type { ListFilterCopy, ListPaginationCopy } from "@/lib/dashboard/list-controls";
import { journalListCopyFor } from "@/lib/journal-entry/list-copy";

/**
 * Copy for the right-side Sales Order history panel on
 * `/userDashboard/sales-order`.
 *
 * The panel mirrors the Journal Entry list (filter toolbar → table →
 * pagination → details sheet), so the shared filter/pagination labels come
 * straight from the journal copy and only the order-specific strings live
 * here.
 */
export interface SalesOrderListCopy extends ListFilterCopy, ListPaginationCopy {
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
  filterInvalidAmount: string;
  filterInvalidAmountRange: string;
  filterInvalidDateRange: string;

  colSl: string;
  colId: string;
  colDate: string;
  colCustomer: string;
  colDelivery: string;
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
  dCustomerSection: string;
  dSecItems: string;
  dSecAmount: string;
  dName: string;
  dOrderDate: string;
  dDeliveryDate: string;
  dCompany: string;
  dPriceList: string;
  dStatus: string;
  dCustomer: string;
  dCustomerName: string;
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

const BN: Omit<SalesOrderListCopy, keyof ListFilterCopy | keyof ListPaginationCopy> = {
  heading: "সেলস অর্ডার তালিকা",
  subtitle: "আপনার তৈরি করা সেলস অর্ডারগুলো এখানে দেখা যাবে — বিস্তারিত দেখুন বা নতুন অর্ডার তৈরি করুন।",
  loading: "সেলস অর্ডার লোড হচ্ছে…",
  loadFailed: "সেলস অর্ডার তালিকা লোড করা যায়নি।",
  retry: "আবার চেষ্টা করুন",
  emptyTitle: "এখনো কোনো সেলস অর্ডার নেই",
  emptyHint: "উপরের “নতুন সেলস অর্ডার” বাটনে চাপ দিয়ে প্রথম অর্ডারটি তৈরি করুন।",
  listHeading: "সেলস অর্ডার তালিকা",
  noMatchTitle: "কোনো অর্ডার মেলেনি",
  noMatchHint: "ফিল্টার বদলে আবার চেষ্টা করুন অথবা ফিল্টার মুছে দিন।",
  clearFilters: "ফিল্টার মুছুন",
  viewDetails: "বিস্তারিত দেখুন",
  close: "বন্ধ করুন",
  detailsHeading: "সেলস অর্ডার বিবরণ",
  filterInvalidAmount: "সঠিক পরিমাণ লিখুন (০ বা তার বেশি)।",
  filterInvalidAmountRange: "সর্বনিম্ন পরিমাণ সর্বোচ্চের চেয়ে বড় হতে পারে না।",
  filterInvalidDateRange: "শুরুর তারিখ শেষের তারিখের পরে হতে পারে না।",

  colSl: "ক্রম",
  colId: "অর্ডার আইডি",
  colDate: "অর্ডার তারিখ",
  colCustomer: "কাস্টমার",
  colDelivery: "ডেলিভারি তারিখ",
  colAmount: "মোট পরিমাণ",
  colStatus: "স্ট্যাটাস",
  colAction: "অ্যাকশন",

  statuses: {
    draft: "ড্রাফট",
    submitted: "সাবমিটেড",
    cancelled: "বাতিল",
    "to deliver and bill": "ডেলিভারি ও বিল বাকি",
    "to bill": "বিল বাকি",
    "to deliver": "ডেলিভারি বাকি",
    "delivered and paid": "ডেলিভারি ও পেমেন্ট সম্পন্ন",
    completed: "সম্পন্ন",
    closed: "ক্লোজড",
    "on hold": "স্থগিত",
  },

  summaryHeading: "সেলস অর্ডার সারসংক্ষেপ",
  summaryHint: "সর্বশেষ হিসাব",
  summaryTotalRecords: "মোট অর্ডার",
  summaryTotalAmount: "মোট পরিমাণ",
  summaryMonth: "এই মাসের অর্ডার",
  summaryMonthAmount: "এই মাসের পরিমাণ",
  summarySubmitted: "সাবমিটেড পরিমাণ",
  summaryLatest: "সর্বশেষ অর্ডার",
  summaryNone: "—",

  dSecInfo: "অর্ডার তথ্য",
  dCustomerSection: "কাস্টমার",
  dSecItems: "আইটেম",
  dSecAmount: "পরিমাণ",
  dName: "অর্ডার আইডি",
  dOrderDate: "অর্ডার তারিখ",
  dDeliveryDate: "ডেলিভারি তারিখ",
  dCompany: "কোম্পানি",
  dPriceList: "প্রাইস লিস্ট",
  dStatus: "স্ট্যাটাস",
  dCustomer: "কাস্টমার আইডি",
  dCustomerName: "কাস্টমারের নাম",
  dGrandTotal: "সর্বমোট",
  dTotalQty: "মোট পরিমাণ (পরিমাণ)",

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

const EN: Omit<SalesOrderListCopy, keyof ListFilterCopy | keyof ListPaginationCopy> = {
  heading: "Sales order list",
  subtitle: "Every sales order you created — open the details or create a new order.",
  loading: "Loading sales orders…",
  loadFailed: "Could not load the sales order list.",
  retry: "Try again",
  emptyTitle: "No sales orders yet",
  emptyHint: "Use the “New sales order” button above to create your first order.",
  listHeading: "Sales order list",
  noMatchTitle: "No orders match",
  noMatchHint: "Adjust the filters or clear them and try again.",
  clearFilters: "Clear filters",
  viewDetails: "View details",
  close: "Close",
  detailsHeading: "Sales order details",
  filterInvalidAmount: "Enter a valid amount (0 or more).",
  filterInvalidAmountRange: "The minimum amount cannot exceed the maximum.",
  filterInvalidDateRange: "The start date cannot be after the end date.",

  colSl: "Sl",
  colId: "Order ID",
  colDate: "Order date",
  colCustomer: "Customer",
  colDelivery: "Delivery date",
  colAmount: "Amount",
  colStatus: "Status",
  colAction: "Action",

  statuses: {
    draft: "Draft",
    submitted: "Submitted",
    cancelled: "Cancelled",
    "to deliver and bill": "To deliver and bill",
    "to bill": "To bill",
    "to deliver": "To deliver",
    "delivered and paid": "Delivered and Paid",
    completed: "Completed",
    closed: "Closed",
    "on hold": "On hold",
  },

  summaryHeading: "Sales order summary",
  summaryHint: "Running totals",
  summaryTotalRecords: "Total orders",
  summaryTotalAmount: "Total amount",
  summaryMonth: "Orders this month",
  summaryMonthAmount: "This month's amount",
  summarySubmitted: "Submitted amount",
  summaryLatest: "Latest order",
  summaryNone: "—",

  dSecInfo: "Order information",
  dCustomerSection: "Customer",
  dSecItems: "Items",
  dSecAmount: "Amount",
  dName: "Order ID",
  dOrderDate: "Order date",
  dDeliveryDate: "Delivery date",
  dCompany: "Company",
  dPriceList: "Price list",
  dStatus: "Status",
  dCustomer: "Customer ID",
  dCustomerName: "Customer name",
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

export function salesOrderListCopyFor(language: string): SalesOrderListCopy {
  const base = journalListCopyFor(language);
  const local = language === "en" ? EN : BN;
  return { ...base, ...local };
}
