// Headless browser smoke test: runs the real app in Microsoft Edge or Google Chrome and walks
// through capture, save, CSV export, settings, certificates, History and offline use.
//   node tools/smoke.mjs            (set SMOKE_BROWSER to a browser path to choose one)
// Node 22+ only (global WebSocket), no packages. Not part of checks/all.mjs: it needs a browser.
// Uses only fictional data in a throwaway browser profile; the owner's data is never touched.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect as inspectServiceWorker } from "./stamp-sw.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const errors = [];
let server = null;
let browser = null;
let ws = null;
let profile = null;
let downloads = null;

function findBrowser() {
  const local = process.env.LOCALAPPDATA || "";
  const candidates = [
    process.env.SMOKE_BROWSER,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    local && join(local, "Google", "Chrome", "Application", "chrome.exe"),
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/microsoft-edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// ---------- Chrome DevTools Protocol, just enough of it ----------
let nextId = 1;
const pending = new Map();
const listeners = new Set();
let sessionId = null;

function send(method, params = {}, session = sessionId) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
  });
}

function onMessage(event) {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject, method } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
    else resolve(msg.result);
    return;
  }
  if (msg.method) for (const fn of [...listeners]) fn(msg);
}

async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluation failed");
  }
  return r.result.value;
}

