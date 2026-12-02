import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CongressClient, stripKey } from '../src/client.js';
import { CongressHttpError, CongressNetworkError } from '../src/errors.js';
import { BILL_8552, KEY, NOW_MS, fakeFetch, noSleep } from './helpers.js';

const make = (f: typeof fetch, extra: Partial<ConstructorParameters<typeof CongressClient>[0]> = {}) => {
  let now = NOW_MS;
  const c = new CongressClient({ apiKey: KEY, baseUrl: 'https://api.congress.gov/v3', fetch: f, sleep: noSleep, now: () => now, cacheTtlMs: 60_000, ...extra });
  return { c, tick: (ms: number) => (now += ms) };
};

test('sends the key as a header, never in the URL, and asks for JSON', async () => {
  const f = fakeFetch([{ body: BILL_8552, headers: { 'x-ratelimit-remaining': '4999' } }]);
  const { c } = make(f.fetch);
  const r = await c.get('/bill/119/hr/8552');
  assert.equal(f.calls[0]!.headers['X-Api-Key'], KEY);
  assert.equal(f.calls[0]!.query.get('api_key'), null);
  assert.equal(f.calls[0]!.query.get('format'), 'json');
  assert.equal(r.apiUrl, 'https://api.congress.gov/v3/bill/119/hr/8552?format=json');
  assert.doesNotMatch(JSON.stringify(r), new RegExp(KEY));
  assert.equal(r.rateLimitRemaining, 4999);
  assert.equal(r.retrievedAt, new Date(NOW_MS).toISOString());
});

test('strips api_key echoed in pagination links', async () => {
  const body = { bills: [], pagination: { count: 2, next: `https://api.congress.gov/v3/bill?offset=20&limit=20&api_key=${KEY}&format=json` } };
  const { c } = make(fakeFetch([{ body }]).fetch);
  const r = await c.get('/bill');
  assert.equal((r.data as typeof body).pagination.next, 'https://api.congress.gov/v3/bill?offset=20&limit=20&format=json');
  assert.equal(stripKey('https://x/y?api_key=abc'), 'https://x/y');
  assert.equal(stripKey('https://x/y?api_key=abc&format=json'), 'https://x/y?format=json');
});

test('caches identical GETs within the TTL, keeping the original retrieval time', async () => {
  const f = fakeFetch([{ body: BILL_8552 }, { body: BILL_8552 }]);
  const { c, tick } = make(f.fetch);
  const a = await c.get('/bill/119/hr/8552');
  tick(30_000);
  const b = await c.get('/bill/119/hr/8552');
  assert.equal(f.calls.length, 1);
  assert.equal(b.cached, true);
  assert.equal(b.retrievedAt, a.retrievedAt);
  tick(31_000);
  await c.get('/bill/119/hr/8552');
  assert.equal(f.calls.length, 2);
});

test('retries 5xx and network errors, not 4xx', async () => {
  const f = fakeFetch([{ status: 503, body: 'busy' }, { body: BILL_8552 }]);
  assert.equal((await make(f.fetch).c.get('/bill/119/hr/8552')).cached, false);
  assert.equal(f.calls.length, 2);

  const nf = fakeFetch([{ status: 404, body: { error: 'Unknown resource: bill/119/hr/99999' } }]);
  await assert.rejects(make(nf.fetch).c.get('/bill/119/hr/99999'), (e: unknown) => e instanceof CongressHttpError && e.status === 404);
  assert.equal(nf.calls.length, 1);

  const limited = fakeFetch([{ status: 429, body: { error: { code: 'OVER_RATE_LIMIT', message: 'You have exceeded your rate limit.' } } }]);
  await assert.rejects(make(limited.fetch).c.get('/bill'), (e: unknown) => e instanceof CongressHttpError && e.code === 'OVER_RATE_LIMIT');
  assert.equal(limited.calls.length, 1);

  let n = 0;
  const boom = (async () => {
    n++;
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  await assert.rejects(make(boom, { maxRetries: 2 }).c.get('/bill'), CongressNetworkError);
  assert.equal(n, 3);
});

test('rejects odd paths and reserved params', async () => {
  const { c } = make(fakeFetch([]).fetch);
  await assert.rejects(c.get('/bill/../secret'), /Invalid/);
  await assert.rejects(c.get('https://evil.example/bill'), /Invalid/);
  await assert.rejects(c.get('/bill', { api_key: 'x' }), /set by the server/);
});
