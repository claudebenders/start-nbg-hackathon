// IndexedDB wrapper. Browser only, but nothing here touches a browser global at import time.
import { normalizeRecord, normalizeSettings, validateBackup, BACKUP_VERSION } from "./records.js";

const DB_NAME = "registration-helper";
const DB_VERSION = 1;

let dbPromise = null;

export function openStore() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error("This browser cannot store data. Open the app in Chrome."));
      return;
    }
    let request;
    try {
      request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(new Error("This browser cannot store data. Open the app in Chrome."));
      return;
    }
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion < 1) {
        db.createObjectStore("records", { keyPath: "sn" });
        db.createObjectStore("settings");
        const history = db.createObjectStore("history", { keyPath: "id", autoIncrement: true });
        history.createIndex("at", "at", { unique: false });
        db.createObjectStore("meta");
      }
    };
    request.onblocked = () => reject(new Error("Close the other tab of this app and reload."));
    request.onerror = () => reject(request.error || new Error("The data store could not be opened."));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function req(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Runs fn(stores) inside one transaction; resolves with fn's result object once the transaction completes.
async function tx(storeNames, mode, fn) {
  const db = await openStore();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    const stores = {};
    for (const n of storeNames) stores[n] = t.objectStore(n);
    const result = {};
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("The data store could not save."));
    try {
      fn(stores, result, (e) => { try { t.abort(); } catch (_) { /* done */ } reject(e); });
    } catch (e) {
      try { t.abort(); } catch (_) { /* already finished */ }
      reject(e);
    }
  });
}

export async function getAllRecords() {
  const out = await tx(["records"], "readonly", (s, r) => {
    req(s.records.getAll()).then((v) => { r.value = v; });
  });
  return (out.value || []).map(normalizeRecord).sort((a, b) => a.sn - b.sn);
}

export async function getRecord(sn) {
  const out = await tx(["records"], "readonly", (s, r) => {
    req(s.records.get(sn)).then((v) => { r.value = v; });
  });
  return out.value ? normalizeRecord(out.value) : null;
}

export async function addRecord(data) {
  const out = await tx(["records", "meta"], "readwrite", (s, r, fail) => {
    req(s.meta.get("snCounter")).then((counter) => {
      req(s.records.openCursor(null, "prev")).then((cursor) => {
        const maxSn = cursor ? Number(cursor.key) || 0 : 0;
        const sn = Math.max(Number(counter) || 0, maxSn) + 1;
        const record = normalizeRecord({ ...data, sn });
        s.meta.put(sn, "snCounter");
        s.records.put(record);
        r.value = record;
      }).catch(fail);
    }).catch(fail);
  });
  return out.value;
}

export async function putRecord(record) {
  if (!record || !Number.isInteger(record.sn)) throw new Error("This registration has no SN, so it cannot be saved.");
  const normalized = normalizeRecord(record);
  await tx(["records"], "readwrite", (s) => { s.records.put(normalized); });
  return normalized;
}

export async function deleteRecord(sn) {
  await tx(["records"], "readwrite", (s) => { s.records.delete(sn); });
}

export async function getSettings() {
  const out = await tx(["settings"], "readonly", (s, r) => {
    req(s.settings.get("main")).then((v) => { r.value = v; });
  });
  return normalizeSettings(out.value ?? {});
}

export async function saveSettings(settings) {
  const normalized = normalizeSettings(settings);
  await tx(["settings"], "readwrite", (s) => { s.settings.put(normalized, "main"); });
  return normalized;
}

export async function getMeta(key) {
  const out = await tx(["meta"], "readonly", (s, r) => {
    req(s.meta.get(key)).then((v) => { r.value = v; });
  });
  return out.value;
}

export async function setMeta(key, value) {
  await tx(["meta"], "readwrite", (s) => { s.meta.put(value, key); });
}

export async function addHistoryEntry(entry) {
  const out = await tx(["history"], "readwrite", (s, r) => {
    req(s.history.add(entry)).then((id) => { r.value = id; });
  });
  return out.value;
}

