import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadConfig } from '../src/config.js';
import { createServer } from '../src/server.js';

export const NOW_MS = 1_796_198_000_000;
export const KEY = 'test-congress-key';

export interface Recorded {
  url: URL;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
}
export type Reply = { status?: number; body: unknown; headers?: Record<string, string> };
export type Responder = (req: Recorded) => Reply | Promise<Reply>;

export function fakeFetch(responder: Responder | Reply[]) {
  const calls: Recorded[] = [];
  const queue = Array.isArray(responder) ? [...responder] : undefined;
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const rec: Recorded = { url, path: url.pathname, query: url.searchParams, headers: { ...((init?.headers ?? {}) as Record<string, string>) } };
    calls.push(rec);
    const next = queue ? queue.shift() : await (responder as Responder)(rec);
    if (!next) throw new Error(`fakeFetch: no response queued for ${rec.path}`);
    const body = typeof next.body === 'string' ? next.body : JSON.stringify(next.body);
    return new Response(body, { status: next.status ?? 200, headers: { 'content-type': 'application/json', ...next.headers } });
  }) as typeof fetch;
  return { fetch: impl, calls };
}

export const noSleep = async () => {};

export async function connect(env: Record<string, string>, fetchImpl: typeof fetch, now = () => NOW_MS) {
  const config = loadConfig({ CONGRESS_API_KEY: KEY, ...env });
  const server = createServer(config, { fetch: fetchImpl, now, sleep: noSleep });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, server, config };
}

export function text(result: unknown): string {
  const r = result as { content: Array<{ type: string; text?: string }> };
  return r.content.map((c) => c.text ?? '').join('');
}

/** Shape of a real /bill/{congress}/{type}/{number} response (trimmed). */
export const BILL_8552 = {
  bill: {
    congress: 119,
    type: 'HR',
    number: '8552',
    title: 'Veterans’ Compensation Cost-of-Living Adjustment Act of 2026',
    introducedDate: '2026-04-01',
    originChamber: 'House',
    latestAction: { actionDate: '2026-11-23', text: 'Became Public Law No: 119-149.' },
    laws: [{ number: '119-149', type: 'Public Law' }],
    updateDate: '2026-11-25',
    actions: { count: 20, url: 'https://api.congress.gov/v3/bill/119/hr/8552/actions?format=json' },
  },
  request: { congress: '119', billType: 'hr', billNumber: '8552', format: 'json' },
};
