#!/usr/bin/env node
/**
 * E2E: staff "HR" rail item → HR landing → Employee panel → Create Employee
 * (which also provisions the login User with the Employee role).
 *
 * Boots the Frappe mock + a Next dev server pointed at it, logs in as the demo
 * staff user, walks the rail, creates an employee through the form and asserts
 * against the mock's own tables that the Employee (`HR-EMP-######`) AND the User
 * (roles: ["Employee"]) really exist. Cleans up both servers.
 *
 *   node scripts/hr-employee-e2e.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { chromium } from "/root/arogga-UI/node_modules/playwright/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MOCK_PORT = 8787;
const APP_PORT = 3011;
const APP_URL = `http://localhost:${APP_PORT}`;
const EMAIL = "tamim@ioniccorporation.com";
const PASSWORD = "demo1234";
const NEXT_LOG = path.join("/tmp", `hr-e2e-next-${process.pid}.log`);

const children = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function start(name, cmd, args, env, logFile) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const sink = logFile ? fs.createWriteStream(logFile, { flags: "a" }) : null;
  child.stdout.on("data", (chunk) => {
    sink?.write(chunk);
    if (process.env.E2E_VERBOSE) process.stdout.write(`[${name}] ${chunk}`);
  });
  child.stderr.on("data", (chunk) => {
    sink?.write(chunk);
    if (process.env.E2E_VERBOSE) process.stderr.write(`[${name}!] ${chunk}`);
  });
  children.push(child);
  return child;
}

/** The dev server prints "LOGIN OTP <email> = 123456"; read the newest one. */
function latestOtp(email) {
  if (!fs.existsSync(NEXT_LOG)) return null;
  const text = fs.readFileSync(NEXT_LOG, "utf8");
  const matches = [
    ...text.matchAll(new RegExp(`LOGIN OTP ${email.replace(/\./g, "\\.")} = (\\d{6})`, "g")),
  ];
  return matches.length ? matches[matches.length - 1][1] : null;
}

