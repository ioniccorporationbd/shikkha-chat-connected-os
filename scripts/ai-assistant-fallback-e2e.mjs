#!/usr/bin/env node
/**
 * E2E: AI Assistant WITHOUT a working model key — the panel must still answer.
 *
 * Boots mock Frappe + Next with a bogus AI_API_KEY and NO AI_MOCK, so every
 * model call fails (401 from the provider). The route must detect the failure
 * before any text and stream the deterministic records answer instead, with a
 * short note, so the customer is never left with an empty bubble.
 *
 * Boots the Frappe mock + Next (with AI_MOCK=1, so answers stream from the
 * caller's own records without any model key), logs in as the demo customer
 * (client@example.com), then checks:
 *   - the rail shows "AI Assistant" directly BELOW "Proposal"
 *   - clicking it navigates to /clientDashboard/assistant and the chat panel
 *     renders (heading, composer, suggestion chips)
 *   - the status probe reports the endpoint as answerable
 *   - sending a question streams a real answer built from THIS customer's
 *     tickets / payments / proposals (HD ticket id, ACC-PAY id, SAL-ORD id)
 *   - a suggestion chip also produces an answer
 *   - "New chat" clears the transcript
 *   - the endpoint refuses an unauthenticated POST (401, no cookie)
 *   - existing panels still work after the assistant was mounted (Proposal link)
 *
 *   node scripts/ai-assistant-e2e.mjs          # dev server
 *   E2E_PROD=1 node scripts/ai-assistant-e2e.mjs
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
const LOG = path.join("/tmp", `ai-assistant-e2e-${process.pid}.log`);
const SHOT = process.env.E2E_SHOT || "/tmp/ai-assistant-fallback.png";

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
  await target.waitForURL(/clientDashboard/, { timeout: 120_000 });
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
    process.env.E2E_PROD === "1"
      ? ["next", "start", "-p", String(APP_PORT)]
      : ["next", "dev", "-p", String(APP_PORT)],
    {
      FRAPPE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      NEXT_PUBLIC_FRAPPE_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      // Deliberately broken provider config: no AI_MOCK, bogus key, default base URL.
      // Overridable so the same suite can be run with the exact env of a
      // reported failure (E2E_AI_KEY / E2E_AI_BASE_URL / E2E_AI_MODEL).
      AI_API_KEY: process.env.E2E_AI_KEY || "sk-invalid-key-for-e2e",
      AI_BASE_URL: process.env.E2E_AI_BASE_URL || "http://127.0.0.1:9/v1",
      ...(process.env.E2E_AI_MODEL ? { AI_MODEL: process.env.E2E_AI_MODEL } : {}),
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

  // --- 0) The endpoint refuses an anonymous POST ---------------------------
  const anonymous = await fetch(`${APP_URL}/api/assistant/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ id: "x", role: "user", parts: [{ type: "text", text: "hi" }] }] }),
  });
  assert(anonymous.status === 401, "chat endpoint refuses a POST without a session (401)");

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
    const assistant = labels.findIndex(
      (t) => /(ai assistant|এআই অ্যাসিস্ট্যান্ট)/i.test(t)
    );
    return { proposal, assistant, gap: assistant - proposal, labels };
  });
  assert(order.assistant !== -1, "rail contains an AI Assistant link");
  assert(order.proposal !== -1 && order.gap > 0, "AI Assistant sits below Proposal in the rail");

  // --- 2) Status probe reports the endpoint as answerable ------------------
  const probe = await page.evaluate(async () => {
    const response = await fetch("/api/assistant/chat", { cache: "no-store" });
    return { status: response.status, body: await response.json() };
  });
  assert(probe.status === 200 && probe.body.configured === true, "status probe: configured=true (live mode)");
  assert(probe.body.mockMode === false, "status probe: mockMode=false (real model path is exercised)");

  // --- 3) Click the rail link: real navigation -----------------------------
  await page
    .locator("button")
    .filter({ hasText: /এআই অ্যাসিস্ট্যান্ট|ai assistant/i })
    .first()
    .click();
  await page.waitForURL(/\/clientDashboard\/assistant/, { timeout: 120_000 });
  assert(true, "clicking AI Assistant navigates to /clientDashboard/assistant");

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
    .filter({ hasText: /(টিকেট|tickets|পেমেন্ট|payment|প্রস্তাবনা|proposal)/i })
    .count();
  assert(chipCount >= 1, "suggestion chips rendered in the empty state");

  // --- 4) Ask a question: a real streamed answer from own records ----------
  await composer.click();
  await page.keyboard.type("আমার টিকেট, পেমেন্ট ও প্রস্তাবনার সর্বশেষ অবস্থা কী?", { delay: 10 });
  await page.keyboard.press("Enter");

  // The provider is unreachable; the fallback answer must still arrive.
  await page.waitForFunction(
    () => /সংযোগ করা যায়নি|could not be reached/i.test(document.body.innerText),
    undefined,
    { timeout: 120_000 }
  );
  await sleep(800);

  const transcript = await page.evaluate(() => document.body.innerText);
  assert(/সংযোগ করা যায়নি|could not be reached/i.test(transcript), "fallback note explains the model was unreachable");
  if (process.env.E2E_EXPECT_REASON) {
    assert(
      new RegExp(process.env.E2E_EXPECT_REASON, "i").test(transcript),
      `fallback note carries the provider reason (${process.env.E2E_EXPECT_REASON})`
    );
  }
  assert(/টিকেট|tickets/i.test(transcript), "fallback answer still covers tickets");
  assert(/HD-2026-|SC-/.test(transcript), "fallback answer quotes a real ticket id from this customer");
  assert(/ACC-PAY-/.test(transcript), "fallback answer quotes a real payment entry id");
  assert(/SAL-ORD-/.test(transcript), "fallback answer quotes a real proposal id");
  const bubbles = await page.evaluate(
    () => [...document.querySelectorAll("article, li, div")].filter((el) => el.className && String(el.className).includes("whitespace-pre-wrap")).length
  );
  assert(bubbles >= 1, "assistant bubble rendered (no empty answer)");
  assert(/সারসংক্ষেপ|Overview/i.test(transcript), "fallback answer opens with the account overview section");

  // The fallback is an incident: the panel must log it (browser console) and
  // forward it to the ERP Error Log via /api/log/client-error → client_log.report.
  const logged = await fetch(`http://127.0.0.1:${MOCK_PORT}/__mock/client-log`).then((res) => res.json());
  const fallbackEntry = (logged.entries || []).find((entry) =>
    String(entry.scope || "").startsWith("client-assistant:fallback")
  );
  assert(Boolean(fallbackEntry), "fallback answer was reported to the ERP Error Log");
  if (fallbackEntry) {
    assert(
      /সংযোগ|connect|could not/i.test(String(fallbackEntry.message || "")) ||
        String(fallbackEntry.detail || "").length > 0,
      "error-log entry carries the fallback reason"
    );
  }

  await page.screenshot({ path: SHOT, fullPage: false });
  console.log(`  ✓ screenshot → ${SHOT}`);

  // --- 5) A suggestion chip also answers (same fallback path) --------------
  await page
    .locator("button")
    .filter({ hasText: /নতুন চ্যাট|new chat/i })
    .first()
    .click();
  await sleep(400);
  const cleared = await page.evaluate(
    () => !/সংযোগ করা যায়নি|could not be reached/i.test(document.body.innerText)
  );
  assert(cleared, "New chat clears the transcript");

  await page
    .locator("button")
    .filter({ hasText: /(টিকেট|tickets)/i })
    .first()
    .click();
  await page.waitForFunction(
    () => /সংযোগ করা যায়নি|could not be reached/i.test(document.body.innerText),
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
  await page.waitForURL(/\/clientDashboard\/sales-order/, { timeout: 120_000 });
  assert(true, "Proposal panel still navigates after the assistant mounted");

  assert(pageErrors.length === 0, `no page errors (${pageErrors.join(" | ") || "none"})`);

  const relevantErrors = consoleErrors.filter(
    (text) => !/favicon|Failed to load resource.*404/i.test(text) && !/client-assistant:fallback/i.test(text)
  );
  assert(relevantErrors.length === 0, `no console errors (${relevantErrors.join(" | ") || "none"})`);

  console.log("\nALL AI ASSISTANT FALLBACK CHECKS PASSED");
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
