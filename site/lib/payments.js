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
// END SHARED PAYMENT RULES

export { amountDue, emailDecision };
