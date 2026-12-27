// npm run deploy:all                      every live shop, one after another
// npm run deploy:all -- --only <shop ID>   one shop
// npm run deploy:all -- --dry-run          list what would be deployed
//
// Sends the current shop app (repo root: rules, indexes, functions, hosting) to each shop's
// project. Test on shifa-test first. Stops at the first failure so a broken version is not
// spread further; the shops after it keep their old version.

import { buildShopApp, checkTools, deployShop, loadEnv, adminDb } from './lib.mjs';

async function main() {
  const env = loadEnv();
  const args = process.argv.slice(2);
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
  const dry = args.includes('--dry-run');
  if (!dry) checkTools();

  const snap = await adminDb(env).collection('tenants').get();
  const shops = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => (only ? t.id === only : t.status !== 'setting-up' && t.status !== 'cancelled'))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!shops.length) throw new Error(only ? `No shop with ID ${only}.` : 'No live shops.');

  const missing = shops.filter((t) => !t.webConfig?.projectId);
  if (missing.length) {
    throw new Error(`These shops have no saved web config. Run npm run tenant:link -- <ID> for each first:\n${missing.map((t) => `  ${t.id} (${t.name})`).join('\n')}`);
  }

  console.log(`Shops to deploy (${shops.length}):\n${shops.map((t) => `  ${t.name} → ${t.projectId}`).join('\n')}`);
  if (dry) return;

  const done = [];
  for (const t of shops) {
    console.log(`\n==================== ${t.name} (${t.projectId}) ====================`);
    try {
      buildShopApp(t.webConfig);
      await deployShop(t.projectId);
      done.push(t.name);
    } catch (e) {
      console.error(`\nStopped at ${t.name}: ${e instanceof Error ? e.message : e}`);
      console.error(`Deployed before the failure: ${done.join(', ') || 'none'}.`);
      process.exit(1);
    }
  }
  console.log(`\nDone: ${done.join(', ')}.`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`\n${e instanceof Error ? e.message : e}`);
    process.exit(1);
  },
);
