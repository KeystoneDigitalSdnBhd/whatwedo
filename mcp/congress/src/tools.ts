import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  BILL_TYPES,
  CITATION_EXAMPLES,
  LAW_TYPES,
  apiPath,
  billWebUrl,
  formatCitation,
  isBillType,
  parseCitation,
  type Citation,
} from './citation.js';
import type { CongressClient, Fetched, QueryInput } from './client.js';
import { PATH_RE } from './client.js';
import type { Config } from './config.js';
import { CongressConfigError, CongressHttpError, describeError } from './errors.js';

export interface ToolDeps {
  config: Config;
  client?: CongressClient;
}

export const TOOL_NAMES = [
  'congress_verify_citation',
  'congress_get_bill',
  'congress_list_bills',
  'congress_get_law',
  'congress_list_laws',
  'congress_get_member',
  'congress_list_members',
  'congress_list_summaries',
  'congress_api_call',
] as const;

export const SOURCE = 'Congress.gov API, Library of Congress';
export const ATTRIBUTION = 'Data retrieved from Congress.gov (https://www.congress.gov/)';

/** Top-level collections the generic call may reach (from the published OpenAPI spec). */
export const API_ROOTS = [
  'amendment',
  'bill',
  'bound-congressional-record',
  'committee',
  'committee-meeting',
  'committee-print',
  'committee-report',
  'congress',
  'congressional-record',
  'crsreport',
  'daily-congressional-record',
  'hearing',
  'house-communication',
  'house-requirement',
  'house-vote',
  'law',
  'member',
  'nomination',
  'senate-communication',
  'summaries',
  'treaty',
] as const;

const BILL_PARTS = ['actions', 'amendments', 'committees', 'cosponsors', 'relatedbills', 'subjects', 'summaries', 'text', 'titles'] as const;
const MEMBER_PARTS = ['sponsored-legislation', 'cosponsored-legislation'] as const;

/** Fields copied verbatim into a VERIFIED record when Congress.gov returns them. */
const VERIFIED_FIELDS = [
  'congress',
  'type',
  'number',
  'title',
  'introducedDate',
  'originChamber',
  'policyArea',
  'sponsors',
  'latestAction',
  'laws',
  'updateDate',
] as const;

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

const congress = z.number().int().min(1).max(200).describe('Congress number, e.g. 119 for 2025-2026');
const billType = z.enum(BILL_TYPES).describe('hr, s, hjres, sjres, hconres, sconres, hres or sres');
const billNumber = z.number().int().min(1).max(99_999);
const lawType = z.enum(LAW_TYPES).describe('pub (public law) or priv (private law)');
const limit = z.number().int().min(1).max(250).default(20).describe('Results per page, max 250');
const offset = z.number().int().min(0).max(1_000_000).default(0);
const dateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'must be UTC like 2026-11-01T00:00:00Z')
  .describe('Filter on update date, UTC, e.g. 2026-11-01T00:00:00Z');
const bioguideId = z.string().regex(/^[A-Z]\d{6}$/, 'must be a Bioguide ID such as P000197');
const stateCode = z.string().regex(/^[A-Z]{2}$/, 'two-letter state code, e.g. CA');

function pick(obj: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
}

/** Envelope that says where a record came from and when, for audit and citation. */
function provenance(f: Fetched): Record<string, unknown> {
  return { source: SOURCE, api_url: f.apiUrl, retrieved_at: f.retrievedAt, cached: f.cached, attribution: ATTRIBUTION };
}

