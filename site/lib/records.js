// Pure rules for registrations, settings and backups.
// No browser globals. "Today" is always passed in as YYYY-MM-DD.
import { amountDue } from "./payments.js";
import { isLogoDataUrl } from "./certificate.js";

export const STATUSES = ["inquired", "enrolled", "completed"];
export const SOURCES = ["text", "screenshot", "voice"];
export const LANGS = ["en", "ne", "both"];
export const BACKUP_VERSION = 1;
export const HISTORY_TYPES = ["emails", "calendar", "records", "system", "messages"];

const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
const nonNegNumber = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const nonNegInt = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
};
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function emptySettings() {
  const pair = () => ({ en: "", ne: "" });
  return {
    courses: [],
    followUpDays: null,
    maxFollowUps: null,
    emailRepeatDays: null,
    emailMaxRepeats: null,
    emailsPaused: false,
    ownerCopy: "",
    paymentInstructions: "",
    templates: { followUp: pair(), payment: pair(), emailSubject: pair(), emailBody: pair() },
    certificate: { title: "", body: "", footer: "", logo: "", numberFormat: "" },
    script: { url: "", secret: "" },
    ai: { key: "" },
    lastBackup: "",
  };
}

export function normalizeSettings(raw) {
  const base = emptySettings();
  const src = isObject(raw) ? raw : {};
  const out = base;
  out.courses = (Array.isArray(src.courses) ? src.courses : [])
    .filter(isObject)
    .map((c) => ({
      name: str(c.name),
      keywords: (Array.isArray(c.keywords) ? c.keywords : [])
        .map((k) => str(k))
        .filter((k) => k !== ""),
      duration: str(c.duration),
      fee: nonNegNumber(c.fee),
    }))
    .filter((c) => c.name !== "");
  out.followUpDays = nonNegInt(src.followUpDays);
  out.maxFollowUps = nonNegInt(src.maxFollowUps);
  out.emailRepeatDays = nonNegInt(src.emailRepeatDays);
  out.emailMaxRepeats = nonNegInt(src.emailMaxRepeats);
  out.emailsPaused = src.emailsPaused === true;
  out.ownerCopy = ["", "none", "bcc", "summary"].includes(src.ownerCopy) ? src.ownerCopy : "";
  out.paymentInstructions = src.paymentInstructions == null ? "" : String(src.paymentInstructions);
  const t = isObject(src.templates) ? src.templates : {};
  for (const key of Object.keys(out.templates)) {
    const p = isObject(t[key]) ? t[key] : {};
    out.templates[key] = {
      en: p.en == null ? "" : String(p.en),
      ne: p.ne == null ? "" : String(p.ne),
    };
  }
  const c = isObject(src.certificate) ? src.certificate : {};
  out.certificate = {
    title: c.title == null ? "" : String(c.title),
    body: c.body == null ? "" : String(c.body),
    footer: c.footer == null ? "" : String(c.footer),
    logo: isLogoDataUrl(c.logo) ? c.logo : "",
    numberFormat: c.numberFormat == null ? "" : String(c.numberFormat),
  };
  const s = isObject(src.script) ? src.script : {};
  out.script = {
    url: s.url == null ? "" : String(s.url),
    secret: s.secret == null ? "" : String(s.secret),
  };
  const ai = isObject(src.ai) ? src.ai : {};
  out.ai = { key: ai.key == null ? "" : String(ai.key).trim() };
  out.lastBackup = src.lastBackup == null ? "" : String(src.lastBackup);
  return out;
}

export function normalizePhone(input) {
  let s = String(input ?? "").replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
  s = s.replace(/[\s\-.()]/g, "");
  for (const prefix of ["+977", "00977", "977"]) {
    if (s.startsWith(prefix) && /^\d{10}$/.test(s.slice(prefix.length))) {
      s = s.slice(prefix.length);
      break;
    }
  }
  if (s === "") return { value: "", valid: true };
  if (/^9\d{9}$/.test(s)) return { value: s, valid: true };
  return { value: s, valid: false };
}

export function normalizeRecord(raw) {
  const r = isObject(raw) ? raw : {};
  const phoneNorm = normalizePhone(r.phone);
  const statusDates = {};
  if (isObject(r.statusDates)) {
    for (const k of STATUSES) if (typeof r.statusDates[k] === "string") statusDates[k] = r.statusDates[k];
  }
  return {
    ...r,
    sn: r.sn,
    fullName: str(r.fullName),
    phone: phoneNorm.valid ? phoneNorm.value : str(r.phone),
    address: str(r.address),
    duration: str(r.duration),
    trainingType: str(r.trainingType),
    status: STATUSES.includes(r.status) ? r.status : "inquired",
    remarks: str(r.remarks),
    email: str(r.email),
    emailConfirmed: Boolean(r.emailConfirmed),
    fee: nonNegNumber(r.fee),
    payments: (Array.isArray(r.payments) ? r.payments : [])
      .filter((p) => isObject(p) && Number.isFinite(Number(p.amount)) && p.amount !== null && p.amount !== "" && typeof p.date === "string")
      .map((p) => ({ amount: Number(p.amount), date: p.date })),
    dueDate: typeof r.dueDate === "string" ? r.dueDate : "",
    nextFollowUp: typeof r.nextFollowUp === "string" ? r.nextFollowUp : "",
    emailsPaused: Boolean(r.emailsPaused),
    createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
    source: SOURCES.includes(r.source) ? r.source : "text",
    statusDates,
    lang: LANGS.includes(r.lang) ? r.lang : "both",
    followUpsDone: nonNegInt(r.followUpsDone) ?? 0,
  };
}

