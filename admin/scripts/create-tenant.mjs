// npm run tenant:create -- <shop ID from the admin panel>
//
// Creates a new shop's Firebase project and deploys the shop app to it:
//   1. Google Cloud project + Firebase, linked to the billing account in admin/.env.local
//   2. APIs, Firestore (Mumbai), Storage, Email/Password sign-in, web app
//   3. Secrets (PIN pepper, a one-time setup code, WhatsApp placeholders)
//   4. Shop app build + deploy (rules, indexes, functions, hosting)
//   5. Sign-in permission for the shop's functions, and admin panel access to the shop's database
//   6. Marks the shop live in the admin panel, which then sends it its plan
// Each step can be run again: anything already done is skipped.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  REGION,
  buildShopApp,
  checkTools,
  deployShop,
  firebaseJson,
  getTenant,
  googleApi,
  grantAdminAccess,
  loadEnv,
  randomDigits,
  randomText,
  run,
  updateTenant,
  webConfigFor,
} from './lib.mjs';

const APIS = [
  'firestore.googleapis.com',
  'cloudfunctions.googleapis.com',
  'cloudbuild.googleapis.com',
  'artifactregistry.googleapis.com',
  'run.googleapis.com',
  'eventarc.googleapis.com',
  'pubsub.googleapis.com',
  'secretmanager.googleapis.com',
  'cloudscheduler.googleapis.com',
  'storage.googleapis.com',
  'firebasestorage.googleapis.com',
  'firebasehosting.googleapis.com',
  'identitytoolkit.googleapis.com',
  'iamcredentials.googleapis.com',
  'compute.googleapis.com',
];

const step = (n, text) => console.log(`\n=== ${n}. ${text}`);

async function main() {
  const env = loadEnv();
  checkTools();
  const t = await getTenant(env, process.argv[2]);
  const p = t.projectId;
  if (!env.OPTIMIZE_BILLING_ACCOUNT) throw new Error('Set OPTIMIZE_BILLING_ACCOUNT in admin/.env.local (Google Cloud console → Billing).');
  if (t.status !== 'setting-up') console.log(`Note: ${t.name} is already marked ${t.status}; finishing any missing steps.`);
  console.log(`Creating ${t.name} in project ${p}`);

  step(1, 'Project and billing');
  const exists = run('gcloud', ['projects', 'describe', p, '--format=value(projectId)'], { quiet: true, ok: ['NOT_FOUND', 'not found', 'does not have permission'] });
  if (!exists?.trim()) firebaseJson(['projects:create', p, '--display-name', t.name.slice(0, 30)]);
  else console.log('  Project already exists.');
  run('firebase', ['projects:addfirebase', p], { ok: ['already', 'ALREADY_EXISTS'] });
  run('gcloud', ['billing', 'projects', 'link', p, `--billing-account=${env.OPTIMIZE_BILLING_ACCOUNT}`]);
  const number = run('gcloud', ['projects', 'describe', p, '--format=value(projectNumber)'], { quiet: true }).trim();

  step(2, 'APIs, database, storage and sign-in');
  run('gcloud', ['services', 'enable', ...APIS, `--project=${p}`]);
  run('gcloud', ['firestore', 'databases', 'create', `--location=${REGION}`, `--project=${p}`], { ok: ['already exists', 'ALREADY_EXISTS'] });
  try {
    await googleApi('POST', `https://firebasestorage.googleapis.com/v1alpha/projects/${number}/defaultBucket`, { location: REGION.toUpperCase() }, p);
    console.log('  Storage bucket created.');
  } catch (e) {
    if (/ALREADY_EXISTS|already/i.test(String(e))) console.log('  Storage bucket already exists.');
    else console.log(`  Could not create the Storage bucket by script (${String(e).slice(0, 160)}).\n  → Open https://console.firebase.google.com/project/${p}/storage and press Get started (location asia-south1), then run this script again.`);
  }
  try {
    await googleApi(
      'PATCH',
      `https://identitytoolkit.googleapis.com/admin/v2/projects/${p}/config?updateMask=signIn.email.enabled,signIn.email.passwordRequired`,
      { signIn: { email: { enabled: true, passwordRequired: true } } },
      p,
    );
    console.log('  Email/Password sign-in switched on.');
  } catch (e) {
    console.log(`  Could not switch on Email/Password sign-in by script (${String(e).slice(0, 160)}).\n  → Open https://console.firebase.google.com/project/${p}/authentication/providers and switch on Email/Password.`);
  }
  const webConfig = webConfigFor(p, t.name);

  step(3, 'Secrets');
  const setupCode = randomDigits(8);
  const secrets = {
    PIN_PEPPER: randomText(32),
    SETUP_CODE: setupCode,
    // Placeholders until the shop's WhatsApp number is ready on Meta (see the steps printed at the end).
    WHATSAPP_TOKEN: 'not-set-yet',
    WHATSAPP_APP_SECRET: 'not-set-yet',
    WHATSAPP_VERIFY_TOKEN: randomText(18),
  };
  const isSet = (name) =>
    run('firebase', ['functions:secrets:get', name, '--project', p], { quiet: true, ok: ['not found', 'NOT_FOUND', 'does not exist', 'No secret'] }) !== null;
  const dir = mkdtempSync(join(tmpdir(), 'opt-'));
  try {
    for (const [name, value] of Object.entries(secrets)) {
      // A new setup code each run is fine (it is used once); the others are never replaced.
      if (name !== 'SETUP_CODE' && isSet(name)) {
        console.log(`  ${name} already set.`);
        continue;
      }
      const file = join(dir, name);
      writeFileSync(file, value, { mode: 0o600 });
      run('firebase', ['functions:secrets:set', name, '--project', p, '--data-file', file, '--non-interactive'], { quiet: true });
      console.log(`  ${name} set.`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  step(4, 'Build and deploy the shop app');
  buildShopApp(webConfig);
  await deployShop(p);

  step(5, 'Permissions');
  const fnAccount = `${number}-compute@developer.gserviceaccount.com`;
  run('gcloud', [
    'iam',
    'service-accounts',
    'add-iam-policy-binding',
    fnAccount,
    `--member=serviceAccount:${fnAccount}`,
    '--role=roles/iam.serviceAccountTokenCreator',
    `--project=${p}`,
    '--quiet',
  ]);
  grantAdminAccess(env, p);

  step(6, 'Mark live in the admin panel');
  const appUrl = `https://${p}.web.app`;
  await updateTenant(env, t.id, {
    status: t.status === 'setting-up' ? (t.startAs ?? 'trial') : t.status,
    appUrl,
    webConfig,
    linkedAt: new Date().toISOString(),
  });

  console.log(`
==========================================================
${t.name} is live.

Shop app:      ${appUrl}
Setup code:    ${setupCode}   (type it on the app's first-time setup screen to make your Super admin login,
               then add the shop owner as Admin in Settings, Users)

The admin panel sends the ${t.plan} plan to the shop within a minute.

WhatsApp, when the shop's number is ready on Meta:
  1. Shop app → Settings → WhatsApp: enter the phone number ID and the approved template names.
  2. firebase functions:secrets:set WHATSAPP_TOKEN --project ${p}
     firebase functions:secrets:set WHATSAPP_APP_SECRET --project ${p}
     then: npm run deploy:all -- --only ${t.id}
  3. Point the shop's WhatsApp account's webhook at
     https://${REGION}-${p}.cloudfunctions.net/whatsappWebhook
     (see admin/README.md, "WhatsApp webhook for each shop").
==========================================================`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`\n${e instanceof Error ? e.message : e}`);
    process.exit(1);
  },
);
