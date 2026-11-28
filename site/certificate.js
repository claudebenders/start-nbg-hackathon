// Certificate page: one A4 page per completed trainee, ready to print or save as PDF.
// Opened from the Registrations tab as certificate.html?sn=12 or certificate.html?sn=12,13,14.
import { openStore, getSettings, getAllRecords } from "./lib/store.js";
import { buildCertificate, certificateSettingsProblems } from "./lib/certificate.js";
import * as history from "./lib/history.js";
import { h, clear } from "./ui/dom.js";

const statusEl = document.getElementById("cert-status");
const pagesEl = document.getElementById("cert-pages");
const printBtn = document.getElementById("print-btn");
let prepared = [];   // pages shown, for the History entries
let logged = false;

function requestedSns() {
  const raw = new URLSearchParams(location.search).get("sn") || "";
  const out = [];
  for (const part of raw.split(",")) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

function showRefusal(heading, lines, link) {
  clear(statusEl);
  statusEl.append(h("div", { class: "refusal" },
    h("h1", {}, heading),
    lines.length ? h("ul", {}, lines.map((t) => h("li", {}, t))) : null,
    link ? h("p", {}, h("a", { href: link.href }, link.text)) : null));
}

function detail(label, value) {
  return value ? h("div", {}, h("dt", {}, label), h("dd", { dir: "auto" }, value)) : null;
}

function renderPage(p) {
  return h("article", { class: "cert-page", "aria-label": `Certificate for SN ${p.sn}` },
    h("div", { class: "cert-frame" },
      p.logo ? h("img", { class: "cert-logo", src: p.logo, alt: "" }) : null,
      h("h2", { class: "cert-title", dir: "auto" }, p.title),
      h("p", { class: "cert-name", dir: "auto" }, p.name),
      h("p", { class: "cert-body", dir: "auto" }, p.body),
      h("dl", { class: "cert-details" },
        detail("Training type", p.course),
        detail("Duration", p.duration),
        detail("Address", p.address),
        detail("Completed on", p.completedOn),
        h("div", {}, h("dt", {}, "Certificate no."), h("dd", { class: "cert-number" }, p.number))),
      h("div", { class: "cert-sign" }, h("div", { class: "cert-sign-line" }), h("p", {}, "Signature")),
      p.footer ? h("p", { class: "cert-footer", dir: "auto" }, p.footer) : null));
}

async function logPrepared() {
  if (logged || prepared.length === 0) return;
  logged = true;
  for (const p of prepared) {
    try {
      await history.log({ type: "records", action: "certificate.prepared", sn: p.sn, name: p.name, result: `Certificate no. ${p.number}` });
    } catch (e) {
      console.error(e);
    }
  }
}

async function start() {
  const sns = requestedSns();
  if (sns.length === 0) {
    showRefusal("No trainee was chosen", ["Go back to the app and pick completed trainees on the Registrations tab."], { href: "./#registrations", text: "Back to Registrations" });
    return;
  }
  let settings;
  let records;
  try {
    await openStore();
    settings = await getSettings();
    records = await getAllRecords();
  } catch (e) {
    showRefusal("The certificates could not be made", [(e && e.message ? e.message : "The data could not be read.") + " Your data has not been changed."]);
    return;
  }
  const missing = certificateSettingsProblems(settings);
  if (missing.length > 0) {
    showRefusal("The certificate is not ready yet", ["Fill in these settings first:", ...missing], { href: "./#settings", text: "Open Settings" });
    return;
  }
  const leftOut = [];
  for (const sn of sns) {
    const record = records.find((r) => r.sn === sn);
    if (!record) { leftOut.push(`SN ${sn} no longer exists.`); continue; }
    const built = buildCertificate(record, settings);
    if (built.ok) prepared.push(built.page);
    else leftOut.push(...built.problems);
  }
  clear(statusEl);
  if (leftOut.length > 0) {
    statusEl.append(h("div", { class: "left-out" },
      h("p", {}, prepared.length ? "These certificates were left out:" : "No certificate could be made:"),
      h("ul", {}, leftOut.map((t) => h("li", {}, t)))));
  }
  clear(pagesEl);
  pagesEl.append(...prepared.map(renderPage));
  if (prepared.length === 0) return;
  document.title = prepared.length === 1 ? `Certificate ${prepared[0].number}, ${prepared[0].name}` : `Certificates (${prepared.length})`;
  printBtn.textContent = prepared.length === 1 ? "Print or save as PDF" : `Print or save ${prepared.length} certificates as PDF`;
  printBtn.hidden = false;
  printBtn.addEventListener("click", async () => {
    await logPrepared();
    window.print();
  });
  window.addEventListener("beforeprint", () => { logPrepared(); });
}

start();
