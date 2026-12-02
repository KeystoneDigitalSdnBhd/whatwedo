import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadConfig } from '../src/config.js';
import { createServer } from '../src/server.js';
import { TOOL_NAMES } from '../src/tools.js';
import { BILL_8552, KEY, connect, fakeFetch, text } from './helpers.js';

const json = (r: unknown) => JSON.parse(text(r)) as Record<string, any>;

test('lists every tool, all read-only', async () => {
  const { client } = await connect({}, fakeFetch([]).fetch);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [...TOOL_NAMES].sort());
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true, t.name);
});

test('without a key the server starts and explains how to get one', async () => {
  const server = createServer(loadConfig({}));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 't', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = await client.callTool({ name: 'congress_list_laws', arguments: { congress: 119 } });
  assert.equal(r.isError, true);
  assert.match(text(r), /api\.congress\.gov\/sign-up/);
});

test('verify_citation: a public law resolves to a VERIFIED record with provenance', async () => {
  const f = fakeFetch([{ body: BILL_8552 }]);
  const { client } = await connect({}, f.fetch);
  const r = json(await client.callTool({ name: 'congress_verify_citation', arguments: { citation: 'Pub. L. 119-149' } }));
  assert.equal(f.calls[0]!.path, '/v3/law/119/pub/149');
  assert.equal(r.tier, 'VERIFIED');
  assert.equal(r.resolved_as, 'Public Law 119-149');
  assert.equal(r.record.title, BILL_8552.bill.title);
  assert.equal(r.congress_gov_url, 'https://www.congress.gov/bill/119th-congress/house-bill/8552');
  assert.equal(r.api_url, 'https://api.congress.gov/v3/law/119/pub/149?format=json');
  assert.match(r.retrieved_at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(r.record.actions, undefined, 'only whitelisted fields are copied');
  assert.doesNotMatch(text(await client.callTool({ name: 'congress_verify_citation', arguments: { citation: 'Pub. L. 119-149' } })), new RegExp(KEY));
});

test('verify_citation: mismatched record is UNVERIFIED, missing one is NOT_FOUND', async () => {
  const f = fakeFetch([{ body: BILL_8552 }, { status: 404, body: { error: 'Unknown resource' } }]);
  const { client } = await connect({}, f.fetch);
  const wrong = json(await client.callTool({ name: 'congress_verify_citation', arguments: { citation: 'P.L. 119-150' } }));
  assert.equal(wrong.tier, 'UNVERIFIED');
  assert.match(wrong.checks[0], /119-150/);
  const missing = json(await client.callTool({ name: 'congress_verify_citation', arguments: { citation: 'H.R. 99999', congress: 119 } }));
  assert.equal(missing.tier, 'NOT_FOUND');
  assert.equal(f.calls[1]!.path, '/v3/bill/119/hr/99999');
});

test('verify_citation: unreadable citation is an error with examples', async () => {
  const { client } = await connect({}, fakeFetch([]).fetch);
  const r = await client.callTool({ name: 'congress_verify_citation', arguments: { citation: 'the GENIUS Act' } });
  assert.equal(r.isError, true);
  assert.match(text(r), /Public Law 119-149/);
});

test('list/get tools build the documented paths and query names', async () => {
  const f = fakeFetch(() => ({ body: { ok: true } }));
  const { client } = await connect({}, f.fetch);
  await client.callTool({ name: 'congress_list_bills', arguments: { congress: 119, bill_type: 'hr', from_date_time: '2026-11-01T00:00:00Z', limit: 5 } });
  await client.callTool({ name: 'congress_get_bill', arguments: { congress: 119, bill_type: 's', number: 5, part: 'text' } });
  await client.callTool({ name: 'congress_list_members', arguments: { state_code: 'CA', district: 12, current_member: true } });
  await client.callTool({ name: 'congress_list_members', arguments: { congress: 119 } });
  await client.callTool({ name: 'congress_get_member', arguments: { bioguide_id: 'P000197', part: 'sponsored-legislation' } });
  await client.callTool({ name: 'congress_list_summaries', arguments: { congress: 119 } });
  await client.callTool({ name: 'congress_api_call', arguments: { path: '/v3/committee/119/house/', query: { limit: 3 } } });
  const paths = f.calls.map((c) => c.path);
  assert.deepEqual(paths, [
    '/v3/bill/119/hr',
    '/v3/bill/119/s/5/text',
    '/v3/member/CA/12',
    '/v3/member/congress/119',
    '/v3/member/P000197/sponsored-legislation',
    '/v3/summaries/119',
    '/v3/committee/119/house',
  ]);
  assert.equal(f.calls[0]!.query.get('fromDateTime'), '2026-11-01T00:00:00Z');
  assert.equal(f.calls[0]!.query.get('limit'), '5');
  assert.equal(f.calls[2]!.query.get('currentMember'), 'true');
});

test('input validation and the generic call allowlist', async () => {
  const f = fakeFetch([]);
  const { client } = await connect({}, f.fetch);
  const bad = [
    { name: 'congress_list_bills', arguments: { bill_type: 'hr' } },
    { name: 'congress_list_bills', arguments: { from_date_time: '2026-11-01' } },
    { name: 'congress_list_members', arguments: { district: 3 } },
    { name: 'congress_get_member', arguments: { bioguide_id: 'nancy' } },
    { name: 'congress_api_call', arguments: { path: '/admin/users' } },
    { name: 'congress_api_call', arguments: { path: '/bill', query: { api_key: 'x' } } },
  ];
  for (const b of bad) assert.equal((await client.callTool(b)).isError, true, JSON.stringify(b));
  assert.equal(f.calls.length, 0);
});

test('long results are truncated with a hint', async () => {
  const big = { bills: Array.from({ length: 400 }, (_, i) => ({ number: String(i), title: 'x'.repeat(50) })) };
  const { client } = await connect({ CONGRESS_MAX_RESULT_CHARS: '2000' }, fakeFetch([{ body: big }]).fetch);
  const t = text(await client.callTool({ name: 'congress_list_bills', arguments: {} }));
  assert.match(t, /truncated/);
});