async function login(page, email = EMAIL) {
  await page.goto(`${APP_URL}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  // Let React hydrate before typing: filling inputs before hydration leaves the
  // form state empty and the submit click does nothing (dev-server flake).
  await page
    .waitForFunction(() => {
      const field = document.querySelector("input[name=username]");
      return Boolean(field && Object.keys(field).some((k) => k.startsWith("__react")));
    }, undefined, { timeout: 60_000 })
    .catch(() => {});
  await page.fill("input[name=username]", email);
  await page.fill("input[type=password]", PASSWORD);
  await page.click("button[type=submit]");
  const box = page.locator("input[inputmode=numeric]").first();
  await box.waitFor({ timeout: 60_000 });
  let code = null;
  for (let i = 0; i < 100 && !code; i += 1) {
    code = latestOtp(email);
    if (!code) await sleep(250);
  }
  if (!code) throw new Error(`no OTP logged for ${email}`);
  await box.click();
  await page.keyboard.type(code, { delay: 60 });
  await sleep(700);
  await page.locator("button[type=submit]").last().click();
}

async function waitFor(url, timeoutMs = 180_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {
      /* not up yet */
    }
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${url}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
  console.log(`  ✓ ${message}`);
}

const readHrMock = async () => {
  const res = await fetch(`http://127.0.0.1:${MOCK_PORT}/api/method/mock.hr.users.list`);
  const json = res.ok ? await res.json() : null;
  return json?.message?.data ?? json?.message ?? {};
};

async function pickSelect(page, labelRe, optionText) {
  const combo = page.getByRole("combobox", { name: labelRe }).first();
  await combo.waitFor({ state: "visible", timeout: 30_000 });
  await combo.click();
  const option = page.getByRole("option", { name: optionText, exact: true }).first();
  await option.waitFor({ state: "visible", timeout: 30_000 });
  await option.click();
}

let mock;
let app;
let browser;

try {
  mock = start(
    "mock",
    process.execPath,
    ["scripts/mock-frappe.mjs"],
    { MOCK_FRAPPE_PORT: String(MOCK_PORT) },
    NEXT_LOG
  );
  await waitFor(`http://127.0.0.1:${MOCK_PORT}/api/method/ping`);
  console.log("mock-frappe is up");

  app = start(
    "next",
    "npx",
    ["next", "dev", "-p", String(APP_PORT)],
    {
      FRAPPE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      NEXT_PUBLIC_FRAPPE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
    },
    NEXT_LOG
  );
  await waitFor(`${APP_URL}/login`);
  console.log("next dev is up");

  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();

  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  // --- login ------------------------------------------------------------
  await login(page);
  await page.waitForURL(/userDashboard/, { timeout: 120_000 });
  console.log("logged in →", page.url());

  // --- the rail: HR item sits directly below Leads ------------------------
  const hrNav = page.locator("[data-nav-hr]").first();
  await hrNav.waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "HR rail item is visible for the staff user");

  const order = await page.evaluate(() => {
    const all = [...document.querySelectorAll("[data-nav-key],[data-nav-leads],[data-nav-hr]")];
    return {
      leads: all.findIndex((el) => el.hasAttribute("data-nav-leads")),
      hr: all.findIndex((el) => el.hasAttribute("data-nav-hr")),
    };
  });
  assert(
    order.leads >= 0 && order.hr === order.leads + 1,
    `HR rail item sits directly below Leads (leads=${order.leads}, hr=${order.hr})`
  );

  // --- HR is a closed-by-default drop-down: click HR → Employee entry ------
  assert(
    (await page.locator("[data-nav-hr-employee]").count()) === 0,
    "HR drop-down is closed by default (no Employee entry before HR is clicked)"
  );
  assert(
    (await page.locator("[data-nav-hr-leave-application]").count()) === 0,
    "HR drop-down is closed by default (no Leave Application entry before HR is clicked)"
  );

  await page.locator("[data-nav-hr-toggle]").first().click();
  await page
    .locator("[data-nav-hr-employee]")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
  assert(true, "clicking HR opens the drop-down listing the Employee route");
  await page
    .locator("[data-nav-hr-leave-application]")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
  const hrEntryOrder = await page.evaluate(() => {
    const emp = document.querySelector("[data-nav-hr-employee]");
    const leave = document.querySelector("[data-nav-hr-leave-application]");
    return emp && leave ? emp.compareDocumentPosition(leave) & Node.DOCUMENT_POSITION_FOLLOWING : 0;
  });
  assert(
    hrEntryOrder !== 0,
    "Leave Application entry sits below Employee in the HR drop-down"
  );
  const leaveNavLabel = await page
    .locator("[data-nav-hr-leave-application]")
    .first()
    .innerText();
  assert(
    /ছুটির আবেদন তালিকা|Leave Application List/i.test(leaveNavLabel),
    "the HR drop-down entry reads Leave Application List"
  );

  // Clicking HR a second time collapses the group again.
  await page.locator("[data-nav-hr-toggle]").first().click();
  await page.waitForFunction(
    () => document.querySelectorAll("[data-nav-hr-employee]").length === 0,
    undefined,
    { timeout: 10_000 }
  );
  assert(true, "clicking HR again closes the drop-down");

  // Open it once more and take the Employee entry.
  await page.locator("[data-nav-hr-toggle]").first().click();
  const hrEmployeeEntry = page.locator("[data-nav-hr-employee]").first();
  await hrEmployeeEntry.waitFor({ state: "visible", timeout: 30_000 });
  await hrEmployeeEntry.click();
  await page.waitForURL(/userDashboard\/hr\/employee/, { timeout: 90_000 });
  assert(true, "Employee entry in the drop-down links to /userDashboard/hr/employee");

  const table = page.locator('[data-hr-table="employees"]').first();
  await table.waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "employee panel renders the list (like the Purchase Order right side)");
  await page.getByText(/HR-EMP-00005/).first().waitFor({ timeout: 30_000 });
  assert(true, "seeded employee HR-EMP-00005 is listed");
  assert(
    /মোট কর্মচারী: 2|Total employees: 2/.test(await page.locator("main,body").first().innerText()),
    "summary counts both seeded employees"
  );

  // --- the HR landing page is still reachable (back button) ----------------
  await page.locator('[data-hr-action="back"]').first().click();
  await page.waitForURL(/userDashboard\/hr$/, { timeout: 90_000 });
  const employeeRoute = page.locator('[data-hr-route="employee"]').first();
  await employeeRoute.waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "HR landing page still lists the Employee sub-route");

  // --- Leave Application sub-route: list + view details --------------------
  const leaveRoute = page.locator('[data-hr-route="leave-application"]').first();
  await leaveRoute.waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "HR landing page lists the Leave Application sub-route below Employee");
  await leaveRoute.click();
  await page.waitForURL(/userDashboard\/hr\/leave-application/, { timeout: 90_000 });

  const leaveTable = page.locator('[data-hr-table="leave-applications"]').first();
  await leaveTable.waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "leave application panel renders the list (like the Employee right side)");
  await page.getByText(/HR-LAP-2026-00004/).first().waitFor({ timeout: 30_000 });
  assert(true, "seeded leave application HR-LAP-2026-00004 is listed");
  assert(
    /মোট আবেদন: 3|Total applications: 3/.test(await page.locator("main,body").first().innerText()),
    "summary counts all seeded leave applications"
  );

  // View details opens the detail sheet with this application's data.
  const leaveRow = page.locator('[data-leave-row="HR-LAP-2026-00004"]').first();
  await leaveRow.locator("button").first().click();
  const leaveSheet = page.locator("[data-detail-sheet]").first();
  await leaveSheet.waitFor({ state: "visible", timeout: 30_000 });
  const leaveSheetText = await leaveSheet.innerText();
  assert(/Leave Without Pay/.test(leaveSheetText), "details sheet shows the leave type");
  assert(/HR-EMP-00004/.test(leaveSheetText), "details sheet shows the employee id");
  assert(/MD Shahzalal Amin Surker/.test(leaveSheetText), "details sheet shows the approver name");
  const leaveDescription = await leaveSheet.locator("[data-leave-description]").first().innerText();
  assert(leaveDescription.includes("dsfsfsdfsdgvdf"), "details sheet shows the description field");

  // --- update the status from inside the popup -----------------------------
  const statusForm = leaveSheet.locator("[data-leave-status-form]").first();
  await statusForm.waitFor({ state: "visible", timeout: 15_000 });
  const statusSelect = statusForm.locator("[data-leave-status-select]").first();
  assert((await statusSelect.inputValue()) === "Approved", "status select defaults to Approved");
  await statusSelect.selectOption("Rejected");
  await statusForm.locator("[data-leave-status-submit]").first().click();
  const statusToast = page
    .locator(".Toastify__toast", { hasText: /স্ট্যাটাস আপডেট হয়েছে|Status updated/i })
    .first();
  await statusToast.waitFor({ state: "visible", timeout: 30_000 });
  assert(true, "updating the status shows the success toast");
  await page.waitForFunction(
    () => {
      const sheet = document.querySelector("[data-detail-sheet]");
      return sheet && /প্রত্যাখ্যাত|Rejected/.test(sheet.innerText);
    },
    undefined,
    { timeout: 30_000 }
  );
  assert(true, "the details popup reflects the new status (Rejected)");
  const leaveLockedText = await statusForm.innerText();
  assert(
    /জমা বা বাতিল|already submitted or cancelled/i.test(leaveLockedText),
    "the status form locks after the application is submitted"
  );
  const afterStatus = await readHrMock();
  const updatedLeave = (afterStatus.leaveApplications ?? []).find(
    (row) => row.name === "HR-LAP-2026-00004"
  );
  assert(updatedLeave?.status === "Rejected", "the ERP record carries the new status (Rejected)");
  assert(updatedLeave?.docstatus === 1, "the leave application was submitted by the update");

  await leaveSheet
    .getByRole("button", { name: /বন্ধ করুন|Close/i })
    .first()
    .click();
  await page.waitForFunction(() => !document.querySelector("[data-detail-sheet]"), undefined, {
    timeout: 10_000,
  });
  assert(true, "details sheet closes cleanly");

  // Back to the HR landing page, then open the Employee sub-route.
  await page.locator('[data-hr-action="back"]').first().click();
  await page.waitForURL(/userDashboard\/hr$/, { timeout: 90_000 });
  const employeeRouteAgain = page.locator('[data-hr-route="employee"]').first();
  await employeeRouteAgain.waitFor({ state: "visible", timeout: 60_000 });
  await employeeRouteAgain.click();
  await page.waitForURL(/userDashboard\/hr\/employee/, { timeout: 90_000 });
  await page.locator('[data-hr-table="employees"]').first().waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "Employee sub-route opens from the HR landing page");
  assert(
    (await page.locator("[data-nav-hr-employee]").count()) === 1,
    "HR drop-down is open on the Employee route (active entry stays visible)"
  );

  // --- open the Create Employee form --------------------------------------
  await page.locator('[data-hr-action="new-employee"]').first().click();
  const form = page.locator('[data-hr-form="create-employee"]').first();
  await form.waitFor({ state: "visible", timeout: 30_000 });
  assert(true, "Create Employee form opens on demand");

  // Required-field validation fires in the UI before any request.
  await page.locator('[data-hr-action="submit-employee"]').first().click();
  const reqToast = page.locator(".Toastify__toast", { hasText: /আবশ্যক|required/i }).first();
  await reqToast.waitFor({ state: "visible", timeout: 15_000 });
  assert(true, "submitting an empty form shows the required-fields toast");

  // Options loaded from the ERP: company defaults to the only Company.
  await page.waitForFunction(
    () => {
      const combo = [...document.querySelectorAll('[role="combobox"]')].find((el) =>
        /কোম্পানি|Company/i.test(el.getAttribute("aria-label") || "")
      );
      return combo && /Magnetic Solution Limited/.test(combo.textContent || "");
    },
    { timeout: 30_000 }
  );
  assert(true, "company selector defaulted to Magnetic Solution Limited");

  const dojValue = await page
    .getByLabel(/যোগদানের তারিখ|Date of Joining/i)
    .first()
    .inputValue();
  assert(Boolean(dojValue), `date of joining prefilled (${dojValue})`);

  // --- fill the form and create -------------------------------------------
  await page.getByLabel(/নামের প্রথম অংশ|First Name/i).first().fill("Rahim");
  await page.getByLabel(/কর্মচারীর পূর্ণ নাম|Employee Name/i).first().fill("Rahim Uddin");
  await page
    .getByLabel(/লগইন ইমেইল|Login Email/i)
    .first()
    .fill("rahim.hr@ioniccorporation.com");
  await pickSelect(page, /লিঙ্গ|Gender/i, "Male");
  await page.getByLabel(/জন্ম তারিখ|Date of Birth/i).first().fill("1999-05-05");
  await pickSelect(page, /পদবি|Designation/i, "Software Engineer");
  await pickSelect(page, /বিভাগ|Department/i, "Engineering");
  await page.getByLabel(/মোবাইল নম্বর|Cell Number/i).first().fill("01700000000");

  await page.locator('[data-hr-action="submit-employee"]').first().click();

  const createToast = page.locator(".Toastify__toast", { hasText: /HR-EMP-00006/ }).first();
  const createToastText = await createToast.innerText();
  assert(/HR-EMP-00006/.test(createToastText), "toast names the new employee (HR-EMP-00006)");
  assert(
    /rahim\.hr@ioniccorporation\.com/.test(createToastText),
    "toast names the login email that was created"
  );
  assert(/Employee/.test(createToastText), "toast says the user carries the Employee role");

  const newRow = page.locator('[data-employee-row="HR-EMP-00006"]').first();
  await newRow.waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "the employee table lists HR-EMP-00006 after the reload");

  // --- the ERP really got BOTH documents ----------------------------------
  const afterCreate = await readHrMock();
  const createdEmployee = (afterCreate.employees ?? []).find((e) => e.name === "HR-EMP-00006");
  assert(Boolean(createdEmployee), "Employee HR-EMP-00006 exists in the ERP table");
  assert(createdEmployee.gender === "Male", "Employee gender saved");
  assert(createdEmployee.company === "Magnetic Solution Limited", "Employee company saved");
  assert(
    createdEmployee.user_id === "rahim.hr@ioniccorporation.com",
    "Employee.user_id links to the login email"
  );

  const users = afterCreate.users ?? [];
  assert(users.length === 1, "exactly one User was provisioned");
  assert(users[0].email === "rahim.hr@ioniccorporation.com", "the User carries the form email");
  assert(
    JSON.stringify(users[0].roles) === JSON.stringify(["Employee"]),
    "the User's roles are exactly [Employee]"
  );

  // --- an existing login is LINKED, not re-roled --------------------------
  await page.locator('[data-hr-action="new-employee"]').first().click();
  await form.waitFor({ state: "visible", timeout: 30_000 });
  await page.getByLabel(/নামের প্রথম অংশ|First Name/i).first().fill("Tamim");
  await page.getByLabel(/লগইন ইমেইল|Login Email/i).first().fill(EMAIL);
  await pickSelect(page, /লিঙ্গ|Gender/i, "Male");
  await page.getByLabel(/জন্ম তারিখ|Date of Birth/i).first().fill("1997-01-01");
  await page.locator('[data-hr-action="submit-employee"]').first().click();

  const linkToast = page.locator(".Toastify__toast", { hasText: /HR-EMP-00007/ }).first();
  const linkToastText = await linkToast.innerText();
  assert(/HR-EMP-00007/.test(linkToastText), "toast names HR-EMP-00007 for the linked case");
  assert(/লিংক|linked/i.test(linkToastText), "toast says the existing user was linked");

  const afterLink = await readHrMock();
  assert((afterLink.users ?? []).length === 1, "no second User was created for an existing email");
  const linkedEmployee = (afterLink.employees ?? []).find((e) => e.name === "HR-EMP-00007");
  assert(linkedEmployee?.user_id === EMAIL, "HR-EMP-00007.user_id reuses the existing login");

  // --- Leave Application Form (rail item below Create Customer) -----------
  const railOrder = await page.evaluate(() => {
    const all = [
      ...document.querySelectorAll("[data-nav-create-customer],[data-nav-leave-application-form]"),
    ];
    return {
      customer: all.findIndex((el) => el.hasAttribute("data-nav-create-customer")),
      leaveForm: all.findIndex((el) => el.hasAttribute("data-nav-leave-application-form")),
    };
  });
  assert(
    railOrder.customer >= 0 && railOrder.leaveForm === railOrder.customer + 1,
    `Leave Application Form rail item sits directly below Create Customer (customer=${railOrder.customer}, leaveForm=${railOrder.leaveForm})`
  );

  await page.locator("[data-nav-leave-application-form]").first().click();
  await page.waitForURL(/userDashboard\/leave-application-form$/, { timeout: 90_000 });
  await page.locator("[data-leave-intro]").first().waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "Leave Application Form route opens a payment-entry-style pane");

  assert(
    (await page.locator('[data-leave-form="create-leave-application"]').count()) === 0,
    "the Leave Application form stays hidden until Apply for Leave is clicked"
  );
  await page.locator('[data-leave-action="apply"]').first().click();
  const leaveForm = page.locator('[data-leave-form="create-leave-application"]').first();
  await leaveForm.waitFor({ state: "visible", timeout: 30_000 });
  assert(true, "Apply for Leave opens the Leave Application form");

  await page.locator('[data-leave-action="submit"]').first().click();
  const leaveReqToast = page.locator(".Toastify__toast", { hasText: /পূরণ করুন|Fill in/i }).first();
  await leaveReqToast.waitFor({ state: "visible", timeout: 15_000 });
  assert(true, "submitting an empty leave form shows the required-fields toast");

  // Employee + Leave Type options come from the ERP masters.
  await pickSelect(page, /কর্মচারী|Employee/i, "MD Shahzalal Amin Surker (HR-EMP-00005)");
  await pickSelect(page, /ছুটির ধরন|Leave type/i, "Casual Leave");

  // Leave Approver resolved from the employee's Department `leave_approvers`.
  await page.waitForFunction(
    () =>
      document.querySelector("[data-leave-approver]")?.getAttribute("data-leave-approver") ===
      "magneticsolutionltdbd@gmail.com",
    undefined,
    { timeout: 30_000 }
  );
  const approverText = await page.locator("[data-leave-approver]").first().innerText();
  assert(
    /MD Shahzalal Amin Surker/.test(approverText),
    "leave approver auto-filled from the department leave_approvers"
  );

  await page.getByLabel(/শুরুর তারিখ|From date/i).first().fill("2027-02-01");
  await page.getByLabel(/শেষ তারিখ|To date/i).first().fill("2027-02-03");
  await page.getByLabel(/কারণ|Reason/i).first().fill("E2E leave request");
  await page.locator('[data-leave-action="submit"]').first().click();

  const leaveCreatedToast = page.locator(".Toastify__toast", { hasText: /HR-LAP-2026-00005/ }).first();
  await leaveCreatedToast.waitFor({ state: "visible", timeout: 60_000 });
  assert(true, "toast names the new Leave Application (HR-LAP-2026-00005)");

  await page.locator("[data-leave-intro]").first().waitFor({ state: "visible", timeout: 30_000 });
  assert(true, "after submit the pane returns to the intro card");

  const afterLeave = await readHrMock();
  const createdLeave = (afterLeave.leaveApplications ?? []).find(
    (row) => row.name === "HR-LAP-2026-00005"
  );
  assert(Boolean(createdLeave), "Leave Application HR-LAP-2026-00005 exists in the ERP table");
  assert(createdLeave.employee === "HR-EMP-00005", "Leave Application employee saved");
  assert(createdLeave.leave_type === "Casual Leave", "Leave Application leave_type saved");
  assert(
    createdLeave.from_date === "2027-02-01" && createdLeave.to_date === "2027-02-03",
    "Leave Application dates saved"
  );
  assert(createdLeave.total_leave_days === 3, "Leave Application total_leave_days computed (3)");
  assert(
    createdLeave.leave_approver === "magneticsolutionltdbd@gmail.com",
    "Leave Approver resolved from the department leave_approvers"
  );
  assert(
    createdLeave.leave_approver_name === "MD Shahzalal Amin Surker",
    "Leave Approver name resolved from the User record"
  );
  assert(
    createdLeave.status === "Open" && createdLeave.docstatus === 0,
    "new Leave Application lands Open / draft (submitted from Desk)"
  );
  assert(
    createdLeave.description === "E2E leave request",
    "Leave Application description saved"
  );

  // --- no JS errors on the way --------------------------------------------
  assert(pageErrors.length === 0, "no uncaught page errors during the HR walk");

  // --- a portal customer never sees the HR rail item or the URL -----------
  {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    await login(pg, "client@example.com");
    await pg.waitForURL(/clientDashboard/, { timeout: 120_000 });
    await pg.waitForLoadState("domcontentloaded");
    await pg.waitForTimeout(1500);
    assert(
      (await pg.locator("[data-nav-hr]").count()) === 0,
      "HR rail item is hidden for a portal customer"
    );
    assert(
      (await pg.locator("[data-nav-leave-application-form]").count()) === 0,
      "Leave Application Form rail item is hidden for a portal customer"
    );
    await pg.goto(`${APP_URL}/userDashboard/hr`, { waitUntil: "domcontentloaded" });
    await pg.waitForTimeout(1500);
    assert(
      pg.url().includes("/clientDashboard"),
      `direct visit to /userDashboard/hr redirects a customer to the client dashboard (${pg.url()})`
    );
    await pg.goto(`${APP_URL}/userDashboard/leave-application-form`, {
      waitUntil: "domcontentloaded",
    });
    await pg.waitForTimeout(1500);
    assert(
      pg.url().includes("/clientDashboard"),
      `direct visit to /userDashboard/leave-application-form redirects a customer to the client dashboard (${pg.url()})`
    );
    await ctx.close();
  }

  console.log("\nAll HR Employee E2E checks passed.");
} catch (error) {
  console.error("\nE2E FAILED:", error.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const child of children) {
    try {
      child.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }

  // `next dev` spawns grandchildren that keep the event loop alive; leave now
  // that the summary is printed instead of hanging until the caller times out.
  process.exit(process.exitCode ?? 0);
}
