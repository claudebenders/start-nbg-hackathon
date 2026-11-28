// Registrations screen: list, filters, inline editor, payments, export, backup, restore.
import { h, clear, localToday, nowIso, formatNpr, toast, downloadText } from "./dom.js";
import { state, on, emit, reloadRecords, reloadSettings } from "./state.js";
import { renderRecordForm } from "./record-form.js";
import { amountDue } from "../lib/payments.js";
import { certificateSettingsProblems } from "../lib/certificate.js";
import { toCsv } from "../lib/csv.js";
import {
  filterRecords, applyStatusChange, addPayment, removePayment, totalPaid,
  backupDue, validateBackup,
} from "../lib/records.js";
import {
  getRecord, putRecord, deleteRecord, exportBackup, importBackup, saveSettings,
} from "../lib/store.js";
import * as history from "../lib/history.js";
import { openMessageDialog } from "./messages.js";
import { mountSyncStatus } from "./sync-status.js";
import { afterRestore } from "./sync-runner.js";

const BOM = "﻿";
const FIELD_LABELS = {
  fullName: "Full name", phone: "Phone", email: "Email", emailConfirmed: "Email confirmed",
  address: "Address", trainingType: "Training type", duration: "Duration", fee: "Fee",
  dueDate: "Payment due date", nextFollowUp: "Next follow-up date", lang: "Message language",
  remarks: "Remarks", emailsPaused: "Emails paused",
};
const STATUS_LABELS = { inquired: "Inquired", enrolled: "Enrolled", completed: "Completed" };

const filters = { query: "", status: "", trainingType: "", unpaidOnly: false };
let editor = null;       // { sn, row, host, api, record }
let flashSn = null;
let pending = null;      // { sn, highlight } waiting for the tab to be visible
let typeKey = "";
let el = {};
let dialog = null;

async function safeLog(entry) {
  try { await history.log(entry); } catch (e) { console.error(e); }
}

export function hasOpenEditorChanges() {
  return Boolean(editor && editor.api && editor.api.isDirty());
}

export function initRegistrations(panel) {
  clear(panel);
  el.bannerText = h("p");
  el.bannerBtn = h("button", { type: "button", class: "primary", onclick: downloadBackup }, "Download backup now");
  el.banner = h("div", { id: "backup-banner", class: "banner", role: "status", hidden: true }, el.bannerText, el.bannerBtn);

  el.search = h("input", { type: "search", id: "reg-search", autocomplete: "off", dir: "auto" });
  el.status = h("select", { id: "reg-status" },
    h("option", { value: "" }, "All statuses"),
    h("option", { value: "inquired" }, "Inquired"),
    h("option", { value: "enrolled" }, "Enrolled"),
    h("option", { value: "completed" }, "Completed"));
  el.type = h("select", { id: "reg-type" });
  el.unpaid = h("input", { type: "checkbox", id: "reg-unpaid" });
  el.toolbar = h("div", { class: "toolbar" },
    h("div", {}, h("label", { for: "reg-search" }, "Search"), el.search),
    h("div", {}, h("label", { for: "reg-status" }, "Status"), el.status),
    h("div", {}, h("label", { for: "reg-type" }, "Training type"), el.type),
    h("label", { class: "check" }, el.unpaid, "Unpaid only"));
  for (const c of [el.search, el.status, el.type, el.unpaid]) {
    c.addEventListener("input", readFilters);
    c.addEventListener("change", readFilters);
  }

  el.count = h("p", { id: "reg-count", "aria-live": "polite" });
  el.file = h("input", { type: "file", id: "restore-file", accept: ".json,application/json", hidden: true });
  el.file.addEventListener("change", onRestoreFile);
  el.exportBtn = h("button", { type: "button", class: "secondary", onclick: exportCsv }, "Export CSV");
  el.backupBtn = h("button", { type: "button", class: "secondary", onclick: downloadBackup }, "Download backup");
  el.certBtn = h("button", { type: "button", class: "secondary", onclick: openCertificateDialog }, "Prepare certificates");
  el.restoreBtn = h("button", { type: "button", class: "secondary", onclick: () => el.file.click() }, "Restore from backup");
  el.restoreError = h("p", { class: "error", role: "alert", hidden: true });
  el.hint = h("p", { class: "hint" }, "Export and backup always include every registration, not only the ones shown.");
  el.actions = h("div", { class: "actions" }, el.exportBtn, el.backupBtn, el.certBtn, el.restoreBtn, el.file);

  el.tbody = h("tbody");
  el.table = h("table", { class: "reg-table" },
    h("caption", { class: "visually-hidden" }, "Registrations"),
    h("thead", {}, h("tr", {},
      ["SN", "Full name", "Phone", "Training type", "Status", "Fee", "Paid", "Unpaid"].map((t) => h("th", { scope: "col" }, t)),
      h("th", { scope: "col" }, h("span", { class: "visually-hidden" }, "Actions")))),
    el.tbody);
  el.empty = h("div", { id: "reg-empty", class: "empty", hidden: true });

  const syncHost = h("div", { class: "sync-host" });
  panel.append(
    h("h2", { tabindex: "-1" }, "Registrations"),
    el.banner, syncHost, el.toolbar, el.count, el.actions, el.restoreError, el.hint, el.table, el.empty);

  mountSyncStatus(syncHost, { mode: "compact" });
  on("records-changed", () => { render(); updateBanner(); });
  on("settings-changed", () => { render(); updateBanner(); });
  on("navigate", (d) => {
    if (d && d.tab === "registrations" && d.sn !== undefined) goToRecord(d.sn, Boolean(d.highlight));
  });
  render();
  updateBanner();
}

