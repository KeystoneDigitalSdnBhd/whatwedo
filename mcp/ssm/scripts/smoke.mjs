// Built server over real stdio: handshake, list tools, call the no-network status tool.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const transport = new StdioClientTransport({ command: process.execPath, args: [entry], env: { PATH: process.env.PATH ?? '' }, stderr: 'pipe' });
const client = new Client({ name: 'ssm-mcp-smoke', version: '0.0.0' });
const timer = setTimeout(() => (console.error('smoke: timed out'), process.exit(1)), 20_000);
try {
  await client.connect(transport);
  assert.equal(client.getServerVersion()?.name, 'ssm-register');
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['ssm_search_entity', 'ssm_status', 'ssm_verify_entity']);
  const status = await client.callTool({ name: 'ssm_status', arguments: {} });
  assert.notEqual(status.isError, true);
  console.log(`smoke: ok (ssm-register, ${tools.length} tools)`);
} finally {
  clearTimeout(timer);
  await client.close();
}
