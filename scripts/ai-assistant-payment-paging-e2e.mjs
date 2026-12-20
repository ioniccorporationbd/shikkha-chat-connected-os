// E2E: the AI assistant reads the customer's WHOLE payment history — every page
// of /desk/accounts/payment-entry — and still finds the OLDEST payment entries.
//
// Root cause guarded here: fetchMyPaymentEntries capped `limit` at 50 over the
// newest-first ERP list (list_mine orders posting_date desc), so the OLDEST
// entries — sitting at the END of the list — were invisible to the assistant.
// Now `list_mine` is read whole-set, `order` sorts the whole account
// (recent|oldest|newest), `page`/`limit` slice it (max 200), and the tool +
// prompt expose total/returned/page/has_more. Data stays strictly the signed-in
// user's own entries (the backend resolves the Customer from the sid).
//
// Checks:
//   1. client signs in; baseline payment entries exist
//   2. seed 120 OLD payment entries (2023 dates) via /__mock/pay-bulk
//   3. list_mine returns ALL entries in ONE response (no page wall) and the
//      OLDEST entry sits LAST (ERP newest-first order)
//   4. Bangla "সবচেয়ে পুরনো পেমেন্ট" → answer quotes the oldest id + full total
//   5. English "oldest payment entries" → same oldest id + `Payments (total N)`
//   6. normal question keeps newest-first listing but still quotes the full total
//   7. another customer never sees these entries (own data only)
//
// Usage (cwd = shikkha-connected-os, after `npx next build`):
//   node scripts/ai-assistant-payment-paging-e2e.mjs
// Env: APP_PORT (3018), MOCK_PORT (8796), PLAYWRIGHT, DEMO_PASSWORD.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { pathToFileURL } from "node:url";

const APP_PORT = Number(process.env.APP_PORT || 3018);
const MOCK_PORT = Number(process.env.MOCK_PORT || 8796);
const APP_URL = `http://127.0.0.1:${APP_PORT}`;
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
const LOG = `/tmp/ai-assistant-payment-paging-e2e-${process.pid}.log`;
const PW_PATH = process.env.PLAYWRIGHT || "/root/arogga-UI/node_modules/playwright/index.mjs";
const { chromium } = await import(pathToFileURL(PW_PATH).href);

const BULK_COUNT = 120; // far past the old 50-row cap: oldest lands at the list end
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
let browser = null;

