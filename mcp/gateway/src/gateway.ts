import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { loadConfig as loadLazadaConfig } from '../../lazada/src/config.js';
import { INSTRUCTIONS as LAZADA_INSTRUCTIONS, createDeps as createLazadaDeps } from '../../lazada/src/server.js';
import { registerTools as registerLazadaTools, type ToolDeps as LazadaDeps } from '../../lazada/src/tools.js';
import { loadConfig as loadShopeeConfig } from '../../shopee/src/config.js';
import { INSTRUCTIONS as SHOPEE_INSTRUCTIONS, createDeps as createShopeeDeps } from '../../shopee/src/server.js';
import { registerTools as registerShopeeTools, type ToolDeps as ShopeeDeps } from '../../shopee/src/tools.js';
import { loadConfig as loadSsmConfig } from '../../ssm/src/config.js';
import { INSTRUCTIONS as SSM_INSTRUCTIONS, createDeps as createSsmDeps } from '../../ssm/src/server.js';
import { registerTools as registerSsmTools, type ToolDeps as SsmDeps } from '../../ssm/src/tools.js';
import type { GatewayConfig } from './config.js';
import { registerKybTools } from './kyb.js';

export const MCP_PATH = '/mcp';
export const GATEWAY_VERSION = '0.1.0';

const INSTRUCTIONS = `Keystone Digital marketplace tools: Lazada (lazada_*), Shopee (shopee_*), SSM register checks (ssm_*) and seller onboarding verification (kyb_verify_lazada_seller).

${LAZADA_INSTRUCTIONS}

${SHOPEE_INSTRUCTIONS}

${SSM_INSTRUCTIONS}`;

export interface MarketplaceDeps {
  lazada: LazadaDeps;
  shopee: ShopeeDeps;
  ssm: SsmDeps;
}

/** Marketplace clients and token managers, built once from the environment and shared by every request. */
export function createMarketplaceDeps(env: Record<string, string | undefined> = process.env): MarketplaceDeps {
  return {
    lazada: createLazadaDeps(loadLazadaConfig(env)),
    shopee: createShopeeDeps(loadShopeeConfig(env)),
    ssm: createSsmDeps(loadSsmConfig(env)),
  };
}

function createMcpServer(deps: MarketplaceDeps): McpServer {
  const server = new McpServer({ name: 'keystone-whatwedo', version: GATEWAY_VERSION }, { instructions: INSTRUCTIONS });
  registerLazadaTools(server, deps.lazada);
  registerShopeeTools(server, deps.shopee);
  registerSsmTools(server, deps.ssm);
  registerKybTools(server, deps);
  return server;
}

export interface RunningGateway {
  server: Server;
  url: string;
  close(): Promise<void>;
}

export async function startGateway(config: GatewayConfig, deps: MarketplaceDeps): Promise<RunningGateway> {
  // Compare fixed-length digests so neither the token length nor its content leaks through timing.
  const tokenDigests = config.tokens.map(digest);
  const isAuthorized = (header: string | undefined): boolean => {
    const match = /^Bearer\s+(.+)$/i.exec(header ?? '');
    if (!match?.[1]) return false;
    const presented = digest(match[1].trim());
    let ok = false;
    for (const d of tokenDigests) ok = timingSafeEqual(d, presented) || ok;
    return ok;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = (req.url ?? '/').split('?')[0];

    const hostname = hostnameOf(req.headers.host);
    if (!hostname || !config.allowedHosts.includes(hostname)) {
      return sendJson(res, 403, { error: 'host not allowed' });
    }

    if (path === '/healthz') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method not allowed' }, { Allow: 'GET, HEAD' });
      return sendJson(res, 200, { status: 'ok' });
    }

    if (path !== MCP_PATH) return sendJson(res, 404, { error: 'not found' });

    const origin = req.headers.origin;
    if (origin !== undefined && !config.allowedOrigins.includes(origin)) {
      return sendJson(res, 403, { error: 'origin not allowed' });
    }

    if (!isAuthorized(req.headers.authorization)) {
      return sendJson(res, 401, rpcError(-32001, 'Unauthorized'), { 'WWW-Authenticate': 'Bearer realm="keystone-mcp"' });
    }

    // Stateless mode: every POST is self-contained, so there are no server-initiated
    // streams (GET) or sessions to end (DELETE).
    if (req.method !== 'POST') {
      return sendJson(res, 405, rpcError(-32000, 'Method not allowed'), { Allow: 'POST' });
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(req, config.maxBodyBytes));
    } catch (err) {
      // Close the connection: the rest of the oversized upload is never read.
      if (err instanceof BodyTooLargeError) return sendJson(res, 413, rpcError(-32600, 'Request body too large'), { Connection: 'close' });
      return sendJson(res, 400, rpcError(-32700, 'Parse error'));
    }

    const server = createMcpServer(deps);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  };

  const server = createHttpServer((req, res) => {
    const started = Date.now();
    res.on('finish', () => {
      // Never log headers or bodies: they carry the bearer token and seller data.
      process.stderr.write(`${new Date().toISOString()} ${req.method} ${(req.url ?? '').split('?')[0]} ${res.statusCode} ${Date.now() - started}ms\n`);
    });
    handle(req, res).catch((err: unknown) => {
      process.stderr.write(`gateway error: ${err instanceof Error ? err.message : String(err)}\n`);
      if (!res.headersSent) sendJson(res, 500, rpcError(-32603, 'Internal error'));
      else res.end();
    });
  });
  server.requestTimeout = 120_000;
  server.headersTimeout = 30_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const { port } = server.address() as AddressInfo;
  const hostForUrl = config.host.includes(':') ? `[${config.host}]` : config.host;
  return {
    server,
    url: `http://${hostForUrl}:${port}${MCP_PATH}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections();
      }),
  };
}

function digest(s: string): Buffer {
  return createHash('sha256').update(s, 'utf8').digest();
}

function hostnameOf(host: string | undefined): string | undefined {
  if (!host) return undefined;
  const h = host.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0] || undefined;
}

function rpcError(code: number, message: string) {
  return { jsonrpc: '2.0', error: { code, message }, id: null };
}

function sendJson(res: ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

class BodyTooLargeError extends Error {}

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > limit) {
      req.resume();
      throw new BodyTooLargeError();
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}
