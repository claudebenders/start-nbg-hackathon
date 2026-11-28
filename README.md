# Darta (दर्ता)

A phone app for a small nurse-training business in Nepal. Students sign up through TikTok and
Instagram DMs and phone calls. Darta turns a pasted chat, a screenshot or a voice note into a
registration row, keeps the list on her phone, and handles the follow-ups, payment reminders and
completion certificates that she used to do by hand.

It reads English, Romanised Nepali and Nepali (Devanagari), mixed freely.

## How to use it

1. **Install.** Open the app link in Chrome on the phone and choose *Add to Home screen*
   (on an iPhone: Safari → Share → *Add to Home Screen*). After the first visit it works offline.
2. **Settings first.** Add your courses (name, duration, fee), follow-up days, message wording
   and certificate text.
3. **Capture.** Paste a chat, read a screenshot or speak the details. Check the highlighted
   fields, then *Save*. Nothing is saved without your check.
4. **Today.** See who to follow up and whose fee is due. Add a reminder to Google Calendar in one
   tap, or copy a ready-made message for WhatsApp, SMS or Instagram.
5. **Registrations.** Search, edit, record payments, export CSV for Excel, and download a backup
   every week.
6. **History.** Everything the app did, newest first.

The full guide, in English and Nepali, is in [`docs/HOW-TO.md`](docs/HOW-TO.md). Automatic
payment emails need a one-time setup: [`apps-script/SETUP.md`](apps-script/SETUP.md).

## Your data

Everything stays on the phone (IndexedDB); there is no server. Two optional exceptions, both
switched on by the owner:

- **Payment emails:** a small payment list goes to her own Google account.
- **AI reading:** with a Google Gemini key in Settings, messages and screenshots are sent to
  Google. Without a key, built-in rules read them on the phone.

## Run it locally

Needs Node 20 or newer. No packages to install.

```
node tools/serve.mjs          # then open http://127.0.0.1:8080/
```

## Project layout

```
site/                 the app (static files, deployed to GitHub Pages)
  index.html          app shell; style.css is the whole design
  app.js              starts the app
  lib/                business rules: pure functions, tested by the cases
  ui/                 one file per screen (Today, Capture, Registrations, History, Settings)
  certificate.html    printable A4 certificates
  sw.js               service worker for offline use
  icons/              logo, drawn by tools/make-icons.mjs
apps-script/          the email sender that runs in her Google account, plus its setup guide
cases/cases.json      real examples with the answer the owner confirmed
checks/               the checks; checks/all.mjs runs them all
tools/                local server, smoke test, service-worker stamp, icon maker
docs/HOW-TO.md        guide for the owner (EN/NE)
PROJECT_PLAN.md       the plan and decisions behind the app
```

## Changing the app

- **A new rule starts as a case.** Add it to `cases/cases.json` with who confirmed it in
  `confirmedBy`, watch it fail, then fix `site/lib/`. See `CLAUDE.md` for the rules.
- **Run the checks:** `node checks/all.mjs` must end with `RESULT: all checks passed`.
  The Claude Code hook and the pipeline run the same command.
- **After editing `site/`:** run `node tools/stamp-sw.mjs`, or phones keep the old version.
- **Before a release:** `node tools/smoke.mjs` walks through the app in headless Chrome or Edge.

## Going live

On every push to `main`, the pipeline runs the checks and deploys `site/` to GitHub Pages only
if they pass. To switch it on: repository Settings → Pages → Source: *GitHub Actions*.

## Licence

MIT. See `LICENSE`.
