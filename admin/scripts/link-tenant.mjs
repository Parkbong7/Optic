// npm run tenant:link -- <shop ID from the admin panel>
//
// For a shop that already has its own Firebase project (Shifa Opticals on shifa-live):
// gives the admin panel access to the shop's database, saves the project's web config for
// deploy-all, and has the admin panel send the shop its plan. Nothing is deployed.

import { checkTools, getTenant, grantAdminAccess, loadEnv, updateTenant, webConfigFor } from './lib.mjs';

async function main() {
  const env = loadEnv();
  checkTools();
  const t = await getTenant(env, process.argv[2]);
  if (!t.projectId) throw new Error('This shop has no Firebase project ID in the admin panel.');
  console.log(`Linking ${t.name} (${t.projectId})`);
  grantAdminAccess(env, t.projectId);
  const webConfig = webConfigFor(t.projectId, t.name);
  await updateTenant(env, t.id, {
    webConfig,
    appUrl: t.appUrl || `https://${t.projectId}.web.app`,
    linkedAt: new Date().toISOString(),
    ...(t.status === 'setting-up' ? { status: t.startAs ?? 'active' } : {}),
  });
  console.log(`
${t.name} is linked. The admin panel sends it the ${t.plan} plan within a minute.
The plan limits work once this shop runs the latest shop app: npm run deploy:all -- --only ${t.id}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`\n${e instanceof Error ? e.message : e}`);
    process.exit(1);
  },
);
