import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CongressClient } from './client.js';
import type { Config } from './config.js';
import { registerTools } from './tools.js';
import { VERSION } from './version.js';

export interface ServerOverrides {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const INSTRUCTIONS = `Read-only access to official US federal legislative data from Congress.gov (Library of Congress).
- Before stating a fact about a US bill or law, call congress_verify_citation. Only its record fields are VERIFIED; label anything you infer or summarise as AI-processed.
- Cite the congress_gov_url and retrieved_at it returns. Attribution: "Data retrieved from Congress.gov".
- The API has no keyword search. Narrow by Congress (119 = 2025-2026), bill type and update dates.
- This is US federal data only. It does not cover state law, court rulings, regulations or Malaysian law, and it is not legal advice.`;

export function createServer(config: Config, overrides: ServerOverrides = {}): McpServer {
  const server = new McpServer({ name: 'congress-gov', version: VERSION }, { instructions: INSTRUCTIONS });
  const client = config.apiKey
    ? new CongressClient({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        timeoutMs: config.timeoutMs,
        maxRetries: config.maxRetries,
        cacheTtlMs: config.cacheTtlMs,
        fetch: overrides.fetch,
        now: overrides.now,
        sleep: overrides.sleep,
      })
    : undefined;
  registerTools(server, { config, client });
  return server;
}