export function registerTools(server: McpServer, deps: ToolDeps): void {
  const { config } = deps;

  const ok = (data: unknown): CallToolResult => {
    let text = JSON.stringify(data, null, 2) ?? 'null';
    if (text.length > config.maxResultChars) {
      text =
        text.slice(0, config.maxResultChars) +
        `\n... [truncated: ${text.length} chars total; narrow the query with a smaller limit]`;
    }
    return { content: [{ type: 'text', text }] };
  };
  const fail = (err: unknown): CallToolResult => ({ isError: true, content: [{ type: 'text', text: describeError(err) }] });
  const run =
    <A>(fn: (args: A) => Promise<unknown>) =>
    async (args: A): Promise<CallToolResult> => {
      try {
        return ok(await fn(args));
      } catch (err) {
        return fail(err);
      }
    };

  const client = (): CongressClient => {
    if (!deps.client) {
      throw new CongressConfigError('CONGRESS_API_KEY is not set. Get a free key at https://api.congress.gov/sign-up/.');
    }
    return deps.client;
  };
  const get = async (path: string, query: QueryInput = {}) => {
    const f = await client().get(path, query);
    return { ...f.data, _provenance: provenance(f) };
  };

  server.registerTool(
    'congress_verify_citation',
    {
      title: 'Verify a US bill or law citation',
      description:
        'Checks a US federal bill or law citation against the official Congress.gov record and returns a VERIFIED record ' +
        '(fields copied verbatim, with source URL and retrieval time) or NOT_FOUND. Use this before stating any fact about ' +
        `a US bill or law. Examples: ${CITATION_EXAMPLES.join('; ')}.`,
      inputSchema: {
        citation: z.string().min(1).max(120).describe('e.g. "H.R. 8552, 119th Congress" or "Public Law 119-149"'),
        congress: congress.optional().describe('Congress to use when the citation names a bill without one'),
      },
      annotations: READ,
    },
    run(async ({ citation, congress: dflt }: { citation: string; congress?: number }) => {
      const parsed = parseCitation(citation, dflt);
      const base = { citation_input: citation, resolved_as: formatCitation(parsed) };
      let f: Fetched;
      try {
        f = await client().get(apiPath(parsed));
      } catch (err) {
        if (err instanceof CongressHttpError && err.status === 404) {
          return {
            tier: 'NOT_FOUND',
            ...base,
            note: 'Congress.gov has no record at this citation. Treat any claim relying on it as unverified.',
            source: SOURCE,
            checked_at: new Date().toISOString(),
          };
        }
        throw err;
      }
      return verifiedRecord(parsed, f, base);
    }),
  );

  server.registerTool(
    'congress_get_bill',
    {
      title: 'Get a bill',
      description:
        'One bill from Congress.gov: the bill record, or one part of it (actions, amendments, committees, cosponsors, ' +
        'relatedbills, subjects, summaries, text, titles). The text part lists official text versions with links (PDF, HTML, XML).',
      inputSchema: {
        congress,
        bill_type: billType,
        number: billNumber,
        part: z.enum(BILL_PARTS).optional(),
        limit: limit.optional(),
        offset: offset.optional(),
      },
      annotations: READ,
    },
    run(async (a: { congress: number; bill_type: string; number: number; part?: string; limit?: number; offset?: number }) => {
      const path = `/bill/${a.congress}/${a.bill_type}/${a.number}${a.part ? `/${a.part}` : ''}`;
      const res = await get(path, a.part ? { limit: a.limit, offset: a.offset } : {});
      return isBillType(a.bill_type) ? { congress_gov_url: billWebUrl(a.congress, a.bill_type, a.number), ...res } : res;
    }),
  );

  server.registerTool(
    'congress_list_bills',
    {
      title: 'List bills',
      description:
        'Bills, optionally for one Congress and bill type and an update-date window. ' +
        'The API has no keyword search: narrow by Congress, type and dates, or use congress_list_summaries.',
      inputSchema: {
        congress: congress.optional(),
        bill_type: billType.optional(),
        from_date_time: dateTime.optional(),
        to_date_time: dateTime.optional(),
        limit,
        offset,
      },
      annotations: READ,
    },
    run(async (a: { congress?: number; bill_type?: string; from_date_time?: string; to_date_time?: string; limit: number; offset: number }) => {
      if (a.bill_type && a.congress === undefined) throw new Error('bill_type needs congress');
      const path = ['/bill', a.congress, a.bill_type].filter((x) => x !== undefined).join('/');
      return get(path, { fromDateTime: a.from_date_time, toDateTime: a.to_date_time, limit: a.limit, offset: a.offset });
    }),
  );

  server.registerTool(
    'congress_get_law',
    {
      title: 'Get a law',
      description: 'A public or private law by Congress and law number, e.g. Public Law 119-149 is congress 119, law_type pub, number 149.',
      inputSchema: { congress, law_type: lawType, number: z.number().int().min(1).max(9_999) },
      annotations: READ,
    },
    run(async (a: { congress: number; law_type: string; number: number }) => get(`/law/${a.congress}/${a.law_type}/${a.number}`)),
  );

  server.registerTool(
    'congress_list_laws',
    {
      title: 'List laws',
      description: 'Laws enacted in one Congress, optionally only public or private laws.',
      inputSchema: { congress, law_type: lawType.optional(), limit, offset },
      annotations: READ,
    },
    run(async (a: { congress: number; law_type?: string; limit: number; offset: number }) =>
      get(`/law/${a.congress}${a.law_type ? `/${a.law_type}` : ''}`, { limit: a.limit, offset: a.offset }),
    ),
  );

  server.registerTool(
    'congress_get_member',
    {
      title: 'Get a member of Congress',
      description: 'A member by Bioguide ID, or their sponsored or cosponsored legislation.',
      inputSchema: { bioguide_id: bioguideId, part: z.enum(MEMBER_PARTS).optional(), limit: limit.optional(), offset: offset.optional() },
      annotations: READ,
    },
    run(async (a: { bioguide_id: string; part?: string; limit?: number; offset?: number }) =>
      get(`/member/${a.bioguide_id}${a.part ? `/${a.part}` : ''}`, a.part ? { limit: a.limit, offset: a.offset } : {}),
    ),
  );

  server.registerTool(
    'congress_list_members',
    {
      title: 'List members of Congress',
      description:
        'Members, optionally for one Congress, or one state (and House district). current_member=true keeps only sitting members.',
      inputSchema: {
        congress: congress.optional(),
        state_code: stateCode.optional(),
        district: z.number().int().min(0).max(99).optional().describe('House district; needs state_code'),
        current_member: z.boolean().optional(),
        limit,
        offset,
      },
      annotations: READ,
    },
    run(async (a: { congress?: number; state_code?: string; district?: number; current_member?: boolean; limit: number; offset: number }) => {
      if (a.district !== undefined && !a.state_code) throw new Error('district needs state_code');
      let path = '/member';
      if (a.congress !== undefined && a.state_code && a.district !== undefined) {
        path = `/member/congress/${a.congress}/${a.state_code}/${a.district}`;
      } else if (a.congress !== undefined && !a.state_code) {
        path = `/member/congress/${a.congress}`;
      } else if (a.state_code) {
        if (a.congress !== undefined) throw new Error('With state_code, congress also needs district (the API has no congress+state list).');
        path = `/member/${a.state_code}${a.district !== undefined ? `/${a.district}` : ''}`;
      }
      return get(path, { currentMember: a.current_member, limit: a.limit, offset: a.offset });
    }),
  );

  server.registerTool(
    'congress_list_summaries',
    {
      title: 'List bill summaries',
      description:
        'Plain-language bill summaries written by the Congressional Research Service, optionally by Congress, bill type and update window.',
      inputSchema: {
        congress: congress.optional(),
        bill_type: billType.optional(),
        from_date_time: dateTime.optional(),
        to_date_time: dateTime.optional(),
        limit,
        offset,
      },
      annotations: READ,
    },
    run(async (a: { congress?: number; bill_type?: string; from_date_time?: string; to_date_time?: string; limit: number; offset: number }) => {
      if (a.bill_type && a.congress === undefined) throw new Error('bill_type needs congress');
      const path = ['/summaries', a.congress, a.bill_type].filter((x) => x !== undefined).join('/');
      return get(path, { fromDateTime: a.from_date_time, toDateTime: a.to_date_time, limit: a.limit, offset: a.offset });
    }),
  );

  server.registerTool(
    'congress_api_call',
    {
      title: 'Call any Congress.gov API endpoint (read-only)',
      description:
        `GET any Congress.gov API v3 path under ${API_ROOTS.join(', ')}. For endpoints without a dedicated tool, ` +
        'such as committees, nominations, treaties, hearings, house votes and the Congressional Record.',
      inputSchema: {
        path: z.string().max(200).describe('e.g. /committee/119/house or /nomination/119'),
        query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      },
      annotations: READ,
    },
    run(async (a: { path: string; query?: Record<string, string | number | boolean> }) => {
      const path = a.path.replace(/^\/?v3(?=\/)/, '').replace(/\/+$/, '');
      if (!PATH_RE.test(path)) throw new Error(`Invalid path "${a.path}" (expected e.g. /committee/119/house)`);
      const root = path.split('/')[1] ?? '';
      if (!(API_ROOTS as readonly string[]).includes(root)) throw new Error(`Unknown collection "${root}". Allowed: ${API_ROOTS.join(', ')}`);
      return get(path, a.query ?? {});
    }),
  );
}

