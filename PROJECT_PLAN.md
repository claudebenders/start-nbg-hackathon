# Project Plan: Registration & Reminder Helper for a Nursing Training Business

## 1. Context

The owner runs a small business in Nepal that trains nurses and healthcare workers (old age care, palliative care, and so on). Most new students find her through TikTok and Instagram posts. They DM her or comment, and leave their personal details in the chat. Some call instead.

Today, for every interested person she:
- copies the details by hand into a form or spreadsheet,
- remembers who to follow up with,
- chases people who have not paid the training fee,
- prepares a completion certificate with the trainee's details, which she then prints, signs and sends.

This is slow, repetitive and easy to get wrong. The goal is a simple app on her phone that:
1. reads a chat screenshot, a voice note or pasted text, and fills in the registration row for her to check,
2. keeps the spreadsheet on her device and exports it to Excel/CSV,
3. adds follow-up and payment reminders to her Google Calendar in one tap,
4. **automatically emails trainees who have not paid by the due date**,
5. gives her ready-made messages she can copy and send,
6. shows a **History** tab of everything the app did on its own or on her behalf,
7. produces a printable completion certificate.

## 2. Decisions taken

| Topic | Decision |
| --- | --- |
| Extraction | **AI first, rules as the fallback.** With a Google Gemini key saved in Settings on her device, pasted text, voice transcripts and screenshots (sent as pictures, no OCR) are read by Gemini into the review form. A plain-code step then cleans the answer (phone digits, duration words, course names from her list). With no key, no internet or a Gemini error, the built-in rule-based parser (and Tesseract.js OCR for screenshots) is used, and the form says it was read without AI and why. Voice still uses the browser's built-in speech-to-text. She always reviews every field. |
| Storage | **On her device**, in the browser's storage (IndexedDB). She can export to CSV/Excel and back up or restore the data from a file. The one exception is the small payment list the email sender needs (see §4.5). |
| Calendar | **One-tap "Add to Google Calendar" button**, like the ones in emails. A downloadable `.ics` file is offered as a backup option for other calendars. |
| Payment tracking | **Separate fields** for email, fee, amount paid, due date and next follow-up date. These are kept apart from Remarks. |
| Payment emails | **Sent automatically on the due date** to anyone with an unpaid fee. This uses a small Google Apps Script in her own Google account, so it runs even when the app and phone are off. |
| History | **A History tab** listing every automatic or one-tap action: emails sent or failed, calendar events added, records created, status changes, exports and backups. |
| Ready-made messages | Copy with one tap (EN/NE), with optional WhatsApp/SMS links. |
| Languages | **English, Romanised Nepali and Nepali (Devanagari)**, mixed freely. |

## 3. The spreadsheet

**Main columns** (from `plan.md`, with Full Name made required and Phone Number added; this is what the CSV export shows first):

| Column | Required | Values / notes |
| --- | --- | --- |
| SN | **Yes** | Serial number, assigned automatically and never reused |
| Full Name | **Yes** | The review form will not save without it. If the parser cannot find a name, the field is highlighted for her to type it. |
| Phone Number | No | Nepali mobile (98/97…, 10 digits, optional +977), stored in Latin digits. Used for WhatsApp/SMS links. |
| Address | No | |
| Interested duration of training | No | e.g. "1 month", "3 months" |
| Type of training | No | Picked from her list of courses (old age care, palliative care, …). The list can be edited. |
| Status | No | `inquired` → `enrolled` → `completed` |
| Remarks | No | Anything else (source: TikTok/Instagram/call, preferred start date, notes) |

**Helper fields** (payment option (a); all optional; shown in the record and exported after the main columns):

| Field | Purpose |
| --- | --- |
| Email | Needed for automatic payment emails |
| Fee amount (NPR) | Filled in from the course list, can be changed |
| Amount paid (NPR) + payment entries | Each payment is recorded with its date. Unpaid amount = fee − paid. |
| Payment due date | Sets the date the email goes out |
| Next follow-up date | Sets the follow-up reminder |

SN and Full Name are required; every other field is optional. A row with only a name still saves.

## 4. Features

### 4.1 Capture a registration
Three ways in, all ending at the same **review form**. Nothing saves without her pressing Save.

