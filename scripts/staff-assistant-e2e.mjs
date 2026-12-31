#!/usr/bin/env node
/**
 * E2E: the staff "AI Assistant" is GONE from `/userDashboard`.
 *
 * Boots the Frappe mock + Next, logs in as the demo employee
 * (tamim@ioniccorporation.com) and checks:
 *   - the staff rail no longer carries an "এআই অ্যাসিস্ট্যান্ট / AI Assistant"
 *     link
 *   - the floating assistant launcher is not rendered on the staff dashboard
 *   - the deep link /userDashboard/assistant redirects to /userDashboard
 *   - existing panels still work (Proposal)
 *
 * The client assistant (/clientDashboard/assistant) is covered separately by
 * scripts/ai-assistant-e2e.mjs and must keep working.
 *
 *   node scripts/staff-assistant-e2e.mjs           # dev server
 *   E2E_PROD=1 node scripts/staff-assistant-e2e.mjs
 */
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { chromium } from "/root/arogga-UI/node_modules/playwright/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MOCK_PORT = 8788;
const APP_PORT = 3022;
const APP_URL = `http://localhost:${APP_PORT}`;
const EMAIL = "tamim@ioniccorporation.com";
const PASSWORD = "demo1234";
const LOG = path.join("/tmp", `staff-assistant-e2e-${process.pid}.log`);
const SHOT = process.env.E2E_SHOT || "/tmp/staff-assistant-removed.png";

const children = [];
let page = null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function latestOtp(email) {
  if (!fs.existsSync(LOG)) return null;
  const text = fs.readFileSync(LOG, "utf8");
  const matches = [
    ...text.matchAll(new RegExp(`LOGIN OTP ${email.replace(/\./g, "\\.")} = (\\d{6})`, "g")),
  ];
  return matches.length ? matches[matches.length - 1][1] : null;
}

async function login(target) {
  await target.goto(`${APP_URL}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await target.fill("input[name=username]", EMAIL);
  await target.fill("input[type=password]", PASSWORD);
  await target.click("button[type=submit]");
  const box = target.locator("input[inputmode=numeric]").first();
  await box.waitFor({ timeout: 60_000 });
  let code = null;
  for (let i = 0; i < 120 && !code; i += 1) {
    code = latestOtp(EMAIL);
    if (!code) await sleep(250);
  }
  if (!code) throw new Error(`no OTP logged for ${EMAIL}`);
  await box.click();
  await target.keyboard.type(code, { delay: 60 });
  await sleep(700);
  await target.locator("button[type=submit]").last().click();
  await target.waitForURL(/userDashboard/, { timeout: 120_000 });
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

let browser;

try {
  freePort(MOCK_PORT);
  freePort(APP_PORT);
  await sleep(500);
  start("mock", process.execPath, ["scripts/mock-frappe.mjs"], {
    MOCK_FRAPPE_PORT: String(MOCK_PORT),
  }, LOG);
  await waitFor(`http://127.0.0.1:${MOCK_PORT}/api/method/ping`);
  console.log("mock-frappe is up");

  start(
    "next",
    "npx",
    process.env.E2E_PROD === "1"
      ? ["next", "start", "-p", String(APP_PORT)]
      : ["next", "dev", "-p", String(APP_PORT)],
    {
      FRAPPE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      NEXT_PUBLIC_FRAPPE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      AI_MOCK: "1",
    },
    LOG
  );
  await waitFor(`${APP_URL}/login`);
  console.log("next is up");

  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1360, height: 1400 } });
  page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  // --- 0) The staff endpoint refuses an anonymous POST ---------------------
  const anonymous = await fetch(`${APP_URL}/api/assistant/staff/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ id: "x", role: "user", parts: [{ type: "text", text: "hi" }] }] }),
  });
  assert(anonymous.status === 401, "staff chat endpoint refuses a POST without a session (401)");

  await login(page);
  console.log("logged in →", page.url());

  await page.locator("aside, nav").first().waitFor({ timeout: 60_000 });
  await page.waitForFunction(
    () => document.body.innerText.match(/(প্রস্তাবনা|proposal)/i) !== null,
    undefined,
    { timeout: 90_000 }
  );

  // --- 1) The staff rail has no AI Assistant link anymore ------------------
  const assistantButtons = await page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .map((el) => (el.innerText || "").trim())
      .filter((text) => /(ai assistant|এআই অ্যাসিস্ট্যান্ট)/i.test(text))
  );
  assert(
    assistantButtons.length === 0,
    `staff rail no longer shows AI Assistant (${assistantButtons.join(" | ") || "none"})`
  );

  // --- 2) The floating assistant launcher is not rendered ------------------
  const launchers = await page.evaluate(() =>
    [...document.querySelectorAll("button[aria-label]")].filter((el) =>
      /(এআই|ai assistant)/i.test(el.getAttribute("aria-label") || "")
    ).length
  );
  assert(launchers === 0, "no floating AI Assistant launcher on /userDashboard");

  // --- 3) Deep link /userDashboard/assistant redirects to the dashboard ----
  await page.goto(`${APP_URL}/userDashboard/assistant`, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/userDashboard$/, { timeout: 120_000 });
  assert(true, "/userDashboard/assistant redirects to /userDashboard");

  // --- 4) Existing panels still work --------------------------------------
  await page
    .locator("button")
    .filter({ hasText: /প্রস্তাবনা|proposal/i })
    .first()
    .click();
  await page.waitForURL(/\/userDashboard\/sales-order/, { timeout: 120_000 });
  assert(true, "Proposal panel still navigates on the staff dashboard");

  assert(pageErrors.length === 0, `no page errors (${pageErrors.join(" | ") || "none"})`);

  const relevantErrors = consoleErrors.filter(
    (text) => !/favicon|Failed to load resource.*404/i.test(text)
  );
  assert(relevantErrors.length === 0, `no console errors (${relevantErrors.join(" | ") || "none"})`);

  console.log("\nALL STAFF ASSISTANT-REMOVAL CHECKS PASSED");
} catch (error) {
  console.error("\nE2E FAILED:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const child of children) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* gone */
    }
  }
  process.exit(process.exitCode || 0);
}
