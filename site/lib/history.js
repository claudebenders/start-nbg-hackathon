// Activity log. Pure helpers plus store-backed functions (browser only when called).
import { addHistoryEntry, getAllHistory, getMeta, setMeta } from "./store.js";
import { HISTORY_TYPES } from "./records.js";

export const ACTION_LABELS = {
  "certificate.prepared": "Certificate prepared",
  "record.created": "Registration created",
  "record.edited": "Registration edited",
  "record.statusChanged": "Status changed",
  "record.deleted": "Registration deleted",
  "payment.recorded": "Payment recorded",
  "payment.removed": "Payment removed",
  "csv.exported": "CSV exported",
  "backup.made": "Backup downloaded",
  "backup.restored": "Backup restored",
  "settings.saved": "Settings saved",
  "calendar.google": "Opened in Google Calendar",
  "calendar.ics": "Calendar file downloaded",
  "message.copied": "Message copied",
  "message.whatsapp": "WhatsApp opened",
  "message.sms": "SMS opened",
  "followUp.done": "Followed up",
  "email.sent": "Payment email sent",
  "email.failed": "Payment email failed",
  "email.skipped": "Payment email not sent",
  "email.wouldSend": "Payment email (test mode)",
  "email.summary": "Daily summary email",
  "sync.done": "Payment list sent to the email script",
  "sync.failed": "Email script could not be reached",
};

export function describe(entry) {
  return ACTION_LABELS[entry.action] ?? entry.action;
}

export function sortNewestFirst(entries) {
  return [...entries].sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    return (b.id || 0) - (a.id || 0);
  });
}

export function filterHistory(entries, { type = "", sn = null } = {}) {
  return entries.filter((e) => (type === "" || e.type === type) && (sn === null || e.sn === sn));
}

export function countUnread(entries, lastSeenIso) {
  const seen = lastSeenIso || "";
  return entries.filter((e) => e.auto === true && e.type === "emails" && (e.importedAt || e.at) > seen).length;
}

const listeners = new Set();
function notify() {
  for (const fn of [...listeners]) {
    try { fn(); } catch (e) { console.error(e); }
  }
}

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function log({ type, action, sn, name, result, auto = false }) {
  if (!HISTORY_TYPES.includes(type)) throw new Error("Unknown history type.");
  if (typeof action !== "string" || action === "") throw new Error("A history entry needs an action.");
  const entry = { at: new Date().toISOString(), type, action, auto: Boolean(auto) };
  if (sn !== undefined) entry.sn = sn;
  if (name !== undefined) entry.name = name;
  if (result !== undefined) entry.result = result;
  await addHistoryEntry(entry);
  notify();
}

// Saves entries made elsewhere (the email script's send log). Entries keep their own at/auto/logId fields.
export async function importAuto(entries) {
  let added = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || !HISTORY_TYPES.includes(entry.type) || typeof entry.action !== "string" || entry.action === "") continue;
    await addHistoryEntry(entry);
    added += 1;
  }
  if (added > 0) notify();
  return added;
}

export async function list(filters) {
  return sortNewestFirst(filterHistory(await getAllHistory(), filters));
}

export async function unreadCount() {
  return countUnread(await getAllHistory(), await getMeta("lastSeenHistoryAt"));
}

export async function markSeen() {
  await setMeta("lastSeenHistoryAt", new Date().toISOString());
  notify();
}
