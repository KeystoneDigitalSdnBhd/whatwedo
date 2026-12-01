import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Config } from './config.js';
import { SsmConfigError, describeError } from './errors.js';
import type { Verifier } from './verify.js';

export interface ToolDeps {
  config: Config;
  verifier?: Verifier;
}

export const TOOL_NAMES = ['ssm_verify_entity', 'ssm_search_entity', 'ssm_status'] as const;

const text = z.string().trim().min(1).max(300);

export function registerTools(server: McpServer, deps: ToolDeps): void {
  const ok = (data: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
  const fail = (err: unknown): CallToolResult => ({ isError: true, content: [{ type: 'text', text: describeError(err) }] });
  const verifier = (): Verifier => {
    if (!deps.verifier) throw new SsmConfigError('SSM_API_KEY and SSM_API_SECRET are not set for this server.');
    return deps.verifier;
  };
  const billed = deps.config.env === 'production' ? ' In production every call is billed to the SSM Search account; results are cached per registration number.' : '';

  server.registerTool(
    'ssm_verify_entity',
    {
      title: 'Verify a business against the SSM register (KYB)',
      description:
        'Onboarding check. Confirms the registration number exists, the entity is active, the claimed name matches the registered name after normalisation (Sdn. Bhd. = Sendirian Berhad, & = AND), and optionally that the representative is a current officer or owner. ' +
        'Returns VERIFIED only when every check passes exactly; near matches, former names, unknown statuses and unlisted representatives return REVIEW for a human; wrong numbers, inactive entities and different names return REJECTED. ' +
        'Never returns IC numbers, dates of birth or home addresses.' +
        billed,
      inputSchema: {
        reg_no: text.describe('SSM registration number, new (202601031998) or old (1694093-U, PG0591671-U) format'),
        claimed_name: text.describe('Business name exactly as the applicant entered it'),
        other_names: z
          .array(z.object({ source: z.string().trim().min(1).max(40), name: text }))
          .max(5)
          .optional()
          .describe('Other names that must also match, e.g. [{source:"lazada_seller", name:"..."}]'),
        representative_name: text.optional().describe('Full name of the person applying; checked against current directors/owners'),
        client_ref_no: z.string().trim().max(64).optional().describe('Your reference, passed to SSM Search as x-Client-Ref-No'),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        return ok(
          await verifier().verify({
            regNo: args.reg_no,
            claimedName: args.claimed_name,
            otherNames: args.other_names,
            representativeName: args.representative_name,
            clientRefNo: args.client_ref_no,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'ssm_search_entity',
    {
      title: 'Search the SSM register by name',
      description: 'Finds entities by name (name, registration numbers, entity type). Use it to find the right number before ssm_verify_entity; a search hit is not a verification.' + billed,
      inputSchema: {
        name: text,
        page: z.number().int().min(1).max(100).optional(),
        client_ref_no: z.string().trim().max(64).optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        return ok(await verifier().searchByName(args.name, args.page ?? 1, args.client_ref_no));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'ssm_status',
    {
      title: 'SSM connection settings',
      description: 'Shows whether SSM Search credentials are set, which environment is used (dev sandbox or billed production) and the matching thresholds. Makes no API call.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () =>
      ok({
        configured: Boolean(deps.verifier),
        env: deps.config.env,
        billed: deps.config.env === 'production',
        active_statuses: deps.config.activeStatuses,
        name_review_threshold: deps.config.nameReviewThreshold,
        cache_ttl_ms: deps.config.cacheTtlMs,
      }),
  );
}
