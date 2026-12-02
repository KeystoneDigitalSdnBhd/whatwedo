import { CongressConfigError } from './errors.js';

export const DEFAULT_BASE_URL = 'https://api.congress.gov/v3';

export interface Config {
  apiKey?: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  cacheTtlMs: number;
  maxResultChars: number;
}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env): Config {
  return {
    apiKey: str(env.CONGRESS_API_KEY),
    baseUrl: url(env.CONGRESS_API_BASE_URL, 'CONGRESS_API_BASE_URL') ?? DEFAULT_BASE_URL,
    timeoutMs: int(env.CONGRESS_TIMEOUT_MS, 15_000, 1_000, 120_000, 'CONGRESS_TIMEOUT_MS'),
    maxRetries: int(env.CONGRESS_MAX_RETRIES, 2, 0, 6, 'CONGRESS_MAX_RETRIES'),
    cacheTtlMs: int(env.CONGRESS_CACHE_TTL_SECONDS, 900, 0, 86_400, 'CONGRESS_CACHE_TTL_SECONDS') * 1000,
    maxResultChars: int(env.CONGRESS_MAX_RESULT_CHARS, 100_000, 2_000, 2_000_000, 'CONGRESS_MAX_RESULT_CHARS'),
  };
}

function str(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

function int(v: string | undefined, def: number, min: number, max: number, name: string): number {
  const t = str(v);
  if (t === undefined) return def;
  const n = Number(t);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new CongressConfigError(`${name} must be an integer between ${min} and ${max} (got "${v}")`);
  }
  return n;
}

function url(v: string | undefined, name: string): string | undefined {
  const t = str(v);
  if (t === undefined) return undefined;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw new CongressConfigError(`${name} is not a valid URL`);
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) {
    throw new CongressConfigError(`${name} must use https (http is allowed only for localhost)`);
  }
  return t.replace(/\/+$/, '');
}
