// Settings screen: courses, follow-ups, payment emails, how to pay, message wording, certificate.
import { h, clear, toast, formatDateTime } from "./dom.js";
import { state, on, reloadSettings } from "./state.js";
import { normalizeSettings } from "../lib/records.js";
import { CERTIFICATE_PLACEHOLDERS, checkNumberFormat, isLogoDataUrl } from "../lib/certificate.js";
import { saveSettings } from "../lib/store.js";
import * as history from "../lib/history.js";
import { checkScriptUrl } from "../lib/sync.js";
import { testConnection } from "./sync-runner.js";
import { mountSyncStatus } from "./sync-status.js";
import { testKey, aiReasonText } from "../lib/gemini.js";

const DEFAULT_PLACEHOLDERS = [
  ["name", "full name"],
  ["course", "training type"],
  ["amountDue", "unpaid amount in NPR"],
  ["dueDate", "payment due date"],
  ["paymentInstructions", "your How to pay text"],
];
const DESCRIPTIONS = Object.fromEntries(DEFAULT_PLACEHOLDERS);

const TEMPLATES = [
  ["followUp", "Follow-up message", false],
  ["payment", "Payment message", false],
  ["emailSubject", "Payment email subject", true],
  ["emailBody", "Payment email text", false],
];

let panel = null;
let host = null;       // holds the form, replaced on every re-render
let warnings = null;
let status = null;
let form = null;       // element refs for the current render
let loaded = "";       // serialized values when the form was last rendered
let placeholders = DEFAULT_PLACEHOLDERS;
let uid = 0;
let pendingLogo = "";   // logo picked or kept, saved with the form
let stopStatus = null;  // stops the sync status line of the previous render

export function isDirty() {
  return Boolean(form) && serialize() !== loaded;
}

export function onShow() {
  if (!isDirty()) renderForm();
}

export function initSettings(p) {
  panel = p;
  clear(panel);
  host = h("div");
  warnings = h("div", { "aria-live": "polite" });
  status = h("p", { class: "hint", role: "status" });
  panel.append(h("h2", { tabindex: "-1" }, "Settings"), host);
  on("settings-changed", () => { if (!isDirty()) renderForm(); });
  renderForm();
  loadPlaceholders();
}

// Use the placeholder list from the reminders module when it provides one.
async function loadPlaceholders() {
  try {
    const mod = await import("../lib/reminders.js");
    const raw = mod.PLACEHOLDERS ?? mod.placeholders ?? mod.TEMPLATE_PLACEHOLDERS;
    let list = null;
    if (Array.isArray(raw)) {
      list = raw.map((x) => (typeof x === "string" ? [x, DESCRIPTIONS[x] || ""] : [x && x.name, (x && (x.label || x.description)) || ""]));
    } else if (raw && typeof raw === "object") {
      list = Object.entries(raw).map(([k, v]) => [k, typeof v === "string" ? v : (DESCRIPTIONS[k] || "")]);
    }
    list = list && list.filter(([n]) => typeof n === "string" && n !== "").map(([n, d]) => [n.replace(/^\{|\}$/g, ""), d]);
    if (list && list.length) {
      placeholders = list;
      if (!isDirty()) renderForm();
    }
  } catch (_) {
    // The list stays on the built-in words.
  }
}

function fid(name) {
  uid += 1;
  return `settings-${name}-${uid}`;
}

function field(labelText, control, hint) {
  const wrap = h("div", { class: "field" });
  const label = h("label", { for: control.id }, labelText);
  wrap.append(label, control);
  const err = h("p", { class: "field-error", hidden: true, id: control.id + "-error" });
  if (hint) {
    const hintEl = h("p", { class: "hint", id: control.id + "-hint" }, hint);
    wrap.append(hintEl);
    control.setAttribute("aria-describedby", hintEl.id);
  }
  wrap.append(err);
  control._err = err;
  control._hintId = hint ? control.id + "-hint" : "";
  return wrap;
}

function showError(control, msg) {
  control._err.textContent = msg;
  control._err.hidden = !msg;
  if (msg) {
    control.setAttribute("aria-invalid", "true");
    control.setAttribute("aria-describedby", [control._hintId, control._err.id].filter(Boolean).join(" "));
  } else {
    control.removeAttribute("aria-invalid");
    if (control._hintId) control.setAttribute("aria-describedby", control._hintId);
    else control.removeAttribute("aria-describedby");
  }
}

