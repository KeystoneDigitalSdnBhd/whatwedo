import { SsmConfigError } from './errors.js';

export const ENV_BASE_URLS = {
  dev: 'https://cidp.ssmsearch.com',
  production: 'https://apigw.ssmsearch.com/gateway/CIDP/V1.1',
} as const;
export type SsmEnv = keyof typeof ENV_BASE_URLS;

export interface Config {
  apiKey?: string;
  apiSecret?: string;
  env: SsmEnv;
  baseUrl: string;
  activeStatuses: string[];
  nameReviewThreshold: number;
  cacheTtlMs: number;
  timeoutMs: number;
}

type Env = Record<string, string | undefined>;

const DEFAULT_ACTIVE = 'E,EXISTING,ACTIVE,REGISTERED,BERDAFTAR,WUJUD';

export function loadConfig(env: Env = process.env): Config {
  const apiKey = str(env.SSM_API_KEY);
  const apiSecret = str(env.SSM_API_SECRET);
  if (Boolean(apiKey) !== Boolean(apiSecret)) {
    throw new SsmConfigError('SSM_API_KEY and SSM_API_SECRET must be set together');
  }
  const envName = (str(env.SSM_ENV) ?? 'dev').toLowerCase();
  if (envName !== 'dev' && envName !== 'production') {
    throw new SsmConfigError(`SSM_ENV must be "dev" or "production" (got "${envName}")`);
  }
  const threshold = Number(str(env.SSM_NAME_REVIEW_THRESHOLD) ?? '0.85');
  if (!(threshold > 0 && threshold < 1)) {
    throw new SsmConfigError('SSM_NAME_REVIEW_THRESHOLD must be between 0 and 1 (exclusive)');
  }
  return {
    apiKey,
    apiSecret,
    env: envName,
    baseUrl: url(env.SSM_API_BASE_URL) ?? ENV_BASE_URLS[envName],
    activeStatuses: (str(env.SSM_ACTIVE_STATUSES) ?? DEFAULT_ACTIVE)
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean),
    nameReviewThreshold: threshold,
    cacheTtlMs: int(env.SSM_CACHE_TTL_MS, 86_400_000, 0, 30 * 86_400_000, 'SSM_CACHE_TTL_MS'),
    timeoutMs: int(env.SSM_TIMEOUT_MS, 20_000, 1_000, 120_000, 'SSM_TIMEOUT_MS'),
  };
}

function str(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

function url(v: string | undefined): string | undefined {
  const t = str(v);
  if (!t) return undefined;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw new SsmConfigError(`SSM_API_BASE_URL is not a valid URL: ${t}`);
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
    throw new SsmConfigError('SSM_API_BASE_URL must use https (http only for localhost)');
  }
  return t.replace(/\/+$/, '');
}

function int(v: string | undefined, def: number, min: number, max: number, name: string): number {
  const t = str(v);
  if (t === undefined) return def;
  const n = Number(t);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new SsmConfigError(`${name} must be an integer between ${min} and ${max} (got "${t}")`);
  }
  return n;
}