export function onShow() {
  render();
  updateBanner();
  if (pending) {
    const { sn, highlight } = pending;
    pending = null;
    if (!highlight) openEditor(sn);
    const target = editor && editor.sn === sn && !highlight ? editor.row : el.tbody.querySelector(`tr[data-sn="${sn}"]`);
    if (highlight) {
      flashSn = sn;
      render();
    }
    const row = el.tbody.querySelector(`tr[data-sn="${sn}"]`);
    const scrollTo = highlight ? row : target;
    if (scrollTo && scrollTo.scrollIntoView) scrollTo.scrollIntoView({ block: "center" });
    if (highlight) setTimeout(() => { flashSn = null; const r = el.tbody.querySelector(`tr[data-sn="${sn}"]`); if (r) r.classList.remove("flash"); }, 2000);
  }
}

function goToRecord(sn, highlight) {
  resetFilters();
  if (!state.records.some((r) => r.sn === sn)) {
    toast("That registration has been deleted.");
    return;
  }
  pending = { sn, highlight };
  render();
}

function resetFilters() {
  filters.query = ""; filters.status = ""; filters.trainingType = ""; filters.unpaidOnly = false;
  el.search.value = ""; el.status.value = ""; el.type.value = ""; el.unpaid.checked = false;
}

function readFilters() {
  filters.query = el.search.value;
  filters.status = el.status.value;
  filters.trainingType = el.type.value;
  filters.unpaidOnly = el.unpaid.checked;
  render();
}

function updateTypeOptions() {
  const courses = (state.settings && state.settings.courses.map((c) => c.name)) || [];
  const extra = [...new Set(state.records.map((r) => r.trainingType).filter((t) => t && !courses.includes(t)))];
  const key = JSON.stringify([courses, extra]);
  if (key === typeKey) return;
  typeKey = key;
  const keep = el.type.value;
  clear(el.type);
  el.type.append(
    h("option", { value: "" }, "All training types"),
    courses.map((c) => h("option", { value: c }, c)),
    extra.map((c) => h("option", { value: c }, c)),
    h("option", { value: "__none__" }, "No training type"));
  const all = ["", ...courses, ...extra, "__none__"];
  el.type.value = all.includes(keep) ? keep : "";
  filters.trainingType = el.type.value;
}

function updateBanner() {
  const today = localToday();
  const due = state.settings && backupDue(state.settings, state.records.length, today);
  el.banner.hidden = !due;
  if (due) {
    const last = state.settings.lastBackup;
    el.bannerText.textContent = last
      ? `Your last backup was on ${last}. Make a new one so you do not lose data.`
      : "You have not made a backup yet. Your registrations are only on this phone.";
  }
}

function cell(label, ...children) {
  return h("td", { dataset: { label } }, ...children);
}

