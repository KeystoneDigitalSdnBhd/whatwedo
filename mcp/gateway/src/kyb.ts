import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { ToolDeps as LazadaDeps } from '../../lazada/src/tools.js';
import { describeError as describeLazadaError } from '../../lazada/src/errors.js';
import type { ToolDeps as SsmDeps } from '../../ssm/src/tools.js';
import { describeError as describeSsmError } from '../../ssm/src/errors.js';

/** Fields Lazada uses for the seller's legal or display name, most specific first. */
const SELLER_NAME_FIELDS = ['name_company', 'company_name', 'legal_name', 'name'] as const;

export function registerKybTools(server: McpServer, deps: { lazada: LazadaDeps; ssm: SsmDeps }): void {
  const text = z.string().trim().min(1).max(300);

  server.registerTool(
    'kyb_verify_lazada_seller',
    {
      title: 'Verify the connected Lazada seller against the SSM register',
      description:
        "Onboarding check for the Lazada seller this gateway is authorised for. Reads the seller profile from Lazada (/seller/get) and runs ssm_verify_entity with the applicant's registration number and name, holding Lazada's company name to the same standard. " +
        'Returns VERIFIED, REVIEW or REJECTED with the reasons. Never returns personal identifiers.',
      inputSchema: {
        reg_no: text.describe('SSM registration number the applicant gave'),
        claimed_name: text.describe('Business name the applicant entered'),
        representative_name: text.optional().describe('Full name of the person applying'),
        client_ref_no: z.string().trim().max(64).optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args): Promise<CallToolResult> => {
      if (!deps.ssm.verifier) return failText('SSM_API_KEY and SSM_API_SECRET are not set, so nothing can be verified.');
      if (!deps.lazada.client) return failText('Lazada is not configured (LAZADA_APP_KEY / LAZADA_APP_SECRET).');

      let seller: Record<string, unknown>;
      try {
        const res = await deps.lazada.client.call<Record<string, unknown>>('/seller/get');
        seller = res.data ?? {};
      } catch (err) {
        return failText(`Could not read the Lazada seller profile: ${describeLazadaError(err)}`);
      }
      const field = SELLER_NAME_FIELDS.find((f) => typeof seller[f] === 'string' && (seller[f] as string).trim());
      const sellerName = field ? (seller[field] as string).trim() : undefined;

      try {
        const result = await deps.ssm.verifier.verify({
          regNo: args.reg_no,
          claimedName: args.claimed_name,
          otherNames: sellerName ? [{ source: 'lazada_seller', name: sellerName }] : [],
          representativeName: args.representative_name,
          clientRefNo: args.client_ref_no,
        });
        const lazada = {
          seller_id: seller.seller_id ?? null,
          name_field: field ?? null,
          note: sellerName ? undefined : 'Lazada returned no company name; only the claimed name was checked.',
        };
        // No company name from Lazada means the marketplace side is unchecked: never auto-approve.
        if (!sellerName && result.decision === 'VERIFIED') {
          result.decision = 'REVIEW';
          result.checks.push({ check: 'name:lazada_seller', result: 'review', detail: lazada.note ?? '' });
        }
        return { content: [{ type: 'text', text: JSON.stringify({ ...result, lazada }, null, 2) }] };
      } catch (err) {
        return failText(describeSsmError(err));
      }
    },
  );
}

function failText(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}
