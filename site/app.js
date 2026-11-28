// Boot and wiring only. The business rules live in lib/, the screens in ui/.
import { openStore } from "./lib/store.js";
import { reloadRecords, reloadSettings } from "./ui/state.js";
import { initTabs, registerScreen } from "./ui/tabs.js";
import { initToday, onShow as showToday } from "./ui/today.js";
import { initCapture, onShow as showCapture, hasUnsavedReview } from "./ui/capture.js";
import { initRegistrations, onShow as showRegistrations, hasOpenEditorChanges } from "./ui/registrations.js";
import { initHistoryView, onShow as showHistory, refreshBadge } from "./ui/history-view.js";
import { initSettings, onShow as showSettings, isDirty as isSettingsDirty } from "./ui/settings.js";

const byId = (id) => document.getElementById(id);

async function boot() {
  try {
    await openStore();
    await reloadSettings();
    await reloadRecords();
  } catch (e) {
    const fatal = byId("fatal");
    fatal.textContent = (e && e.message ? e.message : "The app could not start.") + " Your data has not been changed.";
    fatal.hidden = false;
    document.querySelectorAll('[role="tabpanel"]').forEach((p) => { p.hidden = true; });
    return;
  }

  initToday(byId("panel-today"));
  initCapture(byId("panel-capture"));
  initRegistrations(byId("panel-registrations"));
  initHistoryView(byId("panel-history"), document.querySelector("#tab-history .tab-badge"));
  initSettings(byId("panel-settings"));

  registerScreen("today", showToday);
  registerScreen("capture", showCapture);
  registerScreen("registrations", showRegistrations);
  registerScreen("history", showHistory);
  registerScreen("settings", showSettings);

  initTabs({
    beforeLeave: (from) => {
      if (from === "settings") return !isSettingsDirty() || confirm("You have unsaved settings. Leave without saving?");
      if (from === "capture") return !hasUnsavedReview() || confirm("Leave without saving this registration?");
      if (from === "registrations") return !hasOpenEditorChanges() || confirm("Discard your unsaved changes?");
      return true;
    },
  });

  refreshBadge();

  window.addEventListener("beforeunload", (e) => {
    if (isSettingsDirty() || hasUnsavedReview() || hasOpenEditorChanges()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}

boot();
