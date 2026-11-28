// Capture source: speak the details. Uses the browser's speech recognition (needs internet and a secure page).
import { h } from "./dom.js";
import { registerCaptureSource, addCaptureHint } from "./capture.js";
import { speechTranscript, joinSpoken } from "../lib/speech.js";
import { getMeta, setMeta } from "../lib/store.js";

const SR = typeof window !== "undefined" ? (window.SpeechRecognition || window.webkitSpeechRecognition) : undefined;
const LANGS = { "ne-NP": "Nepali", "en-IN": "English" };
const KEYBOARD_MIC = "use your keyboard's mic button";

export function registerVoiceSource() {
  if (!SR) {
    addCaptureHint("Tip: to speak instead of typing, tap the box and use your keyboard's mic button.");
    return;
  }
  registerCaptureSource({ id: "voice", label: "Speak the details", mount });
}

function mount(container, ctx) {
  let currentLang = "ne-NP";
  let rec = null;
  let wanted = false;
  let base = "";
  let committed = "";
  let sessionFinal = "";
  let lastPut = "";
  let quickEnds = 0;
  let startedAt = 0;
  let gone = false;

  const toggle = h("button", { type: "button", class: "primary", "aria-pressed": "false", onclick: onToggle }, "Start speaking");
  const indicator = h("p", { class: "rec-indicator", role: "status", hidden: true },
    h("span", { class: "rec-dot", "aria-hidden": "true" }), " Listening… speak now. Tap Stop when you are done.");
  const errorEl = h("p", { class: "error", role: "alert", hidden: true });
  const radios = Object.keys(LANGS).map((value) => {
    const input = h("input", { type: "radio", name: "voice-lang", value, checked: value === currentLang,
      onchange: () => onLang(value) });
    return h("label", { class: "voice-lang-option" }, input, " " + LANGS[value]);
  });
  const langSet = h("fieldset", { class: "voice-lang" }, h("legend", {}, "Language you will speak"), radios);
  const noteHost = h("div");
  container.append(noteHost, langSet, h("div", { class: "actions" }, toggle), indicator, errorEl,
    h("p", { class: "hint" }, "The words appear in the box above. Check them, then tap Read details."));

  document.addEventListener("visibilitychange", onVis);

  Promise.all([getMeta("voiceLang"), getMeta("voiceNoteShown")]).then(([lang, shown]) => {
    if (gone) return;
    currentLang = lang === "en-IN" ? "en-IN" : "ne-NP";
    radios.forEach((l) => { const i = l.querySelector("input"); i.checked = i.value === currentLang; });
    if (shown !== true) {
      noteHost.append(h("p", { class: "notice" },
        "Speaking needs internet. Your browser sends the sound to Google to turn it into text. Nothing is saved until you tap Save."));
      setMeta("voiceNoteShown", true).catch((e) => console.error(e));
    }
  }).catch((e) => console.error(e));

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }

  function setRecording(on) {
    toggle.textContent = on ? "Stop" : "Start speaking";
    toggle.setAttribute("aria-pressed", on ? "true" : "false");
    indicator.hidden = !on;
  }

  function goIdle(focus) {
    setRecording(false);
    if (focus && !gone) toggle.focus();
  }

  function onToggle() {
    if (rec || wanted) {
      wanted = false;
      if (rec) { try { rec.stop(); } catch (e) { console.error(e); goIdle(true); } }
      return;
    }
    errorEl.hidden = true;
    if (navigator.onLine === false) {
      showError("Speaking needs internet. Check your connection and try again, or " + KEYBOARD_MIC + ".");
      return;
    }
    base = ctx.getText();
    committed = "";
    lastPut = base;
    wanted = true;
    quickEnds = 0;
    begin();
  }

  function begin() {
    const r = new SR();
    rec = r;
    r.lang = currentLang;
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onresult = (e) => onResult(r, e);
    r.onerror = (e) => onError(e);
    r.onend = () => onEnd(r);
    startedAt = performance.now();
    try {
      r.start();
    } catch (e) {
      console.error(e);
      rec = null;
      wanted = false;
      showError("Speech-to-text could not start. Tap Start speaking to try again.");
      goIdle(false);
      return;
    }
    setRecording(true);
  }

  function onResult(r, e) {
    if (r !== rec) return;
    if (ctx.getText() !== lastPut) {
      stopNow();
      showError("I stopped listening because you changed the text. Tap Start speaking to go on.");
      return;
    }
    const { final, interim } = speechTranscript(
      Array.from(e.results, (x) => ({ transcript: x[0].transcript, isFinal: x.isFinal })));
    sessionFinal = final;
    const spoken = [committed, final, interim].filter(Boolean).join(" ");
    lastPut = joinSpoken(base, spoken);
    ctx.putText(lastPut, "voice");
    quickEnds = 0;
  }

  function onError(e) {
    switch (e.error) {
      case "no-speech":
        showError("I did not hear anything. Tap Start speaking and talk close to the phone.");
        wanted = false;
        break;
      case "not-allowed":
      case "service-not-allowed":
        showError("The app is not allowed to use the microphone. Allow the microphone for this site in your browser settings, then try again. You can also " + KEYBOARD_MIC + ".");
        wanted = false;
        break;
      case "network":
        showError("Speaking needs internet. Check your connection and try again, or " + KEYBOARD_MIC + ".");
        wanted = false;
        break;
      case "audio-capture":
        showError("No microphone was found on this phone.");
        wanted = false;
        break;
      case "language-not-supported":
        showError("This phone cannot turn " + LANGS[currentLang] + " speech into text. Try the other language, or " + KEYBOARD_MIC + ".");
        wanted = false;
        break;
      case "aborted":
        break;
      default:
        showError("Speech-to-text stopped (" + e.error + "). Tap Start speaking to try again.");
        wanted = false;
    }
  }

  function onEnd(r) {
    if (r !== rec) return;
    committed = [committed, sessionFinal].filter(Boolean).join(" ");
    sessionFinal = "";
    rec = null;
    if (wanted) {
      if (performance.now() - startedAt < 1000) quickEnds += 1;
      if (quickEnds >= 3) {
        wanted = false;
        showError("Speech-to-text keeps stopping. Tap Start speaking to try again.");
        goIdle(true);
        return;
      }
      begin();
      return;
    }
    goIdle(true);
  }

  function stopNow() {
    wanted = false;
    const r = rec;
    rec = null;
    if (r) { try { r.abort(); } catch (e) { console.error(e); } }
    goIdle(false);
  }

  function onLang(value) {
    currentLang = value;
    setMeta("voiceLang", value).catch((e) => console.error(e));
    if (rec && wanted) { try { rec.stop(); } catch (e) { console.error(e); } }
  }

  function onVis() {
    if (document.hidden) stopNow();
  }

  return () => {
    gone = true;
    stopNow();
    document.removeEventListener("visibilitychange", onVis);
  };
}
