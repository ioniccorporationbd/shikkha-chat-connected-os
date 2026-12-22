#!/usr/bin/env node
/**
 * A portal customer can edit the মোবাইল নম্বর (mobile number) from the
 * "প্রোফাইল সম্পাদনা" popup on /clientDashboard; a desk (System User) login
 * keeps it read-only.
 *
 * Requirement (2026-12-22):
 *   - /clientDashboard → right-side "প্রোফাইল সম্পাদনা" → popup edit form
 *   - inside the popup the customer can edit মোবাইল নম্বর
 *   - the edit runs through an OTP and the saved number becomes the account's
 *     new number (login credentials / session stay intact)
 *   - only a customer (Website User) may edit it; a staff login still sees the
 *     locked field and the ERP refuses the field from a non-website user
 *
 *   node scripts/mock-frappe.mjs > /tmp/mock_frappe.log 2>&1 &
 *   FRAPPE_BASE_URL=http://127.0.0.1:8787 MOCK_BASE=http://127.0.0.1:8787 \
 *     npx next start -p 3011 &
 *   E2E_BASE=http://localhost:3011 node scripts/profile-mobile-edit-e2e.mjs
 */
import { chromium } from "/root/arogga-UI/node_modules/playwright/index.mjs";
import fs from "node:fs";

const BASE = process.env.E2E_BASE ?? "http://localhost:3011";
const MOCK = process.env.MOCK_BASE ?? "http://127.0.0.1:8787";
const LOG = process.env.MOCK_LOG ?? "/tmp/mock_frappe.log";
const PASSWORD = process.env.MOCK_PASSWORD ?? "demo1234";
const CUSTOMER = process.env.E2E_CUSTOMER ?? "client@example.com";
const OTHER = process.env.E2E_OTHER_CUSTOMER ?? "client2@example.com";
const STAFF = process.env.E2E_STAFF ?? "tamim@ioniccorporation.com";

const NEW_MOBILE = "0181234" + String(Date.now()).slice(-4);