function render() {
  if (!el.tbody) return;
  updateTypeOptions();
  const total = state.records.length;
  const hasAny = total > 0;
  el.toolbar.hidden = !hasAny;
  el.exportBtn.hidden = !hasAny;
  el.backupBtn.hidden = !hasAny;
  el.certBtn.hidden = !state.records.some((r) => r.status === "completed");
  el.hint.hidden = !hasAny;
  el.count.hidden = !hasAny;

  if (editor && !state.records.some((r) => r.sn === editor.sn)) editor = null;

  let rows = filterRecords(state.records, filters);
  if (editor && !rows.some((r) => r.sn === editor.sn)) {
    const rec = state.records.find((r) => r.sn === editor.sn);
    rows = [...rows, rec].sort((a, b) => b.sn - a.sn);
  }
  el.count.textContent = `Showing ${rows.length} of ${total} registrations`;

  clear(el.tbody);
  el.empty.hidden = true;
  el.table.hidden = rows.length === 0;
  if (!hasAny) {
    clear(el.empty);
    el.empty.append(
      h("p", {}, "No registrations yet. Paste a message on the Capture tab."),
      h("button", { type: "button", class: "primary", onclick: () => emit("navigate", { tab: "capture" }) }, "Go to Capture"));
    el.empty.hidden = false;
    return;
  }
  if (rows.length === 0) {
    clear(el.empty);
    el.empty.append(
      h("p", {}, "No registrations match your search and filters."),
      h("button", { type: "button", class: "secondary", onclick: () => { resetFilters(); render(); } }, "Clear filters"));
    el.empty.hidden = false;
    return;
  }

  for (const r of rows) {
    const due = amountDue(r);
    const open = editor && editor.sn === r.sn;
    const tr = h("tr", { dataset: { sn: String(r.sn) }, class: flashSn === r.sn ? "flash" : "" },
      cell("SN", String(r.sn)),
      cell("Full name", r.fullName),
      cell("Phone", r.phone),
      cell("Training type", r.trainingType),
      cell("Status", h("span", { class: "badge status-" + r.status }, STATUS_LABELS[r.status] || r.status)),
      cell("Fee", r.fee === null ? "Not set" : formatNpr(r.fee)),
      cell("Paid", formatNpr(totalPaid(r))),
      cell("Unpaid", typeof due === "number" ? formatNpr(due) : ""),
      h("td", { class: "actions-cell" }, h("div", { class: "row-actions" },
        h("button", {
          type: "button", class: "secondary", "aria-expanded": open ? "true" : "false",
          "aria-controls": "editor-" + r.sn,
          "aria-label": `Edit SN ${r.sn}, ${r.fullName}`,
          onclick: () => (open ? cancelEditor() : openEditor(r.sn)),
        }, "Edit"),
        h("button", {
          type: "button", class: "secondary", "aria-label": `Record payment for SN ${r.sn}, ${r.fullName}`,
          onclick: () => openPaymentDialog(r.sn),
        }, "Record payment"),
        h("button", {
          type: "button", class: "secondary", "aria-label": `Message for SN ${r.sn}, ${r.fullName}`,
          onclick: () => openMessageDialog(r),
        }, "Message"))));
    el.tbody.append(tr);
    if (open) el.tbody.append(editor.row);
  }
}

// ---------- editor ----------

function cancelEditor() {
  if (!editor) return true;
  if (editor.api.isDirty() && !confirm(`Discard your changes to SN ${editor.sn}?`)) return false;
  editor = null;
  render();
  return true;
}

function openEditor(sn) {
  if (editor && editor.sn === sn) return;
  if (editor && !cancelEditor()) return;
  const rec = state.records.find((r) => r.sn === sn);
  if (!rec) return;
  const host = h("div");
  const row = h("tr", { class: "editor-row", id: "editor-" + sn }, h("td", { colspan: "9" }, host));
  editor = { sn, row, host, api: null, record: rec };
  buildEditor();
  row.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); cancelEditor(); }
  });
  render();
  const first = host.querySelector("input, select, textarea");
  if (first) first.focus();
}

