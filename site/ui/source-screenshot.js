// Capture source: read chat screenshots on this phone with Tesseract.js (loaded only when first needed).
import { h, clear } from "./dom.js";
import { registerCaptureSource } from "./capture.js";
import { joinScreenshotTexts } from "../lib/parser.js";
import { getMeta, setMeta } from "../lib/store.js";
import { extractWithAI, aiReasonText } from "../lib/gemini.js";
import { state } from "./state.js";

const TESS_ESM = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js";
const TESS_WORKER = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js";
const TESS_CORE = "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1";
const MAX_LONG_SIDE = 2000;
const MIN_SHORT_SIDE = 1000;
const AI_MAX_IMAGES = 6;
const AI_LONG_SIDE = 1600;

// A picture made smaller for the AI: JPEG, longest side 1600 px, as base64 without the data: prefix.
async function prepareForAi(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, AI_LONG_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const url = canvas.toDataURL("image/jpeg", 0.85);
  return { mimeType: "image/jpeg", data: url.slice(url.indexOf(",") + 1) };
}

let tesseractPromise = null;
function loadTesseract() {
  if (!tesseractPromise) {
    tesseractPromise = import(TESS_ESM).then((m) => m.default).catch((e) => { tesseractPromise = null; throw e; });
  }
  return tesseractPromise;
}

async function startWorker(Tesseract, onProgress) {
  let fail;
  const failed = new Promise((_, reject) => { fail = reject; });
  let timer = null;
  const kick = () => { clearTimeout(timer); timer = setTimeout(() => fail(new Error("timeout")), 90000); };
  kick();
  try {
    return await Promise.race([
      Tesseract.createWorker("eng+nep", 1, {
        workerPath: TESS_WORKER,
        corePath: TESS_CORE,
        logger: (m) => { kick(); onProgress(m); },
        errorHandler: (err) => fail(new Error(String(err))),
      }),
      failed,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function prepareImage(file) {
  const bmp = await createImageBitmap(file);
  const long = Math.max(bmp.width, bmp.height);
  const short = Math.min(bmp.width, bmp.height);
  let scale = Math.min(1, MAX_LONG_SIDE / long);
  scale = Math.max(scale, Math.min(1, MIN_SHORT_SIDE / short));
  if (scale >= 1) { bmp.close(); return file; }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("resize failed"))), "image/png"));
}

function isPicture(f) {
  if (f.type) return f.type.startsWith("image/");
  return /\.(png|jpe?g|webp)$/i.test(f.name || "");
}

export function registerScreenshotSource() {
  const ok = typeof WebAssembly === "object" && typeof Worker === "function" && typeof createImageBitmap === "function";
  if (!ok) return;
  registerCaptureSource({ id: "screenshot", label: "Read a screenshot", mount });
}

let pendingShared = [];
export async function consumeSharedImages(openSource) {
  const params = new URLSearchParams(location.search);
  if (!params.has("shared") || !("caches" in window)) return;
  history.replaceState(null, "", location.pathname + location.hash);
  try {
    const cache = await caches.open("shared-images");
    const keys = await cache.keys();
    const items = [];
    for (const req of keys) {
      const m = /shared-image\/(\d+)$/.exec(new URL(req.url).pathname);
      const res = await cache.match(req);
      if (m && res) items.push({ i: Number(m[1]), blob: await res.blob(), type: res.headers.get("Content-Type") || "" });
      await cache.delete(req);
    }
    items.sort((a, b) => a.i - b.i);
    pendingShared = items.map((x, n) => new File([x.blob], `shared-${n + 1}`, { type: x.type || x.blob.type }));
  } catch (e) { console.error(e); return; }
  if (pendingShared.length > 0) openSource("screenshot");
}

