// The one registration form, used by Capture (new) and Registrations (edit).
import { h, clear, formatNpr } from "./dom.js";
import { state, emit } from "./state.js";
import { amountDue } from "../lib/payments.js";
import { normalizeRecord, normalizePhone, validateRecordInput, totalPaid, STATUSES } from "../lib/records.js";

export const SOURCE_LABELS = {
  text: "from pasted text",
  screenshot: "from screenshot",
  voice: "from voice note",
};

const STATUS_LABELS = { inquired: "Inquired", enrolled: "Enrolled", completed: "Completed" };
const LANG_OPTIONS = [["en", "English"], ["ne", "Nepali"], ["both", "Both"]];

const TEXT_FIELDS = ["fullName", "phone", "email", "address", "trainingType", "duration", "status", "dueDate", "nextFollowUp", "lang", "remarks"];

export function renderRecordForm(container, opts) {
  const {
    record, settings, mode, unsure = [], saveLabel, onSave, onCancel,
    extraActions = [], onRemovePayment,
  } = opts;
  const courses = (settings && settings.courses) || [];
  const prefix = mode === "edit" ? `edit-${record.sn}` : "new";
  const id = (name) => `${prefix}-${name}`;
  const fields = {};          // name -> { wrap, control, hint, note, error }
  const unsureNames = new Set(unsure);
  let lastAutoFee = null;
  let lastAutoDuration = null;
  let saving = false;

  clear(container);

  // ---- building blocks ----
  function makeField(name, labelText, control, { hint } = {}) {
    const wrap = h("div", { class: "field", dataset: { field: name } });
    const label = h("label", { for: control.id }, labelText);
    const f = { wrap, control, label, hint: null, note: null, error: null };
    wrap.append(label, control);
    if (hint) {
      f.hint = h("p", { class: "hint", id: id(name + "-hint") }, hint);
      wrap.append(f.hint);
    }
    fields[name] = f;
    return f;
  }
  function describe(name) {
    const f = fields[name];
    const ids = [f.hint, f.note, f.error, f.extra].filter((e) => e && e.isConnected !== false && e.parentNode).map((e) => e.id);
    if (ids.length) f.control.setAttribute("aria-describedby", ids.join(" "));
    else f.control.removeAttribute("aria-describedby");
  }
  function setNote(name, text) {
    const f = fields[name];
    if (f.note) { f.note.remove(); f.note = null; }
    f.wrap.classList.toggle("is-unsure", Boolean(text));
    if (text) {
      f.note = h("p", { class: "field-note", id: id(name + "-note") }, text);
      f.wrap.append(f.note);
    }
    describe(name);
  }
  function setError(name, text) {
    const f = fields[name];
    if (f.error) { f.error.remove(); f.error = null; }
    if (text) {
      f.error = h("p", { class: "field-error", id: id(name + "-error") }, text);
      f.wrap.append(f.error);
      f.control.setAttribute("aria-invalid", "true");
    } else {
      f.control.removeAttribute("aria-invalid");
    }
    describe(name);
  }
  function option(value, label, selected) {
    return h("option", { value, selected }, label);
  }
  const text = (name, value, extra = {}) =>
    h("input", { type: "text", id: id(name), value: value ?? "", dir: "auto", autocomplete: "off", ...extra });

  // ---- controls ----
  const nameInput = text("fullName", record.fullName, { required: true });
  const phoneInput = h("input", { type: "tel", inputmode: "tel", id: id("phone"), value: record.phone, autocomplete: "off" });
  const emailInput = h("input", { type: "email", inputmode: "email", autocapitalize: "off", id: id("email"), value: record.email, autocomplete: "off" });
  const emailOk = h("input", { type: "checkbox", id: id("emailConfirmed"), checked: record.emailConfirmed });
  const addressInput = text("address", record.address);
  const pausedInput = h("input", { type: "checkbox", id: id("emailsPaused"), checked: record.emailsPaused === true });

  const hasType = record.trainingType !== "";
  const inList = courses.some((c) => c.name === record.trainingType);
  const typeOptions = [option("", "Not chosen", record.trainingType === "")];
  courses.forEach((c) => typeOptions.push(option(c.name, c.name, c.name === record.trainingType)));
  if (hasType && !inList) typeOptions.push(option(record.trainingType, `${record.trainingType} (not in your course list)`, true));
  const typeSelect = h("select", { id: id("trainingType"), disabled: courses.length === 0 && !hasType }, typeOptions);

  const durationInput = text("duration", record.duration);
  const statusSelect = h("select", { id: id("status") },
    STATUSES.map((s) => option(s, STATUS_LABELS[s], s === record.status)));
  const feeInput = h("input", {
    type: "number", min: "0", step: "1", inputmode: "numeric", id: id("fee"),
    value: record.fee === null ? "" : String(record.fee),
  });
  const dueInput = h("input", { type: "date", id: id("dueDate"), value: record.dueDate });
  const followInput = h("input", { type: "date", id: id("nextFollowUp"), value: record.nextFollowUp });
  const langSelect = h("select", { id: id("lang") },
    LANG_OPTIONS.map(([v, l]) => option(v, l, v === record.lang)));
  const remarksInput = h("textarea", { id: id("remarks"), rows: "4", dir: "auto", value: record.remarks });

  // ---- layout ----
  const form = h("form", { class: "record-form", novalidate: true });
  const intro = [];
  if (mode === "edit") {
    intro.push(h("p", { class: "form-meta" },
      `SN ${record.sn} · added ${record.createdAt || "date unknown"} · ${SOURCE_LABELS[record.source] || SOURCE_LABELS.text}`));
    const dates = STATUSES.filter((s) => record.statusDates && record.statusDates[s])
      .map((s) => `${STATUS_LABELS[s]} on ${record.statusDates[s]}`);
    if (dates.length) intro.push(h("p", { class: "form-meta" }, dates.join(" · ")));
  }
  form.append(...intro);

  makeField("fullName", "Full name (required)", nameInput);
  makeField("phone", "Phone", phoneInput, { hint: "Any number. Nepali digits and +977 are converted; numbers that aren't a normal mobile are highlighted to check." });
  const emailField = makeField("email", "Email", emailInput);
  const emailTick = h("div", { class: "check" }, emailOk, h("label", { for: emailOk.id }, "This email address is correct"));
  emailField.wrap.append(emailTick);
  makeField("address", "Address", addressInput);
  const typeField = makeField("trainingType", "Training type", typeSelect);
  if (courses.length === 0) {
    typeField.hint = h("p", { class: "hint", id: id("trainingType-hint") }, "Add your courses in Settings to pick a training type.");
    typeField.wrap.append(typeField.hint,
      h("button", { type: "button", class: "link", onclick: () => emit("navigate", { tab: "settings" }) }, "Open Settings"));
    describe("trainingType");
  }
  makeField("duration", "Duration", durationInput);
  makeField("status", "Status", statusSelect);
  makeField("fee", "Fee (NPR)", feeInput);
  makeField("dueDate", "Payment due date", dueInput);
  makeField("nextFollowUp", "Next follow-up date", followInput);
  makeField("lang", "Message language", langSelect);
  const pausedField = makeField("emailsPaused", "", pausedInput);
  pausedField.label.remove();
  pausedField.wrap.append(h("div", { class: "check" }, pausedInput, h("label", { for: pausedInput.id }, "Pause payment emails for this person")));
  makeField("remarks", "Remarks", remarksInput);

  const formError = h("p", { class: "error", role: "alert", hidden: true });
  const missingMsg = h("p", { class: "field-missing", id: id("fullName-missing") }, "Full name is required. Type it before saving.");
  const saveBtn = h("button", { type: "submit", class: "primary" }, saveLabel || "Save registration");
  const cancelBtn = h("button", { type: "button", class: "secondary", onclick: () => onCancel && onCancel() }, "Cancel");

  let paymentsBlock = null;
  if (mode === "edit") {
    paymentsBlock = h("div", { class: "payments-block" }, h("h3", {}, "Payments"));
    const due = amountDue(record);
    const summary = record.fee === null || typeof due !== "number"
      ? "Fee not set, so the unpaid amount cannot be worked out."
      : `Fee ${formatNpr(record.fee)} · Paid ${formatNpr(totalPaid(record))} · Unpaid ${formatNpr(due)}`;
    paymentsBlock.append(h("p", {}, summary));
    if (record.payments.length) {
      paymentsBlock.append(h("ul", { class: "payment-list" }, record.payments.map((p, i) =>
        h("li", {},
          h("span", {}, `${formatNpr(p.amount)} on ${p.date}`),
          h("button", {
            type: "button", class: "link",
            "aria-label": `Remove payment of ${formatNpr(p.amount)} on ${p.date}`,
            onclick: () => onRemovePayment && onRemovePayment(i),
          }, "Remove")))));
    } else {
      paymentsBlock.append(h("p", { class: "hint" }, "No payments recorded yet."));
    }
  }

  for (const name of ["fullName", "phone", "email", "address", "trainingType", "duration", "status", "fee", "dueDate", "nextFollowUp", "lang", "emailsPaused", "remarks"]) {
    form.append(fields[name].wrap);
    if (name === "fullName") fields.fullName.wrap.append(missingMsg);
  }
  if (paymentsBlock) form.append(paymentsBlock);
  form.append(formError, h("div", { class: "actions" }, saveBtn, cancelBtn, extraActions));
  container.append(form);

  // ---- behaviour ----
  function readForm() {
    const feeText = feeInput.value.trim();
    return {
      fullName: nameInput.value,
      phone: phoneInput.value,
      email: emailInput.value,
      emailConfirmed: emailOk.checked,
      address: addressInput.value,
      trainingType: typeSelect.value,
      duration: durationInput.value,
      status: statusSelect.value,
      fee: feeText === "" ? null : Number(feeText),
      dueDate: dueInput.value,
      nextFollowUp: followInput.value,
      lang: langSelect.value,
      emailsPaused: pausedInput.checked,
      remarks: remarksInput.value,
    };
  }
  const snapshot = () => {
    const v = normalizeRecord({ ...record, ...readForm() });
    const o = {};
    for (const k of [...TEXT_FIELDS, "emailConfirmed", "emailsPaused", "fee"]) o[k] = v[k];
    return JSON.stringify(o);
  };

  function updateMissing() {
    const missing = nameInput.value.trim() === "";
    const f = fields.fullName;
    f.wrap.classList.toggle("is-missing", missing);
    missingMsg.hidden = !missing;
    saveBtn.disabled = missing || saving;
    if (missing) {
      nameInput.setAttribute("aria-invalid", "true");
      saveBtn.setAttribute("aria-describedby", missingMsg.id);
    } else {
      if (!f.error) nameInput.removeAttribute("aria-invalid");
      saveBtn.removeAttribute("aria-describedby");
    }
    const ids = [f.note, f.error].filter(Boolean).map((e) => e.id);
    if (missing) ids.push(missingMsg.id);
    if (ids.length) nameInput.setAttribute("aria-describedby", ids.join(" "));
    else nameInput.removeAttribute("aria-describedby");
  }

  let emailParserFlag = unsureNames.has("email");
  function updateEmailNote() {
    const hasEmail = emailInput.value.trim() !== "";
    emailTick.hidden = !hasEmail;
    if (emailParserFlag) setNote("email", "Please check this. The helper was not sure.");
    else if (hasEmail && !emailOk.checked) setNote("email", "Tick the box once you have checked this address.");
    else setNote("email", "");
  }

  function applyCourseDefaults() {
    const course = courses.find((c) => c.name === typeSelect.value);
    const f = fields.fee;
    const d = fields.duration;
    if (f.extra) { f.extra.remove(); f.extra = null; }
    if (!course) { describe("fee"); return; }
    if (course.fee !== null) {
      const current = feeInput.value.trim();
      if (current === "" || Number(current) === lastAutoFee) {
        feeInput.value = String(course.fee);
        lastAutoFee = course.fee;
        f.extra = h("p", { class: "hint", id: id("fee-auto") }, "Filled in from your course list.");
      }
    } else {
      f.extra = h("p", { class: "hint", id: id("fee-auto") }, "No fee set for this course in Settings.");
    }
    if (f.extra) f.wrap.append(f.extra);
    describe("fee");
    if (course.duration !== "") {
      const current = durationInput.value.trim();
      if (current === "" || current === lastAutoDuration) {
        durationInput.value = course.duration;
        lastAutoDuration = course.duration;
      }
    }
    void d;
  }

  function clearUnsure(name) {
    unsureNames.delete(name);
    if (name === "email") { emailParserFlag = false; updateEmailNote(); return; }
    const f = fields[name];
    if (f && f.note) setNote(name, "");
  }

  for (const name of unsureNames) {
    if (name === "email") continue;
    if (fields[name]) setNote(name, "Please check this. The helper was not sure.");
  }

  for (const [name, f] of Object.entries(fields)) {
    const handler = () => {
      if (f.error) setError(name, "");
      if (unsureNames.has(name)) clearUnsure(name);
    };
    f.control.addEventListener("input", handler);
    f.control.addEventListener("change", handler);
  }
  nameInput.addEventListener("input", updateMissing);
  emailInput.addEventListener("input", () => { emailOk.checked = false; updateEmailNote(); });
  emailOk.addEventListener("change", updateEmailNote);
  typeSelect.addEventListener("change", applyCourseDefaults);

  function duplicateNotice(name, text) {
    const f = fields[name];
    if (f.dup) { f.dup.remove(); f.dup = null; }
    if (text) {
      f.dup = h("p", { class: "field-note", id: id(name + "-dup") }, text);
      f.wrap.append(f.dup);
    }
  }
  function findDuplicate(test) {
    return state.records.find((r) => test(r));
  }
  phoneInput.addEventListener("blur", () => {
    const n = normalizePhone(phoneInput.value);
    if (phoneInput.value.trim() !== "" && n.value !== phoneInput.value) phoneInput.value = n.value;
    if (phoneInput.value.trim() !== "" && !n.valid) setNote("phone", "This is not a normal mobile number. Please check it.");
    else if (fields.phone.note) setNote("phone", "");
    if (mode !== "new") return;
    const dup = n.valid && n.value !== "" ? findDuplicate((r) => r.phone === n.value) : null;
    duplicateNotice("phone", dup ? `A registration with this phone already exists: SN ${dup.sn}, ${dup.fullName}` : "");
  });
  emailInput.addEventListener("blur", () => {
    if (mode !== "new") return;
    const v = emailInput.value.trim().toLowerCase();
    const dup = v !== "" ? findDuplicate((r) => r.email.toLowerCase() === v) : null;
    duplicateNotice("email", dup ? `A registration with this email already exists: SN ${dup.sn}, ${dup.fullName}` : "");
  });

  function focusFirstProblem() {
    const target = form.querySelector(".field-error")
      || form.querySelector(".is-missing, .is-unsure");
    if (target) {
      const f = target.closest(".field");
      const control = f && f.querySelector("input:not([type=checkbox]), select, textarea");
      if (control) { control.focus(); return; }
    }
    nameInput.focus();
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (saving) return;
    formError.hidden = true;
    const raw = { ...record, ...readForm() };
    const values = normalizeRecord(raw);
    const result = validateRecordInput({ ...values, fee: raw.fee });
    for (const name of Object.keys(fields)) setError(name, "");
    if (!result.ok) {
      for (const [name, msg] of Object.entries(result.errors)) if (fields[name]) setError(name, msg);
      updateMissing();
      const first = Object.keys(result.errors).find((n) => fields[n]);
      if (first) fields[first].control.focus();
      return;
    }
    saving = true;
    const label = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving…";
    try {
      await onSave(values);
    } catch (err) {
      formError.textContent = (err && err.message) || "The registration could not be saved.";
      formError.hidden = false;
    } finally {
      saving = false;
      if (saveBtn.isConnected) {
        saveBtn.textContent = label;
        updateMissing();
      }
    }
  });

  // ---- initial state ----
  updateMissing();
  updateEmailNote();
  if (mode === "new" && record.trainingType !== "") applyCourseDefaults();
  const initial = snapshot();

  return {
    isDirty: () => snapshot() !== initial,
    focusFirstProblem,
  };
}
