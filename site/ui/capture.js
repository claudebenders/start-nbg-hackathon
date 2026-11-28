// Capture screen: paste text, read details, check the form, save.
import { h, clear, localToday, toast } from "./dom.js";
import { state, emit, reloadRecords } from "./state.js";
import { renderRecordForm, SOURCE_LABELS } from "./record-form.js";
import { parseRegistration } from "../lib/parser.js";
import { normalizeRecord } from "../lib/records.js";
import { extractWithAI, aiReasonText } from "../lib/gemini.js";
import { addRecord, requestPersistence } from "../lib/store.js";
import * as history from "../lib/history.js";

const sources = [];
let root = null;
let textArea, errorEl, step1, step2, sourcesRow, sourceHost;
let currentSource = "text";
let formApi = null;
let reviewOpen = false;
let reading = false;

export function registerCaptureSource({ id, label, mount }) {
  sources.push({ id, label, mount });
  if (root) renderSources();
}

export function hasUnsavedReview() {
  return reviewOpen;
}

export function onShow() {}

function renderSources() {
  stopActiveSource();
  if (sourcesRow) { sourcesRow.remove(); sourcesRow = null; }
  if (sourceHost) { sourceHost.remove(); sourceHost = null; }
  if (sources.length === 0) return;
  sourcesRow = h("div", { class: "capture-sources actions" }, sources.map((s) =>
    h("button", { type: "button", class: "secondary", dataset: { source: s.id }, "aria-pressed": "false",
      onclick: () => openSource(s.id) }, s.label)));
  sourceHost = h("div", { class: "capture-source-host" });
  step1.insertBefore(sourcesRow, textArea.previousElementSibling);
  step1.insertBefore(sourceHost, textArea.previousElementSibling);
}

let activeCleanup = null;
let activeSourceId = null;

function stopActiveSource() {
  const fn = activeCleanup;
  activeCleanup = null;
  activeSourceId = null;
  if (sourcesRow) sourcesRow.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", "false"));
  if (typeof fn === "function") { try { fn(); } catch (e) { console.error(e); } }
}

function openSource(id) {
  const s = sources.find((x) => x.id === id);
  if (!s || !sourceHost) return false;
  stopActiveSource();
  clear(sourceHost);
  activeSourceId = id;
  sourcesRow.querySelectorAll("button").forEach((b) =>
    b.setAttribute("aria-pressed", b.dataset.source === id ? "true" : "false"));
  const result = s.mount(sourceHost, sourceContext);
  if (typeof result === "function") activeCleanup = result;
  return true;
}

export function openCaptureSource(id) { return openSource(id); }

export function stopCaptureSources() { stopActiveSource(); }

const sourceContext = {
  useText,
  putText,
  getText: () => textArea.value,
  focusText: () => textArea.focus(),
  showText: () => textArea.scrollIntoView({ block: "center", behavior: "smooth" }),
  aiAvailable,
  useAiResult,
};

// True when a Gemini key is saved on this device and the phone is online.
function aiAvailable() {
  const key = state.settings && state.settings.ai ? state.settings.ai.key : "";
  return typeof key === "string" && key.trim() !== "" && navigator.onLine !== false;
}

// The screenshot source read the pictures with AI: show the review form straight away.
function useAiResult(result, transcript) {
  textArea.value = transcript || "";
  currentSource = "screenshot";
  errorEl.hidden = true;
  const { unsure, transcript: _t, ...fields } = result;
  openReview(fields, Array.isArray(unsure) ? unsure : [], textArea.value, "", { ai: true });
}

function putText(text, source) {
  textArea.value = String(text == null ? "" : text);
  currentSource = source === "screenshot" || source === "voice" ? source : "text";
  errorEl.hidden = true;
}

const pendingHints = [];
export function addCaptureHint(text) {
  if (!textArea) { pendingHints.push(text); return; }
  textArea.after(h("p", { class: "hint capture-hint" }, text));
}

function useText(text, source) {
  textArea.value = text;
  currentSource = source === "screenshot" || source === "voice" ? source : "text";
  readDetails();
}

export function initCapture(panel) {
  root = panel;
  clear(panel);
  textArea = h("textarea", { id: "capture-text", rows: "8", dir: "auto", spellcheck: "false" });
  errorEl = h("p", { id: "capture-error", class: "error", role: "alert", hidden: true });
  step1 = h("div", { class: "capture-step1" },
    h("p", { class: "lead" }, "Paste a chat message or type your call notes. The helper fills in the form for you to check."),
    h("label", { for: "capture-text" }, "Message or notes"),
    textArea,
    errorEl,
    h("div", { class: "actions" },
      h("button", { type: "button", class: "primary", onclick: readDetails }, "Read details"),
      h("button", { type: "button", class: "secondary", onclick: () => openReview({}, [], "", "") }, "Fill in by hand"),
      h("button", { type: "button", class: "link", onclick: clearAll }, "Clear")));
  step2 = h("div", { class: "capture-step2", hidden: true });
  panel.append(h("h2", { tabindex: "-1" }, "Capture a registration"), step1, step2);
  renderSources();
  while (pendingHints.length > 0) addCaptureHint(pendingHints.shift());
}

