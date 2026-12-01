import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadConfig } from '../src/config.js';
import { createServer } from '../src/server.js';

interface Call { path: string; body: Record<string, unknown>; headers: Record<string, string> }

const OFFICERS = [
  { name: 'LIM CHI LOON', designationCode: 'D', idNo: '800101145555', dob: '01/01/1980', address1: '1 JALAN RAHSIA', resignDate: '' },
  { name: 'FORMER DIRECTOR', designationCode: 'D', idNo: '700101145555', resignDate: '01/01/2026' },
];

function company(overrides: Record<string, string> = {}) {
  return {
    getCompProfile: {
      successCode: '00',
      rocCompanyInfo: {
        companyName: 'KEYSTONE DIGITAL SDN. BHD.',
        companyNo: '202601031998',
        companyOldName: 'KEYSTONE TECH SDN. BHD.',
        companyStatus: 'E',
        companyType: 'S',
        incorpDate: '15/01/2026',
        lastUpdateDate: '01/11/2026',
        ...overrides,
      },
      rocCompanyOfficerListInfo: { rocCompanyOfficerInfos: { rocCompanyOfficerInfos: OFFICERS } },
      rocShareholderListInfo: { rocShareholderInfos: { rocShareholderInfos: [{ name: 'LIM CHI LOON', idNo: '800101145555' }] } },
    },
  };
}

function setup(respond: (c: Call) => { status?: number; body: unknown }, env: Record<string, string> = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const call: Call = { path: url.pathname, body: JSON.parse(String(init?.body ?? '{}')), headers: init?.headers as Record<string, string> };
    calls.push(call);
    const r = respond(call);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const config = loadConfig({ SSM_API_KEY: 'k', SSM_API_SECRET: 's', ...env });
  return { calls, server: createServer(config, { fetch: fetchImpl }) };
}

async function verify(server: ReturnType<typeof createServer>, args: Record<string, unknown>) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 't', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const res = await client.callTool({ name: 'ssm_verify_entity', arguments: args });
  await client.close();
  const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
  return { isError: res.isError === true, text, json: res.isError ? undefined : JSON.parse(text) };
}

test('VERIFIED: exact number, active, name variant, representative is a director', async () => {
  const { server, calls } = setup(() => ({ body: company() }));
  const r = await verify(server, { reg_no: '2026 0103 1998', claimed_name: 'Keystone Digital Sendirian Berhad', representative_name: 'Chi Loon Lim' });
  assert.equal(r.json.decision, 'VERIFIED', r.text);
  assert.equal(calls.length, 1, 'a company with a new-format number needs one paid call');
  assert.equal(calls[0]?.path, '/get-company-profile-document');
  assert.equal(calls[0]?.headers['x-Gateway-APIKey'], 'k');
  assert.equal(calls[0]?.headers['x-Gateway-APISecret'], 's');
});

test('never leaks IC numbers, dates of birth or addresses', async () => {
  const { server } = setup(() => ({ body: company() }));
  const r = await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Digital Sdn Bhd', representative_name: 'Lim Chi Loon' });
  for (const secret of ['800101145555', '700101145555', '01/01/1980', 'RAHSIA', 'LIM CHI LOON', 'FORMER DIRECTOR']) {
    assert.ok(!r.text.includes(secret), `output must not contain ${secret}`);
  }
});

test('REJECTED: invalid number is refused before any paid call', async () => {
  const { server, calls } = setup(() => ({ body: company() }));
  const r = await verify(server, { reg_no: 'Keystone', claimed_name: 'Keystone Digital Sdn Bhd' });
  assert.equal(r.json.decision, 'REJECTED');
  assert.equal(calls.length, 0);
});

test('REJECTED: not on the register', async () => {
  const { server } = setup(() => ({ body: { message: 'Record not found' } }));
  const r = await verify(server, { reg_no: '202601031999', claimed_name: 'Keystone Digital Sdn Bhd' });
  assert.equal(r.json.decision, 'REJECTED');
});

