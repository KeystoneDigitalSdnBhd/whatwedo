// End-to-end checks against the built gateway (dist/): real HTTP, real MCP client,
// no marketplace network calls and no real credentials.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { GatewayConfigError, loadGatewayConfig } from '../dist/gateway/src/config.js';
import { createMarketplaceDeps, startGateway } from '../dist/gateway/src/gateway.js';

const TOKEN = 'a'.repeat(64);
const LAZADA_TOOLS = 16;
const SHOPEE_TOOLS = 21;
const SSM_TOOLS = 3;

let gw;
before(async () => {
  const config = loadGatewayConfig({ MCP_GATEWAY_TOKENS: `${TOKEN},${'b'.repeat(40)}`, MCP_GATEWAY_PORT: '0' });
  // Only placeholder app credentials: tool calls that need a token fail locally before any request.
  const deps = createMarketplaceDeps({ LAZADA_APP_KEY: '000000', LAZADA_APP_SECRET: 'test-secret' });
  gw = await startGateway(config, deps);
});
after(() => gw?.close());

const post = (headers = {}, body = { jsonrpc: '2.0', id: 1, method: 'tools/list' }) =>
  fetch(gw.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

test('refuses to start without tokens or with short tokens', () => {
  assert.throws(() => loadGatewayConfig({}), GatewayConfigError);
  assert.throws(() => loadGatewayConfig({ MCP_GATEWAY_TOKENS: 'short' }), GatewayConfigError);
});

test('rejects missing and wrong bearer tokens', async () => {
  let res = await post();
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate') ?? '', /^Bearer/);
  res = await post({ Authorization: `Bearer ${'c'.repeat(64)}` });
  assert.equal(res.status, 401);
  res = await post({ Authorization: TOKEN });
  assert.equal(res.status, 401);
});

test('rejects unknown browser origins', async () => {
  const res = await post({ Authorization: `Bearer ${TOKEN}`, Origin: 'https://evil.example' });
  assert.equal(res.status, 403);
});

test('rejects unexpected Host headers (DNS rebinding)', async () => {
  const { request } = await import('node:http');
  const status = await new Promise((resolve, reject) => {
    const u = new URL(gw.url);
    const req = request({ host: u.hostname, port: u.port, path: '/healthz', headers: { Host: 'attacker.example' } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('health check is open and reveals nothing', async () => {
  const res = await fetch(new URL('/healthz', gw.url));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
});

test('only POST is served on /mcp, other paths 404', async () => {
  let res = await fetch(gw.url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(res.status, 405);
  res = await fetch(new URL('/other', gw.url), { headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(res.status, 404);
});

test('malformed and oversized bodies are rejected', async () => {
  let res = await post({ Authorization: `Bearer ${TOKEN}` }, '{not json');
  assert.equal(res.status, 400);
  res = await post({ Authorization: `Bearer ${TOKEN}` }, JSON.stringify({ pad: 'x'.repeat(1_100_000) }));
  assert.equal(res.status, 413);
});

test('MCP handshake lists both marketplaces and calls a tool', async () => {
  for (const token of [TOKEN, 'b'.repeat(40)]) {
    const client = new Client({ name: 'gateway-test', version: '0.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(gw.url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, 'keystone-whatwedo');

    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    assert.equal(names.filter((n) => n.startsWith('lazada_')).length, LAZADA_TOOLS);
    assert.equal(names.filter((n) => n.startsWith('shopee_')).length, SHOPEE_TOOLS);
    assert.equal(names.filter((n) => n.startsWith('ssm_')).length, SSM_TOOLS);
    assert.ok(names.includes('kyb_verify_lazada_seller'));
    assert.equal(new Set(names).size, names.length, 'tool names must be unique');

    const status = await client.callTool({ name: 'lazada_token_status', arguments: {} });
    assert.notEqual(status.isError, true);

    // Writes stay off unless the operator enables them.
    const write = await client.callTool({
      name: 'shopee_update_price',
      arguments: { item_id: '1', price_list: [{ model_id: '0', original_price: 10 }] },
    });
    assert.equal(write.isError, true);
    assert.match(write.content[0].text, /SHOPEE_ENABLE_WRITES/);
    await client.close();
  }
});

test('kyb_verify_lazada_seller checks the Lazada company name against SSM', async () => {
  const { createDeps: lazadaDeps } = await import('../dist/lazada/src/server.js');
  const { loadConfig: lazadaConfig } = await import('../dist/lazada/src/config.js');
  const { createDeps: ssmDeps } = await import('../dist/ssm/src/server.js');
  const { loadConfig: ssmConfig } = await import('../dist/ssm/src/config.js');

  const run = async (lazadaCompany) => {
    const fake = async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname.includes('lazada')) {
        const data = lazadaCompany === null ? { seller_id: 42 } : { seller_id: 42, name_company: lazadaCompany };
        return new Response(JSON.stringify({ code: '0', request_id: 'r', data }), { headers: { 'content-type': 'application/json' } });
      }
      assert.equal(init.headers['x-Gateway-APIKey'], 'k');
      return new Response(
        JSON.stringify({
          getCompProfile: {
            rocCompanyInfo: { companyName: 'KEYSTONE DIGITAL SDN. BHD.', companyNo: '202601031998', companyStatus: 'E' },
            rocCompanyOfficerListInfo: { rocCompanyOfficerInfos: { rocCompanyOfficerInfos: [{ name: 'LIM CHI LOON', idNo: '800101145555' }] } },
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    };
    const deps = {
      lazada: lazadaDeps(lazadaConfig({ LAZADA_APP_KEY: '000000', LAZADA_APP_SECRET: 'x', LAZADA_ACCESS_TOKEN: 't' }), { fetch: fake }),
      shopee: createMarketplaceDeps({}).shopee,
      ssm: ssmDeps(ssmConfig({ SSM_API_KEY: 'k', SSM_API_SECRET: 's' }), { fetch: fake }),
    };
    const config = loadGatewayConfig({ MCP_GATEWAY_TOKENS: TOKEN, MCP_GATEWAY_PORT: '0' });
    const g = await startGateway(config, deps);
    try {
      const client = new Client({ name: 'kyb-test', version: '0.0.0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(g.url), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
      const res = await client.callTool({
        name: 'kyb_verify_lazada_seller',
        arguments: { reg_no: '202601031998', claimed_name: 'Keystone Digital Sdn Bhd', representative_name: 'Lim Chi Loon' },
      });
      await client.close();
      assert.notEqual(res.isError, true, res.content[0].text);
      assert.ok(!res.content[0].text.includes('800101145555'));
      return JSON.parse(res.content[0].text);
    } finally {
      await g.close();
    }
  };

  assert.equal((await run('Keystone Digital Sendirian Berhad')).decision, 'VERIFIED');
  assert.equal((await run('Some Other Trading Sdn Bhd')).decision, 'REJECTED');
  assert.equal((await run(null)).decision, 'REVIEW', 'no Lazada company name means the marketplace side is unchecked');
});
