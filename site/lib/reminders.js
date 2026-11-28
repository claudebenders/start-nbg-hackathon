// file: site/lib/reminders.js
// Reminder rules, calendar links, .ics text and message filling. Pure.
import { amountDue } from "./payments.js";
import { normalizePhone } from "./parser.js";

function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function compact(isoDate) {
  return isoDate.replace(/-/g, "");
}

function detailLines(record, extra) {
  const lines = [`SN: ${record.sn}`, `Name: ${record.fullName}`];
  if (record.trainingType) lines.push(`Course: ${record.trainingType}`);
  if (record.phone) lines.push(`Phone: ${record.phone}`);
  return lines.concat(extra).join("\n");
}

function isCount(value) {
  return Number.isInteger(value) && value >= 0;
}

function followUpsDone(record) {
  return record && isCount(record.followUpsDone) ? record.followUpsDone : 0;
}

// True when Settings has a maximum and this person has had that many follow-ups.
function followUpsUsedUp(record, settings) {
  return isCount(settings.maxFollowUps) && followUpsDone(record) >= settings.maxFollowUps;
}

// The owner tapped "Followed up": count it and set the next follow-up date.
// No next date when Settings has no follow-up days, or when this was the last allowed follow-up.
export function markFollowedUp(record, { today, settings } = {}) {
  if (!isDate(today)) throw new Error(`markFollowedUp needs today as YYYY-MM-DD, got: ${today}`);
  const s = settings || {};
  const done = followUpsDone(record) + 1;
  const days = s.followUpDays;
  const more = Number.isInteger(days) && days > 0 && !(isCount(s.maxFollowUps) && done >= s.maxFollowUps);
  return { ...record, followUpsDone: done, nextFollowUp: more ? addDays(today, days) : "" };
}

export function remindersFor(record, { today, settings } = {}) {
  if (!isDate(today)) throw new Error(`remindersFor needs today as YYYY-MM-DD, got: ${today}`);
  settings = settings || {};
  const list = [];
  if (!record) return list;
  if (record.status === "inquired" && !followUpsUsedUp(record, settings)) {
    let date = "";
    if (isDate(record.nextFollowUp)) date = record.nextFollowUp;
    else if (
      followUpsDone(record) === 0 &&
      Number.isInteger(settings.followUpDays) &&
      settings.followUpDays > 0 &&
      isDate(record.createdAt)
    ) {
      date = addDays(record.createdAt, settings.followUpDays);
    }
    if (date) {
      list.push({ kind: "follow-up", date, overdue: date < today, title: `Follow up: ${record.fullName}`, details: detailLines(record, []) });
    }
  }
  if ((record.status === "enrolled" || record.status === "completed") && isDate(record.dueDate)) {
    const due = amountDue(record);
    if (due !== null && due > 0) {
      list.push({
        kind: "payment",
        date: record.dueDate,
        overdue: record.dueDate < today,
        title: `Payment due: ${record.fullName}`,
        details: detailLines(record, [`Amount due: NPR ${due}`, `Due date: ${record.dueDate}`]),
      });
    }
  }
  return list;
}

export function googleCalendarUrl(reminder) {
  const start = compact(reminder.date);
  const end = compact(addDays(reminder.date, 1));
  return (
    "https://calendar.google.com/calendar/render?action=TEMPLATE" +
    `&text=${encodeURIComponent(reminder.title)}` +
    `&dates=${start}/${end}` +
    `&details=${encodeURIComponent(reminder.details)}`
  );
}

function icsEscape(text) {
  return String(text).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function utf8Length(ch) {
  const c = ch.codePointAt(0);
  return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
}

function fold(line) {
  const out = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = utf8Length(ch);
    if (bytes + size > limit) {
      out.push(current);
      current = " ";
      bytes = 1;
      limit = 75;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n");
}

export function icsText(reminder, { uid, stamp } = {}) {
  if (!uid) throw new Error("icsText needs a uid");
  if (!/^\d{8}T\d{6}Z$/.test(stamp || "")) throw new Error(`icsText needs stamp as YYYYMMDDTHHMMSSZ, got: ${stamp}`);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Registration Helper//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${compact(reminder.date)}`,
    `DTEND;VALUE=DATE:${compact(addDays(reminder.date, 1))}`,
    `SUMMARY:${icsEscape(reminder.title)}`,
    `DESCRIPTION:${icsEscape(reminder.details)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${icsEscape(reminder.title)}`,
    "TRIGGER:PT9H",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function fillTemplate(template, values = {}) {
  if (typeof template !== "string") return "";
  const known = values && typeof values === "object" ? values : {};
  return template.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (whole, key) =>
    Object.prototype.hasOwnProperty.call(known, key) && known[key] !== null && known[key] !== undefined
      ? String(known[key])
      : whole,
  );
}

export function whatsappUrl(phone, text = "") {
  const local = normalizePhone(phone);
  if (!local) return "";
  return `https://wa.me/977${local}` + (text ? `?text=${encodeURIComponent(text)}` : "");
}

export function smsUrl(phone, text = "") {
  const local = normalizePhone(phone);
  if (!local) return "";
  return `sms:+977${local}` + (text ? `?body=${encodeURIComponent(text)}` : "");
}