const results = [];
function check(ok, label, detail = "") {
  results.push({ ok: Boolean(ok), label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
}

function readLog() {
  try {
    return fs.readFileSync(LOG, "utf8");
  } catch {
    return "";
  }
}

async function waitForLog(re, timeoutMs = 15000) {
  const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const all = readLog();
    const matches = [...all.matchAll(global)];
    if (matches.length) return matches[matches.length - 1][1];
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${re} in ${LOG}`);
}

async function postJson(path, body, cookie) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text, headers: res.headers };
}

/** Two-step OTP login through the portal proxy → the portal session cookie. */
async function signIn(email) {
  const start = await postJson("/api/auth/login/otp", { identifier: email, password: PASSWORD });
  if (start.status !== 200 || start.json?.success !== true) {
    throw new Error(`login/otp failed for ${email}: ${start.status} ${start.text.slice(0, 200)}`);
  }
  const code = await waitForLog(new RegExp(`LOGIN OTP ${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} = (\\d{6})`));
  const verify = await postJson("/api/auth/login/otp/verify", { identifier: email, otp: code });
  if (verify.status !== 200 || verify.json?.success !== true) {
    throw new Error(`login/otp/verify failed for ${email}: ${verify.status} ${verify.text.slice(0, 200)}`);
  }
  const raw = verify.headers.getSetCookie?.() ?? [verify.headers.get("set-cookie") ?? ""];
  const line = raw.find((entry) => /^shikkha_os_sid=/i.test(entry.trim()));
  if (!line) throw new Error(`no shikkha_os_sid cookie for ${email}: ${raw.join(" | ")}`);
  return { cookie: line.split(";")[0], code };
}

async function newPage(browser, sessionCookie) {
  const context = await browser.newContext();
  const cookies = ["localhost", "127.0.0.1"].map((domain) => ({
    name: "shikkha_os_sid",
    value: sessionCookie.replace(/^shikkha_os_sid=/, ""),
    domain,
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
  }));
  await context.addCookies(cookies);
  const page = await context.newPage();
  return { context, page };
}

async function openEditPopup(page) {
  await page.goto(`${BASE}/clientDashboard`, { waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: "প্রোফাইল সম্পাদনা" }).first();
  await button.waitFor({ state: "visible", timeout: 60000 });
  await button.click();
  await page.getByText("আপনার অ্যাকাউন্টের তথ্য হালনাগাদ করুন।").first().waitFor({ timeout: 15000 });
}

const mobileLabels = (page) => page.locator('label:has-text("মোবাইল নম্বর")');

async function main() {
  const browser = await chromium.launch();
  try {
    /* ---------------------------------------------------------------- customer */
    const customer = await signIn(CUSTOMER);
    const { context: cctx, page } = await newPage(browser, customer.cookie);

    await openEditPopup(page);

    const labels = mobileLabels(page);
    const count = await labels.count();
    check(count === 1, "customer popup shows exactly one মোবাইল নম্বর field", `found ${count}`);

    const mobileInput = labels.first().locator("input").first();
    const editable = await mobileInput.isEditable();
    check(editable, "customer can edit the মোবাইল নম্বর input");
    const shown = await mobileInput.inputValue();
    check(shown === "01712345678", "mobile shows the local 01… form", `value=${shown}`);

    const lockedNote = page.getByText("মোবাইল নম্বর এখান থেকে পরিবর্তন করা যায় না", { exact: false });
    check((await lockedNote.count()) === 0, "no locked note for the customer");

    // — invalid number is refused before any OTP is sent —
    await mobileInput.fill("12345");
    await page.getByRole("button", { name: "সংরক্ষণ করুন" }).first().click();
    const badError = page.getByText("সঠিক মোবাইল নম্বর দিন", { exact: false }).first();
    await badError.waitFor({ timeout: 10000 });
    check(true, "invalid mobile is rejected with the format message");
    check(
      (await page.getByPlaceholder("৬ ডিজিটের কোডটি লিখুন").count()) === 0,
      "invalid mobile does not advance to the OTP step"
    );

    // — a number another account owns is refused —
    await mobileInput.fill("01812345678"); // client2@example.com's number
    await page.getByRole("button", { name: "সংরক্ষণ করুন" }).first().click();
    const takenError = page.getByText("এই মোবাইল নম্বর দিয়ে ইতিমধ্যে একটি অ্যাকাউন্ট আছে", { exact: false }).first();
    await takenError.waitFor({ timeout: 10000 });
    check(true, "a mobile owned by another account is refused");

    // — the real edit: new number → OTP → saved —
    await mobileInput.fill(NEW_MOBILE);
    await page.getByRole("button", { name: "সংরক্ষণ করুন" }).first().click();
    await page.getByPlaceholder("৬ ডিজিটের কোডটি লিখুন").first().waitFor({ timeout: 15000 });
    const code = await waitForLog(
      new RegExp(`PROFILE OTP ${CUSTOMER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} = (\\d{6})`)
    );
    await page.getByPlaceholder("৬ ডিজিটের কোডটি লিখুন").first().fill(code);
    await page.getByRole("button", { name: "যাচাই করে সংরক্ষণ করুন" }).first().click();
    await page.getByPlaceholder("৬ ডিজিটের কোডটি লিখুন").first().waitFor({ state: "detached", timeout: 15000 });
    check(true, "OTP step completes and the popup closes");

    // — the saved number is live everywhere —
    const localForm = NEW_MOBILE.startsWith("0") ? NEW_MOBILE : `0${NEW_MOBILE.slice(2)}`;
    const headerPill = page.getByText(localForm, { exact: false }).first();
    await headerPill.waitFor({ timeout: 15000 });
    check(true, "dashboard header shows the new number", localForm);

    const details = await fetch(`${BASE}/api/auth/profile`, { headers: { cookie: customer.cookie } }).then((r) => r.json());
    const profile = details?.data ?? details ?? {};
    const savedMobile = profile?.mobile_no ?? profile?.values?.mobile_no ?? "";
    check(
      String(savedMobile).endsWith(localForm.replace(/^0/, "")) || String(savedMobile) === localForm,
      "profile API now reports the new number",
      `mobile_no=${savedMobile}`
    );

    // — the session is untouched: the same cookie still opens the dashboard —
    const me = await fetch(`${BASE}/api/auth/me`, { headers: { cookie: customer.cookie } });
    check(me.status === 200, "the existing session survives the edit", `status=${me.status}`);

    // — logging in again with the same email + password still works —
    const again = await signIn(CUSTOMER);
    check(Boolean(again.cookie), "login with the same email + password still works");

    // — reopening the popup shows the new number —
    const { context: cctx2, page: page2 } = await newPage(browser, again.cookie);
    await openEditPopup(page2);
    const reopened = await mobileLabels(page2).first().locator("input").first().inputValue();
    check(reopened === localForm, "reopening the popup shows the saved number", `value=${reopened}`);
    await cctx2.close();
    await cctx.close();

    /* ------------------------------------------------------------------- staff */
    const staff = await signIn(STAFF);
    const { context: sctx, page: spage } = await newPage(browser, staff.cookie);
    await spage.goto(`${BASE}/userDashboard`, { waitUntil: "domcontentloaded" });
    const staffButton = spage.getByRole("button", { name: "প্রোফাইল সম্পাদনা" }).first();
    await staffButton.waitFor({ state: "visible", timeout: 60000 });
    await staffButton.click();
    await spage.getByText("আপনার অ্যাকাউন্টের তথ্য হালনাগাদ করুন।").first().waitFor({ timeout: 15000 });

    const staffLockedNote = spage.getByText("মোবাইল নম্বর এখান থেকে পরিবর্তন করা যায় না", { exact: false }).first();
    await staffLockedNote.waitFor({ timeout: 10000 });
    check(true, "staff popup keeps the mobile locked");
    const staffMobileInput = mobileLabels(spage).first().locator("input").first();
    check(!(await staffMobileInput.isEditable()), "staff mobile input is not editable");

    // — the ERP refuses the field from a non-customer account —
    const refused = await postJson(
      "/api/auth/profile/otp",
      { mobile_no: "01700000001", ui_language: "bn" },
      staff.cookie
    );
    check(
      refused.json?.success !== true,
      "staff mobile_no edit is refused by the API",
      `status=${refused.status} ${String(refused.text).slice(0, 120)}`
    );
    await sctx.close();
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nTOTAL=${results.length} PASS=${results.length - failed.length} FAIL=${failed.length}`);
  if (failed.length) {
    for (const f of failed) console.log(`  FAILED: ${f.label} ${f.detail}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("E2E crashed:", err?.stack ?? err);
  process.exit(2);
});