1. **Chat screenshot (AI, with OCR fallback)**
   - She uploads or shares one or more screenshots (up to 6 at a time).
   - AI first: with a Gemini key and internet, the pictures (made smaller on the phone) go to Gemini in one request, and the review form is filled from its answer. The chat text it read is shown in the text box.
   - Fallback: with no key, no internet or an AI error, Tesseract.js reads them using the English and Nepali language packs (`eng+nep`).
   - The language data is cached after the first download.
   - Tidy-up step: drop chat interface text (times, "Seen", reaction labels) and join broken lines.
2. **Voice note after a phone call (speech-to-text)**
   - She taps the mic and says the details.
   - Uses the browser's built-in speech recognition, with a language switch between `ne-NP` and `en-IN`.
   - Fallback: she can type or dictate with the phone keyboard's own mic.
   - Note: on Chrome/Android, browser speech recognition sends audio to Google and needs internet.
3. **Paste or type text.** For copied DMs, and as a fallback when OCR or speech gets things wrong.

### 4.2 Reading the text: AI first, rule-based parser as the fallback
"Read details" sends the text to Gemini when a key is saved and the phone is online. The answer is cleaned by a pure function (`normalizeAiResult`) that reuses the parser's phone, duration and course rules, and anything it cannot trust is marked as unsure. A small line above the form says "Read with AI (Gemini)" or "Read without AI: <reason>". If the AI is not available, the rule-based parser below runs.

The rule-based parser is a single pure function: `parseRegistration(text) → { fullName, address, duration, trainingType, status, remarks, phone, email }`.

- **Name:** labels like "name", "naam", "mero naam … ho", "नाम", "मेरो नाम".
- **Address:** labels like "address", "thegana", "ठेगाना", "… bata", "… बाट". Optionally checked against a list of Nepal districts and cities.
- **Duration:** numbers (including Devanagari digits ०–९) followed by month/week/day words: "3 months", "3 mahina", "३ महिना", "hapta", "हप्ता".
- **Training type:** keywords matched to her course list, e.g. palliative / प्यालिएटिभ, old age / elderly / बृद्ध / jestha nagarik, caregiver.
- **Phone:** Nepali mobile numbers (98/97…, 10 digits, optional +977), in Latin or Devanagari digits.
- **Email:** standard email pattern.
- **Status:** new captures default to `inquired`.
- **Remarks:** everything that was not matched, so no information is lost.
- Any field it is unsure about is highlighted in the review form for her to check. A missing Full Name blocks saving until she fills it in.

### 4.3 Registrations list (the spreadsheet)
- Table view with search, filter by status, training type and "unpaid", and inline editing.
- Changing status records the date (enrolled on, completed on).
- **Record payment** button: enter the amount and date. The unpaid amount updates, and once it reaches 0 the automatic emails stop.
- **Export:** CSV in UTF-8 (opens in Excel and Google Sheets, with Devanagari intact).
- **Backup/restore:** a full JSON backup file. A reminder to back up appears weekly.

### 4.4 Calendar reminders: one tap to Google Calendar
- **Follow-up reminder:** for `inquired` rows, on the next follow-up date (by default N days after capture, with N set by the owner).
- **Payment reminder:** for `enrolled` rows that are unpaid, on the payment due date.
- Each reminder card has:
  - **"Add to Google Calendar"** (main button). It opens a Google Calendar link with the event already filled in: title, date and time, and details with the person's name, course, amount and phone. If she is signed in to Google, she only taps **Save**. Nothing to download or import. On Android it opens straight in the Google Calendar app.
  - **"Download .ics"** (smaller backup link) for Apple Calendar, Outlook and other calendars.
  - Both actions are recorded in History.
- **Optional upgrade (later phase):** the same Apps Script from §4.5 can create calendar events with no tap at all. Recommended only if the one-tap button still feels like too much.

### 4.5 Automatic payment emails
**How it works**
- A small **Google Apps Script** runs in her own Google account. It is free, needs no server, and sends from her own Gmail address.
- The app syncs a **payment list** to the script: SN, name, email, course, fee, amount paid, due date and language. It syncs after every change while online.
  - Only these fields leave the device, and they are stored in her own Google account. Everything else stays local.
- A **daily timed run** (e.g. 9:00 Nepal time) checks every entry where amount due > 0 and due date = today. It then:
  - sends a polite payment-reminder email (English, Nepali or both) with the amount due and how to pay,
  - optionally sends repeat emails every N days after the due date, up to a set number (the owner decides).
