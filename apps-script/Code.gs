// Payment email sender for the registration helper.
// Lives in the owner's own Google account, inside a Google Sheet (Extensions > Apps Script).
// The app sends it the payment list; once a day it emails people whose payment is due.
//
// The block between "BEGIN SHARED PAYMENT RULES" and "END SHARED PAYMENT RULES" is an exact
// copy of the same block in site/lib/payments.js. Do not edit it here. Change payments.js,
// then run: node tools/copy-shared.mjs   (a check fails while the two copies differ).

var SCRIPT_VERSION = 1;
var TZ = "Asia/Kathmandu";
var SHEET_PAYMENTS = "Payments";
var SHEET_SETTINGS = "Settings";
var SHEET_LOG = "SendLog";
var PAYMENT_HEADERS = ["sn", "name", "dueDate", "data"];
var SETTINGS_HEADERS = ["key", "value"];
var LOG_HEADERS = ["id", "time", "date", "sn", "name", "email", "result", "reason"];
var MAX_CELL = 49000;
var MAX_ENTRIES = 5000;
var MAX_LOG_ROWS_PER_REPLY = 500;

// BEGIN SHARED PAYMENT RULES
function paymentsIsDate_(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  var parts = value.split("-").map(Number);
  var d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return d.getUTCFullYear() === parts[0] && d.getUTCMonth() === parts[1] - 1 && d.getUTCDate() === parts[2];
}

function paymentsDaysBetween_(from, to) {
  var a = from.split("-").map(Number);
  var b = to.split("-").map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
}

