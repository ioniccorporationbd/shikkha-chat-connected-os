/**
 * Bilingual copy for the staff HR module (`/userDashboard/hr`).
 *
 * Bangla is the default locale; English is chosen when the portal language is
 * `en`. Kept here (not in a component) so the HR landing page and the Employee
 * panel share the exact same labels.
 */

export type HrLanguage = "bn" | "en";

export interface HrCopy {
  hrTitle: string;
  hrSubtitle: string;
  employeeRoute: string;
  employeeRouteHint: string;
  leaveRoute: string;
  leaveRouteHint: string;
  routesHeading: string;
  back: string;
  loading: string;
  retry: string;
  listError: string;
  optionsError: string;

  employeeHeading: string;
  newEmployee: string;
  close: string;
  searchPlaceholder: string;
  empty: string;
  colId: string;
  colName: string;
  colDesignation: string;
  colDepartment: string;
  colCompany: string;
  colJoining: string;
  colStatus: string;
  colUser: string;
  summaryTotal: string;
  summaryActive: string;
  showingCount: string;

  formHeading: string;
  fFirstName: string;
  fEmployeeName: string;
  fEmail: string;
  fGender: string;
  fDob: string;
  fDoj: string;
  fCompany: string;
  fDesignation: string;
  fDepartment: string;
  fCell: string;
  fStatus: string;
  emailHint: string;
  selectPlaceholder: string;
  requiredHint: string;
  submit: string;
  submitting: string;

  errRequired: string;
  errEmail: string;
  createdWithUser: string;
  createdLinked: string;
  createFailed: string;
}

const BN: HrCopy = {
  hrTitle: "এইচআর",
  hrSubtitle: "কর্মচারী ও মানবসম্পদ ব্যবস্থাপনা",
  employeeRoute: "কর্মচারী",
  employeeRouteHint: "কর্মচারীর তালিকা দেখুন ও নতুন কর্মচারী তৈরি করুন",
  leaveRoute: "ছুটির আবেদন",
  leaveRouteHint: "সব ছুটির আবেদন ও প্রতিটির বিস্তারিত দেখুন",
  routesHeading: "এইচআর মডিউল",
  back: "ফিরে যান",
  loading: "লোড হচ্ছে…",
  retry: "আবার চেষ্টা করুন",
  listError: "কর্মচারীর তালিকা লোড করা যায়নি।",
  optionsError: "ফর্মের অপশন লোড করা যায়নি।",

  employeeHeading: "কর্মচারী",
  newEmployee: "কর্মচারী তৈরি করুন",
  close: "বন্ধ করুন",
  searchPlaceholder: "নাম বা আইডি দিয়ে খুঁজুন",
  empty: "এখনও কোনো কর্মচারী নেই।",
  colId: "আইডি",
  colName: "নাম",
  colDesignation: "পদবি",
  colDepartment: "বিভাগ",
  colCompany: "কোম্পানি",
  colJoining: "যোগদান",
  colStatus: "স্ট্যাটাস",
  colUser: "ইউজার",
  summaryTotal: "মোট কর্মচারী",
  summaryActive: "সক্রিয়",
  showingCount: "দেখানো হচ্ছে {shown} / {total}",

  formHeading: "নতুন কর্মচারী",
  fFirstName: "নামের প্রথম অংশ",
  fEmployeeName: "কর্মচারীর পূর্ণ নাম",
  fEmail: "লগইন ইমেইল",
  fGender: "লিঙ্গ",
  fDob: "জন্ম তারিখ",
  fDoj: "যোগদানের তারিখ",
  fCompany: "কোম্পানি",
  fDesignation: "পদবি",
  fDepartment: "বিভাগ",
  fCell: "মোবাইল নম্বর",
  fStatus: "স্ট্যাটাস",
  emailHint: "এই ইমেইলে Employee রোলের একটি ইউজারও তৈরি হবে",
  selectPlaceholder: "নির্বাচন করুন",
  requiredHint: "* চিহ্নিত ঘরগুলো আবশ্যক",
  submit: "কর্মচারী তৈরি করুন",
  submitting: "তৈরি হচ্ছে…",

  errRequired: "আবশ্যক ঘরগুলো পূরণ করুন।",
  errEmail: "সঠিক ইমেইল ঠিকানা দিন।",
  createdWithUser: "{employee} তৈরি হয়েছে — ইউজার {email} শুধু Employee রোলে খোলা হয়েছে।",
  createdLinked: "{employee} তৈরি হয়েছে — {email} ইমেইলের ইউজার আগেই ছিল, লিংক করা হয়েছে।",
  createFailed: "কর্মচারী তৈরি করা যায়নি।",
};

const EN: HrCopy = {
  hrTitle: "HR",
  hrSubtitle: "Employee & people management",
  employeeRoute: "Employee",
  employeeRouteHint: "Browse the employee list and onboard a new employee",
  leaveRoute: "Leave Application",
  leaveRouteHint: "Browse every leave application and open its details",
  routesHeading: "HR modules",
  back: "Back",
  loading: "Loading…",
  retry: "Try again",
  listError: "Could not load the employee list.",
  optionsError: "Could not load the form options.",

  employeeHeading: "Employee",
  newEmployee: "Create Employee",
  close: "Close",
  searchPlaceholder: "Search by name or ID",
  empty: "No employees yet.",
  colId: "ID",
  colName: "Name",
  colDesignation: "Designation",
  colDepartment: "Department",
  colCompany: "Company",
  colJoining: "Joined",
  colStatus: "Status",
  colUser: "User",
  summaryTotal: "Total employees",
  summaryActive: "Active",
  showingCount: "Showing {shown} of {total}",

  formHeading: "New Employee",
  fFirstName: "First Name",
  fEmployeeName: "Employee Name",
  fEmail: "Login Email",
  fGender: "Gender",
  fDob: "Date of Birth",
  fDoj: "Date of Joining",
  fCompany: "Company",
  fDesignation: "Designation",
  fDepartment: "Department",
  fCell: "Cell Number",
  fStatus: "Status",
  emailHint: "A login User with the Employee role will also be created with this email",
  selectPlaceholder: "Select",
  requiredHint: "Fields marked * are required",
  submit: "Create Employee",
  submitting: "Creating…",

  errRequired: "Fill in the required fields.",
  errEmail: "Enter a valid email address.",
  createdWithUser: "{employee} created — login {email} opened with the Employee role only.",
  createdLinked: "{employee} created — the User for {email} already existed and was linked.",
  createFailed: "Could not create the employee.",
};

export function hrCopyFor(language: string | undefined): HrCopy {
  return (language || "bn").toLowerCase().startsWith("en") ? EN : BN;
}

/** Fill `{name}` style placeholders in one pass. */
export function hrFormat(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? "");
}