async function waitFor(expression, what, ms = 10000) {
  const end = Date.now() + ms;
  let last = "";
  while (Date.now() < end) {
    try {
      if (await evaluate(expression)) return;
    } catch (e) {
      last = e.message;
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}${last ? ` (${last.split("\n")[0]})` : ""}`);
}

async function go(url) {
  await send("Page.navigate", { url });
}

const js = (value) => JSON.stringify(value);

// Click the first visible button (or link) whose text is exactly `text`, inside `scope`.
async function click(scope, text) {
  const ok = await evaluate(`(() => {
    const el = [...document.querySelectorAll(${js(scope)} + " button, " + ${js(scope)} + " a")]
      .find((b) => b.textContent.trim() === ${js(text)} && b.offsetParent !== null && !b.disabled);
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!ok) throw new Error(`no visible "${text}" button in ${scope}`);
}

// Fill the control that a <label> with exactly `label` points at. index -1 = the last such label.
async function fill(scope, label, value, index = 0) {
  const ok = await evaluate(`(() => {
    const labels = [...document.querySelectorAll(${js(scope)} + " label")].filter((l) => l.textContent.trim() === ${js(label)});
    const l = labels.at(${index});
    const c = l && (l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector("input, select, textarea"));
    if (!c) return false;
    c.value = ${js(value)};
    c.dispatchEvent(new Event("input", { bubbles: true }));
    c.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`no field labelled "${label}" in ${scope}`);
}

async function setValue(selector, value) {
  const ok = await evaluate(`(() => {
    const c = document.querySelector(${js(selector)});
    if (!c) return false;
    c.value = ${js(value)};
    c.dispatchEvent(new Event("input", { bubbles: true }));
    c.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`no ${selector}`);
}

async function pdfPages() {
  const pdf = await send("Page.printToPDF", { preferCSSPageSize: true, printBackground: true });
  return (Buffer.from(pdf.data, "base64").toString("latin1").match(/\/Type\s*\/Page(?!s)/g) || []).length;
}

async function step(name, fn) {
  try {
    await fn();
    results.push(`ok    ${name}`);
    console.log(`ok    ${name}`);
  } catch (e) {
    console.log(`FAIL  ${name}: ${e.message}`);
    throw Object.assign(new Error(`${name}: ${e.message}`), { reported: true });
  }
}

// ---------- the walk-through ----------
async function run() {
  await step("site/sw.js lists every app file and its fingerprint is current", async () => {
    const r = inspectServiceWorker();
    if (r.problems.length) throw new Error(r.problems.join(" "));
    if (r.current !== r.fingerprint) throw new Error(`SHELL_VERSION is "${r.current}", should be "${r.fingerprint}". Run: node tools/stamp-sw.mjs`);
  });

  const browserPath = findBrowser();
  if (!browserPath) throw new Error("No Edge or Chrome found. Set SMOKE_BROWSER to the browser's path.");
  const port = await freePort();
  const base = `http://127.0.0.1:${port}/`;

  await step("local server starts", async () => {
    server = spawn(process.execPath, [join(repo, "tools", "serve.mjs"), String(port)], { stdio: ["ignore", "pipe", "pipe"] });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no answer from tools/serve.mjs")), 10000);
      server.stdout.on("data", (d) => { if (String(d).includes("Serving")) { clearTimeout(timer); resolve(); } });
      server.on("exit", (code) => { clearTimeout(timer); reject(new Error(`tools/serve.mjs stopped (${code})`)); });
    });
  });

  await step(`browser starts headless (${browserPath})`, async () => {
    profile = mkdtempSync(join(tmpdir(), "smoke-profile-"));
    downloads = mkdtempSync(join(tmpdir(), "smoke-downloads-"));
    browser = spawn(browserPath, [
      "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
      "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "about:blank",
    ], { stdio: "ignore" });
    let url = null;
    for (let i = 0; i < 100 && !url; i++) {
      try {
        const [p, path] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").trim().split("\n");
        if (p && path) url = `ws://127.0.0.1:${p}${path}`;
      } catch { await sleep(150); }
    }
    if (!url) throw new Error("the browser did not open its debugging port");
    ws = new WebSocket(url);
    ws.onmessage = onMessage;
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("could not connect to the browser")); });
    await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, eventsEnabled: true }, null);
    const { targetId } = await send("Target.createTarget", { url: "about:blank" }, null);
    sessionId = (await send("Target.attachToTarget", { targetId, flatten: true }, null)).sessionId;
    listeners.add((m) => {
      if (m.sessionId && m.sessionId !== sessionId) return;
      if (m.method === "Runtime.exceptionThrown") {
        const d = m.params.exceptionDetails;
        errors.push(`uncaught: ${d.exception?.description || d.text}`);
      } else if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "assert")) {
        errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
      } else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") {
        errors.push(`browser: ${m.params.entry.text} ${m.params.entry.url || ""}`.trim());
      } else if (m.method === "Page.javascriptDialogOpening") {
        errors.push(`unexpected dialog: "${m.params.message}"`);
        send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
      }
    });
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Page.enable");
  });

  await step("app loads, manifest and icons are reachable", async () => {
    await go(base + "#capture");
    await waitFor(`!!document.querySelector("#capture-text")`, "the Capture box");
    const m = await evaluate(`(async () => {
      const link = document.querySelector('link[rel="manifest"]');
      if (!link) return "no manifest link";
      const j = await (await fetch(link.href)).json();
      if (j.display !== "standalone" || j.start_url !== "./" || j.scope !== "./") return "manifest display/start_url/scope";
      const sizes = j.icons.map((i) => i.sizes + "/" + (i.purpose || "any"));
      for (const need of ["192x192/any", "512x512/any", "512x512/maskable"]) if (!sizes.includes(need)) return "missing icon " + need;
      for (const i of j.icons) { const r = await fetch(new URL(i.src, link.href)); if (!r.ok) return "icon " + i.src + " " + r.status; }
      return "";
    })()`);
    if (m) throw new Error(m);
  });

  await step("service worker takes control", async () => {
    await waitFor(`navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller !== null)`, "service worker control", 15000);
  });

  await step("certificate page refuses while the certificate settings are empty", async () => {
    await go(base + "certificate.html?sn=1");
    await waitFor(`document.querySelector("#cert-status").textContent.includes("Add the certificate title in Settings")`, "the refusal text");
    const bad = await evaluate(`document.querySelectorAll(".cert-page").length !== 0 || !document.querySelector("#print-btn").hidden`);
    if (bad) throw new Error("pages or the Print button are shown although Settings are empty");
  });

  await step("settings: one course and the certificate wording are saved", async () => {
    await go(base + "#settings");
    await waitFor(`!!document.querySelector("#settings-form")`, "the Settings form");
    await click("#panel-settings", "Add course");
    await fill("#panel-settings", "Name", "Test Course A", -1);
    await fill("#panel-settings", "Title", "Certificate of Completion");
    await fill("#panel-settings", "Main text", "This is to certify that {name} has completed {course} on {completedOn}.");
    await fill("#panel-settings", "Certificate number format", "T-{year}-{sn:3}");
    await click("#panel-settings", "Save settings");
    await waitFor(`document.querySelector("#panel-settings").textContent.includes("Saved.")`, "Saved.");
  });

  for (const [n, name] of [[1, "Test Trainee One"], [2, "Test Trainee Two"]]) {
    await step(`capture: a pasted message becomes registration SN ${n}`, async () => {
      await go(base + "#capture");
      await waitFor(`!!document.querySelector("#capture-text") && !document.querySelector("#panel-capture").hidden`, "the Capture tab");
      await setValue("#capture-text", `Name: ${name}\nPhone: 980000000${n}\nAddress: Test Town\nCourse: Test Course A\n3 months`);
      await click("#panel-capture", "Read details");
      await waitFor(`!!document.querySelector("#new-fullName")`, "the review form");
      await setValue("#new-fullName", name);
      await setValue("#new-trainingType", "Test Course A");
      await click("#panel-capture", "Save registration");
      await waitFor(`location.hash === "#registrations" && [...document.querySelectorAll("#panel-registrations tr[data-sn]")].some((r) => r.dataset.sn === "${n}" && r.textContent.includes(${js(name)}))`, `row SN ${n}`);
    });
  }

  await step("Export CSV downloads a UTF-8 file with both rows", async () => {
    let done = false;
    const watch = (m) => { if (m.method === "Browser.downloadProgress" && m.params.state === "completed") done = true; };
    listeners.add(watch);
    await click("#panel-registrations", "Export CSV");
    for (let i = 0; i < 100 && !done; i++) await sleep(100);
    listeners.delete(watch);
    const file = readdirSync(downloads).find((f) => /^registrations-\d{4}-\d{2}-\d{2}\.csv$/.test(f));
    if (!file) throw new Error(`no registrations-YYYY-MM-DD.csv in the downloads (${readdirSync(downloads).join(", ")})`);
    const text = readFileSync(join(downloads, file), "utf8");
    if (text.charCodeAt(0) !== 0xfeff) throw new Error("the CSV does not start with the UTF-8 BOM");
    if (!text.includes("Test Trainee One") || !text.includes("Test Trainee Two")) throw new Error("the CSV is missing a row");
  });

  for (const n of [1, 2]) {
    await step(`status of SN ${n} changes to completed`, async () => {
      await go(base + "#registrations");
      await waitFor(`!!document.querySelector('#panel-registrations tr[data-sn="${n}"]')`, `row SN ${n}`);
      await evaluate(`document.querySelector('#panel-registrations tr[data-sn="${n}"] button[aria-label^="Edit SN ${n},"]').click()`);
      await waitFor(`!!document.querySelector("#edit-${n}-status")`, "the editor");
      await setValue(`#edit-${n}-status`, "completed");
      await click(`#editor-${n}`, "Save changes");
      await waitFor(`!document.querySelector("#editor-${n}") && document.querySelector('#panel-registrations tr[data-sn="${n}"]').textContent.includes("Completed")`, "the Completed badge");
    });
  }

  await step("Prepare certificate from the editor shows one A4 page", async () => {
    await evaluate(`document.querySelector('#panel-registrations tr[data-sn="1"] button[aria-label^="Edit SN 1,"]').click()`);
    await waitFor(`!!document.querySelector("#editor-1")`, "the editor");
    await click("#editor-1", "Prepare certificate");
    await waitFor(`location.pathname.endsWith("certificate.html") && document.querySelectorAll(".cert-page").length === 1`, "one certificate page");
    const text = await evaluate(`document.querySelector(".cert-page").textContent`);
    if (!text.includes("Test Trainee One") || !text.includes("Test Course A")) throw new Error("name or course missing on the page");
    const number = await evaluate(`document.querySelector(".cert-number").textContent`);
    if (!/^T-\d{4}-001$/.test(number)) throw new Error(`certificate number is "${number}"`);
    if (await evaluate(`document.querySelector("#print-btn").hidden`)) throw new Error("the Print button is hidden");
    const pages = await pdfPages();
    if (pages !== 1) throw new Error(`the PDF has ${pages} pages, expected 1`);
    await evaluate(`window.dispatchEvent(new Event("beforeprint"))`);
    await sleep(500);
  });

  await step("Prepare certificates for two trainees gives two A4 pages", async () => {
    await go(base + "#registrations");
    await waitFor(`!!document.querySelector('#panel-registrations tr[data-sn="2"]')`, "the list");
    await click("#panel-registrations", "Prepare certificates");
    await waitFor(`document.querySelector("#certificate-dialog") && document.querySelector("#certificate-dialog").open`, "the dialog");
    await evaluate(`(() => { const a = document.querySelector("#cert-select-all"); a.checked = true; a.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await click("#certificate-dialog", "Open certificates");
    await waitFor(`location.pathname.endsWith("certificate.html") && document.querySelectorAll(".cert-page").length === 2`, "two certificate pages");
    const pages = await pdfPages();
    if (pages !== 2) throw new Error(`the PDF has ${pages} pages, expected 2`);
  });

  await step("History lists the actions", async () => {
    await go(base + "#history");
    const want = ["Settings saved", "Registration created", "CSV exported", "Status changed", "Certificate prepared"];
    await waitFor(`(() => { const t = (document.querySelector(".history-list") || {}).textContent || ""; return ${js(want)}.every((w) => t.includes(w)); })()`, `History entries ${want.join(", ")}`);
  });

  await step("app opens again with the server switched off (offline)", async () => {
    server.kill();
    await sleep(300);
    await send("Page.reload", { ignoreCache: false });
    await waitFor(`(() => { const t = (document.querySelector(".history-list") || {}).textContent || ""; return t.includes("Registration created"); })()`, "the History tab offline");
  });

  await step("no console errors", async () => {
    if (errors.length) throw new Error(`\n        ${errors.join("\n        ")}`);
  });
}

async function cleanUp() {
  try { if (ws && ws.readyState === 1) await Promise.race([send("Browser.close", {}, null), sleep(2000)]); } catch { /* already closed */ }
  try { if (ws) ws.close(); } catch { /* closed */ }
  try { if (browser && browser.exitCode === null) browser.kill(); } catch { /* gone */ }
  try { if (server && server.exitCode === null) server.kill(); } catch { /* gone */ }
  await sleep(500);
  for (const dir of [profile, downloads]) {
    if (dir) try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* left in temp */ }
  }
}

const watchdog = setTimeout(async () => {
  console.log("FAIL  the smoke test took longer than 3 minutes");
  await cleanUp();
  console.log("SMOKE: FAILED");
  process.exit(1);
}, 180000);

let ok = true;
try {
  await run();
} catch (e) {
  ok = false;
  if (!e.reported) console.log(`FAIL  ${e.message}`);
  if (errors.length) console.log(`      console errors so far:\n        ${errors.join("\n        ")}`);
}
clearTimeout(watchdog);
await cleanUp();
console.log(ok ? `SMOKE: passed (${results.length} steps)` : "SMOKE: FAILED");
process.exit(ok ? 0 : 1);
