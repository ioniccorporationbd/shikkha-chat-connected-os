// E2E: the AI assistant can reach EVERY ticket page — not only the first 20.
//
// Root cause guarded here: the ticket tool was capped at 20 rows and only read
// page 1 of help_desk.list_tickets (which orders by last update), so the OLDEST
// tickets — sitting on the LAST page — were invisible to the assistant.
// fetchMyTickets now walks page=1..N following `has_more` and supports
// order:'oldest' | 'newest' (sorted by created date) plus page:N for the normal
// list; getMyTickets allows limit up to 100.
//
// Checks:
//   1. seed 520 OLD tickets (2024 dates) for the client via /__mock/hd-bulk
//   2. list_tickets page 1 (page_size 500): 500 rows, has_more true, counts.all
//      covers the WHOLE account, and the oldest ticket is NOT on page 1
//   3. list_tickets page 2: remaining rows, has_more false, oldest ticket there
//   4. the portal board API (/api/help-desk/tickets) agrees on total at page 2
//   5. Bangla "সবচেয়ে পুরনো টিকেট" → answer quotes the oldest ticket id (buried
//      on page 2) and the full account total
//   6. English "oldest tickets" → same oldest id + `Tickets (total N)`
//   7. a normal question's ticket list still works (newest page first)
//
// Usage (cwd = shikkha-connected-os, after `npx next build`):
//   node scripts/ai-assistant-tickets-paging-e2e.mjs
// Env: APP_PORT (3017), MOCK_PORT (8793), PLAYWRIGHT, DEMO_PASSWORD.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { pathToFileURL } from "node:url";

const APP_PORT = Number(process.env.APP_PORT || 3017);
const MOCK_PORT = Number(process.env.MOCK_PORT || 8793);
const APP_URL = `http://127.0.0.1:${APP_PORT}`;
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
const LOG = `/tmp/ai-assistant-tickets-paging-e2e-${process.pid}.log`;
const PW_PATH = process.env.PLAYWRIGHT || "/root/arogga-UI/node_modules/playwright/index.mjs";
const { chromium } = await import(pathToFileURL(PW_PATH).href);

const BULK_COUNT = 520; // > one 500-row page, so the oldest ticket is on page 2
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

/** Direct ERP (mock) call — the ground truth the portal board and assistant read. */
async function mockApi(method, sid) {
  const res = await fetch(`${MOCK_URL}/api/method/${method}`, {
    headers: { cookie: `sid=${sid}`, accept: "application/json" },
  });
  const json = await res.json().catch(() => null);
  const message = json?.message;
  // v1 envelope: { api, ok, data } | { api, ok: false, error }
  const payload = message && typeof message === "object" && "data" in message && "ok" in message
    ? message.data || null
    : message;
  return { status: res.status, payload, ok: message?.ok !== false, json };
}

