// file: site/lib/payments.js
// Payment rules. Pure. The block between the BEGIN/END markers is copied verbatim
// into apps-script/Code.gs, so it uses only plain functions and no import/export.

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

export { amountDue, emailDecision, dailyPlan, paymentEmail };
