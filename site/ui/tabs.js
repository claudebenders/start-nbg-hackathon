// Tab bar and hash router.
import { on } from "./state.js";

export const TABS = ["today", "capture", "registrations", "history", "settings"];
const screens = {};
let current = null;
let beforeLeaveFn = () => true;

// Each screen registers a function that runs whenever its panel opens.
export function registerScreen(tab, onShow) {
  screens[tab] = onShow;
}

function tabFromHash() {
  const t = location.hash.replace(/^#/, "");
  return TABS.includes(t) ? t : "today";
}

function show(tab, focusHeading) {
  for (const t of TABS) {
    const btn = document.getElementById("tab-" + t);
    const panel = document.getElementById("panel-" + t);
    const selected = t === tab;
    btn.setAttribute("aria-selected", selected ? "true" : "false");
    btn.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
  }
  current = tab;
  if (screens[tab]) screens[tab]();
  if (focusHeading) {
    const heading = document.querySelector("#panel-" + tab + " h2");
    if (heading) heading.focus();
  }
}

export function currentTab() {
  return current;
}

export function initTabs({ beforeLeave } = {}) {
  if (beforeLeave) beforeLeaveFn = beforeLeave;
  let focusNext = false;
  const go = (tab) => {
    if (tab === current) { focusNext = false; return; }
    if (current && beforeLeaveFn(current) === false) {
      history.replaceState(null, "", "#" + current);
      focusNext = false;
      return;
    }
    show(tab, focusNext);
    focusNext = false;
  };
  const goTo = (tab) => {
    focusNext = true;
    if (location.hash === "#" + tab) go(tab);
    else location.hash = tab;
  };
  window.addEventListener("hashchange", () => go(tabFromHash()));
  TABS.forEach((t, i) => {
    const btn = document.getElementById("tab-" + t);
    btn.addEventListener("click", () => goTo(t));
    btn.addEventListener("keydown", (e) => {
      let j = null;
      if (e.key === "ArrowRight") j = (i + 1) % TABS.length;
      else if (e.key === "ArrowLeft") j = (i + TABS.length - 1) % TABS.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = TABS.length - 1;
      if (j === null) return;
      e.preventDefault();
      document.getElementById("tab-" + TABS[j]).focus();
    });
  });
  on("navigate", ({ tab }) => {
    if (TABS.includes(tab)) goTo(tab);
  });
  show(tabFromHash(), false);
}