function paymentsPositiveInt_(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

// Earliest date an email for the current due date really went out ("" if none).
// Failed sends do not count; sends from before the due date (an older due date) do not count.
function paymentsFirstSent_(record, sentLog) {
  var first = "";
  for (var i = 0; i < sentLog.length; i++) {
    var entry = sentLog[i];
    if (!entry || String(entry.sn) !== String(record.sn) || entry.result === "failed") continue;
    if (!paymentsIsDate_(entry.date) || entry.date < record.dueDate) continue;
    if (first === "" || entry.date < first) first = entry.date;
  }
  return first;
}

function amountDue(record) {
  if (!record || typeof record.fee !== "number" || !Number.isFinite(record.fee)) return null;
  var paidPaisa = 0;
  var payments = Array.isArray(record.payments) ? record.payments : [];
  for (var i = 0; i < payments.length; i++) {
    var amount = payments[i] && payments[i].amount;
    if (typeof amount === "number" && Number.isFinite(amount)) paidPaisa += Math.round(amount * 100);
  }
  var duePaisa = Math.round(record.fee * 100) - paidPaisa;
  return duePaisa > 0 ? duePaisa / 100 : 0;
}

function emailDecision(record, options) {
  var opts = options || {};
  var today = opts.today;
  var settings = opts.settings || {};
  var sentLog = Array.isArray(opts.sentLog) ? opts.sentLog : [];
  if (!paymentsIsDate_(today)) throw new Error("emailDecision needs today as YYYY-MM-DD, got: " + today);
  if (settings.emailsPaused === true) return { send: false, reason: "all-paused" };
  if (!record || (record.status !== "enrolled" && record.status !== "completed")) {
    return { send: false, reason: "inquired" };
  }
  if (record.emailsPaused === true) return { send: false, reason: "paused" };
  var email = typeof record.email === "string" ? record.email.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { send: false, reason: "no-email" };
  if (record.emailConfirmed !== true) return { send: false, reason: "email-not-confirmed" };
  var due = amountDue(record);
  if (due === null) return { send: false, reason: "no-fee" };
  if (due <= 0) return { send: false, reason: "paid" };
  if (!paymentsIsDate_(record.dueDate)) return { send: false, reason: "no-due-date" };
  var days = paymentsDaysBetween_(record.dueDate, today);
  if (days < 0) return { send: false, reason: "not-due" };
  for (var i = 0; i < sentLog.length; i++) {
    var entry = sentLog[i];
    if (entry && String(entry.sn) === String(record.sn) && entry.date === today && entry.result !== "failed") {
      return { send: false, reason: "already-sent-today" };
    }
  }
  var firstSent = paymentsFirstSent_(record, sentLog);
  var kind;
  var repeat = 0;
  if (days === 0) {
    kind = "due-today";
  } else if (firstSent === "") {
    // The due date passed and nothing went out yet (missed run, late sync): send now.
    kind = "late-first";
  } else {
    // Repeats count from the day the first email really went out.
    if (!paymentsPositiveInt_(settings.emailRepeatDays) || !paymentsPositiveInt_(settings.emailMaxRepeats)) {
      return { send: false, reason: "repeats-not-configured" };
    }
    var sinceFirst = paymentsDaysBetween_(firstSent, today);
    if (sinceFirst % settings.emailRepeatDays !== 0) return { send: false, reason: "not-due" };
    repeat = sinceFirst / settings.emailRepeatDays;
    if (repeat > settings.emailMaxRepeats) return { send: false, reason: "max-repeats" };
    kind = "repeat";
  }
  var result = { send: true, reason: kind, kind: kind, amountDue: due };
  if (kind === "repeat") result.repeat = repeat;
  return result;
}

// ---- Part D: daily plan and email text for the Apps Script sender ----
var PAYMENTS_REPORTED_ = ["all-paused", "paused", "no-email", "email-not-confirmed"];
var PAYMENTS_PLACEHOLDER_ = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

function paymentsText_(value) {
  return typeof value === "string" ? value.trim() : "";
}

function paymentsGroup_(amount) {
  var parts = String(amount).split(".");
  var whole = parts[0];
  var sign = "";
  if (whole.charAt(0) === "-") {
    sign = "-";
    whole = whole.slice(1);
  }
  var last3 = whole.slice(-3);
  var rest = whole.slice(0, -3);
  var grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3;
  return sign + grouped + (parts.length > 1 ? "." + parts[1] : "");
}

function paymentsRecord_(entry) {
  var paid = entry.paid;
  return {
    sn: entry.sn,
    status: entry.status,
    email: entry.email,
    emailConfirmed: entry.emailConfirmed,
    fee: entry.fee,
    payments: typeof paid === "number" && isFinite(paid) && paid !== 0 ? [{ amount: paid }] : [],
    dueDate: entry.dueDate,
    emailsPaused: entry.emailsPaused
  };
}

function paymentsSentLog_(log, dryRun) {
  var sentLog = [];
  for (var i = 0; i < log.length; i++) {
    var row = log[i];
    if (!row) continue;
    var reason = typeof row.reason === "string" ? row.reason : "";
    if (row.result === "sent" && reason !== "owner-summary") {
      sentLog.push({ sn: row.sn, date: row.date, kind: /^repeat-\d+$/.test(reason) ? "repeat" : reason, result: "sent" });
    } else if (dryRun && row.result === "skipped" && reason === "dry-run") {
      sentLog.push({ sn: row.sn, date: row.date, kind: "dry-run", result: "dry-run" });
    }
  }
  return sentLog;
}

function dailyPlan(entries, options) {
  var opts = options || {};
  var today = opts.today;
  var settings = opts.settings || {};
  var log = Array.isArray(opts.log) ? opts.log : [];
  var dryRun = opts.dryRun === true;
  if (!paymentsIsDate_(today)) throw new Error("dailyPlan needs today as YYYY-MM-DD, got: " + today);
  var sentLog = paymentsSentLog_(log, dryRun);
  var skippedToday = {};
  for (var i = 0; i < log.length; i++) {
    var row = log[i];
    if (row && row.date === today && row.result === "skipped") skippedToday[String(row.sn) + "|" + row.reason] = true;
  }
  var probeSettings = {};
  for (var key in settings) {
    if (Object.prototype.hasOwnProperty.call(settings, key)) probeSettings[key] = settings[key];
  }
  probeSettings.emailsPaused = false;
  var list = Array.isArray(entries) ? entries : [];
  var plan = [];
  for (var j = 0; j < list.length; j++) {
    var entry = list[j];
    if (!entry || typeof entry !== "object") continue;
    var decision = emailDecision(paymentsRecord_(entry), { today: today, settings: settings, sentLog: sentLog });
    if (decision.send) {
      var item = { sn: entry.sn, action: "send", reason: decision.reason, kind: decision.kind, amountDue: decision.amountDue };
      if (typeof decision.repeat === "number") item.repeat = decision.repeat;
      plan.push(item);
      continue;
    }
    if (PAYMENTS_REPORTED_.indexOf(decision.reason) === -1) continue;
    if (skippedToday[String(entry.sn) + "|" + decision.reason]) continue;
    var probe = paymentsRecord_(entry);
    probe.emailsPaused = false;
    probe.email = "probe@probe.invalid";
    probe.emailConfirmed = true;
    var probeDecision = emailDecision(probe, { today: today, settings: probeSettings, sentLog: sentLog });
    if (probeDecision.send) plan.push({ sn: entry.sn, action: "skip", reason: decision.reason });
  }
  return plan;
}

function paymentEmail(entry, decision, settings) {
  var s = settings || {};
  var e = entry || {};
  var langs = e.lang === "en" || e.lang === "ne" ? [e.lang] : ["en", "ne"];
  var values = {
    name: paymentsText_(e.name),
    course: paymentsText_(e.course),
    amountDue: decision && typeof decision.amountDue === "number" ? paymentsGroup_(decision.amountDue) : "",
    dueDate: paymentsIsDate_(e.dueDate) ? e.dueDate : "",
    paymentInstructions: paymentsText_(s.paymentInstructions)
  };
  var missing = [];
  var subjects = [];
  var bodies = [];
  var parts = ["emailSubject", "emailBody"];
  for (var i = 0; i < langs.length; i++) {
    for (var p = 0; p < parts.length; p++) {
      var where = parts[p] + "." + langs[i];
      var group = s[parts[p]];
      var text = group && typeof group === "object" ? paymentsText_(group[langs[i]]) : "";
      if (text === "") {
        if (missing.indexOf(where) === -1) missing.push(where);
        continue;
      }
      var found = text.match(PAYMENTS_PLACEHOLDER_) || [];
      for (var f = 0; f < found.length; f++) {
        var name = found[f].slice(1, -1);
        var has = Object.prototype.hasOwnProperty.call(values, name) && values[name] !== "";
        var note = found[f] + " in " + where;
        if (!has && missing.indexOf(note) === -1) missing.push(note);
      }
      var filled = text.replace(PAYMENTS_PLACEHOLDER_, function (whole, key) {
        return Object.prototype.hasOwnProperty.call(values, key) && values[key] !== "" ? values[key] : whole;
      });
      if (parts[p] === "emailSubject") subjects.push(filled.replace(/\s*[\r\n]+\s*/g, " "));
      else bodies.push(filled);
    }
  }
  if (missing.length > 0) return { ok: false, missing: missing };
  return { ok: true, subject: subjects.join(" / "), body: bodies.join("\n\n") };
}
// END SHARED PAYMENT RULES

// ---------- web app: the phone talks to these ----------

function doPost(e) {
  var reply;
  try {
    reply = handleRequest_(e);
  } catch (err) {
    console.error(err);
    reply = { ok: false, error: "server", message: String((err && err.message) || err).slice(0, 300) };
  }
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  var reply = { ok: false, error: "bad-request", message: "The email script is running. The app talks to it with POST." };
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}

function handleRequest_(e) {
  var body = e && e.postData && typeof e.postData.contents === "string" ? e.postData.contents : "";
  var req;
  try {
    req = JSON.parse(body);
  } catch (err) {
    return { ok: false, error: "bad-request", message: "The request is not JSON." };
  }
  if (!req || typeof req !== "object") return { ok: false, error: "bad-request", message: "The request is empty." };
  var secret = PropertiesService.getScriptProperties().getProperty("SECRET") || "";
  if (secret.length < 32) return { ok: false, error: "not-set-up" };
  if (!secretMatches_(typeof req.secret === "string" ? req.secret : "", secret)) {
    Utilities.sleep(1000);
    return { ok: false, error: "bad-secret" };
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: "busy" };
  try {
    if (req.action === "ping") return withInfo_({ ok: true, entries: readEntries_().length });
    if (req.action === "sync") return syncList_(req);
    if (req.action === "log") return withInfo_(logReply_(req.since));
    return { ok: false, error: "bad-request", message: "Unknown action." };
  } finally {
    lock.releaseLock();
  }
}

// Compares every character, whatever the input, so the time taken says little about the secret.
function secretMatches_(given, secret) {
  var diff = given.length ^ secret.length;
  for (var i = 0; i < secret.length; i++) {
    diff |= secret.charCodeAt(i) ^ (i < given.length ? given.charCodeAt(i) : 0);
  }
  return diff === 0;
}

function withInfo_(reply) {
  var props = PropertiesService.getScriptProperties();
  reply.version = SCRIPT_VERSION;
  reply.dryRun = isDryRun_();
  reply.lastRun = props.getProperty("LAST_RUN") || "";
  reply.today = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
  reply.instance = instanceId_();
  return reply;
}

// A random id for this copy of the script. Send-log ids only mean something together with it,
// so the app notices when it is pointed at a different script.
function instanceId_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("INSTANCE");
  if (!id) {
    id = Utilities.getUuid();
    props.setProperty("INSTANCE", id);
  }
  return id;
}

