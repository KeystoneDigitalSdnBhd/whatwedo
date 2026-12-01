// Read-only check against the SSM Search sandbox (or production, which is billed).
// Exit 2 when credentials are missing so CI can skip.
import { loadConfig } from '../src/config.js';
import { createDeps } from '../src/server.js';

const config = loadConfig();
if (!config.apiKey) {
  console.error('live-check: SSM_API_KEY / SSM_API_SECRET not set; skipping');
  process.exit(2);
}
if (config.env === 'production' && process.env.SSM_LIVE_ALLOW_BILLED !== 'true') {
  console.error('live-check: SSM_ENV=production is billed; set SSM_LIVE_ALLOW_BILLED=true to run');
  process.exit(2);
}
const { verifier } = createDeps(config);
const regNo = process.env.SSM_LIVE_REG_NO ?? '19931215XXXX';
const search = await verifier!.searchByName(process.env.SSM_LIVE_NAME ?? 'MAJU');
console.log('search', JSON.stringify(search).slice(0, 400));
const result = await verifier!.verify({ regNo, claimedName: search.results[0]?.name ?? 'UNKNOWN' });
console.log('verify', JSON.stringify(result, null, 2));
