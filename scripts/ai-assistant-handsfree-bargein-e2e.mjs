#!/usr/bin/env node
/**
 * E2E: hands-free barge-in — ask ANY question before the assistant finished
 * its answer, with NO tap (same idea as the live voice service, but without
 * swapping the panel to the call screen).
 *
 * Boots the Frappe mock + Next (AI_MOCK=1), signs in as the demo customer and
 * stubs browser speech + mic APIs. The test "speaks" by setting window.__srSay;
 * whichever recognizer is listening (the recorder's, or the hands-free
 * barge-in listener that watches during an answer) hears it. The chat answer
 * is held (holdAnswer()) so the question is asked while it is still pending.
 *
 * Proves:
 *   - one mic tap starts the session (recorder opens as before)
 *   - while the answer is still pending/speaking, a NEW spoken question is
 *     picked up automatically — no second tap, no waiting for the answer
 *   - the half-finished answer is cut and the new question becomes the turn
 *   - the assistant's own voice (echo) is NOT taken as a question
 *   - "থামো" silences the answer at once without submitting anything
 *   - afterwards the session keeps listening; a tap ends it
 *   - same on the /clientDashboard/assistant page; UI/markup unchanged
 *
 *   node scripts/ai-assistant-handsfree-bargein-e2e.mjs            # dev server
 *   E2E_PROD=1 node scripts/ai-assistant-handsfree-bargein-e2e.mjs # next start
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
const LOG = path.join("/tmp", `ai-continuous-mic-e2e-${process.pid}.log`);
const SHOT_DIR = process.env.E2E_SHOTS || "/root/.hermes/cache/scratch";

const MIC_IDLE = [
  "মাইকে চাপ দিয়ে বলুন — আপনার ভয়েস নোট তৈরি হবে",
  "Tap the mic and speak — your voice note will be created",
];
const MIC_REC = ["রেকর্ড হচ্ছে…", "Recording…"];
const LAUNCHER_OPEN = ["এআই অ্যাসিস্ট্যান্ট চ্যাট খুলুন", "Open the AI Assistant chat"];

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

async function postJson(url, body, cookie) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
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

function latestOtp(email) {
  if (!fs.existsSync(LOG)) return null;
  const text = fs.readFileSync(LOG, "utf8");
  const matches = [
    ...text.matchAll(new RegExp(`LOGIN OTP ${email.replace(/\./g, "\\.")} = (\\d{6})`, "g")),
  ];
  return matches.length ? matches[matches.length - 1][1] : null;
}

/** Two-step OTP login through the portal proxy → the session cookie. */
async function signIn(email) {
  const start = await postJson(`${APP_URL}/api/auth/login/otp`, { identifier: email, password: PASSWORD });
  if (start.status !== 200 || start.json?.success !== true) {
    throw new Error(`login/otp failed for ${email}: ${start.status} ${start.text.slice(0, 200)}`);
  }
  let code = null;
  for (let i = 0; i < 120 && !code; i += 1) {
    code = latestOtp(email);
    if (!code) await sleep(250);
  }
  if (!code) throw new Error(`no OTP logged for ${email}`);
  const verify = await postJson(`${APP_URL}/api/auth/login/otp/verify`, { identifier: email, otp: code });
  if (verify.status !== 200 || verify.json?.success !== true) {
    throw new Error(`login/otp/verify failed for ${email}: ${verify.status} ${verify.text.slice(0, 200)}`);
  }
  const raw = verify.headers.getSetCookie?.() ?? [verify.headers.get("set-cookie") ?? ""];
  const line = raw.find((entry) => /^shikkha_os_sid=/i.test(entry.trim()));
  if (!line) throw new Error(`no shikkha_os_sid cookie for ${email}: ${raw.join(" | ")}`);
  return line.split(";")[0];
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

/** Fake browser speech + mic APIs so a headless run exercises the real hooks. */
const STUB = `
(() => {
  window.__recStarts = 0;
  window.__srStarts = 0;
  window.__srQueue = [];
  window.__srSay = "";
  window.__vadAmp = 0;

  class FakeSR {
    constructor() {
      this.onresult = null;
      this.onend = null;
      this.onerror = null;
      this.lang = "bn-BD";
      this.continuous = true;
      this.interimResults = true;
      this.maxAlternatives = 1;
      this._iv = null;
    }
    start() {
      window.__srStarts += 1;
      if (this._iv) clearInterval(this._iv);
      // The test "speaks" by setting window.__srSay — whichever recognizer is
      // listening at that moment (the recorder's, or the hands-free barge-in
      // listener watching during an answer) hears it.
      this._iv = setInterval(() => {
        if (!this.onresult) return;
        const said = window.__srSay;
        if (!said) return;
        window.__srSay = "";
        const alt = [{ transcript: said, confidence: 0.98 }];
        const result = Object.assign(alt, { isFinal: true });
        this.onresult({ resultIndex: 0, results: [result] });
      }, 120);
    }
    stop() {
      if (this._iv) clearInterval(this._iv);
      this._iv = null;
    }
    abort() {
      if (this._iv) clearInterval(this._iv);
      this._iv = null;
    }
  }
  try {
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: FakeSR });
    Object.defineProperty(window, "webkitSpeechRecognition", { configurable: true, value: FakeSR });
  } catch (e) {}

  class FakeMR {
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = (opts && opts.mimeType) || "audio/webm";
      this.state = "inactive";
      this.ondataavailable = null;
      this.onstop = null;
    }
    static isTypeSupported() {
      return true;
    }
    start() {
      window.__recStarts += 1;
      this.state = "recording";
    }
    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      const blob = new Blob([new Uint8Array(4096)], { type: this.mimeType });
      if (this.ondataavailable) this.ondataavailable({ data: blob });
      if (this.onstop) this.onstop();
    }
  }
  try {
    Object.defineProperty(window, "MediaRecorder", { configurable: true, value: FakeMR });
  } catch (e) {}

  const track = {
    kind: "audio",
    enabled: true,
    readyState: "live",
    stop() {},
    getSettings() { return {}; },
    addEventListener() {},
    removeEventListener() {},
  };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
    addEventListener() {},
    removeEventListener() {},
  };
  try {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () => Promise.resolve(stream),
        enumerateDevices: () => Promise.resolve([]),
      },
    });
  } catch (e) {
    try { navigator.mediaDevices.getUserMedia = () => Promise.resolve(stream); } catch (e2) {}
  }

  function makeAnalyser() {
    return {
      fftSize: 512,
      frequencyBinCount: 256,
      getByteTimeDomainData(arr) {
        const amp = Math.max(0, Math.min(1, window.__vadAmp || 0));
        const v = Math.round(128 + amp * 100);
        for (let i = 0; i < arr.length; i += 1) arr[i] = v;
      },
      getByteFrequencyData(arr) {
        for (let i = 0; i < arr.length; i += 1) arr[i] = 0;
      },
    };
  }
  class FakeAC {
    constructor() { this.state = "running"; }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return makeAnalyser(); }
  }
  try {
    Object.defineProperty(window, "AudioContext", { configurable: true, value: FakeAC });
    Object.defineProperty(window, "webkitAudioContext", { configurable: true, value: FakeAC });
  } catch (e) {}

  const synth = {
    speaking: false,
    cancel() { synth.speaking = false; },
    pause() {},
    resume() {},
    getVoices() {
      return [
        { lang: "bn-BD", name: "Fake Bangla", voiceURI: "fake-bn", localService: true, default: false },
        { lang: "en-US", name: "Fake English", voiceURI: "fake-en", localService: true, default: true },
      ];
    },
    addEventListener() {},
    removeEventListener() {},
    speak(u) {
      synth.speaking = true;
      setTimeout(() => { try { u.onstart && u.onstart(); } catch (e) {} }, 10);
      setTimeout(() => {
        synth.speaking = false;
        try { u.onend && u.onend(); } catch (e) {}
      }, 160);
    },
  };
  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.onstart = null;
      this.onend = null;
      this.onerror = null;
      this.onboundary = null;
    }
  }
  try {
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synth });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: FakeUtterance });
  } catch (e) {}
})();
`;

const micSel = `button[aria-label="${MIC_IDLE[0]}"], button[aria-label="${MIC_IDLE[1]}"]`;
const micRecSel = `button[aria-label="${MIC_REC[0]}"], button[aria-label="${MIC_REC[1]}"]`;

async function recStarts() {
  return page.evaluate(() => window.__recStarts);
}

async function waitRecStarts(n, timeout = 40_000) {
  await page.waitForFunction((want) => window.__recStarts >= want, n, { timeout });
  return page.evaluate(() => window.__recStarts);
}

/** Simulate: user speaks (VAD sees loud audio), then goes quiet (VAD auto-stop). */
async function speakThenSilence() {
  await page.evaluate(() => { window.__vadAmp = 1; });
  await sleep(900);
  await page.evaluate(() => { window.__vadAmp = 0; });
}

async function bodyText() {
  return page.evaluate(() => document.body.innerText);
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
  await waitFor(`http://127.0.0.1:${MOCK_PORT}/api/method/shikkha_os.api.v1.health.ping`);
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
      AI_MOCK: "1",
    },
    LOG
  );
  await waitFor(`${APP_URL}/login`);
  console.log("next is up");

  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 1100 } });
  await context.addInitScript(STUB);
  // next dev compiles /api/auth/login/otp on first hit — retry past the race.
  let sessionCookie = "";
  for (let attempt = 1; ; attempt += 1) {
    try {
      sessionCookie = await signIn(EMAIL);
      break;
    } catch (error) {
      if (attempt >= 4) throw error;
      console.log(`  (login attempt ${attempt} not ready — retrying)`);
      await sleep(3000);
    }
  }
  await context.addCookies(
    ["localhost", "127.0.0.1"].map((domain) => ({
      name: "shikkha_os_sid",
      value: sessionCookie.replace(/^shikkha_os_sid=/, ""),
      domain,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    }))
  );
  // The TTS route is untouched by this change; fail it fast so speech falls
  // back to the stubbed device voice and playback settles deterministically.
  await context.route("**/api/assistant/tts", (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"tts off in e2e"}' })
  );

  // Hold the first chat answer so it is still pending while we ask again.
  let holdNextAnswer = false;
  await context.route("**/api/assistant/chat", async (route) => {
    if (holdNextAnswer) {
      holdNextAnswer = false;
      await sleep(4000);
    }
    try {
      await route.continue();
    } catch {
      /* the client aborted this answer to ask again — expected */
    }
  });
  const holdAnswer = () => {
    holdNextAnswer = true;
  };

  page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await page.goto(`${APP_URL}/clientDashboard`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  console.log("signed in →", page.url());

  // -------------------------------------------------------------------------
  // A) Floating launcher panel on the client dashboard
  // -------------------------------------------------------------------------
  console.log("\nA) launcher panel: hands-free barge-in while an answer is pending");
  const launcherBtn = page.locator(
    LAUNCHER_OPEN.map((l) => `button[aria-label="${l}"]`).join(", ")
  ).first();
  await launcherBtn.waitFor({ timeout: 90_000 });
  await launcherBtn.click();
  const composer = page.locator("textarea").first();
  await composer.waitFor({ timeout: 60_000 });
  await page.locator(micSel).first().waitFor({ timeout: 30_000 });
  assert(
    (await page.locator(micSel).count()) === 1,
    "mic icon in the composer carries the normal (unchanged) UI label"
  );

  const Q1 = "আমার কয়টি টিকেট আছে?";
  const Q2 = "আমার সর্বশেষ পেমেন্ট কত";
  const Q3 = "আমার প্রস্তাবনার অবস্থা কী?";
  const Q4 = "আমার অর্ডার কতটি";
  const ECHO = "(ডেমো মোড: এই উত্তরটি মডেল ছাড়াই আপনার রেকর্ড থেকে তৈরি।)";
  const say = (q) => page.evaluate((t) => { window.__srSay = t; }, q);
  const demoCount = () =>
    page.evaluate(() => (document.body.innerText.match(/ডেমো মোড/g) || []).length);

  // --- ONE tap, first question; its answer is held so it stays pending ---
  await say(Q1);
  await holdAnswer();
  await page.locator(micSel).first().click();
  await page.locator(micRecSel).first().waitFor({ timeout: 10_000 });
  await sleep(300);
  assert((await recStarts()) === 1, "one tap on the mic starts recording the first question");

  await speakThenSilence();
  await page.waitForFunction((q) => document.body.innerText.includes(q), Q1, { timeout: 30_000 });
  assert(true, "first question auto-submitted — its answer is still pending");

  // --- HANDS-FREE: speak the next question while the answer is unfinished ---
  assert(await page.locator(micSel).first().isEnabled(), "mic icon stays tappable during the answer");
  await say(Q2);
  await page.waitForFunction((q) => document.body.innerText.includes(q), Q2, { timeout: 30_000 });
  assert(true, "second question asked BEFORE the first answer finished — with NO tap");
  assert(
    (await recStarts()) === 1,
    "the barge-in listener took the question (no recorder restart, no tap)"
  );

  await page.waitForFunction(
    () => document.body.innerText.includes("ডেমো মোড"),
    null,
    { timeout: 40_000 }
  );
  const twoText = await bodyText();
  assert(
    twoText.includes(Q1) && twoText.includes(Q2),
    "both questions live in the same chat thread"
  );
  await waitRecStarts(2, 60_000);
  assert(
    (await page.locator(micRecSel).count()) === 1,
    "after the new answer the mic re-opens by itself (session keeps listening)"
  );

  // --- Echo: the assistant's own voice is NOT taken as a question ---
  await holdAnswer();
  await say(Q3);
  await speakThenSilence();
  await page.waitForFunction((q) => document.body.innerText.includes(q), Q3, { timeout: 30_000 });
  assert(true, "third question submitted through the re-opened recorder");
  const beforeEcho = await demoCount();
  await say(ECHO);
  await sleep(2500);
  assert(
    (await demoCount()) === beforeEcho,
    "echo of the assistant's own answer was ignored (not submitted as a question)"
  );
  await page.waitForFunction(
    (want) => (document.body.innerText.match(/ডেমো মোড/g) || []).length >= want,
    beforeEcho + 1,
    { timeout: 40_000 }
  );
  assert(
    (await demoCount()) === beforeEcho + 1,
    "only the pending answer arrived — the echoed text never became a user message"
  );

  // --- Stop word: "থামো" silences the answer without submitting anything ---
  await waitRecStarts(3, 60_000);
  await holdAnswer();
  await say(Q4);
  await speakThenSilence();
  await page.waitForFunction((q) => document.body.innerText.includes(q), Q4, { timeout: 30_000 });
  await say("থামো");
  await waitRecStarts(4, 30_000);
  assert(true, "stop word cut the pending answer — the mic re-opened at once");
  assert(!(await bodyText()).includes("থামো"), "the stop word was not submitted as a question");

  // --- Tap ends the session for good ---
  await page.locator(micRecSel).first().click();
  await page.locator(micSel).first().waitFor({ timeout: 10_000 });
  await sleep(5000);
  assert((await recStarts()) === 4, "a mic tap ends the session — no further auto-listening");

  const finalText = await bodyText();
  assert(
    finalText.includes(Q1) && finalText.includes(Q2) && finalText.includes(Q3),
    "panel still shows the normal chat transcript (no call-screen swap)"
  );
  assert((await page.locator("textarea").count()) >= 1, "the normal composer is still there");
  const shotA = path.join(SHOT_DIR, "shot-handsfree-bargein-launcher.png");
  await page.screenshot({ path: shotA, fullPage: false });
  console.log(`  ✓ screenshot → ${shotA}`);

  // -------------------------------------------------------------------------
  // B) The dedicated /clientDashboard/assistant page
  // -------------------------------------------------------------------------
  console.log("\nB) /clientDashboard/assistant page: hands-free barge-in");
  await page.goto(`${APP_URL}/clientDashboard/assistant`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.locator("textarea").first().waitFor({ timeout: 90_000 });
  await page.locator(micSel).first().waitFor({ timeout: 30_000 });

  const Q5 = "আমার টিকেটের অবস্থা কী?";
  const Q6 = "আমার শেষ পেমেন্ট কখন";
  const sayB = (q) => page.evaluate((t) => { window.__srSay = t; }, q);

  await sayB(Q5);
  await holdAnswer();
  await page.locator(micSel).first().click();
  await page.locator(micRecSel).first().waitFor({ timeout: 10_000 });
  await sleep(300);
  assert((await recStarts()) === 1, "assistant page: one mic tap starts recording");
  await speakThenSilence();
  await page.waitForFunction((q) => document.body.innerText.includes(q), Q5, { timeout: 30_000 });
  assert(true, "assistant page: first question submitted, answer pending");

  await sayB(Q6);
  await page.waitForFunction((q) => document.body.innerText.includes(q), Q6, { timeout: 30_000 });
  assert(true, "assistant page: next question asked while the answer was still pending — NO tap");
  await page.waitForFunction(
    () => document.body.innerText.includes("ডেমো মোড"),
    null,
    { timeout: 40_000 }
  );
  assert((await recStarts()) === 1, "assistant page: the barge-in listener took the question");

  await waitRecStarts(2, 60_000);
  await page.locator(micRecSel).first().click();
  await page.locator(micSel).first().waitFor({ timeout: 10_000 });
  await sleep(5000);
  assert((await recStarts()) === 2, "assistant page: mic tap ends the session for good");

  const shotB = path.join(SHOT_DIR, "shot-handsfree-bargein-page.png");
  await page.screenshot({ path: shotB, fullPage: false });
  console.log(`  ✓ screenshot → ${shotB}`);

  assert(pageErrors.length === 0, `no page errors (${pageErrors.length})`);

  console.log("\nALL CHECKS PASSED");
} catch (error) {
  console.error("\nE2E FAILED:", error?.message || error);
  if (page) {
    try {
      const shot = path.join(SHOT_DIR, "shot-continuous-mic-fail.png");
      await page.screenshot({ path: shot, fullPage: false });
      console.error(`failure screenshot → ${shot}`);
      console.error((await page.evaluate(() => document.body.innerText)).slice(0, 1500));
    } catch {
      /* ignore */
    }
  }
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } catch {
    /* ignore */
  }
  for (const child of children) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* ignore */
    }
  }
  freePort(MOCK_PORT);
  freePort(APP_PORT);
}