export async function getAllHistory() {
  const out = await tx(["history"], "readonly", (s, r) => {
    req(s.history.getAll()).then((v) => { r.value = v; });
  });
  return out.value || [];
}

export async function exportBackup(nowIso) {
  const out = await tx(["records", "settings", "history", "meta"], "readonly", (s, r) => {
    req(s.records.getAll()).then((v) => { r.records = v; });
    req(s.settings.get("main")).then((v) => { r.settings = v; });
    req(s.history.getAll()).then((v) => { r.history = v; });
    req(s.meta.get("snCounter")).then((v) => { r.snCounter = v; });
    req(s.meta.get("lastSeenHistoryAt")).then((v) => { r.lastSeen = v; });
  });
  const records = (out.records || []).map(normalizeRecord).sort((a, b) => a.sn - b.sn);
  const settings = normalizeSettings(out.settings ?? {});
  settings.script = { ...settings.script, secret: "" };
  settings.ai = { ...settings.ai, key: "" };
  return {
    format: "registration-helper-backup",
    version: BACKUP_VERSION,
    exportedAt: nowIso,
    snCounter: Number(out.snCounter) || 0,
    lastSeenHistoryAt: out.lastSeen || "",
    settings,
    records,
    history: out.history || [],
  };
}

export async function importBackup(obj) {
  const v = validateBackup(obj);
  if (!v.ok) throw Object.assign(new Error(v.problems.join(" ")), { problems: v.problems });
  const history = Array.isArray(obj.history) ? obj.history : [];
  await tx(["records", "settings", "history", "meta"], "readwrite", (s, r, fail) => {
    Promise.all([
      req(s.meta.get("snCounter")),
      req(s.meta.get("lastSeenHistoryAt")),
      req(s.settings.get("main")),
    ]).then(([counter, lastSeen, oldSettings]) => {
      const currentScript = (oldSettings && oldSettings.script && typeof oldSettings.script === "object") ? oldSettings.script : {};
      const currentAi = (oldSettings && oldSettings.ai && typeof oldSettings.ai === "object") ? oldSettings.ai : {};
      const currentLastBackup = (oldSettings && typeof oldSettings.lastBackup === "string") ? oldSettings.lastBackup : "";
      s.records.clear();
      s.history.clear();
      s.settings.clear();
      let maxSn = 0;
      for (const r of obj.records) {
        const rec = normalizeRecord(r);
        if (rec.sn > maxSn) maxSn = rec.sn;
        s.records.put(rec);
      }
      for (const e of history) s.history.put(e);
      const settings = normalizeSettings(obj.settings ?? {});
      if (settings.script.url === "") settings.script.url = typeof currentScript.url === "string" ? currentScript.url : "";
      if (settings.script.secret === "") settings.script.secret = typeof currentScript.secret === "string" ? currentScript.secret : "";
      if (settings.ai.key === "") settings.ai.key = typeof currentAi.key === "string" ? currentAi.key : "";
      settings.lastBackup = currentLastBackup > settings.lastBackup ? currentLastBackup : settings.lastBackup;
      s.settings.put(settings, "main");
      s.meta.put(Math.max(Number(counter) || 0, Number(obj.snCounter) || 0, maxSn), "snCounter");
      const backupSeen = typeof obj.lastSeenHistoryAt === "string" ? obj.lastSeenHistoryAt : "";
      const currentSeen = typeof lastSeen === "string" ? lastSeen : "";
      s.meta.put(currentSeen > backupSeen ? currentSeen : backupSeen, "lastSeenHistoryAt");
    }).catch(fail);
  });
  return { records: obj.records.length, history: history.length };
}

export async function requestPersistence() {
  try {
    const storage = globalThis.navigator && globalThis.navigator.storage;
    if (storage && storage.persist) return Boolean(await storage.persist());
  } catch (_) { /* not important */ }
  return false;
}
