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

/** One row of the Desk List at `/desk/leaves/leave-application`. */
export interface LeaveApplicationRow {
  name: string;
  employee?: string;
  employee_name?: string;
  leave_type?: string;
  from_date?: string;
  to_date?: string;
  posting_date?: string;
  total_leave_days?: number;
  half_day?: number;
  leave_approver?: string;
  leave_approver_name?: string;
  company?: string;
  description?: string;
  status?: string;
  docstatus?: number;
  creation?: string;
  modified?: string;
}

export interface LeaveApplicationListPayload {
  rows: LeaveApplicationRow[];
  count: number;
  summary: { total: number; open: number; approved: number; rejected: number };
}

export interface LeaveApplicationStatusInput {
  name: string;
  status: string;
}

export interface LeaveApplicationStatusResult {
  row: LeaveApplicationRow;
  verified: boolean;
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

/** One Employee choice in the Leave Application form (approver pre-resolved). */
export interface LeaveFormEmployeeOption {
  name: string;
  employee_name: string;
  department?: string;
  designation?: string;
  company?: string;
  status?: string;
  /** User resolved from the Department `leave_approvers` child table. */
  leave_approver?: string;
  leave_approver_name?: string;
}

export interface LeaveFormOptions {
  employees: LeaveFormEmployeeOption[];
  leave_types: { name: string }[];
}

export interface LeaveApplicationCreateInput {
  employee: string;
  leave_type: string;
  from_date: string;
  to_date: string;
  description?: string;
}

export interface LeaveApplicationCreateResult {
  row: LeaveApplicationRow;
  verified: boolean;
}