function clearAll() {
  stopActiveSource();
  textArea.value = "";
  currentSource = "text";
  errorEl.hidden = true;
  textArea.focus();
}

async function readDetails() {
  if (reading) return;
  stopActiveSource();
  errorEl.hidden = true;
  const text = textArea.value;
  if (text.trim() === "") {
    errorEl.textContent = "Paste or type a message first.";
    errorEl.hidden = false;
    textArea.focus();
    return;
  }
  let by = { ai: false, reason: "no-key" };
  let ai = null;
  if (aiAvailable()) {
    reading = true;
    errorEl.textContent = "Reading with AI…";
    errorEl.hidden = false;
    errorEl.setAttribute("role", "status");
    try {
      ai = await extractWithAI({ text, settings: state.settings });
    } catch (e) {
      console.error(e);
      ai = { ok: false, reason: "bad-answer" };
    }
    errorEl.hidden = true;
    errorEl.setAttribute("role", "alert");
    reading = false;
  } else if (state.settings && state.settings.ai && state.settings.ai.key && navigator.onLine === false) {
    by = { ai: false, reason: "offline" };
  }
  if (ai && ai.ok) {
    const { unsure: u, transcript: _t, ...fields } = ai.result;
    openReview({ ...fields, status: "inquired" }, Array.isArray(u) ? u : [], text, "", { ai: true });
    return;
  }
  if (ai) by = { ai: false, reason: ai.reason };
  let draft;
  let unsure;
  let notice = "";
  let status = "inquired";
  try {
    const parsed = parseRegistration(text, { courses: state.settings.courses });
    const { unsure: u, ...fields } = parsed || {};
    draft = fields;
    unsure = Array.isArray(u) ? u : [];
    status = fields.status || "inquired";
  } catch (e) {
    console.error(e);
    draft = { remarks: text };
    unsure = ["fullName"];
    notice = "The helper could not read this message. The full text is in Remarks.";
  }
  openReview({ ...draft, status }, unsure, text, notice, by);
}

function openReview(draftFields, unsure, originalText, notice, by = null) {
  const draft = normalizeRecord({
    ...draftFields,
    status: draftFields.status || "inquired",
    source: currentSource,
    emailConfirmed: false,
    payments: [],
    createdAt: "",
    statusDates: {},
  });
  reviewOpen = true;
  step1.hidden = true;
  step2.hidden = false;
  clear(step2);
  const formHost = h("div");
  const source = draft.source;
  step2.append(
    h("h3", { tabindex: "-1" }, "Check the details"),
    by ? h("p", { class: "notice ai-status", role: "status" }, by.ai
      ? "Read with AI (Gemini). Check every field before you save."
      : `Read without AI: ${aiReasonText(by.reason)}. Check every field carefully.`) : null,
    notice ? h("p", { class: "notice", role: "status" }, notice) : null,
    originalText ? h("details", {}, h("summary", {}, "Original message"), h("pre", { class: "original", dir: "auto" }, originalText)) : null,
    formHost,
    h("div", { class: "actions" },
      h("button", { type: "button", class: "secondary", onclick: backToMessage }, "Back to the message")));
  formApi = renderRecordForm(formHost, {
    record: draft,
    settings: state.settings,
    mode: "new",
    unsure,
    saveLabel: "Save registration",
    onCancel: backToMessage,
    onSave: (values) => saveRecord(values, source, by),
  });
  formApi.focusFirstProblem();
}

function backToMessage() {
  if (formApi && formApi.isDirty() && !confirm("Leave this form? The details you changed here will be lost.")) return;
  closeReview();
  textArea.focus();
}

function closeReview() {
  reviewOpen = false;
  formApi = null;
  clear(step2);
  step2.hidden = true;
  step1.hidden = false;
}

async function saveRecord(values, source, by) {
  const today = localToday();
  const first = state.records.length === 0;
  const saved = await addRecord({ ...values, source, createdAt: today, statusDates: { [values.status]: today } });
  try {
    await history.log({
      type: "records", action: "record.created", sn: saved.sn, name: saved.fullName,
      result: (SOURCE_LABELS[source] || SOURCE_LABELS.text) + (by ? (by.ai ? ", read with AI" : ", read by rules") : ""),
    });
  } catch (e) { console.error(e); }
  if (first) requestPersistence().catch(() => {});
  await reloadRecords();
  textArea.value = "";
  currentSource = "text";
  errorEl.hidden = true;
  stopActiveSource();
  if (sourceHost) clear(sourceHost);
  closeReview();
  toast("Saved as SN " + saved.sn + ".");
  emit("navigate", { tab: "registrations", sn: saved.sn, highlight: true });
}