function syncList_(req) {
  if (!Array.isArray(req.entries) || !req.settings || typeof req.settings !== "object") {
    return { ok: false, error: "bad-request", message: "The payment list is missing." };
  }
  if (req.entries.length > MAX_ENTRIES) return { ok: false, error: "too-large" };
  var entries = [];
  var seen = {};
  for (var i = 0; i < req.entries.length; i++) {
    var entry = cleanEntry_(req.entries[i]);
    if (!entry) return { ok: false, error: "bad-request", message: "Entry " + (i + 1) + " is not valid." };
    if (seen[entry.sn]) return { ok: false, error: "bad-request", message: "SN " + entry.sn + " appears twice." };
    seen[entry.sn] = true;
    entries.push(entry);
  }
  var settings = cleanSettings_(req.settings);
  var settingsJson = JSON.stringify(settings);
  if (settingsJson.length > MAX_CELL) return { ok: false, error: "too-large" };
  writeEntries_(entries);
  writeSettings_(settingsJson);
  PropertiesService.getScriptProperties().setProperty("LAST_SYNC", new Date().toISOString());
  var reply = logReply_(req.since);
  reply.entries = entries.length;
  return withInfo_(reply);
}

function logReply_(since) {
  var after = typeof since === "number" && isFinite(since) && since > 0 ? since : 0;
  var rows = readLog_().filter(function (row) {
    return row.id > after;
  });
  return { ok: true, log: rows.slice(0, MAX_LOG_ROWS_PER_REPLY), more: rows.length > MAX_LOG_ROWS_PER_REPLY };
}

