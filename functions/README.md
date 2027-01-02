# Cloud Functions

## Phase 1: setup, sign-in, users and devices

| Function | Kind | What it does |
| --- | --- | --- |
| `setupShop` | Callable, no sign-in | Only while there are no users, and only with the `SETUP_CODE` secret: creates the 5 starting roles, the Super admin (the software owner), and approves the device it runs on. |
| `claimSuperAdmin` | Callable, Admin | For shops set up before the Super admin role: with the `SETUP_CODE`, turns the calling Admin into the Super admin. Works only while there is none. |
| `loginOptions` | Callable, no sign-in | Registers an unknown device as waiting; lists, for an approved device, only users who have no email yet. |
| `pinLogin` | Callable, no sign-in | One time only, for users without an email: name and PIN, then `linkEmail`. |
| `linkEmail`, `sessionInfo` | Callable | Adds the email and password; what the lock screen shows. |
| `unlock`, `lockApp` | Callable | After the password, the PIN unlocks that sign-in on the server (12 hours at most). 5 wrong PINs lock for 15 minutes. Rules and functions refuse a locked sign-in. |
| `saveUser` | Callable, Super admin | Adds or edits a user with a unique email; keeps at least one active Super admin. Only the Super admin sets email, password and PIN. |
| `removeDevice` | Callable, Super admin | Clears a waiting or old device from the list. |

Users, roles and devices belong to the **Super admin** (role `r0`). The shop's **Admin** (role `r1`, the buyer) has every
other screen and setting, and asks the Super admin for new users and device approval.

PIN hashes and lock counters live in `pins`, which no browser can read. Database rules
([../firestore.rules](../firestore.rules)) read the caller's `users` and `roles` documents on every request,
so a role change or a switched-off user applies at once.

Tests: `npm test` (unit), `npm run test:rules` (security rules on the emulators),
`npm run test:flow` (setup → approve device → PIN sign-in → lockout → users, on the emulators).
On this Windows machine the Firestore emulator sometimes keeps running after a test run; if the next
run says "port 8080 taken", stop the leftover `java` process.

**Switch on once per project:** Firebase console → Authentication → Sign-in method → **Email/Password**.
Deploy `functions`, `firestore:rules`, `storage` and `hosting` together: the old app cannot read data under the new rules.

## Phases 2 to 4: records, bills, stock, expenses

| Function | Kind | What it does |
| --- | --- | --- |
| `createInvoice` | Callable, Billing edit | One transaction: next number from its own series (`INV/26-27/0001`, `BIL/...`), stock taken, payment recorded, lens orders made. Refuses more than is in stock. A repeated request makes one bill. |
| `collectPayment` | Callable, Invoices edit | Balance on an advance bill; never more than is due. The payment is added to the bill with today's date, and the printed bill shows it. It keeps an internal number (RCP/yy-yy/0001, own counter) that marks it as paid later; the bill keeps its date. Same `requestId` twice saves once. |
| `cancelInvoice` | Callable, Invoices edit | Reason required; the bill and its number stay; stock returns. |
| `stockMove` | Callable, Inventory edit | Opening stock, stock in (updates cost), damage (not below zero) and counts. The item's `qty` changes only here and in bills. |
| `importItems` | Callable, Inventory edit | The bulk upload page: up to 200 new items in one transaction, each with an "Opening" stock entry. One wrong item and nothing is saved. Same `requestId` twice adds once. Never changes an existing item. |
| `nightly` | Scheduled 00:30 | Daily totals for the last 2 days; on the 1st, repeating expenses copied as Due; once per shop, the time of saving added to old checkups; Firestore backup to `BACKUP_BUCKET`. |
| `rebuildTotals` | Callable, Reports edit | Recomputes daily totals for a period (up to a year). |

Customers, checkups, visits, items, suppliers and expenses are written by the app and checked
by the rules: checkups are corrected with Customers edit and deleted with Settings edit, lens orders move one step at a time, and the
server-kept fields (checkup dates, item quantity) cannot be set from a browser.
The bill maths is the same as the app's; `src/billing.test.ts` checks the two agree.

## Card machines (Paytm, Pine Labs)

The amount goes from the bill to the machine; the bill is saved by the server when the machine approves.

