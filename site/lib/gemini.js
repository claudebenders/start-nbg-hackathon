// AI reading, network part: sends a request to Google Gemini straight from the browser.
// The key comes from Settings on this device. It is never logged or stored anywhere else.
import { AI_MODELS, buildGeminiRequest, parseGeminiResponse, classifyHttpError, normalizeAiResult } from "./ai-extract.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta/";
const CALL_TIMEOUT_MS = 45000;
const RETRY_WAIT_MS = 2000;

const wait = (ms, signal) => new Promise((resolve) => {
  const t = setTimeout(resolve, ms);
  if (signal) signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
});

// One call to one model. Returns { ok: true, data, model } or { ok: false, reason, next } where
// next says whether another model is worth trying.
async function callModel(model, key, body, signal) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) return { ok: false, reason: "timeout", next: false };
    signal.addEventListener("abort", onAbort, { once: true });
  }
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, CALL_TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetch(`${BASE}models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (_) {
      if (timedOut) return { ok: false, reason: "timeout", next: true };
      if (signal && signal.aborted) return { ok: false, reason: "timeout", next: false };
      return { ok: false, reason: navigator.onLine === false ? "offline" : "timeout", next: navigator.onLine !== false };
    }
    let text = "";
    try { text = await res.text(); } catch (_) { /* treated as an empty body */ }
    if (!res.ok) {
      const kind = classifyHttpError(res.status, text);
      if (kind === "bad-key") return { ok: false, reason: "bad-key", next: false };
      if (kind === "quota") return { ok: false, reason: "quota", next: true };
      if (kind === "busy") return { ok: false, reason: "busy", next: true };
      return { ok: false, reason: "bad-answer", next: true };
    }
    let json = null;
    try { json = JSON.parse(text); } catch (_) { return { ok: false, reason: "bad-answer", next: true }; }
    const parsed = parseGeminiResponse(json);
    if (!parsed.ok) return { ok: false, reason: parsed.error === "blocked" ? "blocked" : "bad-answer", next: parsed.error !== "blocked" };
    return { ok: true, data: parsed.data, model: parsed.model || model };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

export async function extractWithAI({ text = "", images = [], settings, signal } = {}) {
  const key = settings && settings.ai && typeof settings.ai.key === "string" ? settings.ai.key.trim() : "";
  if (key === "") return { ok: false, reason: "no-key" };
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
  let body;
  try {
    body = buildGeminiRequest({ text, images, courses: settings.courses });
  } catch (_) {
    return { ok: false, reason: "nothing" };
  }
  let last = { reason: "bad-answer" };
  for (let i = 0; i < AI_MODELS.length; i++) {
    if (signal && signal.aborted) return { ok: false, reason: "timeout" };
    let r = await callModel(AI_MODELS[i], key, body, signal);
    if (!r.ok && i === AI_MODELS.length - 1 && r.next && r.reason !== "offline") {
      await wait(RETRY_WAIT_MS, signal);
      r = await callModel(AI_MODELS[i], key, body, signal);
    }
    if (r.ok) return { ok: true, result: normalizeAiResult(r.data, { courses: settings.courses }), model: r.model };
    last = r;
    if (!r.next) break;
  }
  return { ok: false, reason: last.reason };
}

export async function testKey(key) {
  const k = String(key == null ? "" : key).trim();
  if (k === "") return { ok: false, reason: "no-key" };
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${BASE}models?pageSize=1`, { headers: { "x-goog-api-key": k }, signal: controller.signal });
    if (res.ok) return { ok: true, reason: "" };
    let text = "";
    try { text = await res.text(); } catch (_) { /* ignore */ }
    const kind = classifyHttpError(res.status, text);
    return { ok: false, reason: kind === "bad-request" || kind === "unknown" ? "bad-answer" : kind };
  } catch (_) {
    return { ok: false, reason: navigator.onLine === false ? "offline" : "timeout" };
  } finally {
    clearTimeout(timer);
  }
}

// Plain words for the reasons above, shared by the screens.
export const AI_REASON_TEXT = {
  "no-key": "no AI key in Settings",
  offline: "no internet",
  "bad-key": "the AI key was refused",
  quota: "the free AI limit is used up for now",
  busy: "the AI service is busy",
};
export function aiReasonText(reason) {
  return AI_REASON_TEXT[reason] || "the AI could not read it";
}
