// The "last synced" line shown on Today, Registrations and Settings.
import { h, clear, formatDateTime, localToday, toast } from "./dom.js";
import { getSyncView, onSyncChange, syncNow } from "./sync-runner.js";

// 1 = at least one daily run (09:00-10:00 Nepal time) was missed.
const STALE_RUN_DAYS = 1;

function daysSince(iso, today) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const [y, m, d] = today.split("-").map(Number);
  return Math.floor((Date.UTC(y, m - 1, d) - t) / 86400000);
}

function mainText(view) {
  const when = view.lastSyncedAt ? formatDateTime(view.lastSyncedAt) : "";
  switch (view.status.state) {
    case "not-set-up":
      return "Payment emails are not connected. Add the email script link and secret key in Settings.";
    case "never":
      return "The payment list has not been sent to the email script yet.";
    case "up-to-date":
      return `Payment list up to date (${view.people} on the list). Last synced ${when}.`;
    case "out-of-date":
      return `Changes not yet sent to the email script. Until they are, it uses the list from ${when}.`;
    case "offline":
      return when
        ? `You are offline. Changes will be sent when you are back online. Until then the email script uses the list from ${when}.`
        : "You are offline. The payment list will be sent when you are back online.";
    case "failed":
      return `Could not reach the email script: ${(view.lastError && view.lastError.message) || "unknown problem"} ${
        when ? `It still uses the list from ${when}.` : "It has no payment list yet."
      }`;
    default:
      return "";
  }
}

// mode "full": always shown (Settings). mode "compact": nothing at all while not set up (Today, Registrations).
export function mountSyncStatus(container, { mode = "compact" } = {}) {
  const box = h("div", { class: "sync-status", role: "status" });
  container.append(box);

  async function render() {
    let view;
    try {
      view = await getSyncView();
    } catch (error) {
      console.error(error);
      return;
    }
    clear(box);
    const notSetUp = view.status.state === "not-set-up";
    box.hidden = notSetUp && mode === "compact";
    box.classList.toggle("is-warn", view.status.warn);
    box.append(h("p", {}, view.running ? "Sending to the email script…" : mainText(view)));

    const info = view.scriptInfo;
    if (!notSetUp && info && info.dryRun) {
      box.append(h("p", {}, "The email script is in test mode: it records emails in its log but does not send them."));
    }
    if (!notSetUp && info && info.lastRun) {
      const age = daysSince(info.lastRun, localToday());
      if (age !== null && age >= STALE_RUN_DAYS) {
        box.append(
          h("p", {}, `The email script has not run its daily check since ${formatDateTime(info.lastRun)}. Check the daily run in the script (setup guide, step 5).`),
        );
      }
    }

    if (!notSetUp) {
      box.append(
        h(
          "button",
          {
            type: "button",
            class: "secondary",
            disabled: view.running || !navigator.onLine,
            onclick: async () => {
              const result = await syncNow();
              toast(result && result.ok ? "Synced with the email script." : (result && result.message) || "Sync did not finish.");
            },
          },
          "Sync now",
        ),
      );
    }
  }

  const stop = onSyncChange(render);
  render();
  return { render, stop };
}
