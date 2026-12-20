// E2E: the AI assistant answers ticket questions from the SAME data the Help
// Desk board (/clientDashboard/help-desk → /api/help-desk/tickets →
// help_desk.list_tickets) and the desk /helpdesk/tickets list show — with the
// customer's OWN tickets only.
//
// Root cause guarded here: the assistant used to read the desk message index
// (help_desk_messages.list_conversations), which hides every ticket that has no
// staff reply yet, so "how many tickets do I have" was wrong (e.g. 37 while the
// board showed 54). fetchMyTickets now calls help_desk.list_tickets and answers
// from its account-wide `counts`.
//
// Checks:
//   1. board truth: list_tickets counts.all = N (seeded customer tickets)
//   2. the portal board API (/api/help-desk/tickets) returns the same total
//   3. Bangla "মোট কতটি টিকেট" → answer says `টিকেট (মোট N)` — NOT a stale count
//   4. English "how many tickets" → answer says `Tickets (total N)`
//   5. create one ticket → board total N+1 and the assistant now says N+1
//   6. another customer (nocust) sees only their own total, never the ticket
//      id, and reading it is refused (403/404 — isolation holds)
//
// Usage (cwd = shikkha-connected-os, after `npx next build`):
//   node scripts/ai-assistant-ticket-count-e2e.mjs
// Env: APP_PORT (3016), MOCK_PORT (8792), PLAYWRIGHT, DEMO_PASSWORD.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { pathToFileURL } from "node:url";

const APP_PORT = Number(process.env.APP_PORT || 3016);
const MOCK_PORT = Number(process.env.MOCK_PORT || 8792);
const APP_URL = `http://127.0.0.1:${APP_PORT}`;
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
const LOG = `/tmp/ai-assistant-ticket-count-e2e-${process.pid}.log`;
const PW_PATH = process.env.PLAYWRIGHT || "/root/arogga-UI/node_modules/playwright/index.mjs";
const { chromium } = await import(pathToFileURL(PW_PATH).href);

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

async function portalBoardTotal(sid) {
  const res = await fetch(`${APP_URL}/api/help-desk/tickets?page=1&page_size=500`, {
    headers: { cookie: `shikkha_os_sid=${sid}`, accept: "application/json" },
  });
  const json = await res.json().catch(() => null);
  const payload = json?.data && typeof json.data === "object" ? json.data : json;
  return {
    counts: payload?.counts || null,
    total: payload?.total ?? null,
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

  // ---- 1. Board truth: the customer's own tickets, account-wide count ----
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, "client@example.com");
  const sid1 = await sidOf(ctx);
  assert(Boolean(sid1), "client signed in (sid cookie present)");

  const board = await mockApi("shikkha_os.api.v1.help_desk.list_tickets?page=1&page_size=500", sid1);
  const counts = board.payload?.counts || {};
  const boardTotal = Number(counts.all ?? 0);
  assert(boardTotal >= 3, `board list_tickets counts.all = ${boardTotal} (seeded tickets found)`);
  assert((board.payload?.tickets || []).length === boardTotal, `board row count equals counts.all (${boardTotal})`);
  assert(
    counts.open + counts.in_progress + counts.waiting_for_user + counts.resolved + counts.closed === boardTotal,
    `counts add up (open ${counts.open}, in_progress ${counts.in_progress}, waiting ${counts.waiting_for_user}, resolved ${counts.resolved}, closed ${counts.closed})`
  );

  // ---- 2. The portal board API shows the same total ----
  const portal = await portalBoardTotal(sid1);
  assert(portal.total === boardTotal || portal.counts?.all === boardTotal, `portal board total matches list_tickets (${boardTotal})`);

  // ---- 3. Assistant answers the Bangla count question with the board total ----
  const bnAnswer = await askAssistant(sid1, "আমার মোট কতটি টিকেট আছে?");
  assert(bnAnswer.includes(`টিকেট (মোট ${boardTotal})`), `Bangla answer quotes the board total (টিকেট (মোট ${boardTotal}))`);

  // ---- 4. English count question uses the same total ----
  const enAnswer = await askAssistant(sid1, "how many tickets do I have?");
  assert(enAnswer.includes(`Tickets (total ${boardTotal})`), `English answer quotes the board total (Tickets (total ${boardTotal}))`);

  // ---- 5. Create ONE ticket → board total +1 and the assistant follows ----
  const created = await fetch(`${MOCK_URL}/api/method/shikkha_os.api.v1.help_desk.create_ticket`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `sid=${sid1}` },
    body: JSON.stringify({
      subject: `Count check ${Date.now()}`,
      ticketType: "Technical",
      priority: "High",
      description: "Ticket created by the ticket-count E2E to prove the assistant count follows the board.",
      department: "Support Team",
      contact: { name: "Nusrat Jahan", email: "client@example.com", mobile: "01700000000", preferredContact: "email" },
      relatedRoute: "/clientDashboard/help-desk",
      attachments: [],
    }),
  });
  const createdJson = await created.json().catch(() => null);
  const createdMsg = createdJson?.message;
  const createdId = (createdMsg?.data?.ticket || createdMsg?.ticket || {}).id;
  if (!createdId) console.error(`DEBUG create status=${created.status} body=${JSON.stringify(createdJson).slice(0, 500)}`);
  assert(Boolean(createdId), `ticket created via create_ticket (${createdId})`);

  const boardAfter = await mockApi("shikkha_os.api.v1.help_desk.list_tickets?page=1&page_size=500", sid1);
  const afterTotal = Number((boardAfter.payload?.counts || {}).all ?? 0);
  assert(afterTotal === boardTotal + 1, `board counts.all grew ${boardTotal} → ${afterTotal}`);
  assert(
    (boardAfter.payload?.tickets || []).some((t) => t.id === createdId),
    `the new ticket ${createdId} is in the customer's board list`
  );

  const bnAfter = await askAssistant(sid1, "আমার মোট কতটি টিকেট আছে?");
  assert(bnAfter.includes(`টিকেট (মোট ${afterTotal})`), `assistant now says টিকেট (মোট ${afterTotal})`);

  // ---- 6. Isolation: another customer never sees this ticket ----
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  await login(page2, "nocust@example.com");
  const sid2 = await sidOf(ctx2);

  const board2 = await mockApi("shikkha_os.api.v1.help_desk.list_tickets?page=1&page_size=500", sid2);
  const otherIds = (board2.payload?.tickets || []).map((t) => t.id);
  const otherTotal = Number((board2.payload?.counts || {}).all ?? 0);
  assert(!otherIds.includes(createdId), `nocust's list does NOT contain client's ticket ${createdId}`);
  assert(!otherIds.includes("HD-2026-00042"), "nocust's list does NOT contain the seeded client ticket");

  const stolen = await mockApi(`shikkha_os.api.v1.help_desk.get_ticket?name=${encodeURIComponent(createdId)}`, sid2);
  assert(!stolen.ok || !stolen.payload?.ticket, `nocust is refused get_ticket on ${createdId} (status ${stolen.status})`);

  const otherAnswer = await askAssistant(sid2, "how many tickets do I have?");
  assert(otherAnswer.includes(`Tickets (total ${otherTotal})`), `nocust's assistant answer is their own total (${otherTotal})`);
  assert(!otherAnswer.includes(`Tickets (total ${afterTotal})`), "nocust's assistant answer is not the client's total");

  console.log("\nALL TICKET-COUNT CHECKS PASSED");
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