const textInput = (name, value) => h("input", { type: "text", id: fid(name), value: value ?? "", dir: "auto", autocomplete: "off" });
const numInput = (name, value, min) => h("input", { type: "number", id: fid(name), min: String(min), step: "1", inputmode: "numeric", value: value === null || value === undefined ? "" : String(value) });
const area = (name, value, rows = 3, lang) => h("textarea", { id: fid(name), rows: String(rows), dir: "auto", lang, value: value ?? "" });

function renderForm() {
  const s = state.settings;
  clear(host);
  uid = 0;
  form = { courseRows: [], inputs: {} };
  pendingLogo = s.certificate.logo || "";
  const courseList = h("div", { class: "course-list" });
  const courseEmpty = h("p", { class: "hint" }, "No courses yet. Add each course you teach.");
  form.courseList = courseList;
  form.courseEmpty = courseEmpty;

  const renumber = () => {
    courseEmpty.hidden = form.courseRows.length > 0;
  };
  const addCourseRow = (c) => {
    const row = {
      name: textInput("course-name", c.name),
      keywords: textInput("course-keywords", c.keywords.join(", ")),
      duration: textInput("course-duration", c.duration),
      fee: numInput("course-fee", c.fee, 0),
    };
    row.name.required = true;
    const el = h("div", { class: "course-row" },
      field("Name", row.name),
      field("Keywords", row.keywords, "Other words people use for this course, separated by commas. Nepali words are fine."),
      field("Duration", row.duration),
      field("Fee (NPR)", row.fee));
    const removeBtn = h("button", { type: "button", class: "danger", onclick: () => {
      form.courseRows = form.courseRows.filter((r) => r !== row);
      el.remove();
      renumber();
      const next = courseList.querySelector("input");
      (next || addBtn).focus();
    } }, "Remove course");
    const label = () => {
      const idx = form.courseRows.indexOf(row) + 1;
      removeBtn.setAttribute("aria-label", `Remove course ${row.name.value.trim() || idx}`);
    };
    row.name.addEventListener("input", label);
    el.append(removeBtn);
    row.el = el;
    form.courseRows.push(row);
    courseList.append(el);
    label();
    renumber();
    return row;
  };
  const addBtn = h("button", { type: "button", class: "secondary", onclick: () => addCourseRow({ name: "", keywords: [], duration: "", fee: null }).name.focus() }, "Add course");
  s.courses.forEach(addCourseRow);
  renumber();

  const i = form.inputs;
  i.emailsPaused = h("input", { type: "checkbox", id: "settings-emailsPaused", checked: s.emailsPaused === true });
  i.scriptUrl = h("input", { type: "url", id: "settings-script-url", value: s.script.url, autocomplete: "off", spellcheck: "false", inputmode: "url" });
  i.scriptSecret = h("input", { type: "password", id: "settings-script-secret", value: s.script.secret, autocomplete: "off", spellcheck: "false" });
  i.aiKey = h("input", { type: "password", id: "settings-ai-key", value: s.ai.key, autocomplete: "off", spellcheck: "false" });
  i.ownerCopy = h("select", { id: "settings-ownerCopy" },
    [["", "Not chosen"], ["none", "No copy"], ["bcc", "A copy of every email (BCC)"], ["summary", "One summary email after each daily run"]]
      .map(([v, l]) => h("option", { value: v, selected: v === s.ownerCopy }, l)));
  i.followUpDays = numInput("followUpDays", s.followUpDays, 1);
  i.maxFollowUps = numInput("maxFollowUps", s.maxFollowUps, 0);
  i.emailRepeatDays = numInput("emailRepeatDays", s.emailRepeatDays, 1);
  i.emailMaxRepeats = numInput("emailMaxRepeats", s.emailMaxRepeats, 0);
  i.paymentInstructions = area("paymentInstructions", s.paymentInstructions, 4);
  i.certTitle = textInput("certTitle", s.certificate.title);
  i.certBody = area("certBody", s.certificate.body, 6);
  i.certFooter = area("certFooter", s.certificate.footer, 3);
  i.certNumber = textInput("certNumber", s.certificate.numberFormat);
  i.certNumber.setAttribute("dir", "ltr");
  i.certLogo = h("input", { type: "file", id: fid("certLogo"), accept: "image/png,image/jpeg,image/webp" });
  const logoBox = h("div", { class: "logo-box" });
  const drawLogoBox = () => {
    clear(logoBox);
    if (pendingLogo) {
      logoBox.append(
        h("img", { src: pendingLogo, alt: "Current logo", class: "logo-preview" }),
        h("button", { type: "button", class: "secondary", onclick: () => { pendingLogo = ""; i.certLogo.value = ""; drawLogoBox(); } }, "Remove logo"));
    } else {
      logoBox.append(h("p", { class: "hint" }, "No logo."));
    }
  };
  drawLogoBox();
  i.certLogo.addEventListener("change", async () => {
    showError(i.certLogo, "");
    const file = i.certLogo.files && i.certLogo.files[0];
    if (!file) return;
    try {
      pendingLogo = await readLogo(file);
    } catch (err) {
      showError(i.certLogo, err.message);
    }
    drawLogoBox();
  });

  const tplFieldsets = [];
  form.templates = {};
  for (const [key, label, single] of TEMPLATES) {
    const make = (lang) => (single ? textInput(`${key}-${lang}`, s.templates[key][lang]) : area(`${key}-${lang}`, s.templates[key][lang], 4));
    const en = make("en");
    const ne = make("ne");
    ne.setAttribute("lang", "ne");
    form.templates[key] = { en, ne, label };
    tplFieldsets.push(h("div", {}, h("h3", {}, label), field("English", en), field("Nepali", ne)));
  }

  const secretToggle = h("button", { type: "button", class: "secondary", "aria-pressed": "false", "aria-controls": i.scriptSecret.id, onclick: () => {
    const show = i.scriptSecret.type === "password";
    i.scriptSecret.type = show ? "text" : "password";
    secretToggle.textContent = show ? "Hide" : "Show";
    secretToggle.setAttribute("aria-pressed", show ? "true" : "false");
  } }, "Show");
  const testResult = h("p", { class: "hint", id: "settings-script-test", role: "status" });
  const testBtn = h("button", { type: "button", class: "secondary", onclick: async () => {
    testBtn.disabled = true;
    testResult.textContent = "Testing…";
    try {
      const res = await testConnection(i.scriptUrl.value, i.scriptSecret.value);
      if (res.ok) {
        const d = res.data;
        testResult.textContent = `Connected. ${d.entries} on the payment list. `
          + (d.dryRun ? "Test mode is on: emails are recorded, not sent. " : "Emails are sent for real. ")
          + (d.lastRun ? `Last daily run: ${formatDateTime(d.lastRun)}.` : "The daily run has not run yet.")
          + (isDirty() ? " Save settings to use this link." : "");
      } else {
        testResult.textContent = res.message;
      }
    } catch (err) {
      console.error(err);
      testResult.textContent = "The test could not be run.";
    }
    testBtn.disabled = false;
  } }, "Test connection");
  const aiToggle = h("button", { type: "button", class: "secondary", "aria-pressed": "false", "aria-controls": i.aiKey.id, onclick: () => {
    const show = i.aiKey.type === "password";
    i.aiKey.type = show ? "text" : "password";
    aiToggle.textContent = show ? "Hide" : "Show";
    aiToggle.setAttribute("aria-pressed", show ? "true" : "false");
  } }, "Show");
  const aiResult = h("p", { class: "hint", id: "settings-ai-test", role: "status" });
  const aiTestBtn = h("button", { type: "button", class: "secondary", onclick: async () => {
    aiTestBtn.disabled = true;
    aiResult.textContent = "Testing…";
    try {
      const res = await testKey(i.aiKey.value);
      aiResult.textContent = res.ok
        ? "OK. Google accepted this key." + (isDirty() ? " Save settings to use it." : "")
        : `Not working: ${aiReasonText(res.reason)}.`;
    } catch (err) {
      console.error(err);
      aiResult.textContent = "The test could not be run.";
    }
    aiTestBtn.disabled = false;
  } }, "Test key");
  const aiFieldset = h("fieldset", {}, h("legend", {}, "AI reading (Google Gemini)"),
    h("p", { class: "hint" }, "Messages and screenshots you read with AI are sent to Google Gemini. On Google's free tier, Google may use them to improve its services. Without a key, the app reads messages with built-in rules instead."),
    field("Gemini key", i.aiKey, "The key stays on this device. It is left out of backups."),
    h("div", { class: "actions" }, aiToggle, aiTestBtn),
    aiResult);

  const scriptFieldset = h("fieldset", {}, h("legend", {}, "Email script"),
    h("p", { class: "hint" }, "Payment emails are sent by a small script in your own Google account. The setup guide (apps-script/SETUP.md) takes about 10 minutes."),
    field("Script link", i.scriptUrl, "The Web app URL from the setup guide, step 6. It ends in /exec."),
    field("Secret key", i.scriptSecret, "From the setup guide, step 3."),
    h("div", { class: "actions" }, secretToggle),
    h("div", { class: "actions" }, testBtn),
    testResult,
    field("Copy of each email to you", i.ownerCopy, "Copies go to the Google account that runs the email script."));
  if (stopStatus) stopStatus();
  stopStatus = mountSyncStatus(scriptFieldset, { mode: "full" }).stop;

  const dl = h("dl", {}, placeholders.map(([n, d]) => [h("dt", {}, `{${n}}`), h("dd", {}, d)]));

  form.el = h("form", { id: "settings-form", novalidate: true, onsubmit: onSubmit },
    h("fieldset", {}, h("legend", {}, "Courses"),
      h("p", { class: "hint" }, "Your training courses. The helper uses the name and keywords to recognise the course in a message, and the fee to fill in new registrations."),
      courseEmpty, courseList, h("div", { class: "actions" }, addBtn)),
    h("fieldset", {}, h("legend", {}, "Follow-ups"),
      field("Follow-up after how many days", i.followUpDays),
      field("Number of follow-ups before stopping", i.maxFollowUps)),
    h("fieldset", {}, h("legend", {}, "Payment emails"),
      h("div", { class: "field" },
        h("div", { class: "check" }, i.emailsPaused, h("label", { for: i.emailsPaused.id }, "Pause all payment emails")),
        h("p", { class: "hint" }, "While this is ticked, the email script sends no payment emails. It takes effect at the next sync.")),
      field("Days between repeat emails", i.emailRepeatDays),
      field("Number of repeat emails", i.emailMaxRepeats)),
    aiFieldset,
    scriptFieldset,
    h("fieldset", {}, h("legend", {}, "How to pay"),
      field("Payment instructions", i.paymentInstructions, "Bank account, eSewa or Khalti details, exactly as you want people to see them.")),
    h("fieldset", {}, h("legend", {}, "Message wording"),
      h("div", { class: "help-box" },
        h("p", {}, "You can use these words in curly brackets. The app replaces them with the person's details:"), dl),
      tplFieldsets),
    h("fieldset", {}, h("legend", {}, "Certificate"),
      h("p", { class: "hint" }, "The completion certificate needs a title and a main text. Until both are filled in, the certificate page says what is missing."),
      field("Title", i.certTitle, "Required. Printed at the top of each certificate."),
      field("Main text", i.certBody, "Required. Printed under the trainee's name."),
      h("div", { class: "help-box" },
        h("p", {}, "In the title, main text and footer you can use these words in curly brackets:"),
        h("dl", {}, CERTIFICATE_PLACEHOLDERS.map(([n, d]) => [h("dt", {}, `{${n}}`), h("dd", {}, d)]))),
      field("Footer", i.certFooter, "Optional. Printed at the bottom of each certificate."),
      field("Certificate number format", i.certNumber, "Optional. Leave it empty to use the SN. You can use {sn}, {sn:4} (the SN with at least 4 digits) and {year} (the year of completion)."),
      field("Logo", i.certLogo, "Optional. PNG, JPG or WebP. Large pictures are made smaller."),
      logoBox),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, "Save settings"), status),
    warnings,
    h("button", { type: "submit", class: "primary save-float" }, "Save settings"));
  host.append(form.el);
  form.el.addEventListener("input", () => { status.textContent = ""; });
  loaded = serialize();
}

