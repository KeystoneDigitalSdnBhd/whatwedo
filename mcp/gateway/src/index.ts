#!/usr/bin/env node
import { loadGatewayConfig } from './config.js';
import { MCP_PATH, createMarketplaceDeps, startGateway } from './gateway.js';

async function main(): Promise<void> {
  const config = loadGatewayConfig();
  const deps = createMarketplaceDeps();
  const gateway = await startGateway(config, deps);

  const lazada = deps.lazada.config.appKey ? `region=${deps.lazada.config.region} writes=${deps.lazada.config.enableWrites ? 'on' : 'off'}` : 'unconfigured';
  const shopee = deps.shopee.config.partnerId !== undefined ? `env=${deps.shopee.config.env} writes=${deps.shopee.config.enableWrites ? 'on' : 'off'}` : 'unconfigured';
  const ssm = deps.ssm.verifier ? `env=${deps.ssm.config.env}${deps.ssm.config.env === 'production' ? ' (billed)' : ''}` : 'unconfigured';
  process.stderr.write(`whatwedo MCP gateway listening on ${gateway.url} (path ${MCP_PATH}); lazada ${lazada}; shopee ${shopee}; ssm ${ssm}\n`);

  const shutdown = () => {
    void gateway.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err: unknown) => {
  process.stderr.write(`whatwedo MCP gateway failed to start: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
