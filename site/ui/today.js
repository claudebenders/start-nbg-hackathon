// Today screen: summary, reminder cards, gaps. Browser code.
import { h, clear, toast, localToday, nowIso, formatNpr, downloadText } from "./dom.js";
import { state, on, emit, reloadRecords } from "./state.js";
import * as history from "../lib/history.js";
import { getRecord, putRecord } from "../lib/store.js";
import { amountDue } from "../lib/payments.js";
import { googleCalendarUrl, icsText, markFollowedUp } from "../lib/reminders.js";
import {
  collectReminders, groupReminders, summarizeReminders, reminderGaps, buildMessage,
  emailsSentToday, followUpResult, icsStamp, reminderUid,
} from "../lib/agenda.js";
import { copyText, messageLinks, logMessage, openMessageDialog } from "./messages.js";
import { mountSyncStatus } from "./sync-status.js";

let panelEl = null;
let body = null;
let lastRenderedDay = "";

const plural = (n, one, many) => (n === 1 ? one : many);

export function initToday(panel) {
  panelEl = panel;
  clear(panel);
  body = h("div", { class: "today-body" });
  const syncHost = h("div", { class: "sync-host" });
  panel.append(h("h2", { tabindex: "-1" }, "Today"), syncHost, body);
  mountSyncStatus(syncHost, { mode: "compact" });
  render();
  on("records-changed", render);
  on("settings-changed", render);
  history.onChange(renderEmailsOnly);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && localToday() !== lastRenderedDay) render();
  });
}

export function onShow() {
  render();
}

function navButton(label, detail, ariaLabel) {
  return h("button", {
    type: "button", class: "link", "aria-label": ariaLabel,
    onclick: () => emit("navigate", detail),
  }, label);
}

function recordName(sn) {
  const r = state.records.find((x) => x.sn === sn);
  return r ? r.fullName : "";
}

function render() {
  if (!body) return;
  const today = localToday();
  lastRenderedDay = today;
  clear(body);
  body.append(h("p", { class: "today-date" },
    new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })));

  if (state.records.length === 0) {
    body.append(
      h("p", { class: "empty" }, "No registrations yet. Reminders show up here after you save registrations with a follow-up date or a payment due date."),
      h("button", { type: "button", class: "primary", onclick: () => emit("navigate", { tab: "capture" }) }, "Go to Capture"));
    renderEmailsOnly();
    return;
  }

  let groups;
  try {
    groups = groupReminders(collectReminders(state.records, { today, settings: state.settings }), today);
  } catch (e) {
    console.error(e);
    body.append(h("p", { class: "error", role: "alert" }, "The reminders could not be worked out: " + e.message));
    return;
  }
  const sum = summarizeReminders(groups);
  const summary = h("ul", { class: "today-summary", "aria-label": "Summary" },
    h("li", {}, h("span", { class: "num" }, sum.followUpsToday), " " + plural(sum.followUpsToday, "follow-up today", "follow-ups today")),
    h("li", {}, h("span", { class: "num" }, sum.paymentsToday), " " + plural(sum.paymentsToday, "payment due today", "payments due today")));
  if (sum.overdue > 0) summary.append(h("li", { class: "is-overdue" }, h("span", { class: "num" }, sum.overdue), " overdue"));
  body.append(summary);

  body.append(...gapNotes(today));

  const total = groups.overdue.length + groups.dueToday.length + groups.upcoming.length;
  if (groups.overdue.length > 0) body.append(group("overdue", "Overdue", groups.overdue));
  if (total === 0) {
    body.append(h("p", { class: "empty" }, "No reminders. A follow-up reminder appears for an inquired registration with a next follow-up date. A payment reminder appears for an enrolled registration with an unpaid fee and a payment due date."));
  } else if (groups.dueToday.length > 0) {
    body.append(group("today", "Due today", groups.dueToday));
  } else {
    body.append(h("section", { class: "reminder-group", "aria-labelledby": "grp-today" },
      h("h3", { id: "grp-today" }, "Due today (0)"), h("p", { class: "empty" }, "Nothing due today.")));
  }
  if (groups.upcoming.length > 0) body.append(group("upcoming", "Coming up", groups.upcoming));
  renderEmailsOnly();
}

function group(id, title, items) {
  return h("section", { class: "reminder-group", "aria-labelledby": "grp-" + id },
    h("h3", { id: "grp-" + id }, `${title} (${items.length})`),
    h("ul", { class: "reminder-list" }, items.map(card)));
}