function readPassword() {
  if (process.env.DEMO_PASSWORD) return process.env.DEMO_PASSWORD;
  const src = fs.readFileSync("scripts/mock-frappe.mjs", "utf8");
  const m = src.match(/const PASSWORD\s*=\s*["'`]([^"'`]+)["'`]/);
  if (!m) throw new Error("cannot find PASSWORD in scripts/mock-frappe.mjs");
  return m[1];
}
const PASSWORD = readPassword();

function freePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => srv.close(() => resolve(true)));
    srv.listen(port, "127.0.0.1");
  });
}

function start(cmd, args, extraEnv = {}) {
  const out = fs.openSync(LOG, "a");
  const child = spawn(cmd, args, { env: { ...process.env, ...extraEnv }, stdio: ["ignore", out, out], detached: true });
  children.push(child);
}

/** Kill the whole process group (npx spawns next-server as a grandchild). */
function killTree(child, signal) {
  try { process.kill(-child.pid, signal); } catch {}
  try { child.kill(signal); } catch {}
}

async function waitFor(url, tries = 180) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {}
    await sleep(1000);
  }
  throw new Error(`timeout waiting for ${url}`);
}

const mockJson = async (path) => (await fetch(`${MOCK_URL}${path}`)).json();

async function servers() {
  if (!(await freePort(MOCK_PORT))) throw new Error(`port ${MOCK_PORT} busy`);
  if (!(await freePort(APP_PORT))) throw new Error(`port ${APP_PORT} busy`);
  start(process.execPath, ["scripts/mock-frappe.mjs"], { MOCK_FRAPPE_PORT: String(MOCK_PORT) });
  await waitFor(`${MOCK_URL}/api/method/ping`);
  start("npx", ["next", "start", "-p", String(APP_PORT)], {
    FRAPPE_BASE_URL: MOCK_URL,
    NEXT_PUBLIC_FRAPPE_BASE_URL: MOCK_URL,
    AI_MOCK: "1",
  });
  await waitFor(`${APP_URL}/login`);
}

async function latestOtp() {
  try {
    const j = await mockJson("/__mock/last-otp");
    return j.otp || j.code || null;
  } catch {
    return null;
  }
}

async function login(page, email) {
  await page.goto(`${APP_URL}/login`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForSelector("input[name=username]", { timeout: 120000 });
  await page.fill("input[name=username]", email);
  await page.fill("input[type=password]", PASSWORD);
  await page.click("button[type=submit]");
  const otpBox = page.locator("input[inputmode=numeric]").first();
  await otpBox.waitFor({ timeout: 60000 });
  let logged = false;
  for (let attempt = 0; attempt < 4 && !logged; attempt += 1) {
    if (/Dashboard/.test(page.url())) { logged = true; break; }
    const otp = await latestOtp();
    if (!otp) { await sleep(700); continue; }
    await otpBox.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.keyboard.type(otp, { delay: 50 });
    await sleep(500);
    await page.locator("button[type=submit]").last().click({ timeout: 5000 });
    try { await page.waitForURL(/Dashboard/, { timeout: 60000 }); logged = true; } catch {}
  }
  if (!logged) throw new Error(`login failed for ${email}`);
}

const sidOf = async (context) => {
  const cs = await context.cookies();
  return (cs.find((c) => c.name === "shikkha_os_sid") || cs.find((c) => /sid/.test(c.name)) || {}).value;
};

/** Direct ERP (mock) call — the ground truth the portal and assistant read. */
async function mockApi(method, sid) {
  const res = await fetch(`${MOCK_URL}/api/method/${method}`, {
    // The mock reads the raw Frappe cookie name `sid`; the Next app reads `shikkha_os_sid`.
    headers: { cookie: `sid=${sid}; shikkha_os_sid=${sid}`, accept: "application/json" },
  });
  const json = await res.json().catch(() => null);
  const message = json?.message;
  const payload = message && typeof message === "object" && "data" in message && "ok" in message
    ? message.data || null
    : message;
  return { status: res.status, payload, ok: message?.ok !== false, json };
}

/** Ask the assistant through the real chat route (AI_MOCK=1) and collect the streamed text. */
async function askAssistant(sid, text) {
  const res = await fetch(`${APP_URL}/api/assistant/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `shikkha_os_sid=${sid}` },
    body: JSON.stringify({ messages: [{ role: "user", parts: [{ type: "text", text }] }] }),
  });
  if (!res.ok) throw new Error(`chat route ${res.status}: ${await res.text()}`);
  const raw = await res.text();
  let out = "";
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const evt = JSON.parse(payload);
      if (evt?.type === "text-delta" && typeof evt.delta === "string") out += evt.delta;
    } catch {}
  }
  return out;
}

function assert(cond, msg) {
  if (!cond) throw new Error(`FAILED ${msg}`);
  console.log(`PASS ${msg}`);
}

