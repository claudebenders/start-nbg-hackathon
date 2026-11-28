// Keeps the email script's payment list in step with this phone and brings its send log into History.
// Browser only. Nothing runs at import time; app.js calls initSync() once after the screens exist.
import { state, on } from "./state.js";
import { nowIso } from "./dom.js";
import { getMeta, setMeta, getAllHistory } from "../lib/store.js";
import { log, importAuto } from "../lib/history.js";
import {
  buildSyncPayload,
  fingerprint,
  checkScriptUrl,
  postToScript,
  logToHistory,
  maxLogId,
  syncStatus,
} from "../lib/sync.js";

const DEBOUNCE_MS = 2000;
const VISIBLE_RECHECK_MS = 10 * 60 * 1000;
const MAX_LOG_PAGES = 10;

const listeners = new Set();
let running = null;
let again = false;
let timer = null;
let lastAttemptAt = 0;

function scriptConfig(settings) {
  const script = (settings && settings.script) || {};
  const check = checkScriptUrl(script.url);
  const secret = String(script.secret || "").trim();
  return { configured: check.ok && secret !== "", url: check.url, secret };
}

function notify() {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch (error) {
      console.error(error);
    }
  }
}

export function onSyncChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function safeLog(entry) {
  try {
    await log(entry);
  } catch (error) {
    console.error(error);
  }
}

// Everything a status line needs, worked out from the current records and settings.
export async function getSyncView() {
  const cfg = scriptConfig(state.settings);
  const payload = buildSyncPayload(state.records, state.settings);
  const [syncedFingerprint, lastSyncedAt, lastError, scriptInfo] = await Promise.all([
    getMeta("syncedFingerprint"),
    getMeta("lastSyncedAt"),
    getMeta("lastSyncError"),
    getMeta("scriptInfo"),
  ]);
  const status = syncStatus({
    configured: cfg.configured,
    online: navigator.onLine,
    currentFingerprint: fingerprint(payload),
    syncedFingerprint: syncedFingerprint || "",
    lastSyncedAt: lastSyncedAt || "",
    lastErrorAt: (lastError && lastError.at) || "",
  });
  return {
    status,
    running: running !== null,
    people: payload.entries.length,
    lastSyncedAt: lastSyncedAt || "",
    lastError: lastError || null,
    scriptInfo: scriptInfo || null,
  };
}

export function scheduleSync() {
  clearTimeout(timer);
  notify();
  timer = setTimeout(() => {
    syncNow();
  }, DEBOUNCE_MS);
}

// One sync at a time. A call while one runs makes exactly one more run afterwards.
export function syncNow() {
  if (running) {
    again = true;
    return running;
  }
  running = runOnce()
    .catch((error) => {
      console.error(error);
      return { ok: false, code: "error", message: error.message };
    })
    .finally(() => {
      running = null;
      notify();
      if (again) {
        again = false;
        syncNow();
      }
    });
  notify();
  return running;
}

async function failed(reply) {
  const previous = await getMeta("lastSyncError");
  await setMeta("lastSyncError", { at: nowIso(), code: reply.code, message: reply.message });
  // Log a failure once, not on every retry while the problem lasts.
  if (!previous) await safeLog({ type: "system", action: "sync.failed", result: reply.message, auto: true });
  return reply;
}

async function runOnce() {
  lastAttemptAt = Date.now();
  const cfg = scriptConfig(state.settings);
  if (!cfg.configured) return { ok: false, code: "not-set-up", message: "The email script is not set up." };
  if (!navigator.onLine) return { ok: false, code: "offline", message: "You are offline." };

  const payload = buildSyncPayload(state.records, state.settings);
  const fp = fingerprint(payload);
  const changed = fp !== ((await getMeta("syncedFingerprint")) || "");
  let source = (await getMeta("scriptInstance")) || "";
  let cursor = Number(await getMeta("syncLogCursor")) || 0;

  let reply = changed
    ? await postToScript(cfg.url, { action: "sync", secret: cfg.secret, since: cursor, entries: payload.entries, settings: payload.settings })
    : await postToScript(cfg.url, { action: "log", secret: cfg.secret, since: cursor });
  if (!reply.ok) return failed(reply);

  if (changed) {
    await setMeta("syncedFingerprint", fp);
    await setMeta("lastSyncedAt", nowIso());
    await safeLog({ type: "system", action: "sync.done", result: `${payload.entries.length} on the payment list`, auto: true });
  }

  // A different script (new Sheet, new copy): its log ids start again, so ask again from what History has for it.
  const instance = typeof reply.data.instance === "string" ? reply.data.instance : "";
  if (instance !== source) {
    source = instance;
    await setMeta("scriptInstance", source);
    cursor = maxLogId(await getAllHistory(), source);
    await setMeta("syncLogCursor", cursor);
    reply = await postToScript(cfg.url, { action: "log", secret: cfg.secret, since: cursor });
    if (!reply.ok) return failed(reply);
  }

  for (let page = 0; page < MAX_LOG_PAGES; page += 1) {
    const rows = Array.isArray(reply.data.log) ? reply.data.log : [];
    if (rows.length > 0) {
      const known = (await getAllHistory())
        .filter((e) => e.logSource === source && Number.isInteger(e.logId))
        .map((e) => e.logId);
      await importAuto(logToHistory(rows, { knownLogIds: known, importedAt: nowIso(), source }));
      for (const row of rows) {
        const id = Number(row && row.id);
        if (Number.isInteger(id) && id > cursor) cursor = id;
      }
      await setMeta("syncLogCursor", cursor);
    }
    if (reply.data.more !== true) break;
    reply = await postToScript(cfg.url, { action: "log", secret: cfg.secret, since: cursor });
    if (!reply.ok) return failed(reply);
  }

  await setMeta("scriptInfo", {
    dryRun: reply.data.dryRun === true,
    lastRun: typeof reply.data.lastRun === "string" ? reply.data.lastRun : "",
    checkedAt: nowIso(),
  });
  await setMeta("lastSyncError", null);
  return { ok: true };
}

// Settings "Test connection": uses the values typed in the form, saves nothing, logs nothing.
export async function testConnection(url, secret) {
  const check = checkScriptUrl(url);
  if (!check.ok) return { ok: false, message: check.problem };
  const key = String(secret || "").trim();
  if (key === "") return { ok: false, message: "Paste the secret key from the email script." };
  if (!navigator.onLine) return { ok: false, message: "You are offline. Connect to the internet and try again." };
  const reply = await postToScript(check.url, { action: "ping", secret: key });
  return reply.ok ? { ok: true, data: reply.data } : { ok: false, message: reply.message };
}

// After a backup is restored: History was replaced, so read the log again from what it now holds,
// and send the list again (the restored registrations may differ from what the script has).
export async function afterRestore() {
  const source = (await getMeta("scriptInstance")) || "";
  await setMeta("syncLogCursor", maxLogId(await getAllHistory(), source));
  await setMeta("syncedFingerprint", "");
  scheduleSync();
}

export function initSync() {
  on("records-changed", scheduleSync);
  on("settings-changed", scheduleSync);
  window.addEventListener("online", () => {
    syncNow();
  });
  window.addEventListener("offline", notify);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastAttemptAt > VISIBLE_RECHECK_MS) syncNow();
  });
  syncNow();
}