export function verifiedRecord(parsed: Citation, f: Fetched, base: Record<string, unknown>): Record<string, unknown> {
  const data = f.data as Record<string, unknown>;
  const rec = (data.bill ?? data.law ?? {}) as Record<string, unknown>;
  const record = pick(rec, VERIFIED_FIELDS);

  const type = typeof rec.type === 'string' ? rec.type.toLowerCase() : undefined;
  const num = Number(rec.number);
  const cong = Number(rec.congress);
  const webUrl = type && isBillType(type) && Number.isInteger(num) && Number.isInteger(cong) ? billWebUrl(cong, type, num) : undefined;

  const checks: string[] = [];
  if (parsed.kind === 'law') {
    const want = `${parsed.congress}-${parsed.number}`;
    const laws = Array.isArray(rec.laws) ? (rec.laws as Array<{ number?: string; type?: string }>) : [];
    if (!laws.some((l) => l.number === want)) checks.push(`Returned record does not list law ${want}; treat as unverified.`);
  } else {
    if (cong !== parsed.congress || type !== parsed.billType || num !== parsed.number) {
      checks.push('Returned record does not match the requested bill; treat as unverified.');
    }
  }
  const tier = checks.length === 0 && Object.keys(record).length > 0 ? 'VERIFIED' : 'UNVERIFIED';

  return {
    tier,
    ...base,
    record,
    congress_gov_url: webUrl,
    ...provenance(f),
    checks: checks.length ? checks : undefined,
    note:
      'Fields in record are copied verbatim from the official Congress.gov record. Any summary or interpretation an AI ' +
      'adds is AI-processed, not VERIFIED, and is not legal advice.',
  };
}
