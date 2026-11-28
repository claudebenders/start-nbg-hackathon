// Message dialog, clipboard copy and WhatsApp / SMS links. Browser code.
import { h, clear, toast } from "./dom.js";
import { state, emit } from "./state.js";
import { log } from "../lib/history.js";
import { buildMessage, defaultMessageKind, messageLabel } from "../lib/agenda.js";
import { whatsappUrl, smsUrl } from "../lib/reminders.js";

const LANG_WORDS = { en: "English", ne: "Nepali", both: "English and Nepali" };

// Call this straight from a click handler, before any await: phones only allow copying during the tap.
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fall through to the older way */ }
  const before = document.activeElement;
  try {
    const ta = h("textarea", { readonly: true, "aria-hidden": "true", style: "position:fixed;top:0;left:-9999px;opacity:0" });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok === true;
  } catch (e) {
    return false;
  } finally {
    if (before && typeof before.focus === "function" && document.contains(before)) before.focus();
  }
}

export async function logMessage(action, record, kind, lang) {
  try {
    await log({ type: "messages", action, sn: record.sn, name: record.fullName, result: messageLabel(kind, lang) });
  } catch (e) {
    console.error(e);
  }
}

export function messageLinks(record, kind, built) {
  if (!built.ok) return [];
  const links = [];
  const wa = whatsappUrl(record.phone, built.text);
  if (wa) {
    links.push(h("a", {
      class: "button secondary", href: wa, target: "_blank", rel: "noopener",
      onclick: () => { logMessage("message.whatsapp", record, kind, built.lang); },
    }, "WhatsApp"));
  }
  const sms = smsUrl(record.phone, built.text);
  if (sms) {
    links.push(h("a", {
      class: "button secondary", href: sms,
      onclick: () => { logMessage("message.sms", record, kind, built.lang); },
    }, "SMS"));
  }
  return links;
}

let dlg = null;

function ensureDialog() {
  if (dlg) return dlg;
  const title = h("h3", { id: "msg-title" });
  const radios = {
    "follow-up": h("input", { type: "radio", name: "msg-kind", value: "follow-up" }),
    payment: h("input", { type: "radio", name: "msg-kind", value: "payment" }),
  };
  const lang = h("p", { class: "hint", id: "msg-lang" });
  const preview = h("pre", { class: "message-preview", id: "msg-preview", dir: "auto", tabindex: "0" });
  const missingList = h("ul");
  const goSettings = h("button", { type: "button", class: "secondary" }, "Open Settings");
  const goRecord = h("button", { type: "button", class: "secondary" }, "Open registration");
  const missing = h("div", { class: "missing-note", id: "msg-missing", role: "status", hidden: true },
    h("p", {}, "This message cannot be made yet:"), missingList,
    h("div", { class: "actions" }, goSettings, goRecord));
  const fallback = h("p", { class: "hint", id: "msg-fallback", hidden: true },
    "This browser did not allow copying. The text above is selected: copy it with your phone's Copy option.");
  const copy = h("button", { type: "button", class: "primary", id: "msg-copy" }, "Copy message");
  const close = h("button", { value: "close", formnovalidate: true, class: "secondary" }, "Close");
  const actions = h("div", { class: "actions", id: "msg-actions" }, copy, close);
  const el = h("dialog", { id: "message-dialog", "aria-labelledby": "msg-title" },
    h("form", { method: "dialog" }, title,
      h("fieldset", { class: "msg-kind" }, h("legend", {}, "Which message"),
        h("label", { class: "check" }, radios["follow-up"], " Follow-up"),
        h("label", { class: "check" }, radios.payment, " Payment")),
      lang, preview, missing, fallback, actions));
  document.body.appendChild(el);
  dlg = { el, title, radios, lang, preview, missing, missingList, goSettings, goRecord, fallback, copy, close, actions,
    sn: null, kind: "follow-up", built: null, opener: null, links: [] };

  const rerender = () => render();
  radios["follow-up"].addEventListener("change", () => { dlg.kind = "follow-up"; rerender(); });
  radios.payment.addEventListener("change", () => { dlg.kind = "payment"; rerender(); });
  copy.addEventListener("click", async () => {
    const rec = currentRecord();
    if (!rec || !dlg.built) return;
    const built = dlg.built;
    const kind = dlg.kind;
    const ok = await copyText(built.text);
    if (ok) {
      toast("Message copied. Paste it into the chat.");
      logMessage("message.copied", rec, kind, built.lang);
    } else {
      showFallback();
    }
  });
  goSettings.addEventListener("click", () => { el.close(); emit("navigate", { tab: "settings" }); });
  goRecord.addEventListener("click", () => {
    const sn = dlg.sn;
    el.close();
    emit("navigate", { tab: "registrations", sn });
  });
  el.addEventListener("close", () => {
    const o = dlg.opener;
    dlg.opener = null;
    if (o && document.contains(o) && typeof o.focus === "function") o.focus();
  });
  return dlg;
}

const currentRecord = () => state.records.find((r) => r.sn === dlg.sn);

function showFallback() {
  dlg.fallback.hidden = false;
  const sel = window.getSelection();
  if (sel) sel.selectAllChildren(dlg.preview);
}

function render() {
  const rec = currentRecord();
  if (!rec) return;
  const built = buildMessage(rec, dlg.kind, state.settings);
  dlg.built = built;
  dlg.lang.textContent = "Language: " + LANG_WORDS[built.lang] + ". Change it in the registration.";
  dlg.fallback.hidden = true;
  for (const a of dlg.links) a.remove();
  dlg.links = [];
  if (built.ok) {
    dlg.preview.hidden = false;
    dlg.preview.textContent = built.text;
    dlg.missing.hidden = true;
    dlg.copy.hidden = false;
    dlg.links = messageLinks(rec, dlg.kind, built);
    for (const a of dlg.links) dlg.actions.insertBefore(a, dlg.close);
  } else {
    dlg.preview.hidden = true;
    dlg.preview.textContent = "";
    clear(dlg.missingList);
    for (const m of built.missing) dlg.missingList.append(h("li", {}, m.text));
    dlg.goSettings.hidden = !built.missing.some((m) => m.where === "settings");
    dlg.goRecord.hidden = !built.missing.some((m) => m.where === "record");
    dlg.missing.hidden = false;
    dlg.copy.hidden = true;
  }
}

export function openMessageDialog(record, kind, { copyFailed = false } = {}) {
  const rec = state.records.find((r) => r.sn === record.sn);
  if (!rec) {
    toast("That registration has been deleted.");
    return;
  }
  const d = ensureDialog();
  d.sn = rec.sn;
  d.kind = kind ?? defaultMessageKind(rec);
  d.opener = document.activeElement;
  d.title.textContent = `Message for SN ${rec.sn}, ${rec.fullName}`;
  d.radios["follow-up"].checked = d.kind === "follow-up";
  d.radios.payment.checked = d.kind === "payment";
  render();
  if (!d.el.open) d.el.showModal();
  d.radios[d.kind].focus();
  if (copyFailed && d.built && d.built.ok) showFallback();
}
