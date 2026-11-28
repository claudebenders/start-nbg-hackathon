// Completion certificate rules: the number format, the settings it needs, the text of one page. Pure.
import { fillTemplate } from "./reminders.js";

// Words the owner may use in curly brackets in the certificate title, text and footer.
export const CERTIFICATE_PLACEHOLDERS = [
  ["name", "full name"],
  ["address", "address"],
  ["course", "training type"],
  ["duration", "duration"],
  ["completedOn", "completion date"],
  ["certificateNumber", "certificate number"],
];

// About 500 KB of image. A bigger logo would make every backup file heavy.
export const LOGO_MAX_CHARS = 700000;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
const WORD = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
const KNOWN = new Set(CERTIFICATE_PLACEHOLDERS.map(([key]) => key));
const RECORD_WORDS = { name: "full name", address: "address", course: "training type", duration: "duration" };
const PARTS = [["title", "title"], ["body", "text"], ["footer", "footer"]];

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const clean = (value) => (typeof value === "string" ? value.trim() : "");
const certSettings = (settings) =>
  settings && settings.certificate && typeof settings.certificate === "object" ? settings.certificate : {};

export function isLogoDataUrl(value) {
  return typeof value === "string" && value.length <= LOGO_MAX_CHARS &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

// "2026-11-28" -> "28 November 2026". Not a date -> "".
export function formatLongDate(iso) {
  if (!isIsoDate(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

// Allowed: {sn}, {sn:N} (SN with at least N digits, N from 1 to 9) and {year} (year of completion).
// Empty format: the certificate number is the plain SN.
export function checkNumberFormat(format) {
  const f = clean(format);
  if (f === "") return { ok: true, problem: "" };
  if (f.length > 40) return { ok: false, problem: "Keep the certificate number format to 40 characters or fewer." };
  let hasSn = false;
  let bad = "";
  const rest = f.replace(/\{([^{}]*)\}/g, (whole, inner) => {
    if (/^sn(:[1-9])?$/.test(inner)) hasSn = true;
    else if (inner !== "year" && bad === "") bad = whole;
    return "";
  });
  if (bad) return { ok: false, problem: `${bad} cannot be used in the certificate number format. Use {sn}, {sn:4} or {year}.` };
  if (/[{}]/.test(rest)) return { ok: false, problem: "A curly bracket in the certificate number format is not closed. Use {sn}, {sn:4} or {year}." };
  if (!hasSn) return { ok: false, problem: "The certificate number format must contain {sn}, so every certificate gets its own number." };
  return { ok: true, problem: "" };
}

export function certificateNumber(format, { sn, completedOn } = {}) {
  if (!Number.isInteger(sn) || sn < 1) return { ok: false, value: "", problem: "This registration has no valid SN." };
  const check = checkNumberFormat(format);
  if (!check.ok) return { ok: false, value: "", problem: check.problem };
  const f = clean(format);
  if (f === "") return { ok: true, value: String(sn), problem: "" };
  if (f.includes("{year}") && !isIsoDate(completedOn)) {
    return { ok: false, value: "", problem: `SN ${sn} has no completion date, so {year} cannot be filled in.` };
  }
  const value = f.replace(/\{(sn(?::([1-9]))?|year)\}/g, (whole, inner, width) => {
    if (inner === "year") return completedOn.slice(0, 4);
    return width ? String(sn).padStart(Number(width), "0") : String(sn);
  });
  return { ok: true, value, problem: "" };
}

// What is missing in Settings before any certificate can be made. Empty list: ready.
export function certificateSettingsProblems(settings) {
  const c = certSettings(settings);
  const problems = [];
  if (clean(c.title) === "") problems.push("Add the certificate title in Settings, under Certificate.");
  if (clean(c.body) === "") problems.push("Add the certificate text in Settings, under Certificate.");
  const check = checkNumberFormat(c.numberFormat);
  if (!check.ok) problems.push(`${check.problem} Fix it in Settings, under Certificate.`);
  for (const [key, label] of PARTS) {
    for (const m of String(c[key] ?? "").matchAll(WORD)) {
      const p = `The certificate ${label} uses {${m[1]}}, which the app does not know. Fix it in Settings, under Certificate.`;
      if (!KNOWN.has(m[1]) && !problems.includes(p)) problems.push(p);
    }
  }
  return problems;
}

// One certificate page for one registration, or the reasons it cannot be made.
export function buildCertificate(record, settings) {
  const problems = certificateSettingsProblems(settings);
  const r = record && typeof record === "object" ? record : {};
  const c = certSettings(settings);
  const who = `SN ${r.sn}`;
  const completedIso = r.statusDates && typeof r.statusDates === "object" ? r.statusDates.completed : undefined;
  if (r.status !== "completed") problems.push(`${who} is not marked as completed.`);
  if (!isIsoDate(completedIso)) problems.push(`${who} has no completion date.`);
  if (clean(r.fullName) === "") problems.push(`${who} has no full name.`);
  if (clean(r.trainingType) === "") problems.push(`${who} has no training type. Pick one in the registration.`);
  const number = certificateNumber(c.numberFormat, { sn: r.sn, completedOn: completedIso });
  if (!number.ok && checkNumberFormat(c.numberFormat).ok && isIsoDate(completedIso)) problems.push(number.problem);
  const values = {
    name: clean(r.fullName),
    address: clean(r.address),
    course: clean(r.trainingType),
    duration: clean(r.duration),
    completedOn: formatLongDate(completedIso),
    certificateNumber: number.value,
  };
  for (const [key, label] of PARTS) {
    for (const m of String(c[key] ?? "").matchAll(WORD)) {
      const word = m[1];
      const p = `${who} has no ${RECORD_WORDS[word]}, but the certificate ${label} uses {${word}}.`;
      if (RECORD_WORDS[word] && values[word] === "" && !problems.includes(p)) problems.push(p);
    }
  }
  if (problems.length > 0) return { ok: false, problems, page: null };
  return {
    ok: true,
    problems: [],
    page: {
      sn: r.sn,
      number: number.value,
      title: fillTemplate(clean(c.title), values),
      body: fillTemplate(clean(c.body), values),
      footer: fillTemplate(clean(c.footer), values),
      logo: isLogoDataUrl(c.logo) ? c.logo : "",
      name: values.name,
      address: values.address,
      course: values.course,
      duration: values.duration,
      completedOn: values.completedOn,
    },
  };
}
