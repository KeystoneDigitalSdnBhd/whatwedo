import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SsmClient } from './client.js';
import type { Config } from './config.js';
import { registerTools, type ToolDeps } from './tools.js';
import { Verifier } from './verify.js';
import { VERSION } from './version.js';

export interface ServerOverrides {
  fetch?: typeof fetch;
  now?: () => number;
}

export const INSTRUCTIONS = `SSM register (Malaysia) verification for seller onboarding.
- Use ssm_verify_entity with the registration number, the name the applicant entered and, when known, the applicant's own name. Pass the marketplace's company name in other_names so it is held to the same standard.
- Act on the decision: VERIFIED may proceed; REVIEW needs a person to look at the listed checks; REJECTED must not be onboarded as that entity.
- Do not override REVIEW or REJECTED because a name "looks close". Close is exactly what REVIEW is for.
- ssm_search_entity helps find a number; a search hit is not a verification.
- Results never include personal identifiers; do not ask for them.`;

export function createDeps(config: Config, overrides: ServerOverrides = {}): ToolDeps {
  if (!config.apiKey || !config.apiSecret) return { config };
  const client = new SsmClient({
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    baseUrl: config.baseUrl,
    timeoutMs: config.timeoutMs,
    fetch: overrides.fetch,
  });
  return { config, verifier: new Verifier(client, config, overrides.now) };
}

export function createServer(config: Config, overrides: ServerOverrides = {}, deps: ToolDeps = createDeps(config, overrides)): McpServer {
  const server = new McpServer({ name: 'ssm-register', version: VERSION }, { instructions: INSTRUCTIONS });
  registerTools(server, deps);
  return server;
}
