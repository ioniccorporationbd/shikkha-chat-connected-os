"use client";

import { getJson, postJson } from "@/lib/api/http";

import type {
  EmployeeCreateInput,
  EmployeeCreateResult,
  EmployeeFormOptions,
  EmployeeListPayload,
  LeaveApplicationListPayload,
  LeaveApplicationStatusInput,
  LeaveApplicationStatusResult,
} from "./types";

/** `GET /api/hr/employees` — the Employee master list (newest first). */
export function fetchHrEmployees(language: string): Promise<EmployeeListPayload> {
  const params = new URLSearchParams({ language });
  return getJson<EmployeeListPayload>(`/api/hr/employees?${params.toString()}`);
}

/** `GET /api/hr/leave-applications` — Leave Application list (newest first). */
export function fetchHrLeaveApplications(language: string): Promise<LeaveApplicationListPayload> {
  const params = new URLSearchParams({ language });
  return getJson<LeaveApplicationListPayload>(`/api/hr/leave-applications?${params.toString()}`);
}

/** `POST /api/hr/leave-applications/status` — approve / reject an Open application. */
export function updateHrLeaveApplicationStatus(
  data: LeaveApplicationStatusInput,
  language: string
): Promise<LeaveApplicationStatusResult> {
  return postJson<LeaveApplicationStatusResult>("/api/hr/leave-applications/status", {
    data,
    language,
  });
}

/** `GET /api/hr/options` — Select options for the Create Employee form. */
export function fetchHrFormOptions(language: string): Promise<EmployeeFormOptions> {
  const params = new URLSearchParams({ language });
  return getJson<EmployeeFormOptions>(`/api/hr/options?${params.toString()}`);
}

/** `POST /api/hr/employees/create` — Employee + its login User (role: Employee). */
export function createHrEmployee(
  data: EmployeeCreateInput,
  language: string
): Promise<EmployeeCreateResult> {
  return postJson<EmployeeCreateResult>("/api/hr/employees/create", { data, language });
}
