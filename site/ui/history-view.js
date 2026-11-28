// History screen and the unread badge on its tab.
import { h, clear, formatDateTime } from "./dom.js";
import { state, on, emit } from "./state.js";
import * as history from "../lib/history.js";
import { getAllHistory } from "../lib/store.js";

const TYPE_LABELS = { records: "Records", system: "System", emails: "Email", calendar: "Calendar", messages: "Message" };

let badge = null;
let tabButton = null;
let typeSelect, personSelect, listEl, emptyEl;
let panelEl = null;
const isVisible = () => Boolean(panelEl && !panelEl.hidden);
let rendering = false;

export async function refreshBadge() {
  if (!badge) return;
  let n = 0;
  try { n = await history.unreadCount(); } catch (e) { console.error(e); }
  badge.textContent = String(n);
  badge.hidden = n === 0;
  if (n > 0) tabButton.setAttribute("aria-label", `History, ${n} new`);
  else tabButton.removeAttribute("aria-label");
}

export function initHistoryView(panel, tabBadgeEl) {
  badge = tabBadgeEl;
  panelEl = panel;
  tabButton = tabBadgeEl.closest("button");
  clear(panel);
  typeSelect = h("select", { id: "hist-type" },
    h("option", { value: "" }, "All"),
    h("option", { value: "emails" }, "Emails"),
    h("option", { value: "calendar" }, "Calendar"),
    h("option", { value: "records" }, "Records"),
    h("option", { value: "system" }, "System"),
    h("option", { value: "messages" }, "Messages"));
  personSelect = h("select", { id: "hist-person" }, h("option", { value: "" }, "Everyone"));
  listEl = h("ol", { class: "history-list" });
  emptyEl = h("p", { class: "empty", hidden: true });
  typeSelect.addEventListener("change", () => render());
  personSelect.addEventListener("change", () => render());
  panel.append(
    h("h2", { tabindex: "-1" }, "History"),
    h("p", { class: "lead" }, "Everything the app did, newest first."),
    h("div", { class: "hist-filters" },
      h("div", { class: "field" }, h("label", { for: "hist-type" }, "Type"), typeSelect),
      h("div", { class: "field" }, h("label", { for: "hist-person" }, "Person"), personSelect)),
    emptyEl, listEl);
  history.onChange(async () => {
    if (isVisible()) {
      await render();
      if ((await history.unreadCount()) > 0) await history.markSeen().catch(() => {});
    }
    await refreshBadge();
  });
  on("records-changed", () => { if (isVisible()) render(); });
}

function personLabel(entry) {
  const rec = state.records.find((r) => r.sn === entry.sn);
  return `SN ${entry.sn}, ${rec ? rec.fullName : (entry.name || "")}`;
}

async function render() {
  if (rendering) return;
  rendering = true;
  try {
    const all = await getAllHistory();
    // person options: one per distinct SN seen in the history
    const sns = [...new Set(all.filter((e) => Number.isInteger(e.sn)).map((e) => e.sn))].sort((a, b) => b - a);
    const keep = personSelect.value;
    clear(personSelect);
    personSelect.append(h("option", { value: "" }, "Everyone"));
    for (const sn of sns) {
      const entry = all.find((e) => e.sn === sn);
      personSelect.append(h("option", { value: String(sn) }, personLabel(entry)));
    }
    personSelect.value = sns.map(String).includes(keep) ? keep : "";

    const entries = await history.list({
      type: typeSelect.value,
      sn: personSelect.value === "" ? null : Number(personSelect.value),
    });
    clear(listEl);
    emptyEl.hidden = true;
    if (all.length === 0) {
      emptyEl.textContent = "Nothing recorded yet. Saving a registration, exporting or making a backup adds an entry here.";
      emptyEl.hidden = false;
      return;
    }
    if (entries.length === 0) {
      emptyEl.textContent = "No entries match these filters.";
      emptyEl.hidden = false;
      return;
    }
    for (const e of entries) listEl.append(entryItem(e));
  } finally {
    rendering = false;
  }
}

function entryItem(e) {
  const li = h("li", { class: "hist-entry type-" + e.type },
    h("p", {},
      h("time", { datetime: e.at }, formatDateTime(e.at)),
      h("span", { class: "chip" }, TYPE_LABELS[e.type] || e.type),
      e.auto ? h("span", { class: "chip" }, "Automatic") : null),
    h("p", {}, h("strong", {}, history.describe(e))));
  if (Number.isInteger(e.sn)) {
    const rec = state.records.find((r) => r.sn === e.sn);
    if (rec) {
      li.append(h("p", {}, h("button", {
        type: "button", class: "link",
        onclick: () => emit("navigate", { tab: "registrations", sn: e.sn }),
      }, `SN ${e.sn}, ${rec.fullName}`)));
    } else {
      li.append(h("p", {}, `SN ${e.sn}, ${e.name || ""} (deleted)`));
    }
  }
  if (e.result) li.append(h("p", {}, e.result));
  return li;
}

export async function onShow() {
  await render();
  try { await history.markSeen(); } catch (e) { console.error(e); }
  await refreshBadge();
}