- **Safety rules:**
  - never email the same person twice on the same day,
  - stop as soon as a payment brings the amount due to 0,
  - skip entries with no email, and report them in History so she can send a WhatsApp message instead,
  - a "pause emails" switch for each person and for everyone.
- **Copy of each email** goes to her (BCC or a daily summary email), so she always knows what went out.
- **Results come back to the app:** the script keeps a send log, and the app downloads it into History on each sync.
- **Setup (once, about 10 minutes, with a written guide):**
  1. Open the provided script in her Google account.
  2. Authorise Gmail sending.
  3. Install the daily trigger.
  4. Paste the script's private link and secret key into the app's Settings.

### 4.6 Ready-made messages
- Each reminder or record has **"Copy message"**: one tap copies a polite follow-up or payment message in English or Nepali, filled in with the name, course, amount and date. She pastes it into an Instagram/TikTok DM, WhatsApp or SMS.
- Quick links: open WhatsApp (`wa.me/<phone>?text=…`) or SMS with the message already filled in, when a phone number is known.
- The owner can edit the templates. The payment email uses the same templates, so the wording stays consistent.

### 4.7 History / notifications tab
- A list in date order, newest first. Each entry shows the time, an icon, the action, the person (linked to their record) and the result.
- **Entries recorded:**
  - payment email sent / failed (with the reason) / skipped because there is no email,
  - follow-up or payment event added to Google Calendar, or `.ics` downloaded,
  - message copied or WhatsApp/SMS opened,
  - registration created (and how: screenshot, voice or text), status changed, payment recorded,
  - CSV exported, backup made or restored, sync with the email script done or failed.
- **Unread badge** on the tab for new automatic actions since she last looked, e.g. "3 payment emails sent this morning".
- **Filters:** by type (emails, calendar, records, system) and by person.
- **Today screen:** a short summary at the top: today's follow-ups, payments due today, and emails sent today.
- Stored on the device with the rest of the data, and included in the backups.

### 4.8 Completion certificate
- When status changes to `completed`, the app prepares a certificate from a template with: trainee name, address, training type, duration, completion date and certificate number (from SN).
- A print-friendly A4 page with space for her signature. Opens in the browser to **Print** or **Save as PDF**. Batch printing works for a finished class.
- Recorded in History ("certificate prepared").

## 5. Technical approach

