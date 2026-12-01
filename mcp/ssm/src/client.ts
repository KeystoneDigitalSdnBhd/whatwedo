import { SsmApiError, SsmHttpError, SsmNetworkError } from './errors.js';

export interface SsmClientOptions {
  apiKey: string;
  apiSecret: string;
  baseUrl: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const PATH_RE = /^\/[a-z0-9-]+$/;

/** Minimal SSM Search (CIDP) client. Every production call is billed, so nothing is retried. */
export class SsmClient {
  private readonly fetchImpl: typeof fetch;
  /** Paid requests made by this process (both environments), for cost reporting. */
  requestCount = 0;

  constructor(private readonly opts: SsmClientOptions) {
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
  }

  async post<T>(path: string, body: Record<string, unknown>, clientRefNo?: string): Promise<T> {
    if (!PATH_RE.test(path)) throw new Error(`Invalid SSM Search path "${path}"`);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'x-Gateway-APIKey': this.opts.apiKey,
      'x-Gateway-APISecret': this.opts.apiSecret,
    };
    if (clientRefNo) headers['x-Client-Ref-No'] = clientRefNo;

    let res: Response;
    this.requestCount++;
    try {
      res = await this.fetchImpl(`${this.opts.baseUrl}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new SsmNetworkError(timedOut ? `SSM Search did not answer within ${this.opts.timeoutMs ?? 20_000} ms` : (err as Error).message);
    }

    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      throw new SsmHttpError(res.status, `Non-JSON response: ${text.slice(0, 200)}`);
    }
    if (!res.ok) {
      const msg = (json as { error?: string; message?: string } | undefined)?.error ?? (json as { message?: string } | undefined)?.message;
      throw new SsmHttpError(res.status, msg ?? res.statusText ?? 'request failed');
    }
    return json as T;
  }
}

/** Unwrap {"getXxx": {...}} and raise when the payload reports an error with no data. */
export function unwrap<T extends { errorMsg?: string; successCode?: string }>(payload: unknown, key: string): T {
  const inner = (payload as Record<string, unknown> | undefined)?.[key] as T | undefined;
  if (!inner || typeof inner !== 'object') {
    const msg = (payload as { message?: string } | undefined)?.message;
    throw new SsmApiError(msg ?? `Response has no "${key}" object`);
  }
  return inner;
}

/** SSM nests lists as {xInfos: {xInfos: [...]}} and sometimes sends a single object. */
export function list<T>(container: unknown, key: string): T[] {
  const outer = (container as Record<string, unknown> | undefined)?.[key];
  const inner = (outer as Record<string, unknown> | undefined)?.[key] ?? outer;
  if (Array.isArray(inner)) return inner as T[];
  if (inner && typeof inner === 'object') return [inner as T];
  return [];
}

export function clean(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t ? t : undefined;
}