async function readLogo(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Pick a PNG, JPG or WebP picture.");
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch (_) { throw new Error("This picture could not be opened. Try another file."); }
  const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (bitmap.close) bitmap.close();
  let url = canvas.toDataURL(file.type === "image/jpeg" ? "image/jpeg" : "image/png", 0.9);
  if (!isLogoDataUrl(url)) url = canvas.toDataURL("image/jpeg", 0.85);
  if (!isLogoDataUrl(url)) throw new Error("This picture is too large. Pick a smaller one.");
  return url;
}

function raw() {
  const i = form.inputs;
  return {
    courses: form.courseRows.map((r) => ({
      name: r.name.value, keywords: r.keywords.value, duration: r.duration.value, fee: r.fee.value,
    })),
    followUpDays: i.followUpDays.value, maxFollowUps: i.maxFollowUps.value,
    emailRepeatDays: i.emailRepeatDays.value, emailMaxRepeats: i.emailMaxRepeats.value,
    paymentInstructions: i.paymentInstructions.value,
    emailsPaused: i.emailsPaused.checked, scriptUrl: i.scriptUrl.value, scriptSecret: i.scriptSecret.value, aiKey: i.aiKey.value, ownerCopy: i.ownerCopy.value,
    templates: Object.fromEntries(Object.entries(form.templates).map(([k, t]) => [k, { en: t.en.value, ne: t.ne.value }])),
    certificate: { title: i.certTitle.value, body: i.certBody.value, footer: i.certFooter.value, numberFormat: i.certNumber.value, logo: pendingLogo },
  };
}

