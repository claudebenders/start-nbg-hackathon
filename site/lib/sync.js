// Talks to the email script (Google Apps Script web app) in the owner's Google account.
// Everything except postToScript is pure and runs in Node for the checks.
// postToScript uses fetch, only when called; nothing here touches browser globals at import time.
import { amountDue } from "./payments.js";

export const OWNER_COPY_MODES = ["", "none", "bcc", "summary"];
const LANG_CODES = ["en", "ne", "both"];
const SCRIPT_URL = /^https:\/\/script\.google\.com\/(a\/[^/\s]+\/)?macros\/s\/[A-Za-z0-9_-]+\/exec$/;

const text = (v) => (typeof v === "string" ? v : "");
const pair = (p) => ({ en: text(p && p.en), ne: text(p && p.ne) });
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

// The payment list for the email script. Only registrations past "inquired" with a known
// unpaid amount above 0 leave the phone, and only the fields the script needs.
export function buildSyncPayload(records, settings) {
  const entries = (Array.isArray(records) ? records : [])
    .filter((r) => r && Number.isInteger(r.sn) && r.sn > 0 && typeof r.status === "string" && r.status !== "inquired")
    .filter((r) => {
      const due = amountDue(r);
      return typeof due === "number" && due > 0;
    })
    .sort((a, b) => a.sn - b.sn)
    .map((r) => {
      let paise = 0;
      for (const p of Array.isArray(r.payments) ? r.payments : []) {
        if (p && typeof p.amount === "number" && Number.isFinite(p.amount)) paise += Math.round(p.amount * 100);
      }
      return {
        sn: r.sn,
        name: text(r.fullName).trim(),
        email: text(r.email).trim(),
        emailConfirmed: r.emailConfirmed === true,
        course: text(r.trainingType).trim(),
        fee: r.fee,
        paid: paise / 100,
        dueDate: text(r.dueDate),
        lang: LANG_CODES.includes(r.lang) ? r.lang : "both",
        emailsPaused: r.emailsPaused === true,
        status: r.status,
      };
    });
  const s = settings && typeof settings === "object" ? settings : {};
  const t = s.templates && typeof s.templates === "object" ? s.templates : {};
  return {
    entries,
    settings: {
      emailSubject: pair(t.emailSubject),
      emailBody: pair(t.emailBody),
      paymentInstructions: text(s.paymentInstructions),
      emailRepeatDays: count(s.emailRepeatDays),
      emailMaxRepeats: count(s.emailMaxRepeats),
      emailsPaused: s.emailsPaused === true,
      ownerCopy: OWNER_COPY_MODES.includes(s.ownerCopy) ? s.ownerCopy : "",
    },
  };
}

// Two 32-bit FNV-1a hashes (different seeds) over the JSON text, as 16 hex digits.
// Used only to notice "the list changed since the last sync".
export function fingerprint(value) {
  const json = JSON.stringify(value);
  let a = 0x811c9dc5;
  let b = 0x5bd1e995;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export function checkScriptUrl(url) {
  const u = text(url).trim();
  if (u === "") return { ok: false, url: u, problem: "Paste the web app link of your email script." };
  if (/\/dev$/.test(u)) return { ok: false, url: u, problem: "This is the test link. Use the web app link that ends in /exec." };
  if (!SCRIPT_URL.test(u)) {
    return {
      ok: false,
      url: u,
      problem: "This does not look like an email script link. It starts with https://script.google.com/ and ends in /exec.",
    };
  }
  return { ok: true, url: u, problem: "" };
}

const ERROR_TEXT = {
  "bad-secret": "The secret key does not match the one in the email script. Copy it again from the script.",
  "not-set-up": "The email script has no secret key yet. Run makeSecret in the script first (see the setup guide).",
  busy: "The email script was busy. Try again in a minute.",
  "too-large": "The payment list or the email wording is too long for the email script.",
  "bad-request": "The email script did not understand the app. Paste the latest Code.gs into the script and deploy it again.",
};

const UNREADABLE = "The email script sent an answer the app cannot read.";

export function parseScriptReply(status, body) {
  if (status !== 200) {
    return { ok: false, code: "http", message: `The email script answered with error ${status}. Check the script link in Settings.` };
  }
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return /<html/i.test(String(body))
      ? {
          ok: false,
          code: "not-script",
          message: "The link did not answer like the email script. Check that it ends in /exec and that the web app is deployed with access for Anyone.",
        }
      : { ok: false, code: "bad-reply", message: UNREADABLE };
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, code: "bad-reply", message: UNREADABLE };
  }
  if (data.ok === true) return { ok: true, data };
  const code = typeof data.error === "string" && data.error !== "" ? data.error : "unknown";
  const message = Object.prototype.hasOwnProperty.call(ERROR_TEXT, code)
    ? ERROR_TEXT[code]
    : `The email script reported a problem: ${text(data.message) || code}`;
  return { ok: false, code, message };
}

const PART_LABEL = { emailSubject: "Payment email subject", emailBody: "Payment email text" };
const LANG_LABEL = { en: "English", ne: "Nepali" };