function buildEditor() {
  const rec = state.records.find((r) => r.sn === editor.sn);
  editor.record = rec;
  const sn = rec.sn;
  const extra = [
    ...(rec.status === "completed" ? [h("button", { type: "button", class: "secondary", onclick: () => openCertificates([sn]) }, "Prepare certificate")] : []),
    h("button", { type: "button", class: "secondary", onclick: () => openPaymentDialog(sn) }, "Record payment"),
    h("button", { type: "button", class: "danger", onclick: () => deleteRegistration(sn) }, "Delete registration"),
  ];
  editor.api = renderRecordForm(editor.host, {
    record: rec,
    settings: state.settings,
    mode: "edit",
    saveLabel: "Save changes",
    onCancel: cancelEditor,
    onSave: saveEdit,
    onRemovePayment: (i) => removeOnePayment(sn, rec, i),
    extraActions: extra,
  });
}

async function saveEdit(values) {
  const sn = editor.sn;
  const stored = await getRecord(sn);
  if (!stored) throw new Error("This registration no longer exists.");
  const today = localToday();
  let next = { ...values, payments: stored.payments, statusDates: stored.statusDates };
  const statusChanged = values.status !== stored.status;
  if (statusChanged) next = applyStatusChange({ ...next, status: stored.status }, values.status, today);
  const changed = Object.keys(FIELD_LABELS).filter((k) => JSON.stringify(stored[k]) !== JSON.stringify(next[k]));
  await putRecord(next);
  if (statusChanged) {
    await safeLog({ type: "records", action: "record.statusChanged", sn, name: next.fullName, result: `${STATUS_LABELS[stored.status].toLowerCase()} → ${STATUS_LABELS[next.status].toLowerCase()}` });
  }
  if (changed.length) {
    await safeLog({ type: "records", action: "record.edited", sn, name: next.fullName, result: changed.map((k) => FIELD_LABELS[k]).join(", ") });
  }
  editor = null;
  flashSn = sn;
  await reloadRecords();
  toast("Changes saved.");
  setTimeout(() => { flashSn = null; const r = el.tbody.querySelector(`tr[data-sn="${sn}"]`); if (r) r.classList.remove("flash"); }, 2000);
}

async function removeOnePayment(sn, shown, index) {
  const stored = await getRecord(sn);
  if (!stored) return;
  const a = shown.payments[index];
  const b = stored.payments[index];
  if (!a || !b || a.amount !== b.amount || a.date !== b.date) {
    toast("The payments changed. Close the editor and open it again.");
    return;
  }
  const dirty = editor && editor.api.isDirty();
  const warn = dirty ? " Unsaved changes in the form will be lost." : "";
  if (!confirm(`Remove the payment of ${formatNpr(b.amount)} on ${b.date}?${warn}`)) return;
  await putRecord(removePayment(stored, index));
  await safeLog({ type: "records", action: "payment.removed", sn, name: stored.fullName, result: `${formatNpr(b.amount)} on ${b.date}` });
  await reloadRecords();
  if (editor && editor.sn === sn) {
    clear(editor.host);
    buildEditor();
  }
  toast("Payment removed.");
}

async function deleteRegistration(sn) {
  const rec = state.records.find((r) => r.sn === sn);
  if (!rec) return;
  if (!confirm(`Delete SN ${sn}, ${rec.fullName}? This cannot be undone. SN ${sn} will not be used again.`)) return;
  await deleteRecord(sn);
  await safeLog({ type: "records", action: "record.deleted", sn, name: rec.fullName });
  if (editor && editor.sn === sn) editor = null;
  await reloadRecords();
  toast("Deleted.");
}

// ---------- payment dialog ----------

function ensureDialog() {
  if (dialog) return dialog;
  const d = {};
  d.title = h("h3");
  d.summary = h("p");
  d.amount = h("input", { type: "number", min: "1", step: "1", inputmode: "numeric", required: true });
  d.date = h("input", { type: "date", required: true });
  d.error = h("p", { class: "error", role: "alert", hidden: true });
  d.save = h("button", { type: "submit", class: "primary" }, "Save payment");
  d.cancel = h("button", { type: "button", onclick: () => d.el.close() }, "Cancel");
  d.form = h("form", { method: "dialog", novalidate: true },
    d.title, d.summary,
    h("label", {}, "Amount (NPR)", d.amount),
    h("label", {}, "Date paid", d.date),
    d.error,
    h("div", { class: "dialog-actions" }, d.cancel, d.save));
  d.el = h("dialog", { id: "payment-dialog" }, d.form);
  d.form.addEventListener("submit", onPaymentSubmit);
  document.body.append(d.el);
  dialog = d;
  return d;
}