function textOf_(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanEntry_(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.sn !== "number" || !Number.isInteger(raw.sn) || raw.sn < 1) return null;
  return {
    sn: raw.sn,
    name: textOf_(raw.name, 200),
    email: textOf_(raw.email, 254),
    emailConfirmed: raw.emailConfirmed === true,
    course: textOf_(raw.course, 200),
    fee: typeof raw.fee === "number" && isFinite(raw.fee) ? raw.fee : null,
    paid: typeof raw.paid === "number" && isFinite(raw.paid) ? raw.paid : 0,
    dueDate: textOf_(raw.dueDate, 10),
    lang: raw.lang === "en" || raw.lang === "ne" ? raw.lang : "both",
    emailsPaused: raw.emailsPaused === true,
    status: textOf_(raw.status, 20)
  };
}

function cleanSettings_(raw) {
  var src = raw && typeof raw === "object" ? raw : {};
  function pair(p) {
    var o = p && typeof p === "object" ? p : {};
    return { en: typeof o.en === "string" ? o.en : "", ne: typeof o.ne === "string" ? o.ne : "" };
  }
  function count(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
  }
  var copy = src.ownerCopy;
  return {
    emailSubject: pair(src.emailSubject),
    emailBody: pair(src.emailBody),
    paymentInstructions: typeof src.paymentInstructions === "string" ? src.paymentInstructions : "",
    emailRepeatDays: count(src.emailRepeatDays),
    emailMaxRepeats: count(src.emailMaxRepeats),
    emailsPaused: src.emailsPaused === true,
    ownerCopy: copy === "none" || copy === "bcc" || copy === "summary" ? copy : ""
  };
}

// ---------- storage: three tabs in the Google Sheet ----------
// Every cell is written as plain text ("@"), so Sheets never turns a date or a number into something else.

function sheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error("Open this script from its Google Sheet (Extensions > Apps Script).");
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    var head = sh.getRange(1, 1, 1, headers.length);
    head.setNumberFormat("@");
    head.setValues([headers]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function setupSheets_() {
  sheet_(SHEET_PAYMENTS, PAYMENT_HEADERS);
  sheet_(SHEET_SETTINGS, SETTINGS_HEADERS);
  sheet_(SHEET_LOG, LOG_HEADERS);
}

function writeRows_(sh, startRow, rows, width) {
  if (rows.length === 0) return;
  var range = sh.getRange(startRow, 1, rows.length, width);
  range.setNumberFormat("@");
  range.setValues(rows);
}

function bodyRows_(sh, width) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, width).getDisplayValues();
}

function writeEntries_(entries) {
  var sh = sheet_(SHEET_PAYMENTS, PAYMENT_HEADERS);
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, PAYMENT_HEADERS.length).clearContent();
  writeRows_(sh, 2, entries.map(function (en) {
    return [String(en.sn), en.name, en.dueDate, JSON.stringify(en)];
  }), PAYMENT_HEADERS.length);
}