function serialize() {
  return JSON.stringify(raw());
}

function clearErrors() {
  const all = form.el.querySelectorAll("input, textarea");
  all.forEach((c) => { if (c._err) showError(c, ""); });
}

function parseInteger(control, min) {
  const t = control.value.trim();
  if (t === "") return { value: null };
  const n = Number(t);
  if (!Number.isInteger(n) || n < min) return { error: "Use a whole number, or leave it empty." };
  return { value: n };
}

function onSubmit(e) {
  e.preventDefault();
  save().catch((err) => {
    console.error(err);
    toast("Settings could not be saved. " + (err.message || ""));
  });
}

async function save() {
  clearErrors();
  const problems = [];       // [control, message]
  const r = raw();
  const courses = [];
  const seen = new Set();
  form.courseRows.forEach((row) => {
    const name = row.name.value.trim();
    const kw = row.keywords.value.split(/[,،]/).map((k) => k.trim()).filter(Boolean);
    const duration = row.duration.value.trim();
    const feeText = row.fee.value.trim();
    if (name === "" && kw.length === 0 && duration === "" && feeText === "") return;
    if (name === "") { problems.push([row.name, "Give this course a name or remove it."]); return; }
    const key = name.toLowerCase();
    if (seen.has(key)) problems.push([row.name, "Two courses have the same name."]);
    seen.add(key);
    let fee = null;
    if (feeText !== "") {
      fee = Number(feeText);
      if (!Number.isFinite(fee) || fee < 0) { problems.push([row.fee, "Fee must be a number of rupees, 0 or more."]); fee = null; }
    }
    courses.push({ name, keywords: kw, duration, fee });
  });
  const i = form.inputs;
  const ints = {};
  for (const [key, min] of [["followUpDays", 1], ["maxFollowUps", 0], ["emailRepeatDays", 1], ["emailMaxRepeats", 0]]) {
    const res = parseInteger(i[key], min);
    if (res.error) problems.push([i[key], res.error]);
    else ints[key] = res.value;
  }
  const nf = checkNumberFormat(i.certNumber.value);
  if (!nf.ok) problems.push([i.certNumber, nf.problem]);
  const link = i.scriptUrl.value.trim();
  const key = i.scriptSecret.value.trim();
  const linkCheck = checkScriptUrl(link);
  if (link !== "" && !linkCheck.ok) problems.push([i.scriptUrl, linkCheck.problem]);
  if (link !== "" && key === "") problems.push([i.scriptSecret, "Paste the secret key too."]);
  if (problems.length) {
    problems.forEach(([c, m]) => showError(c, m));
    problems[0][0].focus();
    return;
  }

  const next = normalizeSettings({
    ...state.settings,
    courses,
    ...ints,
    paymentInstructions: r.paymentInstructions,
    templates: r.templates,
    certificate: r.certificate,
    emailsPaused: i.emailsPaused.checked,
    ownerCopy: i.ownerCopy.value,
    script: { url: linkCheck.url, secret: key },
    ai: { key: i.aiKey.value.trim() },
    lastBackup: state.settings.lastBackup,
  });
  const unknown = findUnknownWords(next.templates);
  await saveSettings(next);
  try { await history.log({ type: "system", action: "settings.saved" }); } catch (e) { console.error(e); }
  await reloadSettings();
  renderForm();
  showWarnings(unknown);
  status.textContent = "Saved.";
  toast("Settings saved.");
}

function findUnknownWords(templates) {
  const known = new Set(placeholders.map(([n]) => n));
  const out = [];
  for (const [key, label] of TEMPLATES.map(([k, l]) => [k, l])) {
    for (const [lang, langName] of [["en", "English"], ["ne", "Nepali"]]) {
      const text = templates[key][lang];
      for (const m of text.matchAll(/\{(\w+)\}/g)) {
        if (!known.has(m[1])) out.push(`Unknown word {${m[1]}} in ${label} (${langName}). It will not be replaced.`);
      }
    }
  }
  return out;
}

function showWarnings(list) {
  clear(warnings);
  if (!list.length) return;
  warnings.append(h("ul", { class: "warn-list" }, [...new Set(list)].map((t) => h("li", {}, t))));
}
