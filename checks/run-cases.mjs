// file: checks/run-cases.mjs
// Check: the real cases.
// Runs every case in cases/cases.json through the business rule it names in "helper"
// and compares the result with the answer the business owner confirmed.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseRegistration, tidyChatText, joinScreenshotTexts } from "../site/lib/parser.js";
import { amountDue, emailDecision, dailyPlan, paymentEmail } from "../site/lib/payments.js";
import { remindersFor, markFollowedUp, googleCalendarUrl, icsText, fillTemplate, whatsappUrl, smsUrl } from "../site/lib/reminders.js";
import { toCsv } from "../site/lib/csv.js";
import { buildSyncPayload, fingerprint, checkScriptUrl, parseScriptReply, logToHistory, maxLogId, syncStatus } from "../site/lib/sync.js";
import { countUnread } from "../site/lib/history.js";
import { groupReminders, summarizeReminders, reminderGaps, followUpResult, messageValues, buildMessage, defaultMessageKind, messageLabel, emailsSentToday, icsStamp, reminderUid } from "../site/lib/agenda.js";
import { geminiRequestSummary, parseGeminiResponse, classifyHttpError, normalizeAiResult } from "../site/lib/ai-extract.js";
import { checkNumberFormat, certificateNumber, formatLongDate, certificateSettingsProblems, buildCertificate, isLogoDataUrl } from "../site/lib/certificate.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Every rule a case can name in "helper". Each entry takes the case "input" and returns
// an object; rules that return a string, number, list or null are wrapped as { value }.
export const HELPERS = {
  parseRegistration: (i) => parseRegistration(i.text, { courses: i.courses }),
  tidyChatText: (i) => ({ value: tidyChatText(i.text) }),
  amountDue: (i) => ({ value: amountDue(i.record) }),
  emailDecision: (i) => emailDecision(i.record, { today: i.today, settings: i.settings, sentLog: i.sentLog }),
  remindersFor: (i) => ({ value: remindersFor(i.record, { today: i.today, settings: i.settings }) }),
  markFollowedUp: (i) => markFollowedUp(i.record, { today: i.today, settings: i.settings }),
  googleCalendarUrl: (i) => ({ value: googleCalendarUrl(i.reminder) }),
  icsText: (i) => ({ value: icsText(i.reminder, { uid: i.uid, stamp: i.stamp }) }),
  fillTemplate: (i) => ({ value: fillTemplate(i.template, i.values) }),
  whatsappUrl: (i) => ({ value: whatsappUrl(i.phone, i.text) }),
  smsUrl: (i) => ({ value: smsUrl(i.phone, i.text) }),
  toCsv: (i) => ({ value: toCsv(i.records) }),
  dailyPlan: (i) => ({ value: dailyPlan(i.entries, { today: i.today, settings: i.settings, log: i.log, dryRun: i.dryRun }) }),
  paymentEmail: (i) => paymentEmail(i.entry, i.decision, i.settings),
  buildSyncPayload: (i) => buildSyncPayload(i.records, i.settings),
  syncFingerprint: (i) => ({ value: fingerprint(i.value) }),
  checkScriptUrl: (i) => checkScriptUrl(i.url),
  parseScriptReply: (i) => parseScriptReply(i.status, i.body),
  logToHistory: (i) => ({ value: logToHistory(i.rows, { knownLogIds: i.knownLogIds, importedAt: i.importedAt, source: i.source }) }),
  maxLogId: (i) => ({ value: maxLogId(i.entries, i.source) }),
  syncStatus: (i) => syncStatus(i.status),
  countUnread: (i) => ({ value: countUnread(i.entries, i.lastSeen) }),
  joinScreenshotTexts: (i) => ({ value: joinScreenshotTexts(i.texts) }),
  groupReminders: (i) => groupReminders(i.items, i.today),
  summarizeReminders: (i) => summarizeReminders(i.groups),
  reminderGaps: (i) => reminderGaps(i.records, i.settings, i.today),
  followUpResult: (i) => ({ value: followUpResult(i.prev, i.next) }),
  messageValues: (i) => messageValues(i.record, i.settings),
  buildMessage: (i) => buildMessage(i.record, i.kind, i.settings),
  defaultMessageKind: (i) => ({ value: defaultMessageKind(i.record) }),
  messageLabel: (i) => ({ value: messageLabel(i.kind, i.lang) }),
  emailsSentToday: (i) => ({ value: emailsSentToday(i.entries, { today: i.today, offsetMinutes: i.offsetMinutes }) }),
  icsStamp: (i) => ({ value: icsStamp(i.iso) }),
  reminderUid: (i) => ({ value: reminderUid(i.sn, i.reminder) }),
  checkNumberFormat: (i) => checkNumberFormat(i.format),
  certificateNumber: (i) => certificateNumber(i.format, { sn: i.sn, completedOn: i.completedOn }),
  formatLongDate: (i) => ({ value: formatLongDate(i.date) }),
  certificateSettingsProblems: (i) => ({ value: certificateSettingsProblems(i.settings) }),
  buildCertificate: (i) => buildCertificate(i.record, i.settings),
  isLogoDataUrl: (i) => ({ value: isLogoDataUrl(i.value) }),
  geminiRequestSummary: (i) => geminiRequestSummary(i),
  parseGeminiResponse: (i) => parseGeminiResponse(i),
  classifyHttpError: (i) => ({ value: classifyHttpError(i.status, i.body) }),
  normalizeAiResult: (i) => normalizeAiResult(i.data, { courses: i.courses }),
};

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// One text form per value, so two answers are equal only if they are the same data.
// Object keys are sorted; numbers that JSON cannot hold (NaN, Infinity) stay visible.
export function canonical(value) {
  if (value === undefined) return "undefined";
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function readCases(text) {
  let cases;
  try {
    cases = JSON.parse(text);
  } catch (error) {
    return {
      cases: null,
      problem:
        `cases/cases.json is not valid JSON: ${error.message}. ` +
        `Most often a comma is missing between two cases, or there is one too many after the last case.`,
    };
  }
  if (!Array.isArray(cases)) {
    return { cases: null, problem: "cases/cases.json must be a list of cases inside [ ]." };
  }
  return { cases, problem: null };
}

// helpers: name -> function. The self-test passes broken ones on purpose.
export function runCases(helpers = HELPERS, given = null) {
  let cases = given;
  if (!Array.isArray(cases)) {
    let text;
    try {
      text = readFileSync(join(root, "cases", "cases.json"), "utf8");
    } catch (error) {
      return { passed: 0, total: 0, problems: [`cases/cases.json cannot be opened: ${error.message}`], results: [] };
    }
    const read = readCases(text);
    if (read.problem) return { passed: 0, total: 0, problems: [read.problem], results: [] };
    cases = read.cases;
  }
  if (cases.length === 0) {
    return { passed: 0, total: 0, problems: ["cases/cases.json has no cases. A helper with no cases is unchecked."], results: [] };
  }

  const known = Object.keys(helpers).join(", ");
  const problems = [];
  const results = [];
  const seen = new Set();
  let passed = 0;
  cases.forEach((c, index) => {
    const label = c && c.name ? c.name : `case ${index + 1}`;
    const fail = (message, helperName = null) => {
      problems.push(message);
      results.push({ name: label, helper: helperName, passed: false });
    };
    if (!c || typeof c !== "object") {
      fail(`${label}: this entry is not a case. A case looks like { "name": ..., "helper": ..., "input": ..., "expected": ..., "confirmedBy": ... }`);
      return;
    }
    if (!c.name || String(c.name).trim() === "") {
      fail(`${label}: "name" is empty. Every case needs a name, so a failure can be traced.`);
      return;
    }
    if (seen.has(c.name)) {
      fail(`${label}: two cases have this name. Names must be different.`);
      return;
    }
    seen.add(c.name);
    if (!c.confirmedBy || String(c.confirmedBy).trim() === "") {
      fail(`${label}: "confirmedBy" is empty. Who in the business confirmed this answer?`);
      return;
    }
    const helperName = c.helper;
    if (typeof helperName !== "string" || helperName.trim() === "") {
      fail(`${label}: "helper" is missing. Which rule does this case check? Known helpers: ${known}.`);
      return;
    }
    if (!has(helpers, helperName) || typeof helpers[helperName] !== "function") {
      fail(`${label}: "helper" is "${helperName}", which is not a known helper. Known helpers: ${known}.`, helperName);
      return;
    }
    if (!c.input || typeof c.input !== "object") {
      fail(`${label}: "input" is missing.`, helperName);
      return;
    }
    if (!c.expected || typeof c.expected !== "object" || Array.isArray(c.expected) || Object.keys(c.expected).length === 0) {
      fail(`${label}: "expected" is empty. What is the right answer?`, helperName);
      return;
    }
    let actual;
    try {
      actual = helpers[helperName](c.input);
    } catch (error) {
      fail(`${label}: the helper stopped with an error: ${error.message}`, helperName);
      return;
    }
    const isObject = actual !== null && typeof actual === "object" && !Array.isArray(actual);
    const wrong = Object.entries(c.expected).filter(
      ([key, want]) => !isObject || !has(actual, key) || canonical(actual[key]) !== canonical(want),
    );
    if (wrong.length === 0) {
      passed += 1;
      results.push({ name: label, helper: helperName, passed: true });
    } else {
      for (const [key, want] of wrong) {
        const got = isObject && has(actual, key) ? canonical(actual[key]) : "nothing (the helper has no such result)";
        problems.push(`${label}: ${key} should be ${canonical(want)}, the helper says ${got}`);
      }
      results.push({ name: label, helper: helperName, passed: false });
    }
  });
  return { passed, total: cases.length, problems, results };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = runCases();
  console.log(`Real cases: ${result.passed} of ${result.total} correct`);
  for (const p of result.problems) console.log(`  WRONG  ${p}`);
  process.exit(result.problems.length === 0 ? 0 : 1);
}