function wordingNote(item) {
  const m = /^(?:(\{[A-Za-z][A-Za-z0-9]*\}) in )?(emailSubject|emailBody)\.(en|ne)$/.exec(item.trim());
  if (!m) return item.trim();
  const where = `${PART_LABEL[m[2]]}, ${LANG_LABEL[m[3]]}`;
  return m[1] ? `${m[1]} cannot be filled in (${where})` : `${where} is empty`;
}

function skippedText(reason) {
  if (reason === "no-email") return "Not sent: no email address. Send a WhatsApp or SMS message instead.";
  if (reason === "email-not-confirmed") {
    return "Not sent: the email address is not confirmed. Open the registration and tick \"This email address is correct\".";
  }
  if (reason === "paused") return "Not sent: payment emails are paused for this person.";
  if (reason === "all-paused") return "Not sent: all payment emails are paused in Settings.";
  if (reason === "quota") return "Not sent: the Gmail daily sending limit was reached. Send this reminder by hand.";
  if (reason.startsWith("wording-missing:")) {
    const notes = reason
      .slice("wording-missing:".length)
      .split(",")
      .filter((s) => s.trim() !== "")
      .map(wordingNote);
    return `Not sent: the email wording in Settings is not complete. ${notes.join("; ")}.`;
  }
  return `Not sent: ${reason || "no reason given"}.`;
}

function sentText(reason, email) {
  if (reason === "due-today") return `Sent to ${email}. The payment is due today.`;
  const repeat = /^repeat-(\d+)$/.exec(reason);
  if (repeat) return `Sent to ${email}. Reminder ${repeat[1]} after the due date.`;
  return `Sent to ${email}.`;
}

// rows: send-log rows from the script. Returns new History entries (no id), oldest first.
// source: the script's instance id; log ids only mean something together with it.
// A row whose id is in knownLogIds (ids already in History for this source) or appears twice is skipped.
export function logToHistory(rows, { knownLogIds = [], importedAt = "", source = "" } = {}) {
  const known = new Set(knownLogIds.map(Number));
  const list = (Array.isArray(rows) ? rows : [])
    .map((r) => ({ r, id: Number(r && r.id) }))
    .filter(({ r, id }) => r && typeof r === "object" && Number.isInteger(id) && id > 0)
    .sort((x, y) => x.id - y.id);
  const out = [];
  for (const { r, id } of list) {
    if (known.has(id)) continue;
    known.add(id);
    const email = text(r.email).trim();
    const reason = text(r.reason).trim();
    const at = typeof r.time === "string" && !Number.isNaN(Date.parse(r.time)) ? r.time : importedAt;
    const entry = { at, type: "emails", action: "email.skipped", auto: true, logId: id, logSource: text(source), importedAt };
    if (reason === "owner-summary") {
      entry.type = "system";
      entry.action = "email.summary";
      entry.result = r.result === "sent" ? `Daily summary sent to ${email}.` : `Daily summary not sent to ${email}.`;
    } else if (r.result === "sent") {
      entry.action = "email.sent";
      entry.result = sentText(reason, email);
    } else if (r.result === "failed") {
      entry.action = "email.failed";
      entry.result = `Not sent to ${email}. Gmail said: ${reason.replace(/^error:\s*/, "") || "no details"}`;
    } else if (r.result === "skipped" && reason === "dry-run") {
      entry.action = "email.wouldSend";
      entry.result = `Test mode: an email to ${email} would have been sent now.`;
    } else {
      entry.result = skippedText(reason);
    }
    const sn = Number(r.sn);
    if (r.sn !== "" && r.sn !== null && r.sn !== undefined && Number.isInteger(sn) && sn > 0) entry.sn = sn;
    const name = text(r.name).trim();
    if (name !== "") entry.name = name;
    out.push(entry);
  }
  return out;
}

export function maxLogId(entries, source = "") {
  let max = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (e && e.logSource === source && Number.isInteger(e.logId) && e.logId > max) max = e.logId;
  }
  return max;
}

export function syncStatus({
  configured = false,
  online = true,
  currentFingerprint = "",
  syncedFingerprint = "",
  lastSyncedAt = "",
  lastErrorAt = "",
} = {}) {
  if (!configured) return { state: "not-set-up", warn: false };
  const changed = currentFingerprint !== syncedFingerprint;
  if (!online && changed) return { state: "offline", warn: true };
  if (lastErrorAt && lastErrorAt > (lastSyncedAt || "")) return { state: "failed", warn: true };
  if (!lastSyncedAt) return { state: "never", warn: true };
  if (changed) return { state: "out-of-date", warn: true };
  return { state: "up-to-date", warn: false };
}

// ---- network (browser only, when called) ----
// Sent as text/plain so the browser makes a "simple" request: Apps Script web apps do not
// answer the CORS preflight (OPTIONS) that a JSON content type would trigger.
// The /exec address answers with a redirect to script.googleusercontent.com; fetch follows it
// and that final answer is readable (it allows any origin). Do not add headers or credentials.
export async function postToScript(url, body, { timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body),
      redirect: "follow",
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    return parseScriptReply(res.status, await res.text());
  } catch (error) {
    return error && error.name === "AbortError"
      ? { ok: false, code: "timeout", message: "The email script did not answer within 30 seconds. Try again." }
      : { ok: false, code: "network", message: "No connection to the email script. Check the internet and try again." };
  } finally {
    clearTimeout(timer);
  }
}
