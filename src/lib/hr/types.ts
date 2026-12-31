/** Shared types for the staff HR module (`/userDashboard/hr`). */

export interface EmployeeRow {
  name: string;
  employee_name: string;
  designation?: string;
  department?: string;
  company?: string;
  status?: string;
  date_of_joining?: string;
  gender?: string;
  cell_number?: string;
  user_id?: string;
  creation?: string;
}

export interface EmployeeListPayload {
  rows: EmployeeRow[];
  count: number;
  summary: { total: number; active: number };
}

export interface EmployeeFormOptions {
  companies: string[];
  designations: string[];
  departments: string[];
  genders: string[];
  statuses: string[];
  default_company: string;
}

export interface EmployeeCreateInput {
  first_name: string;
  employee_name: string;
  gender: string;
  date_of_birth: string;
  date_of_joining: string;
  company: string;
  email: string;
  designation: string;
  department: string;
  cell_number: string;
  status: string;
}

export interface EmployeeCreateResult {
  employee: EmployeeRow;
  user: { name: string; created: boolean; reason: string; roles: string[] };
  verified: boolean;
}

/** `Select` option pair used by DashboardSelect / RemoteSearchInput. */
export interface SelectOption {
  value: string;
  label: string;
}
