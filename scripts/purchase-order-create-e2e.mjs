#!/usr/bin/env node
/**
 * E2E: staff "Purchase Order" route in the user dashboard.
 *
 * Boots the Frappe mock + a Next dev server pointed at it, logs in as the demo
 * staff user, opens /userDashboard/purchase-order, exercises the form (supplier +
 * item lookups, auto-filled rate/warehouse) and asserts that submitting posts
 * a Purchase Order and shows the success toast. Cleans up both servers.
 *
 *   node scripts/purchase-order-create-e2e.mjs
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
const NEXT_LOG = path.join("/tmp", `po-e2e-next-${process.pid}.log`);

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

  // --- open the Purchase Order route from the left rail ---------------------
  const navItem = page.getByRole("button", { name: /purchase order|পারচেজ অর্ডার/i }).first();
  await navItem.waitFor({ state: "visible", timeout: 60_000 });
  await navItem.click();
  await page.waitForURL(/userDashboard\/purchase-order/, { timeout: 90_000 });
  // The right side opens on the history panel (same as journal-entry) …
  await page.getByText(/purchase order|পারচেজ অর্ডার/i).first().waitFor({ timeout: 90_000 });
  // … and the form only appears after pressing the create button.
  const openForm = page
    .getByRole("button", { name: /new purchase order|নতুন পারচেজ অর্ডার/i })
    .first();
  await openForm.waitFor({ state: "visible", timeout: 60_000 });
  await openForm.click();
  await page.getByText(/order details|অর্ডারের বিবরণ/i).first().waitFor({ timeout: 90_000 });
  console.log("purchase-order form rendered at", page.url());

  // --- pick a supplier ---------------------------------------------------
  const supplierInput = page.getByLabel(/supplier|সরবরাহকারী/i).first();
  await supplierInput.click();
  await supplierInput.fill("Delta");
  const supplierOption = page.getByRole("option", { name: /Delta/i }).first();
  await supplierOption.waitFor({ timeout: 30_000 });
  await supplierOption.click();
  assert((await supplierInput.inputValue()).includes("Delta"), "supplier picked → Delta Traders");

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

  // --- create → the order must stay a DRAFT, no Purchase Invoice yet ------ 
  await page.getByRole("button", { name: /create purchase order|তৈরি করুন/i }).click();

  const createToast = page
    .locator(".Toastify__toast", { hasText: /PUR-ORD-2026-00001/ })
    .first();
  const createToastText = await createToast.innerText();
  assert(/PUR-ORD-2026-00001/.test(createToastText), "toast names the new purchase order");
  assert(/draft|খসড়া/i.test(createToastText), "toast says the order was saved as a draft");
  assert(
    !/ACC-PINV/.test(createToastText),
    "no Purchase Invoice is mentioned while the order is still a draft"
  );

  // --- the panel returns and lists the draft ------------------------------
  const row = page.locator("tbody").getByText(/PUR-ORD-2026-00001/).first();
  await row.waitFor({ timeout: 60_000 });
  assert(true, "history table shows the new draft order");

  const readMockDocs = async () => {
    const res = await fetch(`http://127.0.0.1:${MOCK_PORT}/api/method/mock.purchase_docs`);
    const json = res.ok ? await res.json() : null;
    return json?.message?.data ?? json?.message ?? {};
  };
  const afterCreate = await readMockDocs();
  const draftPo = afterCreate?.purchase_orders?.[0];
  assert(draftPo && draftPo.docstatus === 0, "Purchase Order was created as a DRAFT in the ERP");
  assert(
    (afterCreate?.purchase_invoices ?? []).length === 0,
    "no Purchase Invoice exists while the order is still a draft"
  );

  // --- submit the draft from the history row ------------------------------
  await createToast.waitFor({ state: "detached", timeout: 30_000 }).catch(() => {});
  const submitButton = page
    .locator("tbody tr", { hasText: /PUR-ORD-2026-00001/ })
    .getByRole("button", { name: /submit|সাবমিট/i })
    .first();
  await submitButton.waitFor({ state: "visible", timeout: 30_000 });
  await submitButton.click();

  const submitToast = page
    .locator(".Toastify__toast", { hasText: /PUR-ORD-2026-00001/ })
    .last();
  const submitToastText = await submitToast.innerText();
  assert(/PUR-ORD-2026-00001/.test(submitToastText), "submit toast names the order");
  assert(
    /ACC-PINV-2026-00001/.test(submitToastText),
    "submit toast names the Purchase Invoice raised from the order"
  );
  assert(/draft|খসড়া/i.test(submitToastText), "submit toast says the invoice is a draft");

  // --- the history row now opens a details popup with the invoice ---------
  const detailButtons = page.getByRole("button", { name: /details|বিস্তারিত/i });
  await detailButtons.first().click();
  await page.getByText(/order date|অর্ডার তারিখ/i).first().waitFor({ timeout: 60_000 });
  assert(true, "detail popup opens from the history row");
  await page.getByText(/ACC-PINV-2026-00001/).first().waitFor({ timeout: 30_000 });
  assert(true, "details popup shows the Purchase Invoice raised against the order");

  // --- print document: the Shikkha Chat logo sits at the top of the page ---
  await page.evaluate(() => {
    window.__printProbes = [];
    const origCreate = document.createElement.bind(document);
    document.createElement = function (tag, ...rest) {
      const el = origCreate(tag, ...rest);
      if (String(tag).toLowerCase() === "iframe") window.__printProbes.push(el);
      return el;
    };
  });
  await page.getByRole("button", { name: /প্রিন্ট|Print/i }).click();
  let printProbe = null;
  for (let i = 0; i < 60 && !printProbe; i += 1) {
    printProbe = await page.evaluate(() => {
      const probes = window.__printProbes || [];
      const frame = probes.find((f) => {
        try {
          const d = f.contentDocument;
          return Boolean(d && d.querySelector && d.querySelector(".brandbar"));
        } catch {
          return false;
        }
      });
      if (!frame) return null;
      const doc = frame.contentDocument;
      const img = doc.querySelector(".brand-logo");
      return {
        html: doc.documentElement.outerHTML,
        logo: img
          ? {
              src: img.getAttribute("src"),
              alt: img.getAttribute("alt"),
              loaded: img.complete && img.naturalWidth > 0,
            }
          : null,
      };
    });
    if (!printProbe) await sleep(200);
  }
  assert(printProbe && printProbe.logo, "print document header carries the Shikkha Chat logo image");
  assert(
    Boolean(printProbe && printProbe.logo && /\/images\/logo\.png/.test(printProbe.logo.src)),
    `print logo src points at /images/logo.png (${printProbe && printProbe.logo && printProbe.logo.src})`
  );
  assert(
    Boolean(printProbe && printProbe.logo && printProbe.logo.loaded),
    "print logo image finished loading before the print dialog fired"
  );
  assert(
    Boolean(
      printProbe &&
        printProbe.html.indexOf("brand-logo") > -1 &&
        printProbe.html.indexOf("brand-logo") < printProbe.html.indexOf("eyebrow")
    ),
    "the logo sits at the top of the print page, above the document title"
  );
  assert(
    Boolean(printProbe && printProbe.html.includes("brandbar centered")),
    "print header is centred (logo in the middle of the page)"
  );
  assert(
    Boolean(printProbe && !printProbe.html.includes("Connected Operating System")),
    "print header no longer carries the Connected Operating System text"
  );
  assert(
    Boolean(printProbe && !printProbe.html.includes('class="brand"')),
    "print header no longer carries the Shikkha Chat wordmark text"
  );
  await page.keyboard.press("Escape");

  // --- repair endpoint: idempotent, returns the same linked draft invoice ---
  const ensureRes = await page.evaluate(async () => {
    const res = await fetch("/api/purchase-order/ensure-invoice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "PUR-ORD-2026-00001", language: "en" }),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  });
  assert(ensureRes.status === 200, `ensure-invoice responds 200 (got ${ensureRes.status})`);
  assert(
    ensureRes.json?.data?.purchase_invoice === "ACC-PINV-2026-00001",
    "ensure-invoice hands back the existing linked invoice (idempotent)"
  );
  assert(
    ensureRes.json?.data?.purchase_invoice_submitted === false,
    "ensure-invoice leaves the invoice as a draft"
  );

  // --- every mocked document actually posted -----------------------------
  const postedData = await readMockDocs();
  const poDoc = postedData?.purchase_orders?.[0];
  const piDoc = postedData?.purchase_invoices?.[0];
  assert(poDoc && poDoc.docstatus === 1, "Purchase Order was submitted in the ERP");
  assert(piDoc && piDoc.docstatus === 0, "Purchase Invoice exists in the ERP as a DRAFT");
  assert(
    piDoc?.items?.[0]?.purchase_order === poDoc?.name &&
      Boolean(piDoc?.items?.[0]?.po_detail),
    "Purchase Invoice lines point back at the Purchase Order row (purchase_order + po_detail)"
  );
  assert(piDoc?.update_billed_amount_in_purchase_order === 1, "invoice updates the billed amount on the order");
  if (process.env.PO_DEBUG) {
    for (const line of consoleLogs) if (line.includes("[purchase-order]")) console.log("  console:", line);
  }
  assert(
    consoleLogs.some((line) => /invoiceSource/.test(line) && /mapped/.test(line)),
    "invoice built from ERPNext's PO->PI mapping (desk Create > Purchase Invoice)"
  );

  // --- auto-heal: a submitted "To Receive and Bill" order WITHOUT its ------
  // --- invoice gets the linked draft invoice the next time the panel loads -
  const dropRes = await fetch(
    `http://127.0.0.1:${MOCK_PORT}/api/method/mock.drop_purchase_invoice_link?po_name=PUR-ORD-2026-00001`
  );
  const dropJson = dropRes.ok ? await dropRes.json() : null;
  const droppedName = dropJson?.message?.data?.dropped ?? "";
  assert(droppedName === "ACC-PINV-2026-00001", "test setup: the linked draft invoice was removed from the ERP");
  const beforeHeal = await readMockDocs();
  assert(
    (beforeHeal?.purchase_invoices ?? []).length === 0,
    "submitted order currently has no Purchase Invoice"
  );
  assert(beforeHeal?.purchase_orders?.[0]?.status === "To Receive and Bill", "order status is To Receive and Bill");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText(/PUR-ORD-2026-00001/).first().waitFor({ timeout: 90_000 });
  const afterHeal = await readMockDocs();
  const healedPi = (afterHeal?.purchase_invoices ?? [])[0];
  assert(
    Boolean(healedPi?.name) && healedPi.name !== "ACC-PINV-2026-00001",
    "opening the panel re-raised a Purchase Invoice for the submitted order (auto-heal)"
  );
  assert(healedPi?.docstatus === 0, "the healed Purchase Invoice is a DRAFT (never submitted)");
  assert(
    healedPi?.items?.[0]?.purchase_order === "PUR-ORD-2026-00001",
    "the healed Purchase Invoice stays linked to the Purchase Order"
  );
  const createInvoiceButtons = await page
    .getByRole("button", { name: /create invoice|ইনভয়েস তৈরি/i })
    .count();
  assert(
    createInvoiceButtons === 0,
    "the history table has no Create-invoice control (invoice creation stays backend-only)"
  );

  // --- status colours: প্রাপ্তি ও বিল বাকি → green text, বাতিল → red text,
  // --- both with NO background fill -----------------------------------------
  const readBadges = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-status-badge]")).map((el) => ({
        key: el.getAttribute("data-status-key"),
        bg: getComputedStyle(el).backgroundColor,
        color: el.firstElementChild
          ? getComputedStyle(el.firstElementChild).color
          : getComputedStyle(el).color,
        label: (el.textContent || "").trim(),
      }))
    );
  const billBadges = await readBadges();
  const billBadge = billBadges.find((b) => b.key === "to receive and bill");
  assert(
    Boolean(billBadge) &&
      billBadge.color === "rgb(47, 125, 90)" &&
      billBadge.bg === "rgba(0, 0, 0, 0)",
    `প্রাপ্তি ও বিল বাকি status has green text with no background (color=${billBadge ? billBadge.color : "missing"}, bg=${billBadge ? billBadge.bg : "missing"})`
  );
  const cancelRes = await fetch(
    `http://127.0.0.1:${MOCK_PORT}/api/method/mock.seed_cancelled_purchase_order`
  );
  const cancelJson = cancelRes.ok ? await cancelRes.json() : null;
  assert(
    cancelJson?.message?.data?.po_name === "PUR-ORD-2026-00099",
    "test setup: a cancelled Purchase Order is seeded"
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText(/PUR-ORD-2026-00099/).first().waitFor({ timeout: 90_000 });
  const cancelledBadges = await readBadges();
  const cancelBadge = cancelledBadges.find((b) => b.key === "cancelled");
  assert(
    Boolean(cancelBadge) &&
      cancelBadge.color === "rgb(180, 69, 58)" &&
      cancelBadge.bg === "rgba(0, 0, 0, 0)",
    `বাতিল status has red text with no background (color=${cancelBadge ? cancelBadge.color : "missing"}, bg=${cancelBadge ? cancelBadge.bg : "missing"})`
  );

  assert(
    consoleLogs.some((line) => line.includes("[purchase-order] context loaded")),
    "console diagnostics emitted on load"
  );
  assert(
    consoleLogs.some((line) => line.includes("[purchase-order] item detail loaded")),
    "console diagnostics emitted on item pick"
  );
  assert(
    consoleLogs.some((line) => /\[purchase-order\] created .*draft=true/.test(line)),
    "console diagnostics emitted on create (draft)"
  );
  assert(
    consoleLogs.some(
      (line) => /\[purchase-order\] submitted /.test(line) && /invoice=ACC-PINV-2026-00001/.test(line)
    ),
    "console diagnostics emitted on submit (with the invoice)"
  );
  assert(pageErrors.length === 0, `no page errors (${pageErrors.join(" | ") || "none"})`);

  await row.scrollIntoViewIfNeeded().catch(() => {});
  await page.screenshot({ path: "/tmp/po-staff-status.png" });

  // --- role gate: the Purchase Order rail item needs ALL FOUR roles ----------
  // Employee + Purchase User + Purchase Manager + Purchase Master Manager;
  // extra roles are fine, but a login missing even ONE of the four must not
  // see the rail item nor reach the route.
  {
    const hiddenFor = [
      ["sales@ioniccorporation.com", "no purchasing role (Sales User only)"],
      ["purchase@ioniccorporation.com", "only Purchase User"],
      ["employee@ioniccorporation.com", "only Employee"],
      ["purchasemaster@ioniccorporation.com", "only Purchase Master Manager"],
    ];
    for (const [email, why] of hiddenFor) {
      const ctx = await browser.newContext();
      const pg = await ctx.newPage();
      await login(pg, email);
      await pg.waitForLoadState("domcontentloaded");
      await pg.waitForTimeout(1500);
      const shown = await pg
        .getByRole("button", { name: /পারচেজ অর্ডার|Purchase Order/i })
        .count();
      assert(
        shown === 0,
        `Purchase Order rail item is hidden for ${email} (${why}) — all four roles are required`
      );
      // ...and a direct visit to the URL is redirected back to the overview.
      await pg.goto(`${APP_URL}/userDashboard/purchase-order`, { waitUntil: "domcontentloaded" });
      await pg.waitForTimeout(1500);
      assert(
        !pg.url().includes("/purchase-order"),
        `direct visit to /userDashboard/purchase-order redirects away for ${email} (${pg.url()})`
      );
      await ctx.close();
    }

    // A login holding all four roles PLUS an extra (Stock User) DOES see it.
    {
      const ctx = await browser.newContext();
      const pg = await ctx.newPage();
      await login(pg, "purchasemanager@ioniccorporation.com");
      await pg.waitForLoadState("domcontentloaded");
      await pg.waitForTimeout(1500);
      const shown = await pg
        .getByRole("button", { name: /পারচেজ অর্ডার|Purchase Order/i })
        .count();
      assert(
        shown >= 1,
        "Purchase Order rail item is shown for a login holding all four roles plus an extra role"
      );
      await ctx.close();
    }

    // A login with a LONG role list (29 roles, purchasing four buried inside —
    // mirrors the real 54-role desk user) also sees it. Guards against any
    // role-list truncation between backend and portal.
    {
      const ctx = await browser.newContext();
      const pg = await ctx.newPage();
      await login(pg, "multirole@ioniccorporation.com");
      await pg.waitForLoadState("domcontentloaded");
      await pg.waitForTimeout(1500);
      const shown = await pg
        .getByRole("button", { name: /পারচেজ অর্ডার|Purchase Order/i })
        .count();
      assert(
        shown >= 1,
        "Purchase Order rail item is shown for a login with 29 roles (four purchasing roles buried late in the list)"
      );
      await ctx.close();
    }
  }

  console.log("\nAll Purchase Order E2E checks passed.");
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
