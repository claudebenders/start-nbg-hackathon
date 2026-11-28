// file: site/lib/csv.js
// Records -> CSV text for Excel / Google Sheets. Pure.
import { amountDue } from "./payments.js";

const COLUMNS = [
  ["SN", (r) => r.sn],
  ["Full Name", (r) => r.fullName],
  ["Phone Number", (r) => r.phone],
  ["Address", (r) => r.address],
  ["Interested duration of training", (r) => r.duration],
  ["Type of training", (r) => r.trainingType],
  ["Status", (r) => r.status],
  ["Remarks", (r) => r.remarks],
  ["Email", (r) => r.email],
  ["Fee", (r) => r.fee],
  ["Amount paid", (r) => amountPaid(r)],
  ["Amount due", (r) => amountDue(r)],
  ["Due date", (r) => r.dueDate],
  ["Next follow-up", (r) => r.nextFollowUp],
];

function amountPaid(record) {
  const payments = Array.isArray(record.payments) ? record.payments : [];
  const valid = payments.filter((p) => p && typeof p.amount === "number" && Number.isFinite(p.amount));
  if (valid.length === 0) return null;
  return valid.reduce((sum, p) => sum + Math.round(p.amount * 100), 0) / 100;
}

function cell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let text = String(value);
  if (/^[=+@\t\r]/.test(text) || /^-[\d=(]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(records) {
  const rows = (Array.isArray(records) ? records : [])
    .filter((r) => r && typeof r === "object")
    .slice()
    .sort((a, b) => (Number(a.sn) || 0) - (Number(b.sn) || 0));
  const lines = [COLUMNS.map(([header]) => cell(header)).join(",")];
  for (const record of rows) lines.push(COLUMNS.map(([, get]) => cell(get(record))).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