export function isIsoDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export function daysBetween(a, b) {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
}

export function validateRecordInput(rec) {
  const r = rec || {};
  const errors = {};
  if (str(r.fullName) === "") errors.fullName = "Full name is required.";
  const phone = str(r.phone);
  if (phone !== "" && !normalizePhone(phone).valid) {
    errors.phone = "Phone should be a 10-digit mobile number starting with 9, or left empty.";
  }
  const email = str(r.email);
  if (email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = "This email address looks incomplete. Fix it or clear it.";
  }
  if (r.fee !== null && r.fee !== undefined && !(Number.isFinite(r.fee) && r.fee >= 0)) {
    errors.fee = "Fee must be a number of rupees, 0 or more.";
  }
  for (const f of ["dueDate", "nextFollowUp"]) {
    if (r[f] && !isIsoDate(r[f])) errors[f] = "Use a full date.";
  }
  if (r.status !== undefined && !STATUSES.includes(r.status)) errors.status = "Pick a status.";
  return { ok: Object.keys(errors).length === 0, errors };
}

export function applyStatusChange(record, newStatus, today) {
  if (newStatus === record.status) return { ...record, statusDates: { ...(record.statusDates || {}) } };
  return { ...record, status: newStatus, statusDates: { ...(record.statusDates || {}), [newStatus]: today } };
}

export function addPayment(record, { amount, date }) {
  if (!(Number(amount) > 0)) throw new Error("Amount must be more than 0.");
  if (!isIsoDate(date)) throw new Error("Use a full date.");
  return { ...record, payments: [...(record.payments || []), { amount: Number(amount), date }] };
}

export function removePayment(record, index) {
  return { ...record, payments: (record.payments || []).filter((_, i) => i !== index) };
}

export function totalPaid(record) {
  return (record.payments || []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
}

export function isUnpaid(record) {
  const d = amountDue(record);
  return typeof d === "number" && d > 0;
}

export function matchesSearch(record, query) {
  let q = String(query ?? "").trim();
  q = q.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).toLowerCase();
  if (q === "") return true;
  const hay = [record.sn, record.fullName, record.phone, record.email, record.address, record.duration, record.trainingType, record.remarks]
    .map((v) => (v === undefined || v === null ? "" : String(v)))
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

export function filterRecords(records, { query = "", status = "", trainingType = "", unpaidOnly = false } = {}) {
  return records
    .filter((r) => matchesSearch(r, query))
    .filter((r) => status === "" || r.status === status)
    .filter((r) => {
      if (trainingType === "") return true;
      if (trainingType === "__none__") return !r.trainingType;
      return r.trainingType === trainingType;
    })
    .filter((r) => !unpaidOnly || isUnpaid(r))
    .sort((a, b) => b.sn - a.sn);
}

export function backupDue(settings, recordCount, today) {
  if (recordCount === 0) return false;
  const last = settings && settings.lastBackup;
  if (!last || !isIsoDate(last)) return true;
  return daysBetween(last, today) >= 7;
}

export function validateBackup(obj) {
  const problems = [];
  const notBackup = "This file is not a backup from this app.";
  const add = (p) => { if (problems.length < 10) problems.push(p); };
  if (!isObject(obj) || obj.format !== "registration-helper-backup") return { ok: false, problems: [notBackup] };
  if (!Number.isInteger(obj.version) || obj.version < 1) return { ok: false, problems: [notBackup] };
  if (obj.version > BACKUP_VERSION) {
    return { ok: false, problems: ["This backup was made by a newer version of the app. Update the app first."] };
  }
  if (!Array.isArray(obj.records)) return { ok: false, problems: [notBackup] };
  const seen = new Set();
  for (const r of obj.records) {
    if (problems.length >= 10) break;
    if (!isObject(r) || !Number.isInteger(r.sn) || r.sn <= 0) { add("A registration in this file has no valid SN."); continue; }
    if (seen.has(r.sn)) add(`Registration SN ${r.sn} appears twice.`);
    seen.add(r.sn);
    if (typeof r.fullName !== "string" || r.fullName.trim() === "") add(`Registration SN ${r.sn} has no full name.`);
    if (r.status !== undefined && !STATUSES.includes(r.status)) add(`Registration SN ${r.sn} has an unknown status.`);
    if (r.payments !== undefined) {
      const ok = Array.isArray(r.payments) && r.payments.every((p) => isObject(p) && Number.isFinite(p.amount) && isIsoDate(p.date));
      if (!ok) add(`Registration SN ${r.sn} has a damaged payment.`);
    }
  }
  if (obj.settings !== undefined && !isObject(obj.settings)) add("The settings in this file are damaged.");
  if (obj.history !== undefined) {
    if (!Array.isArray(obj.history)) add("The history in this file is damaged.");
    else {
      obj.history.forEach((e, i) => {
        const ok = isObject(e) && typeof e.action === "string" && HISTORY_TYPES.includes(e.type) && typeof e.at === "string";
        if (!ok) add(`History entry ${i + 1} is damaged.`);
      });
    }
  }
  return { ok: problems.length === 0, problems };
}
