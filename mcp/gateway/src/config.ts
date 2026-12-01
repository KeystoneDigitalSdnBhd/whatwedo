export interface GatewayConfig {
  host: string;
  port: number;
  /** Accepted bearer tokens. The gateway refuses to start without at least one. */
  tokens: string[];
  /** Host header names (without port) the gateway answers to. Guards against DNS rebinding. */
  allowedHosts: string[];
  /** Browser Origins allowed to call /mcp. Requests without an Origin header are not affected. */
  allowedOrigins: string[];
  /** Largest accepted request body, in bytes. */
  maxBodyBytes: number;
}

type Env = Record<string, string | undefined>;

export class GatewayConfigError extends Error {
  override name = 'GatewayConfigError';
}

const MIN_TOKEN_LENGTH = 32;

export function loadGatewayConfig(env: Env = process.env): GatewayConfig {
  const tokens = list(env.MCP_GATEWAY_TOKENS);
  if (tokens.length === 0) {
    throw new GatewayConfigError(
      'MCP_GATEWAY_TOKENS is not set. The gateway reaches live seller accounts, so it will not run without authentication. ' +
        'Generate a token with: openssl rand -hex 32',
    );
  }
  for (const t of tokens) {
    if (t.length < MIN_TOKEN_LENGTH) {
      throw new GatewayConfigError(`Every MCP_GATEWAY_TOKENS entry must be at least ${MIN_TOKEN_LENGTH} characters.`);
    }
  }

  return {
    host: env.MCP_GATEWAY_HOST?.trim() || '127.0.0.1',
    port: int(env.MCP_GATEWAY_PORT ?? env.PORT, 8787, 0, 65_535, 'MCP_GATEWAY_PORT'),
    tokens,
    allowedHosts: list(env.MCP_ALLOWED_HOSTS ?? 'api.keystonedigital.com.my,localhost,127.0.0.1').map((h) => h.toLowerCase()),
    allowedOrigins: list(env.MCP_ALLOWED_ORIGINS),
    maxBodyBytes: int(env.MCP_MAX_BODY_BYTES, 1_000_000, 1_024, 10_000_000, 'MCP_MAX_BODY_BYTES'),
  };
}

function list(v: string | undefined): string[] {
  return (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function int(v: string | undefined, def: number, min: number, max: number, name: string): number {
  if (v === undefined || v.trim() === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new GatewayConfigError(`${name} must be an integer between ${min} and ${max} (got "${v}")`);
  }
  return n;
}
