// Read-only contract check against the real Congress.gov API: the only test that
// proves paths, the header key and response shapes match production. Uses at most
// 3 requests, so it also works with DEMO_KEY when that key has quota left.
//
//   CONGRESS_API_KEY=... npm run live-check
//
// Exits 2 (skipped) when no key is set.
import { CongressClient } from '../src/client.js';
import { parseCitation } from '../src/citation.js';
import { loadConfig } from '../src/config.js';
import { describeError } from '../src/errors.js';
import { verifiedRecord } from '../src/tools.js';

const config = loadConfig();
if (!config.apiKey) {
  console.log('live-check: skipped (set CONGRESS_API_KEY; get one at https://api.congress.gov/sign-up/)');
  process.exit(2);
}
const client = new CongressClient({ apiKey: config.apiKey, baseUrl: config.baseUrl, timeoutMs: config.timeoutMs, maxRetries: 1 });

let failed = false;
const check = async (name: string, fn: () => Promise<string>) => {
  try {
    console.log(`ok   ${name}: ${await fn()}`);
  } catch (err) {
    failed = true;
    console.log(`FAIL ${name}: ${describeError(err)}`);
  }
};

let lawCitation = '';
await check('law list', async () => {
  const r = await client.get<{ bills?: Array<{ laws?: Array<{ number?: string; type?: string }> }> }>('/law/119/pub', { limit: 1 });
  const law = r.data.bills?.[0]?.laws?.[0];
  if (!law?.number) throw new Error('no law in response; shape changed?');
  lawCitation = `Public Law ${law.number}`;
  return `latest is ${lawCitation} (rate limit remaining ${r.rateLimitRemaining ?? 'n/a'})`;
});

if (lawCitation) {
  await check('verify citation', async () => {
    const parsed = parseCitation(lawCitation);
    const r = await client.get(`/law/${parsed.congress}/pub/${parsed.kind === 'law' ? parsed.number : 0}`);
    const v = verifiedRecord(parsed, r, { citation_input: lawCitation });
    if (v.tier !== 'VERIFIED') throw new Error(`tier ${String(v.tier)}: ${JSON.stringify(v.checks)}`);
    return `${lawCitation} VERIFIED -> ${String(v.congress_gov_url)}`;
  });
}

await check('not found', async () => {
  try {
    await client.get('/bill/119/hr/99999');
  } catch (err) {
    if (err instanceof Error && /404/.test(describeError(err))) return '404 as expected';
    throw err;
  }
  throw new Error('expected 404');
});

process.exit(failed ? 1 : 0);