| Function | Kind | What it does |
| --- | --- | --- |
| `machineStart` | Callable, Billing or Invoices edit | Checks the bill fully (stock, amounts), keeps it in `machinePays/{id}`, then sends the amount to the machine. The same ID twice asks for money once. |
| `machineStatus` | Callable | Asks Paytm or Pine Labs; when approved, saves the bill or receipt with the bank reference. |
| `machineStop` | Callable | Pine Labs: cancels on the machine. Paytm has no cancel call, so staff confirm after looking at the machine. |
| `machineResolve` | Callable | For money that came without a bill: save the bill, or record a refund. |
| `machineSweep` | Scheduled, every 5 min | Finishes payments whose screen was closed. Checks a stopped payment for one day. |

Only a clear answer ends a payment. An error, a lost connection or an undocumented code means "still waiting".

**Setup for a shop**

1. Ask the provider to switch on billing (ECR / cloud) integration for the shop's machine.
   - Paytm gives: MID, terminal ID (TID) of each machine, and a 16-character merchant key.
   - Pine Labs gives: Merchant ID, Client ID and Store ID of each machine, and a security token.
2. Set the secret keys, only for the makers the shop uses, then deploy the functions:
   `firebase functions:secrets:set PAYTM_KEY --project <shop project>` and
   `firebase functions:secrets:set PINELABS_TOKEN --project <shop project>`
3. In the app: Settings, Card machine. Enter the IDs, keep Test mode on, and try a payment with the provider's test machine.
4. For real payments, set the live keys, deploy again, change the IDs and switch Test mode off. Take one small payment and refund it.

Both secrets must exist before the functions deploy. `npm run deploy:all` and `tenant:create` add a `not-set-yet` placeholder
where they are missing. If the provider gives the shop another address, change it in `functions/.env`.

## Phase 5: WhatsApp

| Function | Kind | What it does |
| --- | --- | --- |
| `dailyReminders` | Scheduled, every 15 min | Runs once a day at the send time in Settings (India time). Sends the checkup reminder, skips opted-out / already reminded / visit booked, retries yesterday's failures (3 retries at most). |
| `whatsappWebhook` | HTTPS | Meta calls it with sent / delivered / read / failed, and with customer replies. `STOP` opts the customer out. |
| `onEyeExamCreated` | Firestore trigger | Sets the customer's `lastCheckup` and `nextCheckup`. |
| `onEyeExamChanged` | Firestore trigger | Works the two dates out again when a checkup's date is corrected or a checkup is deleted. |
| `onCustomerWritten` | Firestore trigger | Keeps `waPhone` (e.g. `919000055501`) so a STOP reply finds the customer. |
| `onLensOrderReady` | Firestore trigger | Sends the "glasses ready" message once when an order becomes Ready. |
| `runRemindersNow`, `sendReminderNow`, `retryMessage`, `sendBill` | Callable | The buttons on the WhatsApp page and the bill. Each checks the caller's role. |
| `sendEyeReport` | Callable | Sends the eye report PDF of a checkup to that customer. Needs edit rights on Customers. No copy is kept in Storage. Counts as a bill message in the plan. |
| `sendBalanceReminder` | Callable | Reminds a customer of the balance on a bill. At most once per bill per day. With `autoBalance` on, `dailyReminders` also sends one 3 days after the bill and every 3 days until it is paid, using at most half the plan's daily limit. Counts as a bill message in the plan. |
| `sendReply` | Callable | The reply box in WhatsApp, Chats. Sends typed text only within 24 hours of the customer's last message (WhatsApp's rule); never retried by itself. |

Duplicate protection: a reminder's document ID is `reminder_{customer}_{lastCheckup}`, a pickup's is
`pickup_{order}`; Firestore refuses a second create, so nothing is sent twice.

## Templates to submit in Meta (WhatsApp Manager → Message templates)

Language: English (note the code Meta shows, `en` or `en_US`, and enter it in Settings → WhatsApp).

**`eye_checkup_reminder`**, category Utility (Meta may move it to Marketing):

> Hello {{1}}, your last eye checkup at {{2}} was on {{3}}. It is time to check your eyes again. Call {{4}} to book a visit. Reply STOP to stop these messages.

Samples: `Priya`, `Clear View Opticals`, `8 Jul 2026`, `+91 90000 55500`

If the approved template has an **Image** header, choose the picture in Settings, WhatsApp, Reminder picture. Without it Meta
refuses the message (error 132012). If the template has no header, leave the picture empty.

**`glasses_ready`**, category Utility:

> Hello {{1}}, your {{2}} is ready for pickup at {{3}}. Call {{4}} if you have any questions.

Samples: `Priya`, `Progressive lenses`, `Clear View Opticals`, `+91 90000 55500`

**`bill_copy`**, category Utility, header type **Document**:

> Hello {{1}}, here is your bill {{2}} for {{3}} from {{4}}. Thank you for your visit.