function readEntries_() {
  var out = [];
  bodyRows_(sheet_(SHEET_PAYMENTS, PAYMENT_HEADERS), PAYMENT_HEADERS.length).forEach(function (row) {
    var entry = null;
    try {
      entry = cleanEntry_(JSON.parse(row[3]));
    } catch (err) {
      entry = null;
    }
    if (entry) out.push(entry);
    else if (row.join("") !== "") console.warn("Payments row for SN " + row[0] + " could not be read and was ignored.");
  });
  return out;
}

function writeSettings_(settingsJson) {
  var sh = sheet_(SHEET_SETTINGS, SETTINGS_HEADERS);
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, SETTINGS_HEADERS.length).clearContent();
  writeRows_(sh, 2, [["settings", settingsJson], ["syncedAt", new Date().toISOString()]], SETTINGS_HEADERS.length);
}

function readSettings_() {
  var rows = bodyRows_(sheet_(SHEET_SETTINGS, SETTINGS_HEADERS), SETTINGS_HEADERS.length);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i][0] === "settings") {
      try {
        return cleanSettings_(JSON.parse(rows[i][1]));
      } catch (err) {
        console.warn("The saved settings could not be read.");
      }
    }
  }
  return cleanSettings_({});
}

function readLog_() {
  var out = [];
  bodyRows_(sheet_(SHEET_LOG, LOG_HEADERS), LOG_HEADERS.length).forEach(function (row) {
    var id = Number(row[0]);
    if (!Number.isInteger(id) || id < 1) return;
    out.push({ id: id, time: row[1], date: row[2], sn: row[3], name: row[4], email: row[5], result: row[6], reason: row[7] });
  });
  return out;
}

function appendLog_(rows) {
  if (rows.length === 0) return;
  var sh = sheet_(SHEET_LOG, LOG_HEADERS);
  var last = sh.getLastRow();
  var nextId = 1;
  readLog_().forEach(function (row) {
    if (row.id >= nextId) nextId = row.id + 1;
  });
  writeRows_(sh, last + 1, rows.map(function (r, i) {
    return [String(nextId + i), r.time, r.date, r.sn, r.name, r.email, r.result, r.reason];
  }), LOG_HEADERS.length);
}

// ---------- the daily run ----------

function isDryRun_() {
  return PropertiesService.getScriptProperties().getProperty("DRY_RUN") !== "false";
}

function ownerEmail_() {
  try {
    return Session.getEffectiveUser().getEmail() || "";
  } catch (err) {
    return "";
  }
}

function dailyRun() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) {
    console.warn("dailyRun: the script was busy, nothing was sent.");
    return;
  }
  try {
    runDay_(new Date());
  } finally {
    lock.releaseLock();
  }
}