function gapNotes(today) {
  const gaps = reminderGaps(state.records, state.settings, today);
  const notes = [];
  const make = (sns, text, withSettings) => {
    if (sns.length === 0) return;
    const div = h("div", { class: "gap-note" }, h("p", {}, text));
    if (withSettings) div.append(navButton("Open Settings", { tab: "settings" }, "Open Settings"));
    const list = h("p", {});
    for (const sn of sns.slice(0, 10)) {
      list.append(navButton(`SN ${sn}, ${recordName(sn)}`, { tab: "registrations", sn }, `Open SN ${sn}, ${recordName(sn)}`));
    }
    if (sns.length > 10) list.append(` and ${sns.length - 10} more`);
    div.append(list);
    notes.push(div);
  };
  const a = gaps.followUpNoDate.length;
  make(gaps.followUpNoDate,
    `${a} inquired ${plural(a, "registration has", "registrations have")} no follow-up date, so no follow-up reminder is shown. Set a next follow-up date on each, or fill in “Follow-up after how many days” in Settings.`, true);
  const b = gaps.paymentNoDueDate.length;
  make(gaps.paymentNoDueDate,
    `${b} enrolled or completed ${plural(b, "registration has", "registrations have")} an unpaid fee but no payment due date, so no payment reminder is shown.`, false);
  const c = gaps.paymentNoFee.length;
  make(gaps.paymentNoFee,
    `${c} enrolled or completed ${plural(c, "registration has", "registrations have")} no fee set, so the app cannot tell whether they have paid.`, false);
  return notes;
}

function fire(promise) {
  promise.catch((e) => console.error(e));
}

function reminderResult(reminder) {
  return (reminder.kind === "payment" ? "Payment" : "Follow-up") + " reminder for " + reminder.date;
}

function card(item) {
  const { sn, reminder } = item;
  const record = state.records.find((r) => r.sn === sn);
  if (!record) return h("li", { hidden: true });
  const name = record.fullName;
  const isPay = reminder.kind === "payment";
  const kindWord = isPay ? "payment" : "follow-up";
  const built = buildMessage(record, reminder.kind, state.settings);
  const overdue = item.daysOverdue !== undefined;

  const when = h("p", { class: "reminder-when" },
    h("span", { class: "chip" }, isPay ? "Payment" : "Follow-up"),
    h("time", { datetime: reminder.date }, " " + reminder.date),
    overdue ? h("span", { class: "overdue-note" }, ` ${item.daysOverdue} ${plural(item.daysOverdue, "day", "days")} overdue`) : null);

  const due = amountDue(record);
  const done = Number(record.followUpsDone) || 0;
  const maxF = state.settings && state.settings.maxFollowUps;
  const meta = [`SN ${sn}`];
  if (record.trainingType) meta.push(record.trainingType);
  if (isPay && due !== null) meta.push("Unpaid " + formatNpr(due));
  if (record.phone) meta.push(record.phone);
  if (!isPay && done > 0) meta.push("Follow-ups done: " + done + (Number.isInteger(maxF) ? " of " + maxF : ""));

  const actions = h("div", { class: "actions" },
    h("a", {
      class: "button primary", href: googleCalendarUrl(reminder), target: "_blank", rel: "noopener",
      "aria-label": `Add to Google Calendar: ${kindWord} for SN ${sn}, ${name}`,
      onclick: () => fire(history.log({ type: "calendar", action: "calendar.google", sn, name, result: reminderResult(reminder) })),
    }, "Add to Google Calendar"));
  if (!isPay) {
    const btn = h("button", { type: "button", class: "secondary", "aria-label": `Mark follow-up done for SN ${sn}, ${name}` }, "Followed up");
    btn.addEventListener("click", () => followedUp(sn, btn));
    actions.append(btn);
  }
  if (built.ok) {
    actions.append(h("button", {
      type: "button", class: "secondary", "aria-label": `Copy ${kindWord} message for SN ${sn}, ${name}`,
      onclick: () => {
        const text = built.text;
        copyText(text).then((ok) => {
          if (ok) {
            toast("Message copied. Paste it into the chat.");
            logMessage("message.copied", record, reminder.kind, built.lang);
          } else {
            openMessageDialog(record, reminder.kind, { copyFailed: true });
          }
        });
      },
    }, "Copy message"));
    actions.append(...messageLinks(record, reminder.kind, built));
  }

  const openLabel = `Open registration SN ${sn}, ${name}`;
  const openReg = () => navButton("Open registration", { tab: "registrations", sn }, openLabel);
  const li = h("li", { class: `reminder-card kind-${reminder.kind}` + (overdue ? " is-overdue" : ""), dataset: { sn: String(sn), kind: reminder.kind } },
    when,
    h("h4", { class: "reminder-title" }, reminder.title),
    h("p", { class: "reminder-meta" }, meta.join(" · ")),
    actions);

  if (!built.ok) {
    const note = h("div", { class: "missing-note" },
      h("p", {}, "To copy a message: " + built.missing.map((m) => m.text).join(" ")));
    if (built.missing.some((m) => m.where === "settings")) {
      note.append(navButton("Open Settings", { tab: "settings" }, `Open Settings to fix the ${kindWord} message for SN ${sn}, ${name}`));
    }
    if (built.missing.some((m) => m.where === "record")) note.append(openReg());
    li.append(note);
  }

  const more = h("p", { class: "reminder-more" },
    h("button", {
      type: "button", class: "link", "aria-label": `Download calendar file for SN ${sn}, ${name}`,
      onclick: () => downloadIcs(sn, name, reminder),
    }, "Download .ics"));
  if (built.ok || !built.missing.some((m) => m.where === "record")) more.append(openReg());
  li.append(more);
  return li;
}

