import { CongressHttpError, CongressNetworkError, isTransient } from './errors.js';

export type QueryValue = string | number | boolean | null | undefined;
export type QueryInput = Readonly<Record<string, QueryValue>>;

export interface ClientOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs?: number;
  maxRetries?: number;
  cacheTtlMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface Fetched<T = Record<string, unknown>> {
  data: T;
  /** Request URL without the key, safe to show and store. */
  apiUrl: string;
  /** ISO 8601 time the record was fetched from Congress.gov (not the cache hit time). */
  retrievedAt: string;
  cached: boolean;
  rateLimitRemaining?: number;
}

/** Letters, digits and hyphens only, e.g. /bill/119/hr/8552/actions. */
export const PATH_RE = /^(?:\/[A-Za-z0-9-]{1,40}){1,7}$/;
const RESERVED = new Set(['api_key', 'format']);
const MAX_CACHE_ENTRIES = 500;

/** Removes api_key=... from any string; Congress.gov echoes it in pagination links. */
export function stripKey(s: string): string {
  return s.replace(/([?&])api_key=[^&#\s"]*&?/gi, (_m, sep: string) => sep).replace(/[?&]$/, '');
}

function scrub(value: unknown): unknown {
  if (typeof value === 'string') return value.includes('api_key=') ? stripKey(value) : value;
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, scrub(v)]));
  }
  return value;
}

export class CongressClient {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly cache = new Map<string, { at: number; value: Fetched }>();
  private lastRemaining?: number;

  constructor(private readonly opts: ClientOptions) {
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get rateLimitRemaining(): number | undefined {
    return this.lastRemaining;
  }

  async get<T = Record<string, unknown>>(path: string, query: QueryInput = {}): Promise<Fetched<T>> {
    if (!PATH_RE.test(path)) throw new Error(`Invalid Congress.gov API path "${path}" (expected e.g. /bill/119/hr/8552)`);
    const url = new URL(this.opts.baseUrl + path);
    for (const [k, v] of Object.entries(query).sort(([a], [b]) => a.localeCompare(b))) {
      if (RESERVED.has(k)) throw new Error(`Query parameter "${k}" is set by the server`);
      if (v === undefined || v === null || v === '') continue;
      url.searchParams.set(k, String(v));
    }
    url.searchParams.set('format', 'json');
    const key = url.toString();

    const ttl = this.opts.cacheTtlMs ?? 0;
    const hit = this.cache.get(key);
    if (ttl > 0 && hit && this.now() - hit.at < ttl) return { ...(hit.value as Fetched<T>), cached: true };

    const maxRetries = this.opts.maxRetries ?? 2;
    for (let attempt = 0; ; attempt++) {
      try {
        const value = await this.send<T>(url);
        if (ttl > 0) {
          if (this.cache.size >= MAX_CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value as string);
          this.cache.set(key, { at: this.now(), value: value as Fetched });
        }
        return value;
      } catch (err) {
        if (attempt >= maxRetries || !isTransient(err)) throw err;
        await this.sleep(Math.min(8_000, 500 * 2 ** attempt));
      }
    }
  }

  private async send<T>(url: URL): Promise<Fetched<T>> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 15_000);
    let res: Response;
    try {
      // Key in a header, never in the URL, so it stays out of logs and tool output.
      res = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers: { 'X-Api-Key': this.opts.apiKey, Accept: 'application/json' },
        signal: ctrl.signal,
      });
    } catch (err) {
      const timedOut = ctrl.signal.aborted;
      throw new CongressNetworkError(timedOut ? 'Request timed out' : err instanceof Error ? err.message : String(err), timedOut);
    } finally {
      clearTimeout(timer);
    }

    const remaining = Number(res.headers.get('x-ratelimit-remaining'));
    if (res.headers.has('x-ratelimit-remaining') && Number.isFinite(remaining)) this.lastRemaining = remaining;

    const raw = await res.text();
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      body = undefined;
    }
    if (!res.ok) {
      const e = (body as { error?: { code?: string; message?: string } | string } | undefined)?.error;
      const code = typeof e === 'object' ? e?.code : undefined;
      const msg = typeof e === 'object' ? (e?.message ?? res.statusText) : typeof e === 'string' ? e : res.statusText || 'error';
      throw new CongressHttpError(res.status, stripKey(String(msg)), code);
    }
    if (body === undefined || typeof body !== 'object') throw new CongressHttpError(res.status, 'Response was not JSON');
    return {
      data: scrub(body) as T,
      apiUrl: url.toString(),
      retrievedAt: new Date(this.now()).toISOString(),
      cached: false,
      rateLimitRemaining: this.lastRemaining,
    };
  }
}