function runDay_(now) {
  var today = Utilities.formatDate(now, TZ, "yyyy-MM-dd");
  var dryRun = isDryRun_();
  var entries = readEntries_();
  var settings = readSettings_();
  var log = readLog_();
  var plan = dailyPlan(entries, { today: today, settings: settings, log: log, dryRun: dryRun });
  var bySn = {};
  entries.forEach(function (en) {
    bySn[String(en.sn)] = en;
  });
  var skipped = {};
  log.forEach(function (row) {
    if (row.date === today && row.result === "skipped") skipped[String(row.sn) + "|" + row.reason] = true;
  });
  var owner = ownerEmail_();
  var copyMode = settings.ownerCopy;
  var out = [];

  function add(entry, result, reason) {
    var key = String(entry.sn) + "|" + reason;
    if (result === "skipped" && skipped[key]) return;
    if (result === "skipped") skipped[key] = true;
    out.push({
      time: new Date().toISOString(),
      date: today,
      sn: String(entry.sn),
      name: entry.name,
      email: entry.email,
      result: result,
      reason: reason
    });
  }

  plan.forEach(function (item) {
    var entry = bySn[String(item.sn)];
    if (!entry) return;
    if (item.action === "skip") {
      add(entry, "skipped", item.reason);
      return;
    }
    var mail = paymentEmail(entry, item, settings);
    if (!mail.ok) {
      add(entry, "skipped", "wording-missing: " + mail.missing.join(", "));
      return;
    }
    if (dryRun) {
      console.log("Test mode, would send to " + entry.email + ": " + mail.subject);
      add(entry, "skipped", "dry-run");
      return;
    }
    var bcc = copyMode === "bcc" && owner ? owner : "";
    var needed = 1 + (bcc ? 1 : 0) + (copyMode === "summary" ? 1 : 0);
    if (MailApp.getRemainingDailyQuota() < needed) {
      add(entry, "skipped", "quota");
      return;
    }
    try {
      var message = { to: entry.email, subject: mail.subject, body: mail.body };
      if (bcc) message.bcc = bcc;
      MailApp.sendEmail(message);
      add(entry, "sent", typeof item.repeat === "number" ? "repeat-" + item.repeat : item.kind);
    } catch (err) {
      add(entry, "failed", "error: " + String((err && err.message) || err).slice(0, 200));
    }
  });

  if (copyMode === "summary" && owner && out.length > 0) {
    var summary = summaryText_(today, out);
    if (dryRun) {
      console.log("Test mode, would send the daily summary to " + owner + ":\n" + summary.body);
    } else {
      var result = "sent";
      try {
        if (MailApp.getRemainingDailyQuota() < 1) throw new Error("Gmail daily limit reached");
        MailApp.sendEmail({ to: owner, subject: summary.subject, body: summary.body });
      } catch (err) {
        console.error(err);
        result = "failed";
      }
      out.push({ time: new Date().toISOString(), date: today, sn: "", name: "", email: owner, result: result, reason: "owner-summary" });
    }
  }

  appendLog_(out);
  PropertiesService.getScriptProperties().setProperty("LAST_RUN", now.toISOString());
  console.log("dailyRun " + today + (dryRun ? " (test mode)" : "") + ": " + out.length + " log rows written.");
}

function summaryText_(today, rows) {
  var sent = 0;
  var failed = 0;
  var notSent = 0;
  var lines = rows.map(function (r) {
    if (r.result === "sent") sent++;
    else if (r.result === "failed") failed++;
    else notSent++;
    return "SN " + r.sn + ", " + r.name + ", " + (r.email || "no email") + ": " + r.result + " (" + r.reason + ")";
  });
  return {
    subject: "Payment emails " + today + ": " + sent + " sent, " + failed + " failed, " + notSent + " not sent",
    body: "Payment emails on " + today + "\n\n" + lines.join("\n") + "\n\nThe same list is in the History tab of the app after the next sync."
  };
}

// ---------- setup helpers: run these by hand from the editor (see SETUP.md) ----------

function makeSecret() {
  setupSheets_();
  var secret = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  PropertiesService.getScriptProperties().setProperty("SECRET", secret);
  if (PropertiesService.getScriptProperties().getProperty("DRY_RUN") === null) {
    PropertiesService.getScriptProperties().setProperty("DRY_RUN", "true");
  }
  console.log("New secret key (copy it into the app, Settings > Email script):\n" + secret);
}

function showSecret() {
  var secret = PropertiesService.getScriptProperties().getProperty("SECRET");
  console.log(secret ? "Secret key:\n" + secret : "There is no secret key yet. Run makeSecret first.");
}

function installTrigger() {
  setupSheets_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "dailyRun") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("dailyRun").timeBased().atHour(9).everyDays(1).inTimezone(TZ).create();
  console.log("Daily run installed: every day between 09:00 and 10:00 Nepal time.");
}

function testModeOn() {
  PropertiesService.getScriptProperties().setProperty("DRY_RUN", "true");
  console.log("Test mode is ON: emails are written to the SendLog tab but not sent.");
}

function goLive() {
  PropertiesService.getScriptProperties().setProperty("DRY_RUN", "false");
  console.log("Test mode is OFF: due emails are really sent from now on.");
}

function showStatus() {
  var props = PropertiesService.getScriptProperties();
  var triggers = ScriptApp.getProjectTriggers().filter(function (t) {
    return t.getHandlerFunction() === "dailyRun";
  });
  console.log([
    "Secret key set: " + (props.getProperty("SECRET") ? "yes" : "no"),
    "Test mode: " + (isDryRun_() ? "ON (nothing is really sent)" : "off (emails are sent)"),
    "Daily run installed: " + (triggers.length > 0 ? "yes" : "no"),
    "People on the payment list: " + readEntries_().length,
    "Last list from the app: " + (props.getProperty("LAST_SYNC") || "never"),
    "Last daily run: " + (props.getProperty("LAST_RUN") || "never"),
    "Emails Gmail still allows today: " + MailApp.getRemainingDailyQuota()
  ].join("\n"));
}
