# Setting up the payment emails (about 10 minutes, once)

The app keeps your registrations on your phone. To send payment emails while your phone is off,
a small script runs in **your own Google account**. It sends from your Gmail address, once a day,
between 09:00 and 10:00 Nepal time.

Do this on a computer (laptop or desktop) with Chrome. The Google script editor is hard to use on a phone.

You need:
- the Google account the emails should come from,
- the app open on your phone,
- the two files from the `apps-script` folder: `Code.gs` and `appsscript.json`.

## 1. Make a new Google Sheet

1. Go to <https://sheets.new> (signed in with the Google account the emails should come from).
2. Click "Untitled spreadsheet" at the top left and name it `Payment emails`.

The script keeps its payment list and its send log in this Sheet. Do not share it with anyone.

## 2. Open the script editor and paste the two files

1. In the Sheet, click **Extensions > Apps Script**. A new tab opens.
2. Click "Untitled project" at the top and name it `Payment emails`.
3. Click the gear icon (**Project Settings**) on the left. Tick **Show "appsscript.json" manifest file in editor**.
4. Click the `< >` icon (**Editor**) on the left.
5. Click `appsscript.json`. Select everything in it (Ctrl+A), delete it, and paste the whole content of our `appsscript.json`.
6. Click `Code.gs`. Select everything, delete it, and paste the whole content of our `Code.gs`.
7. Press **Ctrl+S** to save.

## 3. Make the secret key and give permission

1. At the top of the editor there is a list of functions next to the **Run** button. Choose `makeSecret`.
2. Click **Run**.
3. Google asks for permission. Click **Review permissions** and choose your account.
4. Google shows "Google hasn't verified this app". This is normal for a script you made yourself.
   Click **Advanced**, then **Go to Payment emails (unsafe)**.
5. Check the list and click **Allow**. The script asks for:
   - **See, edit, create and delete only this spreadsheet** (the `Payment emails` Sheet),
   - **Send email as you** (the payment emails),
   - **Manage triggers** (the daily run at 09:00),
   - **See your primary email address** (to send you your copy).
6. The **Execution log** at the bottom shows a long secret key. Keep this tab open; you paste the key into the app in step 6.

The script starts in **test mode**: it writes what it would send into the Sheet, but sends nothing.

## 4. Check the Sheet

Go back to the Sheet tab. It now has three tabs at the bottom: `Payments`, `Settings` and `SendLog`.
Do not type in them. The app replaces `Payments` and `Settings` each time it syncs, and the script
needs `SendLog` as it is to know who already got an email.

## 5. Turn on the daily run

1. In the script editor, choose `installTrigger` in the list and click **Run**.
2. The log says "Daily run installed".
3. To check: click the clock icon (**Triggers**) on the left. You see `dailyRun`, "Time-based", "Day timer", "9am to 10am".

## 6. Publish the script so the app can reach it

1. Click **Deploy > New deployment** (top right).
2. Click the gear next to "Select type" and choose **Web app**.
3. Description: `Payment emails`.
4. **Execute as: Me**.
5. **Who has access: Anyone**. (The app has no Google sign-in. The secret key is what keeps other people out.)
6. Click **Deploy**. Copy the **Web app URL**. It starts with `https://script.google.com/` and ends in `/exec`.

## 7. Connect the app

1. In the app, open **Settings > Email script**.
2. Paste the Web app URL into **Script link**.
3. Paste the secret key from step 3 into **Secret key**.
4. Tap **Test connection**. It should say "Connected" and "Test mode is on".
5. Tap **Save settings**.

If the test says something else, see "If something goes wrong" below.

## 8. Write the email and test it (still in test mode)

1. In **Settings**, fill in **Payment email subject** and **Payment email text** in English, in Nepali, or both
   (each registration has a message language; a registration set to "Both" needs both).
   Fill in **How to pay** if your text uses `{paymentInstructions}`. Save.
2. Make a test registration with **your own email address**: tick "This email address is correct",
   status **Enrolled**, a fee, no payment, and **today** as the payment due date. Save.
3. Wait until the Registrations screen says "Payment list up to date".
4. In the script editor, choose `dailyRun` and click **Run**.
5. In the Sheet, the `SendLog` tab now has a row with `skipped` and `dry-run`. Nothing was sent.
   If it says `wording-missing`, the email text is incomplete: the row says which part.
6. In the app, tap **Sync now**. History shows "Payment email (test mode)".

## 9. Go live with one real email to yourself

1. In the script editor, choose `goLive` and click **Run**. Test mode is now off.
2. Choose `dailyRun` and click **Run** again.
3. Check your inbox (and the Spam folder). The payment email to your test registration has arrived.
4. In the app, tap **Sync now**. History shows "Payment email sent" and the History tab shows a number.
5. Delete the test registration, or record its payment, so it gets no more emails.

From now on the script runs by itself every day between 09:00 and 10:00 Nepal time.

## Your copy of the emails

In the app, **Settings > Email script > Copy of each email to you**:
- **A copy of every email (BCC)**: you get each payment email too. Each copy counts towards Gmail's daily limit.
- **One summary email after each daily run**: one email listing who was emailed and who was not.
- **No copy**: nothing extra. History in the app still shows every email.

## Good to know

- **Pause**: "Pause all payment emails" in Settings stops every email after the next sync.
  Each registration also has "Pause payment emails for this person".
- **Gmail limit**: a free Gmail account can send to about 100 people a day. The script checks the limit
  before each email and writes `quota` in the log instead of sending when it is used up.
- **Your phone was offline**: the script uses the last list the app sent. The app shows "Changes not yet sent"
  until it can sync.
- **To see what the script knows**: choose `showStatus` and click **Run**. The log shows test mode, the daily run,
  how many people are on the list and when it last ran.
- **Back to test mode**: run `testModeOn`.
- **Lost the secret key**: run `showSecret`. **Someone else got the key**: run `makeSecret` for a new one, then paste
  the new key into the app.
- **Updating the script** (when you get a new `Code.gs`): paste it as in step 2, save, then **Deploy > Manage deployments**,
  click the pencil, choose **Version: New version**, and click **Deploy**. The link stays the same.
  Without a new version, the app keeps talking to the old one.

## If something goes wrong

| The app says | What to do |
| --- | --- |
| "The secret key does not match" | Run `showSecret`, copy the key again into Settings, save. |
| "The email script has no secret key yet" | Run `makeSecret` (step 3). |
| "The link did not answer like the email script" | Use the Web app URL from step 6 (ends in `/exec`). Check "Who has access" is **Anyone**. |
| "This is the test link" | You copied a link ending in `/dev`. Use the Web app URL from step 6. |
| "did not understand the app" | Paste the newest `Code.gs` and deploy a new version (see "Updating the script"). |
| "No connection to the email script" | Check the phone's internet, then tap **Sync now**. |
| "has not run its daily check since …" | Open **Triggers** (clock icon). If `dailyRun` is missing, run `installTrigger` again. |