Samples: `Priya`, `GST-0012`, `Rs. 2,400`, `Clear View Opticals`

**`eye_report`**, category Utility, header type **Document**:

> Hello {{1}}, here is your eye report from your checkup on {{2}} at {{3}}. Call {{4}} if you have any questions.

Samples: `Priya`, `8 Jul 2026`, `Clear View Opticals`, `+91 90000 55500`

**`balance_reminder`**, category Utility:

> Hello {{1}}, a balance of {{2}} is due on your bill {{3}} from {{4}}. Please pay at the shop, or call {{5}} if you have any questions. If you have already paid, please ignore this message. Reply STOP to stop these messages.

Samples: `Priya`, `Rs. 1,200`, `INV/2026-27/0012`, `Clear View Opticals`, `+91 90000 55500`

## Secrets (stored in Secret Manager, never in the code or Firestore)

```sh
firebase functions:secrets:set PIN_PEPPER              # long random string; never change it after users exist
firebase functions:secrets:set SETUP_CODE              # one-time code typed on the first-time setup screen
firebase functions:secrets:set WHATSAPP_TOKEN          # permanent system-user token
firebase functions:secrets:set WHATSAPP_APP_SECRET     # Meta app → Settings → Basic → App secret
firebase functions:secrets:set WHATSAPP_VERIFY_TOKEN   # any long random string you choose
```

For the emulators these come from `functions/.secret.local` (not committed).

## Deploy

```sh
cd functions && npm install && npm test && npm run test:rules && cd ..
firebase use default            # the test project in .firebaserc
firebase deploy --only firestore,storage,functions
npm run build && firebase deploy --only hosting
```

Once per project, before the first sign-in: sign-in makes a custom token, which needs the
functions' service account (`<project-number>-compute@developer.gserviceaccount.com`) to have the
role **Service Account Token Creator** (Google Cloud → IAM → Grant access). Without it, setup and
PIN sign-in fail with `iam.serviceAccounts.signBlob` permission denied.

Then in the Meta app → WhatsApp → Configuration → Webhook:
callback URL `https://asia-south1-<project-id>.cloudfunctions.net/whatsappWebhook`,
verify token = the `WHATSAPP_VERIFY_TOKEN` value, and subscribe to the **messages** field.

Two sites on one WhatsApp number (live and test): Meta reports to one address only, so register the live one and
set `WHATSAPP_COPY_URL` in `functions/.env.<live project>` to the test site's webhook. Live passes every report on. Both
sites need the same `WHATSAPP_APP_SECRET`. Never set it on the test site as well, or reports go round in a circle.

Backup (phase 6): create a bucket in the same region, e.g. `gs://shifa-live-backups`, give the
project's default service account the roles **Cloud Datastore Import Export Admin** and
**Storage Admin** on it, and set `BACKUP_BUCKET=gs://shifa-live-backups` in `functions/.env`.
Test a restore once (`gcloud firestore import gs://.../<date>` into the test project).

Optional: set `ENFORCE_APP_CHECK=true` in `functions/.env` once App Check is on in the app (Phase 1).
`WHATSAPP_GRAPH_VERSION` (default `v23.0`) can be raised in `functions/.env` when Meta retires a version.

## Firestore fields the functions read

- `settings/whatsapp`: `on, months, time, phoneId, template, pickupTemplate, billTemplate, balanceTemplate, reportTemplate, lang, ready, autoBalance`
- `settings/company`: `name, phone`
- `customers/{id}`: `name, phone, optIn` (written by the app); `lastCheckup, nextCheckup, waPhone` (written by triggers)
- `eyeExams/{id}`: `cust, date` · `appointments/{id}`: `cust, date, status` · `lensOrders/{id}`: `cust, item, status`
- `invoices/{id}`: `no, cust, total, pays, cancelled, pdfPath?` (PDF at `bills/{invoiceId}.pdf` in Storage)
- `roles/{role}`: `perms.whatsapp`, `perms.invoices`. `users/{id}`: `email`, `sessions` (unlocked sign-ins).

## Test it end to end (Phase 5 "done" check)

1. Add your own phone to the Meta test number's allowed list, or use the live number.
2. Create a test customer with `optIn: true` and an eye exam dated 6 months ago today.
3. Call `runRemindersNow` (or wait for the send time). The reminder arrives; the log moves to Delivered, then Read.
4. Reply `STOP`. The customer's `optIn` turns false and a "Replied STOP" entry appears in the log.
5. Add another exam dated 6 months ago and run again: nothing is sent.