- **App type:** a Progressive Web App (installable on her phone's home screen; works offline after the first load). Plain HTML/CSS/JavaScript, with no build step needed.
- **Hosting:** any static host (e.g. GitHub Pages). Only the empty app is hosted, never her data.
- **Libraries:**
  - Google Gemini (free tier, called directly from the browser with the key from Settings) to read text and screenshots,
  - Tesseract.js for OCR when the AI is not available,
  - the browser's built-in speech recognition,
  - Google Calendar "template" links (`calendar.google.com/calendar/render?action=TEMPLATE&text=…&dates=…&details=…`),
  - an `.ics` generator written by hand.
- **Email sender:** Google Apps Script web app in her account, using `doPost` for sync with a shared secret key, `MailApp`/`GmailApp` to send, a daily time-driven trigger, and a Script Properties/Sheet store for the payment list and send log.
- **Code layout (suggested):**
  - `parser.js`: the extraction rules (pure functions)
  - `reminders.js`: due-date rules, calendar link, `.ics` and message building (pure functions)
  - `payments.js`: amount-due and "who gets an email today" rules (pure functions, shared logic with the script)
  - `store.js`: device storage, export, backup
  - `history.js`: the activity log
  - `sync.js`: talks to the Apps Script
  - `certificate.html/js`, `app.js`, `index.html`: the screens
  - `apps-script/Code.gs`: the email sender, plus `apps-script/SETUP.md`
- **Privacy:** the payment list goes to her own Google account. Messages and screenshots she reads with AI are sent to Google Gemini; on Google's free tier, Google may use them to improve its services. The Gemini key is kept only in Settings on her device and is left out of backups. Without a key nothing is sent to Gemini. No analytics. The secret key stops anyone else from writing to the email script.

## 6. Delivery phases

| Phase | Scope | Done when |
| --- | --- | --- |
| **0. Gather facts** | Collect 10–20 real (anonymised) chats and call notes with the row she would fill in for each. Confirm courses, durations, fees, due-date rules, follow-up and repeat intervals, email and message wording, and certificate layout. | Owner has signed off the examples and rules |
| **1. Paste → parse → save** | Parser (3 languages), review form, registrations table with helper fields, payment recording, CSV export, backup/restore, **History tab (basic log)** | All example chats give the confirmed row |
| **2. Calendar + messages** | Follow-up and payment rules, **one-tap Google Calendar link**, `.ics` fallback, copy-message templates (EN/NE), WhatsApp/SMS links, Today screen, History entries | She adds a reminder to Google Calendar in one tap and gets the phone alert |
| **3. Automatic payment emails** | Apps Script sender, daily trigger, sync, safety rules, send log → History, unread badge, setup guide | A test trainee with an unpaid fee due today gets the email automatically, and it appears in History |
| **4. Screenshot OCR** | Tesseract.js `eng+nep`, chat tidy-up, multiple images | Real screenshots give the confirmed row (after her review) |
| **5. Voice capture** | Speech recognition with language switch, keyboard fallback | A spoken test note fills in the form correctly |
| **6. Certificate** | A4 template, print/PDF, batch printing | She prints and signs a real certificate |
| **7. Install & hand-over** | PWA install on her phone, Apps Script setup done together, short how-to guide (NE/EN), backup routine | She uses it for one week of real inquiries |

## 7. Questions for the owner (needed before building)

1. Full list of training types, with durations and fees (NPR).
2. How many days after an inquiry should she follow up? How many follow-ups before stopping?
3. When is a fee due (at enrolment, before the start date, in instalments)? After the due date, should emails repeat, how often, and how many times?
4. Wording of the payment email and of the follow-up/payment messages, in English and Nepali. Include how to pay (bank account, eSewa/Khalti details).
5. Which Gmail address should emails come from? Does she want a copy of each email, or one daily summary?
6. Do most trainees have an email address? If not, the copy-to-WhatsApp message is the main route for them.
7. Certificate: exact text, logo, layout, numbering format, and language.
8. Which phone and browser does she use (Android/iPhone, Chrome)?

## 8. Risks and limits

- **Automatic emails need the payment list in her Google account.** This is the one break from "data only on the device", and it is limited to payment fields. If the phone has been offline since the last change, the script works from the last synced list. The app shows "last synced" and warns when the list is out of date.
- **Gmail sending limits:** about 100 emails/day on a free account. That is far above what this business needs.
- **Wrong email = wrong person.** The review form highlights the email field, and the first email to anyone is sent only after she confirms the address once (one tick when saving).
- **The one-tap calendar button still needs one "Save" tap.** Fully automatic adding needs Google sign-in through the script (optional later upgrade).
- **Mixed-language parsing is imperfect.** She always reviews before saving, unmatched text goes to Remarks, and every miss becomes a new test case.
- **Data goes to Google when she reads with AI.** On the free tier Google may use it to improve its services. The Settings screen says so. Leaving the key empty keeps everything on the phone.
- **AI quota and outages.** The free tier has limits and the service is sometimes busy. The app tries a second model, then falls back to the built-in rules and says so.
- **The AI can be wrong.** It may misread a name or number. A plain-code clean-up drops values that do not look valid, and she still reviews every field before saving.
- **OCR quality** (the fallback path) depends on how clear the screenshot is. Devanagari OCR is weaker than English.
- **Speech recognition** needs internet and sends audio to the browser vendor.
- **Device data is lost without a backup.** Mitigation: weekly backup prompt.

## 9. Testing / verification

- **Example cases (automated):**
  - every confirmed chat → expected row (`parseRegistration`),
  - row + today → expected reminders and calendar link fields,
  - row + today → "email today: yes/no" plus the email text, including the safety rules: paid in full, no email, already sent today, paused.
- **Coverage:** at least one case each in English, Romanised Nepali, Devanagari, a mixed message, a message with missing fields, a message with no name (must not save without one), and Devanagari digits in the phone number.
- **Apps Script:** a dry-run mode that writes "would send" entries to the log instead of emailing. Then one live test sent to her own address.
- **Manual checks on her actual phone:**
  - OCR on real screenshots,
  - voice capture in Nepali and English,
  - the Google Calendar button opening a filled-in event that saves with the alert firing,
  - the `.ics` fallback,
  - copy-message into Instagram/WhatsApp,
  - the automatic email arriving and appearing in History with the unread badge,
  - CSV opening in Excel with Devanagari intact,
  - the certificate printed on A4.
- **Acceptance:** one week of real use in which every new inquiry is captured without her typing out the whole row, and every unpaid fee due that week gets its email automatically.