function summaryText(rec) {
  const due = amountDue(rec);
  if (rec.fee === null || typeof due !== "number") return "No fee set for this person, so the unpaid amount cannot be worked out.";
  return `Fee ${formatNpr(rec.fee)} · Paid ${formatNpr(totalPaid(rec))} · Unpaid ${formatNpr(due)}`;
}

function openPaymentDialog(sn) {
  const rec = state.records.find((r) => r.sn === sn);
  if (!rec) return;
  const d = ensureDialog();
  d.sn = sn;
  d.title.textContent = `Record payment for SN ${sn}, ${rec.fullName}`;
  d.summary.textContent = summaryText(rec);
  d.amount.value = "";
  d.date.value = localToday();
  d.error.hidden = true;
  d.save.disabled = false;
  d.el.showModal();
  d.amount.focus();
}

async function onPaymentSubmit(e) {
  e.preventDefault();
  const d = dialog;
  d.error.hidden = true;
  const sn = d.sn;
  d.save.disabled = true;
  try {
    const stored = await getRecord(sn);
    if (!stored) throw new Error("This registration no longer exists.");
    const amount = Number(d.amount.value);
    const date = d.date.value;
    const next = addPayment(stored, { amount, date });
    const due = amountDue(stored);
    if (typeof due === "number" && due > 0 && amount > due) {
      if (!confirm(`This is more than the unpaid amount (${formatNpr(due)}). Record it anyway?`)) return;
    }
    await putRecord(next);
    await safeLog({ type: "records", action: "payment.recorded", sn, name: stored.fullName, result: `${formatNpr(amount)} on ${date}` });
    d.el.close();
    await reloadRecords();
    const after = amountDue(next);
    toast(typeof after !== "number" ? "Payment saved."
      : after <= 0 ? "Payment saved. Fully paid."
        : `Payment saved. Unpaid now ${formatNpr(after)}.`);
    if (editor && editor.sn === sn && !editor.api.isDirty()) {
      clear(editor.host);
      buildEditor();
    }
  } catch (err) {
    d.error.textContent = err.message || "The payment could not be saved.";
    d.error.hidden = false;
  } finally {
    d.save.disabled = false;
  }
}

// ---------- certificates ----------

function openCertificates(sns) {
  if (hasOpenEditorChanges()) { toast("Save or cancel your changes first, then prepare the certificate."); return; }
  location.href = "certificate.html?sn=" + sns.join(",");
}

let certDialog = null;