function downloadIcs(sn, name, reminder) {
  try {
    const text = icsText(reminder, { uid: reminderUid(sn, reminder), stamp: icsStamp(nowIso()) });
    downloadText(`reminder-sn${sn}-${reminder.kind}-${reminder.date}.ics`, text, "text/calendar;charset=utf-8");
    toast("Calendar file downloaded. Open it to add the reminder.");
    fire(history.log({ type: "calendar", action: "calendar.ics", sn, name, result: reminderResult(reminder) }));
  } catch (e) {
    console.error(e);
    toast("Could not make the calendar file: " + e.message);
  }
}

async function followedUp(sn, btn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Saving…";
  try {
    const fresh = await getRecord(sn);
    if (!fresh) {
      toast("That registration has been deleted.");
      await reloadRecords();
      return;
    }
    const next = markFollowedUp(fresh, { today: localToday(), settings: state.settings });
    await putRecord(next);
    const result = followUpResult(fresh, next);
    try {
      await history.log({ type: "records", action: "followUp.done", sn, name: next.fullName, result });
    } catch (e) {
      console.error(e);
    }
    await reloadRecords();
    toast(result);
    const heading = panelEl.querySelector("h2");
    if (heading) heading.focus();
  } catch (e) {
    console.error(e);
    btn.disabled = false;
    btn.textContent = label;
    toast("Could not save: " + e.message);
  }
}

// Emails section: shown only when the log has emails sent today.
async function renderEmailsOnly() {
  if (!body) return;
  const today = localToday();
  let sent = [];
  try {
    sent = emailsSentToday(await history.list(), { today, offsetMinutes: -new Date().getTimezoneOffset() });
  } catch (e) {
    console.error(e);
  }
  const oldCount = body.querySelector("#today-emails-count");
  if (oldCount) oldCount.remove();
  const oldSection = body.querySelector("#today-emails");
  if (oldSection) oldSection.remove();
  if (sent.length === 0 || state.records.length === 0) return;
  const countLi = h("li", { id: "today-emails-count" }, h("span", { class: "num" }, sent.length),
    " " + plural(sent.length, "email sent today", "emails sent today"));
  const summary = body.querySelector(".today-summary");
  if (summary) summary.append(countLi);
  const pad = (n) => String(n).padStart(2, "0");
  const items = sent.map((e) => {
    const d = new Date(e.at);
    return h("li", {},
      h("time", { datetime: e.at }, `${pad(d.getHours())}:${pad(d.getMinutes())}`),
      ` SN ${e.sn}, ${e.name || recordName(e.sn)}` + (e.result ? " · " + e.result : ""));
  });
  body.append(h("section", { id: "today-emails", "aria-labelledby": "grp-emails" },
    h("h3", { id: "grp-emails" }, "Emails sent today"),
    h("ul", { class: "email-list" }, items)));
}
