# Optimize CRM admin panel

The Optimize owner's panel for every shop that runs Optimize CRM: shops, plans, usage, staff
logins and payments. It is its own app in its own Firebase project, **optimize-admin**.

Each shop runs the shop app (the repo root) in **its own Firebase project**, so shops never share
data. The panel's Cloud Functions reach a shop's database with the panel's own service account,
which the scripts below give the role *Cloud Datastore User* in that shop's project.

```
admin/
  src/            the panel (React, Vite, Tailwind), Google sign-in
  functions/      claimAdmin, shopDetails, refreshShop, resendPlan, setStaffActive,
                  onTenantWritten / onPlanWritten (send plans to shops), refreshAllShops (every 30 min)
  functions/src/model.ts   plans, shops, limits: shared by the panel and the functions, unit tested
  scripts/        tenant:create, tenant:link, deploy:all (run on your PC)
```

## How plans reach a shop

The panel writes each shop's plan into the shop's project at `settings/plan`
(`plan, name, status, msgsPerDay, remindersPerMonth, staff, features`). The shop app:

- **Server** (`functions/src/planRules.ts`, `plan.ts`): counts WhatsApp messages in `usage/YYYY-MM-DD`
  and `usage/YYYY-MM`. It stops bill and glasses-ready messages at the daily limit, reminders at the
  monthly limit or when the plan has none, Chats replies when the plan has no Chats, every message
  while the shop is suspended or cancelled, and staff logins over the limit.
- **Screens** (`src/lib/plan.ts`): Appointments, Inventory, Expenses, Reports, reminders, Chats and the
  power chart show "not in your plan" when the plan has them off. A banner shows a paused subscription
  or 80% of today's messages used.
- A shop with **no** `settings/plan` has no limits, so nothing changes until a shop is linked.
- Only the panel can write `settings/plan`; the shop's own database rules refuse it.

## One-time setup

1. **Firebase console → optimize-admin:**
   - Upgrade to the **Blaze** plan (Cloud Functions need it; the panel's own use stays in the free amounts).
   - **Authentication → Sign-in method → Google**: switch on.
   - **Firestore**: create the database, location **asia-south1 (Mumbai)**.
2. Who may sign in: create `admin/functions/.env.optimize-admin` (not committed) with
   ```
   ADMIN_EMAILS=your.google.account@gmail.com
   ```
   More than one: separate with commas.
3. Install and deploy:
   ```sh
   cd admin
   npm install
   npm --prefix functions install
   npm test                 # unit tests of the shared model (functions/src/model.test.ts)
   npm run build
   firebase deploy        # project optimize-admin (.firebaserc): rules, indexes, functions, hosting
   ```
   The panel is then at https://optimize-admin.web.app. Open **Plans** and press **Save plans** once.
4. **Google Cloud CLI** for the scripts: install from https://cloud.google.com/sdk/docs/install, then
   ```sh
   gcloud auth login
   gcloud auth application-default login
   gcloud auth application-default set-quota-project optimize-admin
   ```
5. In `admin/.env.local` set `OPTIMIZE_BILLING_ACCOUNT` (Google Cloud console → Billing → Account
   management, looks like `012345-6789AB-CDEF01`). New shop projects are charged to it.
6. **Project quota:** a billing account can link only a few projects at first (often 5). Before the
   4th shop, ask for more: Google Cloud console → Billing → *Request a quota increase*. It is free.

## Add Shifa Opticals (and the test project) as shops

Test first, on the test project:

1. Panel → **New shop** → name "Shifa test", tick *already has its own Firebase project*, project
   `shifa-test-f1895`. Save.
2. `cd admin && npm run tenant:link -- <shop ID>` (the panel shows the exact command).
3. Deploy the shop app with the plan limits to it: `npm run deploy:all -- --only <shop ID>`.
4. Try it: change its plan to Basic in the panel and check that Inventory shows "not in your plan",
   then set it back.

Then the same for Shifa Opticals with project `shifa-live`. Deploying to `shifa-live` changes the
live shop, so do it after the test project works.

## A new shop

1. Panel → **New shop**: name, owner, phone, plan, trial days. Save.
2. On your PC: `cd admin && npm run tenant:create -- <shop ID>`. About 15 minutes. It creates the
   project, links billing, switches on the APIs, Firestore (Mumbai), Storage, Email/Password sign-in,
   sets the secrets, builds and deploys the shop app, sets the sign-in permission, gives the panel
   access, and marks the shop live. It prints the **shop app address** and a **setup code**.
3. Open the address, type the setup code on the first-time setup screen and make **your** Super admin
   login. Then, in Settings, add the shop owner's login with the role **Admin** and approve their devices.
4. If a step fails, fix what it says and run the same command again; finished steps are skipped.

## Updating every shop

After a change to the shop app is tested on `shifa-test`:

```sh
cd admin
npm run deploy:all -- --dry-run     # the list
npm run deploy:all                  # one shop after another; stops at the first failure
```

## WhatsApp for each shop

Each shop sends from its own number with its own phone number ID (shop app → Settings → WhatsApp).
After `tenant:create`, set the shop's real secrets and deploy once more:

```sh
firebase functions:secrets:set WHATSAPP_TOKEN --project <shop project>
firebase functions:secrets:set WHATSAPP_APP_SECRET --project <shop project>
npm run deploy:all -- --only <shop ID>
```

**WhatsApp webhook for each shop.** A Meta app has one webhook address, but every shop has its own
`whatsappWebhook` function. If the shops' WhatsApp business accounts are under one Meta app, give
each account its own address with Meta's webhook override for that account:

```
POST https://graph.facebook.com/v23.0/<WABA ID>/subscribed_apps
  override_callback_uri = https://asia-south1-<shop project>.cloudfunctions.net/whatsappWebhook
  verify_token          = the shop's WHATSAPP_VERIFY_TOKEN
```

(with the system user token). Without it, delivery ticks and customer replies of other shops go to
the first shop's webhook and are ignored there.
