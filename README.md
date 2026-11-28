# Registration helper

A phone app for a small training business. It turns a pasted chat, a screenshot or a voice note
into a registration row that the owner checks before saving. It keeps the list on the phone,
exports CSV, gives one-tap Google Calendar reminders and ready-made messages, keeps a History,
prints completion certificates, and sends payment-reminder emails from her own Google account.

## Your data

Registrations and settings stay in the browser on her phone (IndexedDB). They are not sent to a
server. A backup file can be downloaded and restored from the Registrations tab. The one
exception is the small payment list that the email sender needs; it goes only to her own Google
account, once she sets that up (see `apps-script/SETUP.md`). Text and screenshots read with AI go
to Google Gemini only if she saves a Gemini key in Settings. The key stays on the phone and is
left out of backups.

## Run it on your computer

Needs Node 20 or newer.

```
node tools/serve.mjs
```

Then open `http://127.0.0.1:8080/`. A different port can be given: `node tools/serve.mjs 9000`.

## First steps for the owner

Read `docs/HOW-TO.md` (English and Nepali). For the automatic payment emails, follow
`apps-script/SETUP.md` once.

## The checks

`node checks/all.mjs` must end with `RESULT: all checks passed`. The Claude Code hook and the
pipeline run the same checks. Every output line that is not a pass is one of these:

| Line in the output | What it means | What to do |
| --- | --- | --- |
| `WRONG` | A case gives a different answer from the one the business confirmed. | Fix the helper, not the case. |
| `MOVED` | A confirmed answer changed with no new confirmation, or a case vanished. | Put it back, or say who confirmed the change. |
| `SLOP` | Filler or an unfinished marker is on a page a customer sees. | Finish the text or remove it. |
| `BROKEN` | A check was weakened or crashed. | Repair the check. A check that cannot fail proves nothing. |

**A new rule starts as a case.** Add a case to `cases/cases.json` with the answer the owner
confirmed and who confirmed it in `confirmedBy`, watch it fail, then fix the code in
`site/lib/`. `CLAUDE.md` has the full rules.

## After changing a file in site/

Run `node tools/stamp-sw.mjs`. Without it, phones keep the old version of the app. The
pipeline runs `node tools/stamp-sw.mjs --check` and refuses a stale stamp.

Before a release, run `node tools/smoke.mjs`. It walks through the app in a headless browser
with a throwaway profile. It needs Edge or Chrome; set `SMOKE_BROWSER` to the browser's path to
pick one.

## Going live

The pipeline deploys `site/` to GitHub Pages only when the checks pass. In the repository, open
Settings, then Pages, and set Source to GitHub Actions. Pull requests also run Basic CI, which
needs a `REVIEW.md` from `/pre-pr-review`.

## What it does not do

- The AI is optional. With a Google Gemini key in Settings, messages and screenshots are read by
  Gemini (they are sent to Google; on the free tier Google may use them to improve its services).
  Without a key, offline, or if Gemini fails, the built-in rules read the message and the form
  says so. The AI can make mistakes, so she always reviews the form before saving.
- Without AI, reading a screenshot depends on how clear the screenshot is.
- Certificates use only the wording she writes in Settings.

## Licence

MIT. See `LICENSE`.
