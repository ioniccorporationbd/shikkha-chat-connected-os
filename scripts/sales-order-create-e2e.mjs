#!/usr/bin/env node
/**
 * E2E: staff "Sales Order" route in the user dashboard.
 *
 * Boots the Frappe mock + a Next dev server pointed at it, logs in as the demo
 * staff user, opens /userDashboard/sales-order, exercises the form (customer +
 * item lookups, auto-filled rate/warehouse) and asserts that submitting posts
 * a Sales Order and shows the success toast. Cleans up both servers.
 *
 *   node scripts/sales-order-create-e2e.mjs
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
const NEXT_LOG = path.join("/tmp", `so-e2e-next-${process.pid}.log`);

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

async function login(page) {
  await page.goto(`${APP_URL}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.fill("input[name=username]", EMAIL);
  await page.fill("input[type=password]", PASSWORD);
  await page.click("button[type=submit]");
  const box = page.locator("input[inputmode=numeric]").first();
  await box.waitFor({ timeout: 60_000 });
  let code = null;
  for (let i = 0; i < 100 && !code; i += 1) {
    code = latestOtp(EMAIL);
    if (!code) await sleep(250);
  }
  if (!code) throw new Error(`no OTP logged for ${EMAIL}`);
  await box.click();
  await page.keyboard.type(code, { delay: 60 });
  await sleep(700);
  await page.locator("button[type=submit]").last().click();
  await page.waitForURL(/userDashboard/, { timeout: 120_000 });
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

  const consoleLogs = [];
  const pageErrors = [];
  page.on("console", (msg) => consoleLogs.push(msg.text()));
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  // --- login ------------------------------------------------------------
  await login(page);
  console.log("logged in →", page.url());

  // --- open the Sales Order route from the left rail ---------------------
  const navItem = page.getByRole("button", { name: /sales order|সেলস অর্ডার/i }).first();
  await navItem.waitFor({ state: "visible", timeout: 60_000 });
  await navItem.click();
  await page.waitForURL(/userDashboard\/sales-order/, { timeout: 90_000 });
  // The right side opens on the history panel (same as journal-entry) …
  await page.getByText(/sales order|সেলস অর্ডার/i).first().waitFor({ timeout: 90_000 });
  // … and the form only appears after pressing the create button.
  const openForm = page
    .getByRole("button", { name: /new sales order|নতুন সেলস অর্ডার/i })
    .first();
  await openForm.waitFor({ state: "visible", timeout: 60_000 });
  await openForm.click();
  await page.getByText(/order details|অর্ডারের বিবরণ/i).first().waitFor({ timeout: 90_000 });
  console.log("sales-order form rendered at", page.url());

  // --- pick a customer ---------------------------------------------------
  const customerInput = page.getByLabel(/customer|কাস্টমার/i).first();
  await customerInput.click();
  await customerInput.fill("tajul");
  const customerOption = page.getByRole("option", { name: /tajul23/i }).first();
  await customerOption.waitFor({ timeout: 30_000 });
  await customerOption.click();
  assert((await customerInput.inputValue()).includes("tajul23"), "customer picked → tajul23");

  // --- pick an item; detail must auto-fill rate + warehouse --------------
  const itemInput = page.getByLabel(/item code|আইটেম কোড/i).first();
  await itemInput.click();
  await itemInput.fill("0000");
  const itemOption = page.getByRole("option", { name: /0000/i }).first();
  await itemOption.waitFor({ timeout: 30_000 });
  await itemOption.click();

  const rateInput = page.getByLabel(/rate|রেট/i).first();
  await page.waitForFunction(
    () => {
      const el = [...document.querySelectorAll("input")].find((input) => {
        const label = input.getAttribute("aria-label") || "";
        return /rate|রেট/i.test(label) && !/price list|প্রাইস/i.test(label);
      });
      return el && el.value && el.value !== "0";
    },
    { timeout: 30_000 }
  );
  assert((await rateInput.inputValue()) === "5", "rate auto-filled from Item Price (5)");
  assert((await itemInput.inputValue()).includes("0000"), "item picked → 0000");

  const warehouseSelect = page.getByLabel(/warehouse|ওয়্যারহাউস/i).first();
  assert(
    (await warehouseSelect.innerText()).includes("Stores - MSL"),
    "warehouse defaulted to Stores - MSL"
  );

  const qtyInput = page.getByLabel(/qty|পরিমাণ/i).first();
  await qtyInput.fill("2");

  // --- submit ------------------------------------------------------------
  await page.getByRole("button", { name: /create & post sales order|তৈরি ও পোস্ট/i }).click();

  const toastText = await page
    .locator(".Toastify__toast", { hasText: /SAL-ORD-2026-00001/ })
    .first()
    .innerText();
  assert(/SAL-ORD-2026-00001/.test(toastText), "success toast names the posted order");
  assert(/To Deliver and Bill/.test(toastText), "success toast reports posted status");

  // --- the panel returns and lists the new order ------------------------
  const row = page.locator("tbody").getByText(/SAL-ORD-2026-00001/).first();
  await row.waitFor({ timeout: 60_000 });
  assert(true, "history table shows the new order after posting");
  const detailButtons = page.getByRole("button", { name: /details|বিস্তারিত/i });
  await detailButtons.first().click();
  await page.getByText(/order date|অর্ডার তারিখ/i).first().waitFor({ timeout: 60_000 });
  assert(true, "detail popup opens from the history row");
  await page.keyboard.press("Escape");

  // --- স্ট্যাটাস: a submitted, order-referenced Payment Entry flips the row to
  // "delivered and paid" ----------------------------------------------------
  const payRes = await fetch(`http://127.0.0.1:${MOCK_PORT}/api/method/mock.pay_sales_order`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order: "SAL-ORD-2026-00001" }),
  });
  assert(payRes.ok, "mock posted a submitted Payment Entry against the order");

  await page.reload({ waitUntil: "domcontentloaded" });
  const paidRow = page.locator("tbody tr", { hasText: "SAL-ORD-2026-00001" }).first();
  await paidRow.waitFor({ timeout: 60_000 });
  await page
    .locator("tbody tr", { hasText: "SAL-ORD-2026-00001" })
    .getByText(/Delivered and Paid|ডেলিভারি ও পেমেন্ট সম্পন্ন/)
    .first()
    .waitFor({ timeout: 60_000 });
  assert(true, "স্ট্যাটাস shows Delivered and Paid once a submitted PE pays the order");

  assert(
    consoleLogs.some((line) => line.includes("[sales-order] context loaded")),
    "console diagnostics emitted on load"
  );
  assert(
    consoleLogs.some((line) => line.includes("[sales-order] item detail loaded")),
    "console diagnostics emitted on item pick"
  );
  assert(pageErrors.length === 0, `no page errors (${pageErrors.join(" | ") || "none"})`);

  await paidRow.scrollIntoViewIfNeeded().catch(() => {});
  await page.screenshot({ path: "/tmp/so-staff-status.png" });

  console.log("\nAll Sales Order E2E checks passed.");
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
