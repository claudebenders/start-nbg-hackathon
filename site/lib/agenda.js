// Pure helpers for the Today screen: grouping, gaps, message building. No clock, no DOM.
import { remindersFor, fillTemplate } from "./reminders.js";
import { amountDue } from "./payments.js";
import { LANGS, isIsoDate, daysBetween, isUnpaid } from "./records.js";

export const KIND_ORDER = { payment: 0, "follow-up": 1 };
export const PLACEHOLDER_NAMES = ["name", "course", "amountDue", "dueDate", "paymentInstructions"];

const kindRank = (k) => (Object.prototype.hasOwnProperty.call(KIND_ORDER, k) ? KIND_ORDER[k] : 9);

export function collectReminders(records, { today, settings } = {}) {
  return records.flatMap((r) =>
    remindersFor(r, { today, settings: settings || {} }).map((reminder) => ({ sn: r.sn, reminder })));
}

export function groupReminders(items, today) {
  const valid = items.filter((it) => it && it.reminder && isIsoDate(it.reminder.date));
  const cmp = (a, b) => {
    if (a.reminder.date !== b.reminder.date) return a.reminder.date < b.reminder.date ? -1 : 1;
    const k = kindRank(a.reminder.kind) - kindRank(b.reminder.kind);
    if (k !== 0) return k;
    return a.sn - b.sn;
  };
  const sorted = [...valid].sort(cmp);
  const overdue = [];
  const dueToday = [];
  const upcoming = [];
  for (const it of sorted) {
    const date = it.reminder.date;
    if (date < today) overdue.push({ sn: it.sn, reminder: it.reminder, daysOverdue: daysBetween(date, today) });
    else if (date === today) dueToday.push({ sn: it.sn, reminder: it.reminder });
    else upcoming.push({ sn: it.sn, reminder: it.reminder });
  }
  return { overdue, dueToday, upcoming };
}

export function summarizeReminders(groups) {
  return {
    overdue: groups.overdue.length,
    followUpsToday: groups.dueToday.filter((i) => i.reminder.kind === "follow-up").length,
    paymentsToday: groups.dueToday.filter((i) => i.reminder.kind === "payment").length,
    upcoming: groups.upcoming.length,
  };
}

export function reminderGaps(records, settings, today) {
  const s = settings || {};
  const out = { followUpNoDate: [], paymentNoDueDate: [], paymentNoFee: [] };
  for (const r of records) {
    if (r.status === "inquired") {
      const reached = Number.isInteger(s.maxFollowUps) && (Number(r.followUpsDone) || 0) >= s.maxFollowUps;
      if (!reached && !remindersFor(r, { today, settings: s }).some((x) => x.kind === "follow-up")) {
        out.followUpNoDate.push(r.sn);
      }
    } else {
      const due = amountDue(r);
      if (due === null) out.paymentNoFee.push(r.sn);
      else if (due > 0 && !isIsoDate(r.dueDate)) out.paymentNoDueDate.push(r.sn);
    }
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a - b);
  return out;
}

export function messageValues(record, settings) {
  const d = amountDue(record);
  return {
    name: String(record.fullName ?? "").trim(),
    course: String(record.trainingType ?? "").trim(),
    amountDue: d === null ? "" : new Intl.NumberFormat("en-IN").format(d),
    dueDate: isIsoDate(record.dueDate) ? record.dueDate : "",
    paymentInstructions: String(settings?.paymentInstructions ?? "").trim(),
  };
}

const MISSING_RECORD = {
  name: "Add the full name to this registration.",
  course: "Pick a training type for this registration.",
  amountDue: "Set the fee for this registration.",
  dueDate: "Set the payment due date for this registration.",
};

export function buildMessage(record, kind, settings) {
  if (kind !== "follow-up" && kind !== "payment") throw new Error("Unknown message kind: " + kind);
  const lang = LANGS.includes(record.lang) ? record.lang : "both";
  const langs = lang === "both" ? ["en", "ne"] : [lang];
  const tpl = settings?.templates?.[kind === "payment" ? "payment" : "followUp"] ?? {};
  const missing = [];
  const filled = [];
  for (const l of langs) {
    if (String(tpl[l] ?? "").trim() === "") {
      missing.push({
        where: "settings",
        text: "Add the " + (kind === "payment" ? "payment" : "follow-up") + " message in " + (l === "en" ? "English" : "Nepali") + " in Settings.",
      });
    } else {
      filled.push(l);
    }
  }
  const values = messageValues(record, settings);
  const used = [];
  for (const l of filled) {
    for (const m of String(tpl[l]).matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)) {
      if (!used.includes(m[1])) used.push(m[1]);
    }
  }
  for (const name of used) {
    if (!PLACEHOLDER_NAMES.includes(name) || values[name] !== "") continue;
    if (name === "paymentInstructions") missing.push({ where: "settings", text: "Add your How to pay text in Settings." });
    else missing.push({ where: "record", text: MISSING_RECORD[name] });
  }
  const ok = missing.length === 0;
  const text = ok ? langs.map((l) => fillTemplate(tpl[l], values).trim()).join("\n\n") : "";
  return { ok, lang, text, missing };
}

export function defaultMessageKind(record) {
  return record.status !== "inquired" && isUnpaid(record) ? "payment" : "follow-up";
}

export function followUpResult(prev, next) {
  return "Follow-up " + (Number(next.followUpsDone) || 0) + " done. " +
    (isIsoDate(next.nextFollowUp) ? "Next follow-up on " + next.nextFollowUp + "." : "No next follow-up date.");
}

const LANG_WORDS = { en: "English", ne: "Nepali", both: "English and Nepali" };
export function messageLabel(kind, lang) {
  const word = Object.prototype.hasOwnProperty.call(LANG_WORDS, lang) ? LANG_WORDS[lang] : LANG_WORDS.both;
  return (kind === "payment" ? "Payment message" : "Follow-up message") + ", " + word;
}

export function emailsSentToday(entries, { today, offsetMinutes } = {}) {
  const off = Number(offsetMinutes) || 0;
  return entries
    .filter((e) => {
      if (e.type !== "emails" || e.action !== "email.sent") return false;
      const t = Date.parse(e.at);
      if (Number.isNaN(t)) return false;
      return new Date(t + off * 60000).toISOString().slice(0, 10) === today;
    })
    .sort((a, b) => {
      if (a.at !== b.at) return a.at < b.at ? 1 : -1;
      return (b.id || 0) - (a.id || 0);
    });
}

export function icsStamp(iso) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(iso)) {
    throw new Error("icsStamp needs a UTC ISO time");
  }
  return iso.replace(/\.\d+/, "").replace(/[-:]/g, "");
}

export function reminderUid(sn, reminder) {
  return `sn-${sn}-${reminder.kind}-${reminder.date}@registration-helper`;
}
