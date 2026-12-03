#!/usr/bin/env node
/**
 * E2E: client dashboard "Sales Order" route.
 *
 * Boots the Frappe mock + a Next dev server pointed at it, logs in as the demo
 * customer (client@example.com), asserts the rail shows "Sales Order" directly
 * below "Service Build", opens /clientDashboard/sales-order and checks:
 *   - the summary block is above the order table
 *   - the table lists only this customer's Draft + Submitted orders
 *   - a Cancelled order never appears
 *   - the status filter narrows the table
 *   - "Details" opens the order popup with its item rows
 *
 *   node scripts/client-sales-order-e2e.mjs
 */
import { execSync, spawn } from "node:child_process";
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
const EMAIL = "client@example.com";
const PASSWORD = "demo1234";
const LOG = path.join("/tmp", `client-so-e2e-${process.pid}.log`);

const children = [];
let page = null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Free a port by killing its listener (stale servers from killed runs linger). */
function freePort(port) {
  try {
    const out = execSync(`ss -ltnp 2>/dev/null | grep ':'${port}' ' || true`, { encoding: "utf8" });
    for (const match of out.matchAll(/pid=(\d+)/g)) {
      try {
        process.kill(Number(match[1]), "SIGKILL");
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* best effort */
  }
}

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
  if (!fs.existsSync(LOG)) return null;
  const text = fs.readFileSync(LOG, "utf8");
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
  await page.waitForURL(/clientDashboard/, { timeout: 120_000 });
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
  freePort(MOCK_PORT);
  freePort(APP_PORT);
  await sleep(500);
  mock = start("mock", process.execPath, ["scripts/mock-frappe.mjs"], {
    MOCK_FRAPPE_PORT: String(MOCK_PORT),
  }, LOG);
  await waitFor(`http://127.0.0.1:${MOCK_PORT}/api/method/ping`);
  console.log("mock-frappe is up");

  app = start(
    "next",
    "npx",
    process.env.E2E_PROD === "1" ? ["next", "start", "-p", String(APP_PORT)] : ["next", "dev", "-p", String(APP_PORT)],
    {
      FRAPPE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      NEXT_PUBLIC_FRAPPE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
    },
    LOG
  );
  await waitFor(`${APP_URL}/login`);
  console.log("next dev is up");

  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1360, height: 1400 } });
  page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await login(page);
  console.log("logged in →", page.url());

  // --- 1) The rail shows Service Build, then Sales Order right below it ------
  await page.locator("aside, nav").first().waitFor({ timeout: 60_000 });
  await page.waitForFunction(
    () => document.body.innerText.match(/(service build|সার্ভিস বিল্ড)/i) !== null,
    undefined,
    { timeout: 90_000 }
  );

  const navButtons = page.locator("button");
  const order = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("button")]
      .map((el) => (el.innerText || "").trim())
      .filter(Boolean);
    const sb = labels.findIndex((t) => /service build|সার্ভিস বিল্ড/i.test(t));
    const so = labels.findIndex((t) => /^sales order$/i.test(t) || /সেলস অর্ডার/.test(t));
    return { sb, so };
  });
  assert(order.so !== -1, "rail contains a Sales Order link");
  assert(order.sb !== -1 && order.so > order.sb, "Sales Order sits below Service Build in the rail");
  void navButtons;

  // --- 2) Click it: a real navigation to /clientDashboard/sales-order -------
  await page
    .locator("button")
    .filter({ hasText: /সেলস অর্ডার|sales order/i })
    .first()
    .click();
  await page.waitForURL(/\/clientDashboard\/sales-order/, { timeout: 120_000 });
  assert(true, "clicking Sales Order navigates to /clientDashboard/sales-order");

  // --- 3) Heading + summary above the table ---------------------------------
  await page.waitForFunction(
    () => [...document.querySelectorAll("h1")].some((h) => /সেলস অর্ডার|sales orders/i.test(h.innerText)),
    undefined,
    { timeout: 120_000 }
  );
  await page.waitForFunction(
    () => /SAL-ORD-/.test(document.body.innerText),
    undefined,
    { timeout: 120_000 }
  );
  assert(true, "order rows rendered");

  const summaryAbove = await page.evaluate(() => {
    const summary = [...document.querySelectorAll("h2")].find((h) =>
      /সেলস অর্ডার সারসংক্ষেপ|sales order summary/i.test(h.innerText)
    );
    const table = document.querySelector("table");
    if (!summary || !table) return false;
    return Boolean(summary.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  assert(summaryAbove, "summary block sits above the order table");

  const body = await page.evaluate(() => document.body.innerText);
  for (const name of ["SAL-ORD-2026-00001", "SAL-ORD-2026-00002", "SAL-ORD-2026-00003", "SAL-ORD-2026-00004"]) {
    assert(body.includes(name), `${name} listed (draft + submitted)`);
  }
  assert(!body.includes("SAL-ORD-2026-00009"), "cancelled order never listed");

  // --- 3b) A submitted Sales-Order payment flips the status column ---------
  const rowText = async (name) =>
    page.evaluate((orderName) => {
      const row = [...document.querySelectorAll("table tbody tr")].find((tr) =>
        tr.innerText.includes(orderName)
      );
      return row ? row.innerText : "";
    }, name);

  // ACC-PAY-2026-00052 is SUBMITTED against SAL-ORD-2026-00002 for the full
  // ৳4,200 → the row's স্ট্যাটাস must read "delivered and paid".
  const paidRow = await rowText("SAL-ORD-2026-00002");
  assert(
    /ডেলিভারি ও পেমেন্ট সম্পন্ন|delivered and paid/i.test(paidRow),
    "submitted Payment Entry (Sales Order ref) → স্ট্যাটাস = delivered and paid"
  );

  // SAL-ORD-2026-00001 has no submitted payment yet → keeps its own status and
  // must not borrow the label from its neighbour.
  const unpaidRow = await rowText("SAL-ORD-2026-00001");
  assert(
    /ডেলিভারি ও বিল বাকি|to deliver and bill/i.test(unpaidRow),
    "unpaid order keeps its ERPNext status"
  );
  assert(
    !/delivered and paid|ডেলিভারি ও পেমেন্ট সম্পন্ন/i.test(unpaidRow),
    "no paid label before any submitted payment"
  );

  const totals = await page.evaluate(() => {
    const text = document.body.innerText;
    return {
      hasTotal: /মোট অর্ডার|total orders/i.test(text),
      hasAmount: /মোট পরিমাণ|total amount/i.test(text),
      hasThisMonth: /এই মাসের অর্ডার|this month/i.test(text),
    };
  });
  assert(totals.hasTotal && totals.hasAmount && totals.hasThisMonth, "summary tiles show count / amount / month");

  await page.screenshot({ path: "/tmp/client-sales-order.png", fullPage: true });

  // --- 3c) সেলস অর্ডার সারসংক্ষেপ tiles carry real numbers ------------------
  const summaryPayload = await page.evaluate(async () => {
    const res = await fetch("/api/client-sales-order?language=bn");
    if (!res.ok) return null;
    const json = await res.json();
    // The route may wrap the payload ({ data: {...} }) or return it directly.
    return json?.summary ? json : (json?.data ?? json);
  });
  assert(
    Number(summaryPayload?.summary?.submitted_count) === 1 &&
      Number(summaryPayload?.summary?.submitted_amount) === 4200,
    "summary API: 1 delivered-and-paid order / ৳4,200"
  );

  const summaryCard = await page.evaluate(() => {
    const heading = [...document.querySelectorAll("h2")].find((node) =>
      node.textContent?.includes("সেলস অর্ডার সারসংক্ষেপ")
    );
    return heading?.closest("[class*='rounded-3xl']")?.innerText ?? "";
  });
  const submittedCountTile = summaryCard.match(/মোট পরিশোধিত অর্ডার\s*(\d+)/);
  assert(
    Boolean(submittedCountTile) && Number(submittedCountTile[1]) === 1,
    "মোট পরিশোধিত অর্ডার tile counts the delivered-and-paid rows (1)"
  );
  const submittedAmountTile = summaryCard.match(/মোট পরিশোধিত পরিমাণ\s*([০-৯\d][০-৯\d,.]*)/);
  const bnToLatin = (text) =>
    String(text || "").replace(/[০-৯]/g, (digit) => "০১২৩৪৫৬৭৮৯".indexOf(digit));
  const submittedAmountValue = Number(bnToLatin(submittedAmountTile?.[1]).replace(/[^\d.]/g, ""));
  assert(
    submittedAmountValue === 4200,
    `মোট পরিশোধিত পরিমাণ tile sums the delivered-and-paid rows, ৳4,200 (got "${submittedAmountTile?.[1] ?? "nothing"}")`
  );

  // --- 4) Status filter narrows the table -----------------------------------
  // The status filter control is a custom combobox (DashboardSelect), not a native
  // <select>: open it and pick the first real option (index 1, after "All").
  const statusCombo = page.locator('[role=combobox]').first();
  await statusCombo.click();
  const firstStatus = page.locator('[role=option]').nth(1);
  const firstStatusLabel = (await firstStatus.innerText()).trim().split("\n")[0];
  await firstStatus.locator("button").click();
  await page.waitForTimeout(700);
  const filteredNames = await page.evaluate(() =>
    [...document.querySelectorAll("table tbody tr")].map((tr) => tr.innerText)
  );
  assert(
    filteredNames.length >= 1 && filteredNames.length < 4,
    `status "${firstStatusLabel}" narrows rows (${filteredNames.length} of 4)`
  );

  // Reset back to "All".
  await page.locator('[role=combobox]').first().click();
  await page.locator('[role=option]').first().locator("button").click();
  await page.waitForTimeout(700);
  const resetCount = await page.evaluate(
    () => document.querySelectorAll("table tbody tr").length
  );
  assert(resetCount === 4, "resetting the filter restores all 4 rows");

  // --- 5) Details popup with line items -------------------------------------
  // A draft order has nothing to pay yet: its popup must NOT offer the CTA.
  const draftRow = page
    .locator("table tbody tr")
    .filter({ hasText: /খসড়া|draft/i })
    .first();
  await draftRow
    .locator("button")
    .filter({ hasText: /^বিস্তারিত$|^details$/i })
    .first()
    .click();
  await page.waitForFunction(
    () => /অর্ডার বিস্তারিত|order details/i.test(document.body.innerText),
    undefined,
    { timeout: 60_000 }
  );
  const draftPopupText = await page.evaluate(() => document.body.innerText);
  assert(
    !/পেমেন্ট করুন|pay now/i.test(draftPopupText),
    "draft order popup has no payment CTA"
  );
  // The sheet's close control is an icon-only button (aria-label = copy.close),
  // so use Escape — the detail sheet handles it, same as the other dialogs.
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !/অর্ডার বিস্তারিত|order details/i.test(document.body.innerText),
    undefined,
    { timeout: 30_000 }
  );
  await sleep(400);

  await page
    .locator("button")
    .filter({ hasText: /^বিস্তারিত$|^details$/i })
    .first()
    .click();
  await page.waitForFunction(
    () => /অর্ডার বিস্তারিত|order details/i.test(document.body.innerText),
    undefined,
    { timeout: 60_000 }
  );
  await page.waitForFunction(
    () => /ল্যাপটপ স্ট্যান্ড|laptop stand/i.test(document.body.innerText),
    undefined,
    { timeout: 60_000 }
  );
  assert(true, "details popup opens with item rows");

  // --- 5b) Payment block for "To Deliver and Bill" ---------------------------
  const popupText = await page.evaluate(() => document.body.innerText);
  assert(
    /প্রদেয় পরিমাণ|payable amount/i.test(popupText),
    "popup shows the payment section with the payable amount"
  );
  assert(
    /অনলাইন \/ বিকাশ|online \/ bkash/i.test(popupText),
    "popup lists the available payment methods"
  );
  const payButton = page
    .locator("button")
    .filter({ hasText: /^পেমেন্ট করুন$|^pay now$/i })
    .first();
  assert(
    (await payButton.count()) === 1,
    "popup shows পেমেন্ট করুন for a To Deliver and Bill order"
  );
  await page.screenshot({ path: "/tmp/client-sales-order-popup-payment.png" });
  // The detail sheet prints the order id — remember which order the pop-up paid
  // so the success page's references row can be matched against it.
  const openedOrder = (popupText.match(/SAL-ORD-\d{4}-\d{5}/) || [])[0] || "";
  assert(openedOrder !== "", `details popup shows the order id (${openedOrder})`);

  // Pay Now → payment modal → Manual → bKash → submit. The mock writes a real
  // Draft Payment Entry, and the page redirects to the payment-success route.
  await payButton.click();
  await page.waitForFunction(
    () => /অনলাইন পেমেন্ট|online pay/i.test(document.body.innerText),
    undefined,
    { timeout: 30_000 }
  );
  assert(true, "পেমেন্ট করুন opens the payment modal (Online + Manual methods)");

  // Step 1 → Manual. Scope every modal click to [role=dialog] so a stray
  // match on the page behind can never close the sheet instead.
  const dialog = page.locator('[role="dialog"]');
  await dialog
    .locator("button")
    .filter({ hasText: /ম্যানুয়াল পেমেন্ট|manual pay/i })
    .first()
    .click();
  // Step 2 of the modal is the brand selector — pick bKash to reach the form.
  await dialog
    .locator("button")
    .filter({ hasText: /bKash/i })
    .first()
    .click();
  await page.waitForSelector("#bkash-amount", { timeout: 30_000 });
  await page.fill("#bkash-amount", "12500");
  await page.fill("#bkash-mobile", "01712345678");
  await page.fill("#bkash-trx", "BK9988771122");
  await page.screenshot({ path: "/tmp/client-sales-order-pay-bkash.png" });
  await dialog
    .locator("button")
    .filter({ hasText: /^পেমেন্ট জমা দিন$|^submit payment$/i })
    .first()
    .click();
  await page.waitForURL(/payment-entry\/success/, { timeout: 60_000 });
  const successText = await page.evaluate(() => document.body.innerText);
  assert(
    /সফল|success/i.test(successText),
    "bKash payment from the popup lands on the payment-success page"
  );
  // The Payment Entry's references table must point at the Sales Order
  // (reference_doctype = "Sales Order"), not at any invoice. The success page
  // fetches the entry after landing, so wait for the row to appear.
  await page.waitForFunction(
    (order) =>
      /sales order/i.test(document.body.innerText) &&
      document.body.innerText.includes(order),
    openedOrder,
    { timeout: 30_000 }
  );
  const successText2 = await page.evaluate(() => document.body.innerText);
  assert(
    /sales order/i.test(successText2) && successText2.includes(openedOrder),
    `payment entry references Type "Sales Order" → ${openedOrder}`
  );
  assert(
    !/sales invoice/i.test(successText2),
    "sales-order payment allocates to no Sales Invoice"
  );
  await page.screenshot({ path: "/tmp/client-sales-order-pay-success.png", fullPage: true });

  // --- 6) No unexpected runtime errors --------------------------------------
  const fatal = [...pageErrors, ...consoleErrors].filter(
    (text) => !/favicon|manifest|Download the React DevTools/i.test(text)
  );
  assert(fatal.length === 0, `no page/console errors (${fatal.length})`);
  if (fatal.length) {
    for (const line of fatal.slice(0, 8)) console.log("   !", line.slice(0, 300));
  }

  console.log("\nALL CLIENT SALES ORDER CHECKS PASSED");
} catch (error) {
  console.error("\nE2E FAILED:", error?.message || error);
  try {
    await page.screenshot({ path: "/tmp/client-so-fail.png", fullPage: false });
    const btns = await page.$$eval("button", (els) =>
      els
        .map((el) => (el.innerText || "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 25)
    );
    console.log("   visible buttons:", JSON.stringify(btns));
    const text = await page.evaluate(() => document.body.innerText || "");
    console.log("   page text:", JSON.stringify(text.replace(/\s+/g, " ").slice(0, 900)));
    console.log("   url:", page.url());
  } catch {
    /* best effort */
  }
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  for (const child of children) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  }
  await sleep(300);
  process.exit(process.exitCode || 0);
}
