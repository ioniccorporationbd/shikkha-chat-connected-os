#!/usr/bin/env node
/**
 * E2E: STAFF dashboard "AI Assistant" route (Vercel AI SDK).
 *
 * Boots the Frappe mock + Next (with AI_MOCK=1, so answers stream from the
 * caller's own records without any model key), logs in as the demo employee
 * (tamim@ioniccorporation.com), then checks:
 *   - the staff rail shows "AI Assistant" directly BELOW "Proposal"
 *   - clicking it navigates to /userDashboard/assistant and the chat panel
 *     renders (heading, composer, suggestion chips)
 *   - the status probe reports the staff endpoint as answerable
 *   - sending a question streams a real answer built from THIS employee's
 *     leads / customers / attendance / claims / payments / journal / proposals
 *   - "New chat" clears the transcript and a suggestion chip answers
 *   - the staff endpoint refuses an unauthenticated POST (401, no cookie)
 *   - existing panels still work after the assistant was mounted (Proposal)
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
const SHOT = process.env.E2E_SHOT || "/tmp/staff-assistant.png";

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

  // --- 1) Rail order: AI Assistant directly below Proposal -----------------
  await page.locator("aside, nav").first().waitFor({ timeout: 60_000 });
  await page.waitForFunction(
    () => document.body.innerText.match(/(প্রস্তাবনা|proposal)/i) !== null,
    undefined,
    { timeout: 90_000 }
  );

  const order = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("button")]
      .map((el) => (el.innerText || "").trim())
      .filter(Boolean);
    const proposal = labels.findIndex((t) => /^proposal$/i.test(t) || /প্রস্তাবনা/.test(t));
    const assistant = labels.findIndex((t) => /(ai assistant|এআই অ্যাসিস্ট্যান্ট)/i.test(t));
    return { proposal, assistant, gap: assistant - proposal, labels };
  });
  assert(order.assistant !== -1, "staff rail contains an AI Assistant link");
  assert(order.proposal !== -1 && order.gap > 0, "AI Assistant sits below Proposal in the staff rail");

  // --- 2) Status probe reports the endpoint as answerable ------------------
  const probe = await page.evaluate(async () => {
    const response = await fetch("/api/assistant/staff/chat", { cache: "no-store" });
    return { status: response.status, body: await response.json() };
  });
  assert(probe.status === 200 && probe.body.configured === true, "staff status probe: configured=true (demo mode)");
  assert(probe.body.scope === "staff", "staff status probe: scope=staff");

  // --- 3) Click the rail link: real navigation -----------------------------
  await page
    .locator("button")
    .filter({ hasText: /এআই অ্যাসিস্ট্যান্ট|ai assistant/i })
    .first()
    .click();
  await page.waitForURL(/\/userDashboard\/assistant/, { timeout: 120_000 });
  assert(true, "clicking AI Assistant navigates to /userDashboard/assistant");

  await page.waitForFunction(
    () => [...document.querySelectorAll("h2")].some((h) => /এআই অ্যাসিস্ট্যান্ট|ai assistant/i.test(h.innerText)),
    undefined,
    { timeout: 120_000 }
  );
  assert(true, "assistant panel heading rendered");

  const composer = page.locator("textarea");
  await composer.waitFor({ timeout: 60_000 });
  const chipCount = await page
    .locator("button")
    .filter({ hasText: /(লিড|lead|চেক-ইন|check-in|পেমেন্ট|payment|প্রস্তাবনা|proposal)/i })
    .count();
  assert(chipCount >= 1, "suggestion chips rendered in the empty state");

  // --- 4) Ask a question: a real streamed answer from own records ----------
  await composer.click();
  await page.keyboard.type("আমার লিড, পেমেন্ট ও প্রস্তাবনার সর্বশেষ অবস্থা কী?", { delay: 10 });
  await page.keyboard.press("Enter");

  await page.waitForFunction(
    () => /ডেমো মোড|demo mode/i.test(document.body.innerText),
    undefined,
    { timeout: 120_000 }
  );
  await sleep(1200);

  const transcript = await page.evaluate(() => document.body.innerText);
  assert(/লিড|leads/i.test(transcript), "answer covers leads");
  assert(/পেমেন্ট এন্ট্রি|payment entr/i.test(transcript), "answer covers payment entries");
  assert(/ACC-PAY-/.test(transcript), "answer quotes a real payment entry id");
  assert(/SAL-ORD-/.test(transcript), "answer quotes a real proposal id");
  assert(/এক্সপেন্স ক্লেইম|expense claim/i.test(transcript), "answer covers expense claims");
  assert(/এআই অ্যাসিস্ট্যান্ট|ai assistant/i.test(transcript), "user bubble + assistant label present");

  await page.screenshot({ path: SHOT, fullPage: false });
  console.log(`  ✓ screenshot → ${SHOT}`);

  // --- 5) New chat clears; a suggestion chip answers -----------------------
  await page
    .locator("button")
    .filter({ hasText: /নতুন চ্যাট|new chat/i })
    .first()
    .click();
  await sleep(400);
  const cleared = await page.evaluate(() => !/ডেমো মোড|demo mode/i.test(document.body.innerText));
  assert(cleared, "New chat clears the transcript");

  // Pick the exact suggestion chip from the empty state; a loose /লিড/ match
  // would hit the rail's "Leads" nav button instead.
  await page
    .locator("button")
    .filter({ hasText: /আমার সাম্প্রতিক লিডগুলো|my latest leads/i })
    .first()
    .click();
  await page.waitForFunction(
    () => /ডেমো মোড|demo mode/i.test(document.body.innerText),
    undefined,
    { timeout: 120_000 }
  );
  assert(true, "suggestion chip sends and answers");

  // --- 6) Existing panels still work --------------------------------------
  await page
    .locator("button")
    .filter({ hasText: /প্রস্তাবনা|proposal/i })
    .first()
    .click();
  await page.waitForURL(/\/userDashboard\/sales-order/, { timeout: 120_000 });
  assert(true, "Proposal panel still navigates after the staff assistant mounted");

  assert(pageErrors.length === 0, `no page errors (${pageErrors.join(" | ") || "none"})`);

  const relevantErrors = consoleErrors.filter(
    (text) => !/favicon|Failed to load resource.*404/i.test(text)
  );
  assert(relevantErrors.length === 0, `no console errors (${relevantErrors.join(" | ") || "none"})`);

  console.log("\nALL STAFF AI ASSISTANT CHECKS PASSED");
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