function openCertificateDialog() {
  if (!certDialog) {
    certDialog = { form: h("form", { method: "dialog", novalidate: true }) };
    certDialog.el = h("dialog", { id: "certificate-dialog" }, certDialog.form);
    document.body.append(certDialog.el);
  }
  const d = certDialog;
  const form = d.form;
  clear(form);
  const close = () => d.el.close();
  const problems = certificateSettingsProblems(state.settings);
  form.append(h("h3", {}, "Prepare certificates"));
  if (problems.length) {
    form.append(
      h("p", {}, "Before the first certificate, fill in these settings:"),
      h("ul", {}, problems.map((p) => h("li", {}, p))),
      h("div", { class: "dialog-actions" },
        h("button", { type: "button", onclick: close }, "Cancel"),
        h("button", { type: "button", class: "primary", id: "cert-open-settings", onclick: () => { close(); emit("navigate", { tab: "settings" }); } }, "Open Settings")));
    d.el.showModal();
    form.querySelector("#cert-open-settings").focus();
    return;
  }
  const done = state.records
    .filter((r) => r.status === "completed")
    .sort((a, b) => {
      const da = (a.statusDates && a.statusDates.completed) || "";
      const db = (b.statusDates && b.statusDates.completed) || "";
      if (da !== db) return da < db ? 1 : -1;
      return b.sn - a.sn;
    });
  const all = h("input", { type: "checkbox", id: "cert-select-all" });
  const boxes = done.map((r) => h("input", { type: "checkbox", value: String(r.sn) }));
  const list = h("fieldset", { id: "cert-list" }, h("legend", {}, "Completed trainees"));
  done.forEach((r, n) => {
    const when = (r.statusDates && r.statusDates.completed) || "date unknown";
    list.append(h("label", { class: "check" }, boxes[n],
      ` SN ${r.sn}, ${r.fullName}, ${r.trainingType || "no training type"}, completed on ${when}`));
  });
  const err = h("p", { class: "error", role: "alert", hidden: true });
  all.addEventListener("change", () => { boxes.forEach((b) => { b.checked = all.checked; }); });
  boxes.forEach((b) => b.addEventListener("change", () => { all.checked = boxes.every((x) => x.checked); }));
  form.onsubmit = (e) => {
    e.preventDefault();
    const sns = boxes.filter((b) => b.checked).map((b) => Number(b.value));
    if (!sns.length) { err.textContent = "Tick at least one trainee."; err.hidden = false; return; }
    close();
    openCertificates(sns);
  };
  form.append(
    h("p", { class: "hint" }, "Tick the completed trainees. Each certificate is printed on its own A4 page."),
    h("label", { class: "check" }, all, " Select all"),
    list, err,
    h("div", { class: "dialog-actions" },
      h("button", { type: "button", onclick: close }, "Cancel"),
      h("button", { type: "submit", class: "primary" }, "Open certificates")));
  d.el.showModal();
  all.focus();
}

// ---------- export, backup, restore ----------

async function exportCsv() {
  try {
    const sorted = [...state.records].sort((a, b) => a.sn - b.sn);
    let text = toCsv(sorted, { courses: state.settings.courses });
    if (!text.startsWith(BOM)) text = BOM + text;
    downloadText(`registrations-${localToday()}.csv`, text, "text/csv;charset=utf-8");
    await safeLog({ type: "system", action: "csv.exported", result: `${sorted.length} registrations` });
    toast("CSV downloaded.");
  } catch (e) {
    console.error(e);
    toast("The CSV could not be made. " + (e.message || ""));
  }
}

async function downloadBackup() {
  try {
    const obj = await exportBackup(nowIso());
    downloadText(`registrations-backup-${localToday()}.json`, JSON.stringify(obj, null, 2), "application/json");
    await saveSettings({ ...state.settings, lastBackup: localToday() });
    await reloadSettings();
    await safeLog({ type: "system", action: "backup.made", result: `${obj.records.length} registrations` });
    toast("Backup downloaded. Keep the file somewhere safe, for example Google Drive.");
  } catch (e) {
    console.error(e);
    toast("The backup could not be made. " + (e.message || ""));
  }
}

function showRestoreProblems(problems) {
  clear(el.restoreError);
  problems.slice(0, 10).forEach((p, i) => {
    if (i) el.restoreError.append(h("br"));
    el.restoreError.append(p);
  });
  el.restoreError.hidden = false;
}

async function onRestoreFile() {
  const file = el.file.files && el.file.files[0];
  el.restoreError.hidden = true;
  try {
    if (!file) return;
    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch (_) {
      showRestoreProblems(["This file is not a backup from this app."]);
      return;
    }
    const v = validateBackup(obj);
    if (!v.ok) { showRestoreProblems(v.problems); return; }
    const when = typeof obj.exportedAt === "string" ? obj.exportedAt.slice(0, 10) : "an unknown date";
    if (!confirm(`Replace all ${state.records.length} registrations on this phone with the ${obj.records.length} in this backup from ${when}? This cannot be undone. If unsure, download a backup first.`)) return;
    await importBackup(obj);
    editor = null;
    await safeLog({ type: "system", action: "backup.restored", result: `${obj.records.length} registrations, backup from ${when}` });
    await reloadSettings();
    await reloadRecords();
    try { await afterRestore(); } catch (err) { console.error(err); }
    toast("Backup restored.");
  } catch (e) {
    console.error(e);
    showRestoreProblems([e.message || "The backup could not be restored. Nothing was changed."]);
  } finally {
    el.file.value = "";
  }
}