try {
  await servers();
  browser = await chromium.launch({ headless: true });

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, "client@example.com");
  const sid1 = await sidOf(ctx);
  assert(Boolean(sid1), "client signed in (sid cookie present)");

  // ---- 1. Baseline payment entries ----
  const before = await mockApi("shikkha_os.api.v1.payment_entry.list_mine", sid1);
  const baseRows = Array.isArray(before.payload?.payments) ? before.payload.payments : [];
  assert(baseRows.length >= 1, `baseline list_mine returns ${baseRows.length} payment entries`);
  const baseIds = new Set(baseRows.map((r) => r.name));

  // ---- 2. Seed 120 OLD payment entries (2023 dates, ascending) ----
  const bulkRes = await fetch(`${MOCK_URL}/__mock/pay-bulk`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ count: BULK_COUNT, email: "client@example.com", prefix: "PAY", since: "2023-01-01T00:00:00.000Z" }),
  });
  const bulkBody = await bulkRes.json().catch(() => ({}));
  const bulk = bulkBody?.message?.data || bulkBody?.data || bulkBody || {};
  assert(Number(bulk?.added) === BULK_COUNT, `seeded ${BULK_COUNT} old payment entries`);
  const oldestId = String(bulk?.oldest || "");
  assert(oldestId === "ACC-PAY-BULK-PAY-0001", `oldest payment entry id known (${oldestId})`);

  const expectTotal = baseRows.length + BULK_COUNT;

  // ---- 3. list_mine returns the WHOLE set in one response, newest first ----
  const after = await mockApi("shikkha_os.api.v1.payment_entry.list_mine", sid1);
  const allRows = Array.isArray(after.payload?.payments) ? after.payload.payments : [];
  assert(allRows.length === expectTotal, `list_mine returns ALL ${expectTotal} entries in one response (got ${allRows.length})`);
  assert(allRows[allRows.length - 1].name === oldestId, `ERP order buries the oldest entry ${oldestId} LAST`);
  assert(
    allRows.filter((r) => !baseIds.has(r.name)).length === BULK_COUNT,
    "every seeded entry is in the single list_mine response (no page wall)"
  );

  // ---- 4. Bangla oldest-payment question → assistant quotes the oldest entry ----
  const bnAnswer = await askAssistant(sid1, "আমার সবচেয়ে পুরনো পেমেন্ট কোনটি?");
  assert(bnAnswer.includes(oldestId), `Bangla answer names the OLDEST payment ${oldestId}`);
  assert(bnAnswer.includes(`পেমেন্ট (মোট ${expectTotal})`), `Bangla answer quotes the full total (পেমেন্ট (মোট ${expectTotal}))`);
  assert(bnAnswer.includes("সবচেয়ে পুরনো আগে"), "Bangla answer says the list is oldest-first");

  // ---- 5. English oldest-payment question → same oldest id + total ----
  const enAnswer = await askAssistant(sid1, "show me my oldest payment entries");
  assert(enAnswer.includes(oldestId), `English answer names the OLDEST payment ${oldestId}`);
  assert(enAnswer.includes(`Payments (total ${expectTotal})`), `English answer quotes the full total (Payments (total ${expectTotal}))`);
  assert(enAnswer.includes("oldest first"), "English answer says the list is oldest-first");

  // ---- 6. Normal question keeps newest-first listing but same full total ----
  const normal = await askAssistant(sid1, "how many payments do I have?");
  assert(normal.includes(`Payments (total ${expectTotal})`), `normal answer quotes the full total (${expectTotal})`);
  assert(!normal.includes(oldestId), "normal answer keeps ERP order (oldest entry not listed first)");

  // ---- 7. Another customer never sees these entries ----
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await login(otherPage, "client2@example.com");
  const sid2 = await sidOf(other);
  assert(Boolean(sid2) && sid2 !== sid1, "second customer signed in with their own session");
  const otherList = await mockApi("shikkha_os.api.v1.payment_entry.list_mine", sid2);
  const otherRows = Array.isArray(otherList.payload?.payments) ? otherList.payload.payments : [];
  assert(
    otherRows.every((r) => !String(r.name).startsWith("ACC-PAY-BULK-PAY-")),
    `second customer's list_mine has NONE of the seeded entries (${otherRows.length} own rows)`
  );
  const otherAnswer = await askAssistant(sid2, "show me my oldest payment entries");
  assert(!otherAnswer.includes(oldestId), "second customer's assistant answer never leaks the first customer's entry");
  await other.close();

  console.log("\nALL PAYMENT-PAGING CHECKS PASSED");
} catch (error) {
  console.error(`\nE2E FAILED: ${error?.message || error}`);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  for (const child of children) killTree(child, "SIGTERM");
  await sleep(600);
  for (const child of children) killTree(child, "SIGKILL");
  console.log(`log: ${LOG}`);
  process.exit(process.exitCode || 0);
}
