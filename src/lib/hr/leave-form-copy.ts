/**
 * Copy for the Leave Application Form pane on
 * `/userDashboard/leave-application-form`.
 *
 * The pane opens like the payment-entry screen (heading card + one primary
 * action) and the "আবেদন করুন" button swaps in the Leave Application form that
 * posts to the Desk doctype at `/desk/leaves/leave-application`.
 */
export interface HrLeaveFormCopy {
  heading: string;
  introTitle: string;
  introHint: string;
  apply: string;

  formHeading: string;
  formHint: string;

  loading: string;
  loadFailed: string;
  retry: string;
  noEmployees: string;
  noLeaveTypes: string;

  fEmployee: string;
  fLeaveType: string;
  fFrom: string;
  fTo: string;
  fApprover: string;
  fApproverNone: string;
  fApproverHint: string;
  fDescription: string;
  fDescriptionPlaceholder: string;

  selectPlaceholder: string;
  requiredHint: string;
  back: string;
  submit: string;
  submitting: string;

  errRequired: string;
  errRange: string;
  createFailed: string;
  created: string;
}

const BN: HrLeaveFormCopy = {
  heading: "ছুটির আবেদন ফরম",
  introTitle: "ছুটির আবেদন করুন",
  introHint:
    "কর্মচারী, ছুটির ধরন ও তারিখ নির্বাচন করে আবেদন জমা দিন — অনুমোদনের জন্য এটি সরাসরি ডেস্কের Leave Application তালিকায় (Open অবস্থায়) যাবে।",
  apply: "ছুটির আবেদন করুন",

  formHeading: "ছুটির আবেদন ফরম",
  formHint: "সবকিছু পূরণ করে জমা দিলে আবেদনটি Leave Application হিসেবে সংরক্ষিত হবে।",

  loading: "লোড হচ্ছে…",
  loadFailed: "কর্মচারী ও ছুটির ধরনের তালিকা লোড করা যায়নি।",
  retry: "আবার চেষ্টা করুন",
  noEmployees: "কোনো সক্রিয় কর্মচারী পাওয়া যায়নি।",
  noLeaveTypes: "কোনো ছুটির ধরন পাওয়া যায়নি।",

  fEmployee: "কর্মচারী",
  fLeaveType: "ছুটির ধরন",
  fFrom: "শুরুর তারিখ",
  fTo: "শেষ তারিখ",
  fApprover: "ছুটির অনুমোদনকারী",
  fApproverNone: "এই কর্মচারীর বিভাগে কোনো অনুমোদনকারী নির্ধারিত নেই।",
  fApproverHint: "কর্মচারীর বিভাগের leave_approvers থেকে স্বয়ংক্রিয়ভাবে নেওয়া হয়েছে।",
  fDescription: "কারণ / বিবরণ",
  fDescriptionPlaceholder: "ছুটির কারণ লিখুন",

  selectPlaceholder: "নির্বাচন করুন",
  requiredHint: "* চিহ্নিত ঘরগুলো পূরণ করা আবশ্যক",
  back: "ফিরে যান",
  submit: "আবেদন জমা দিন",
  submitting: "জমা হচ্ছে…",

  errRequired: "কর্মচারী, ছুটির ধরন এবং দুটি তারিখ পূরণ করুন।",
  errRange: "শেষ তারিখ শুরুর তারিখের আগে হতে পারে না।",
  createFailed: "ছুটির আবেদন জমা দেওয়া যায়নি।",
  created: "ছুটির আবেদন জমা হয়েছে: {name}",
};

const EN: HrLeaveFormCopy = {
  heading: "Leave Application Form",
  introTitle: "Apply for leave",
  introHint:
    "Pick the employee, leave type and dates, then submit — the application goes straight to the Desk Leave Application list (status Open).",
  apply: "Apply for Leave",

  formHeading: "Leave Application Form",
  formHint: "Fill in every field and submit to save the Leave Application.",

  loading: "Loading…",
  loadFailed: "Could not load the employee and leave type lists.",
  retry: "Try again",
  noEmployees: "No active employees found.",
  noLeaveTypes: "No leave types found.",

  fEmployee: "Employee",
  fLeaveType: "Leave type",
  fFrom: "From date",
  fTo: "To date",
  fApprover: "Leave approver",
  fApproverNone: "No leave approver is set on this employee's department.",
  fApproverHint: "Resolved automatically from the employee's department leave_approvers.",
  fDescription: "Reason / description",
  fDescriptionPlaceholder: "Write the reason for leave",

  selectPlaceholder: "Select",
  requiredHint: "* marked fields are required",
  back: "Back",
  submit: "Submit application",
  submitting: "Submitting…",

  errRequired: "Fill in the employee, leave type and both dates.",
  errRange: "To date cannot be before from date.",
  createFailed: "Could not submit the leave application.",
  created: "Leave application submitted: {name}",
};

export function hrLeaveFormCopyFor(language: string): HrLeaveFormCopy {
  return language === "en" ? EN : BN;
}