async function portalBoard(sid, page) {
  const res = await fetch(`${APP_URL}/api/help-desk/tickets?page=${page}&page_size=500`, {
    headers: { cookie: `shikkha_os_sid=${sid}`, accept: "application/json" },
  });
  const json = await res.json().catch(() => null);
  if (res.status !== 200) console.log(`DEBUG portal board status=${res.status} body=${JSON.stringify(json)?.slice(0, 300)}`);
  const payload = json?.data && typeof json.data === "object" ? json.data : json;
  return {
    counts: payload?.counts || null,
    total: payload?.total ?? null,
    hasMore: Boolean(payload?.has_more),
    ids: (payload?.tickets || []).map((t) => t.id),
  };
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

  // ---- 1. Baseline, then seed 520 OLD tickets (2024 dates) ----
  const before = await mockApi("shikkha_os.api.v1.help_desk.list_tickets?page=1&page_size=500", sid1);
  const baseTotal = Number((before.payload?.counts || {}).all ?? 0);
  assert(baseTotal >= 3, `baseline counts.all = ${baseTotal}`);

  const bulkRes = await fetch(`${MOCK_URL}/__mock/hd-bulk`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ count: BULK_COUNT, email: "client@example.com", prefix: "BULK", since: "2024-01-01T00:00:00.000Z" }),
  });
  const bulkBody = await bulkRes.json().catch(() => ({}));
  const bulk = bulkBody?.message?.data || bulkBody?.data || bulkBody || {};
  assert(Number(bulk?.added) === BULK_COUNT, `seeded ${BULK_COUNT} old tickets (oldest ${bulk?.oldest})`);
  const oldestId = String(bulk?.oldest || "");
  assert(Boolean(oldestId), `oldest ticket id known (${oldestId})`);

  const expectTotal = baseTotal + BULK_COUNT;

  // ---- 2. Page 1 is PAGED (500 rows) and cannot contain the oldest ticket ----
  const page1 = await mockApi("shikkha_os.api.v1.help_desk.list_tickets?page=1&page_size=500", sid1);
  const p1 = page1.payload || {};
  const p1Ids = (p1.tickets || []).map((t) => t.id);
  assert(p1Ids.length === 500, `page 1 returns 500 rows (got ${p1Ids.length})`);
  assert(p1.has_more === true, "page 1 says has_more");
  assert(Number(p1.counts?.all) === expectTotal, `counts.all covers the whole account (${expectTotal})`);
  assert(!p1Ids.includes(oldestId), `oldest ticket ${oldestId} is NOT on page 1`);

  // ---- 3. Page 2 holds the remainder, including the oldest ticket ----
  const page2 = await mockApi("shikkha_os.api.v1.help_desk.list_tickets?page=2&page_size=500", sid1);
  const p2 = page2.payload || {};
  const p2Ids = (p2.tickets || []).map((t) => t.id);
  assert(p2Ids.length === expectTotal - 500, `page 2 returns the remaining ${expectTotal - 500} rows (got ${p2Ids.length})`);
  assert(p2.has_more === false, "page 2 says no more pages");
  assert(p2Ids.includes(oldestId), `oldest ticket ${oldestId} is ON page 2 (beyond the old page-1 wall)`);

  // ---- 4. The portal board API agrees at page 2 ----
  const portal2 = await portalBoard(sid1, 2);
  assert(portal2.ids.includes(oldestId), `portal board page 2 contains ${oldestId}`);
  assert(Number(portal2.counts?.all) === expectTotal, `portal board counts.all = ${expectTotal}`);

  // ---- 5. Bangla oldest-tickets question → assistant quotes the page-2 ticket ----
  const bnAnswer = await askAssistant(sid1, "আমার সবচেয়ে পুরনো টিকেট কোনটি?");
  assert(bnAnswer.includes(oldestId), `Bangla answer names the OLDEST ticket ${oldestId} (from page 2)`);
  assert(bnAnswer.includes(`টিকেট (মোট ${expectTotal})`), `Bangla answer quotes the full total (টিকেট (মোট ${expectTotal}))`);
  assert(bnAnswer.includes("সবচেয়ে পুরনো আগে"), "Bangla answer says the list is oldest-first");

  // ---- 6. English oldest-tickets question → same oldest id + total ----
  const enAnswer = await askAssistant(sid1, "show me my oldest tickets");
  assert(enAnswer.includes(oldestId), `English answer names the OLDEST ticket ${oldestId}`);
  assert(enAnswer.includes(`Tickets (total ${expectTotal})`), `English answer quotes the full total (Tickets (total ${expectTotal}))`);
  assert(enAnswer.includes("oldest first"), "English answer says the list is oldest-first");

  // ---- 7. Normal (non-oldest) question still answers newest-first ----
  const normal = await askAssistant(sid1, "how many tickets do I have?");
  assert(normal.includes(`Tickets (total ${expectTotal})`), `normal count question still quotes ${expectTotal}`);
  assert(!normal.includes(oldestId), "normal answer keeps ERP order (oldest ticket not listed first)");

  console.log("\nALL TICKET-PAGING CHECKS PASSED");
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