test('REJECTED: dissolved or struck off', async () => {
  for (const status of ['DISSOLVED', 'STRUCK OFF', 'WINDING UP']) {
    const { server } = setup(() => ({ body: company({ companyStatus: status }) }));
    const r = await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Digital Sdn Bhd' });
    assert.equal(r.json.decision, 'REJECTED', status);
  }
});

test('REVIEW: unknown status code is never treated as active', async () => {
  const { server } = setup(() => ({ body: company({ companyStatus: 'Q' }) }));
  const r = await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Digital Sdn Bhd' });
  assert.equal(r.json.decision, 'REVIEW');
});

test('REVIEW: typo, former name, unlisted representative', async () => {
  const { server } = setup(() => ({ body: company() }));
  assert.equal((await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Digtal Sdn Bhd' })).json.decision, 'REVIEW');
  assert.equal((await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Tech Sdn Bhd' })).json.decision, 'REVIEW');
  const rep = await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Digital Sdn Bhd', representative_name: 'Former Director' });
  assert.equal(rep.json.decision, 'REVIEW', 'a resigned director is not a current officer');
});

test('REJECTED: a different business on a real number (impersonation)', async () => {
  const { server } = setup(() => ({ body: company() }));
  const r = await verify(server, { reg_no: '202601031998', claimed_name: 'Totally Unrelated Ventures' });
  assert.equal(r.json.decision, 'REJECTED');
});

test('the marketplace name is held to the same standard', async () => {
  const { server } = setup(() => ({ body: company() }));
  const r = await verify(server, {
    reg_no: '202601031998',
    claimed_name: 'Keystone Digital Sdn Bhd',
    other_names: [{ source: 'lazada_seller', name: 'Keystone Insights Sdn Bhd' }],
  });
  assert.equal(r.json.decision, 'REJECTED');
  assert.ok(r.json.checks.some((c: { check: string; result: string }) => c.check === 'name:lazada_seller' && c.result === 'fail'));
});

test('business (ROB) numbers use the business profile; owners count as representatives', async () => {
  const { server, calls } = setup(() => ({
    body: {
      getBizProfile: {
        robBusinessInfo: { registrationName: 'KEYSTONE INTELLIGENCE GLOBAL', registrationNo: '202603209774', status: 'ACTIVE', terminationDate: '' },
        robOwnershipListInfo: { robOwnerShipInfos: { robOwnerShipInfos: { ownerName: 'LIM CHI LOON', newIcNo: '800101145555' } } },
      },
    },
  }));
  const r = await verify(server, { reg_no: '202603209774', claimed_name: 'Keystone Intelligence Global', representative_name: 'Lim Chi Loon' });
  assert.equal(r.json.decision, 'VERIFIED', r.text);
  assert.equal(calls[0]?.path, '/get-bizprofile-document');
  assert.ok(!r.text.includes('800101145555'));
});

test('results are cached per number so a second check is not billed again', async () => {
  const { server, calls } = setup(() => ({ body: company() }), { SSM_ENV: 'production' });
  await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Digital Sdn Bhd' });
  const second = await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Digital Sendirian Berhad' });
  assert.equal(calls.length, 1);
  assert.equal(second.json.cached, true);
  assert.equal(second.json.paid_requests, 0);
});

test('auth failures are reported with a hint, not as a decision', async () => {
  const { server } = setup(() => ({ status: 401, body: { error_code: 401, error: 'Please provide API Key in request header x-Gateway-APIKey' } }));
  const r = await verify(server, { reg_no: '202601031998', claimed_name: 'Keystone Digital Sdn Bhd' });
  assert.equal(r.isError, true);
  assert.match(r.text, /HTTP 401.*SSM_API_KEY/);
});

test('config: key and secret together, env restricted', () => {
  assert.throws(() => loadConfig({ SSM_API_KEY: 'k' }));
  assert.throws(() => loadConfig({ SSM_ENV: 'staging' }));
  assert.equal(loadConfig({}).env, 'dev');
  assert.equal(loadConfig({ SSM_ENV: 'production' }).baseUrl, 'https://apigw.ssmsearch.com/gateway/CIDP/V1.1');
});
