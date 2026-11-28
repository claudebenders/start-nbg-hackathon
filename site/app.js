// Boot and wiring only. The business rules live in lib/, the screens in ui/.
import { openStore } from "./lib/store.js";
import { reloadRecords, reloadSettings } from "./ui/state.js";
import { initTabs, registerScreen } from "./ui/tabs.js";
import { initToday, onShow as showToday } from "./ui/today.js";
import { initCapture, onShow as showCapture, hasUnsavedReview, openCaptureSource, stopCaptureSources } from "./ui/capture.js";
import { registerScreenshotSource, consumeSharedImages } from "./ui/source-screenshot.js";
import { registerVoiceSource } from "./ui/source-voice.js";
import { initRegistrations, onShow as showRegistrations, hasOpenEditorChanges } from "./ui/registrations.js";
import { initHistoryView, onShow as showHistory, refreshBadge } from "./ui/history-view.js";
import { initSettings, onShow as showSettings, isDirty as isSettingsDirty } from "./ui/settings.js";
import { initSync } from "./ui/sync-runner.js";

const byId = (id) => document.getElementById(id);
let updating = false;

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
  registerScreenshotSource();
  registerVoiceSource();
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
      if (from === "capture") {
        const ok = !hasUnsavedReview() || confirm("Leave without saving this registration?");
        if (ok) stopCaptureSources();
        return ok;
      }
      if (from === "registrations") return !hasOpenEditorChanges() || confirm("Discard your unsaved changes?");
      return true;
    },
  });

  refreshBadge();
  try { initSync(); } catch (e) { console.error(e); }

  consumeSharedImages((id) => { location.hash = "capture"; openCaptureSource(id); }).catch((e) => console.error(e));

  window.addEventListener("beforeunload", (e) => {
    if (updating) return;
    if (isSettingsDirty() || hasUnsavedReview() || hasOpenEditorChanges()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  startOfflineSupport();
}

// Offline support: the service worker keeps a copy of the app. A new version waits until she taps "Reload now".
function startOfflineSupport() {
  if (!("serviceWorker" in navigator)) return;
  const banner = byId("update-banner");
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updating) location.reload();
  });
  const offer = (worker) => {
    banner.hidden = false;
    byId("update-reload").onclick = () => {
      const dirty = isSettingsDirty() || hasUnsavedReview() || hasOpenEditorChanges();
      if (dirty && !confirm("You have unsaved changes. Reload now and lose them?")) return;
      updating = true;
      worker.postMessage({ type: "SKIP_WAITING" });
    };
  };
  navigator.serviceWorker.register("sw.js").then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) offer(worker);
      });
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reg.update().catch(() => {});
    });
  }).catch((e) => console.warn("Offline support could not start:", e && e.message ? e.message : e));
}

boot();
