// Service worker: after the first visit the app opens without internet.
// SHELL lists every file of the app. SHELL_VERSION is a fingerprint of those files, written by
// "node tools/stamp-sw.mjs". A new fingerprint makes phones fetch the new version.
const SHELL_VERSION = "beebc85344fe";
const SHELL_CACHE = "shell-" + SHELL_VERSION;

const SHELL = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "certificate.html",
  "certificate.js",
  "manifest.webmanifest",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon-180.png",
  "lib/agenda.js",
  "lib/ai-extract.js",
  "lib/certificate.js",
  "lib/csv.js",
  "lib/gemini.js",
  "lib/history.js",
  "lib/parser.js",
  "lib/payments.js",
  "lib/records.js",
  "lib/reminders.js",
  "lib/speech.js",
  "lib/store.js",
  "lib/sync.js",
  "ui/capture.js",
  "ui/dom.js",
  "ui/history-view.js",
  "ui/messages.js",
  "ui/record-form.js",
  "ui/registrations.js",
  "ui/settings.js",
  "ui/source-screenshot.js",
  "ui/source-voice.js",
  "ui/state.js",
  "ui/sync-runner.js",
  "ui/sync-status.js",
  "ui/tabs.js",
  "ui/today.js",
];

// The text-recognition program comes from jsDelivr the first time she reads a screenshot and is
// kept here afterwards. Change the name only when the pinned Tesseract version changes.
const OCR_CACHE = "ocr-lib-v1";
const OCR_PREFIXES = [
  "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/",
  "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/",
];
// Screenshots shared to the installed app wait here until the page picks them up.
const SHARED_CACHE = "shared-images";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL.map((path) => new Request(path, { cache: "reload" })))),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key === SHELL_CACHE || key === OCR_CACHE || key === SHARED_CACHE) continue;
      if (key.startsWith("shell-") || key.startsWith("ocr-lib-")) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// The page asks before a new version takes over (the update banner in app.js).
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  // The AI service (Google Gemini) always goes straight to the network and is never cached.
  if (url.hostname === "generativelanguage.googleapis.com") return;
  if (request.method === "POST" && url.origin === self.location.origin && url.pathname.endsWith("/share-target")) {
    event.respondWith(receiveShared(request));
    return;
  }
  if (request.method !== "GET") return;
  if (url.origin === self.location.origin) {
    event.respondWith(fromShell(request));
    return;
  }
  if (OCR_PREFIXES.some((prefix) => request.url.startsWith(prefix))) {
    event.respondWith(fromOcrCache(request));
  }
  // Everything else goes to the network and is never stored here: the email sender on
  // script.google.com, Google Calendar, WhatsApp, and the language data on jsDelivr
  // (Tesseract keeps that in its own storage).
});

async function fromShell(request) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  try {
    return await fetch(request);
  } catch (error) {
    if (request.mode === "navigate") {
      const page = await cache.match("index.html");
      if (page) return page;
    }
    throw error;
  }
}

async function fromOcrCache(request) {
  const cache = await caches.open(OCR_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function receiveShared(request) {
  const form = await request.formData();
  const files = form.getAll("images").filter((f) => f && typeof f === "object" && "size" in f);
  const cache = await caches.open(SHARED_CACHE);
  for (const key of await cache.keys()) await cache.delete(key);
  for (let i = 0; i < files.length; i++) {
    await cache.put(new Request(new URL("shared-image/" + i, self.registration.scope)),
      new Response(files[i], { headers: { "Content-Type": files[i].type || "image/png" } }));
  }
  return Response.redirect(new URL("./?shared=" + files.length + "#capture", self.registration.scope).href, 303);
}