function mount(container, ctx) {
  let stopped = false;
  let worker = null;
  let running = false;
  let firstUse = false;
  let wake = () => {};
  let stopSignal = Promise.resolve();

  const input = h("input", { type: "file", id: "shot-files", class: "visually-hidden", accept: "image/*", multiple: true });
  const label = h("label", { for: "shot-files", class: "button-like primary" }, "Choose screenshots");
  const list = h("ol", { class: "ocr-progress", "aria-live": "polite" });
  const errorEl = h("p", { class: "error", role: "alert", hidden: true });
  const noticeEl = h("p", { class: "notice", role: "status", hidden: true });
  const stopBtn = h("button", { type: "button", class: "secondary", hidden: true, onclick: () => {
    stopped = true;
    wake();
    killWorker();
  } }, "Stop reading");
  const hint = h("p", { class: "hint" },
    "Pick one or more chat screenshots, in order. With an AI key in Settings they are sent to Google Gemini to be read; without one they are read on this phone and not uploaded.");
  container.append(hint, input, label, list, errorEl, noticeEl, h("div", { class: "actions" }, stopBtn));

  getMeta("ocrReady").then((v) => {
    if (v !== true && !stopped) {
      firstUse = true;
      hint.append(" The first time, the reading tool is downloaded (about 9 MB), so you need internet once.");
    }
  }).catch((e) => console.error(e));

  input.addEventListener("change", () => {
    const files = Array.from(input.files || []);
    input.value = "";
    if (files.length > 0 && !running) run(files);
  });

  function killWorker() {
    const w = worker;
    worker = null;
    if (w) w.terminate().catch(() => {});
  }

  function setBusy(on) {
    running = on;
    input.disabled = on;
    label.classList.toggle("is-disabled", on);
    stopBtn.hidden = !on;
  }

  function fail(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }

  async function run(files) {
    errorEl.hidden = true;
    noticeEl.hidden = true;
    clear(list);
    stopped = false;
    stopSignal = new Promise((resolve) => { wake = resolve; }).then(() => { throw new Error("stopped"); });
    stopSignal.catch(() => {});
    const pics = files.filter(isPicture);
    if (pics.length === 0) {
      fail("These files are not pictures. Choose screenshots (PNG or JPG).");
      return;
    }
    let aiNotice = "";
    if (ctx.aiAvailable()) {
      if (pics.length > AI_MAX_IMAGES) {
        fail(`Pick at most ${AI_MAX_IMAGES} screenshots at a time.`);
        return;
      }
      setBusy(true);
      stopBtn.hidden = true;
      list.append(h("li", {}, "Reading with AI…"));
      let ai;
      try {
        const images = [];
        for (const f of pics) images.push(await prepareForAi(f));
        ai = await extractWithAI({ images, settings: state.settings });
      } catch (e) {
        console.error(e);
        ai = { ok: false, reason: "bad-answer" };
      }
      setBusy(false);
      clear(list);
      if (ai.ok) {
        ctx.useAiResult(ai.result, ai.result.transcript);
        return;
      }
      aiNotice = `The AI could not read the pictures (${aiReasonText(ai.reason)}), so they were read on this phone instead. Check the text carefully. `;
    }
    let ready = false;
    try { ready = (await getMeta("ocrReady")) === true; } catch (e) { console.error(e); }
    if (navigator.onLine === false && !ready) {
      fail("The reading tool is not on this phone yet. Connect to the internet once and try again. You can also type the details.");
      return;
    }
    const n = pics.length;
    const rows = pics.map((_, i) => {
      const text = h("span", {}, `Picture ${i + 1} of ${n}: waiting`);
      const bar = h("progress", { max: "1", value: "0" });
      list.append(h("li", {}, text, bar));
      return { text, bar };
    });
    const setRow = (i, msg) => { rows[i].text.textContent = `Picture ${i + 1} of ${n}: ${msg}`; };
    let current = 0;
    let lastPct = -1;
    let lastKind = "";
    const onProgress = (m) => {
      if (!m || typeof m.status !== "string") return;
      const pct = Math.round((Number(m.progress) || 0) * 100);
      const status = m.status.toLowerCase();
      if (status.includes("recognizing text")) {
        if (lastKind === "read" + current && pct === lastPct) return;
        lastKind = "read" + current; lastPct = pct;
        rows[current].bar.value = pct / 100;
        setRow(current, `reading ${pct}%`);
      } else if (status.includes("core") || status.includes("traineddata") || status.includes("initializ")) {
        if (lastKind === "setup" && pct === lastPct) return;
        lastKind = "setup"; lastPct = pct;
        setRow(0, `getting the reading tool ready ${pct}%` + (firstUse && !ready ? " (first time: downloading about 9 MB)" : ""));
      }
    };

    setBusy(true);
    const texts = [];
    try {
      try {
        const Tesseract = await loadTesseract();
        worker = await startWorker(Tesseract, onProgress);
      } catch (e) {
        console.error(e);
        fail(navigator.onLine === false
          ? "No internet connection. The reading tool needs internet the first time. Try again when you are online, or type the details."
          : "The reading tool could not be loaded. Check your internet connection and try again, or type the details.");
        return;
      }
      for (let i = 0; i < n && !stopped; i++) {
        current = i;
        setRow(i, "reading");
        let image;
        try {
          image = await prepareImage(pics[i]);
        } catch (e) {
          console.error(e);
          setRow(i, "could not be opened. Use a normal screenshot (PNG or JPG)");
          continue;
        }
        try {
          const { data } = await Promise.race([worker.recognize(image), stopSignal]);
          texts.push(data.text);
          rows[i].bar.value = 1;
          setRow(i, typeof data.confidence === "number" && data.confidence < 50
            ? "done, but hard to read. Check the text carefully" : "done");
        } catch (e) {
          if (stopped) break;
          console.error(e);
          setRow(i, "could not be read");
        }
      }
    } finally {
      try { if (worker) await worker.terminate(); } catch (e) { console.error(e); }
      worker = null;
      setBusy(false);
    }
    if (texts.length > 0) {
      try { await setMeta("ocrReady", true); } catch (e) { console.error(e); }
    }
    const text = joinScreenshotTexts(texts);
    if (text === "") {
      fail("No text was found in these pictures. Try a clearer screenshot, or type the details.");
      return;
    }
    const before = ctx.getText().trim();
    ctx.putText(before === "" ? text : before + "\n\n" + text, "screenshot");
    noticeEl.textContent = aiNotice + (stopped ? "Stopped. " : "") +
      `Text from ${texts.length} of ${n} screenshots is in the box above. Check it and fix any mistakes, then tap Read details.` +
      (before !== "" ? " It was added below the text that was already there." : "");
    noticeEl.hidden = false;
    ctx.showText();
  }

  if (pendingShared.length > 0) {
    const shared = pendingShared;
    pendingShared = [];
    run(shared);
  }

  return () => {
    stopped = true;
    wake();
    killWorker();
  };
}
