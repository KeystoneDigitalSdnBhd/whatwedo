# whatwedo

This repository contains Keystone Digital's MCP integrations and CI, an Apple
Foundation Models client, and supporting configuration.

## MCP servers

- [`mcp/lazada`](mcp/lazada/README.md): Lazada Open Platform (orders, products, finance, logistics) for AI agents.
- [`mcp/shopee`](mcp/shopee/README.md): Shopee Open Platform v2 (orders, products, payments, logistics, returns) for AI agents.

CI for both: `.github/workflows/mcp-servers.yml`.

### Marketplace write controls

Marketplace write operations are disabled by default. Lazada writes require
`LAZADA_ENABLE_WRITES=true`; Shopee writes require `SHOPEE_ENABLE_WRITES=true`.
The `lazada_api_call` and `shopee_api_call` tools are privileged escape hatches:
only enable writes with an operator's approval and isolate credentials by seller or shop.

Never commit API keys, app secrets, OAuth tokens, or `*.tokens.json` files. Keep
credentials in environment variables or protected GitHub Actions environments.
The MCP servers persist token files with owner-only permissions where supported.

## Change and approval rule

- Create a new branch for every change.
- Do not push or merge work directly to `main`.
- Owen Lim is the approver for changes before they are merged into `main`.
- Contributors must use two-factor authentication (2FA) for the `main` branch and
  approved merge workflow.
- `main` deployments and protected operations remain blocked until approval is recorded.

## Apple Foundation Models

The Sovereign Agent can run one-shot text prompts through Apple Foundation Models
on macOS 27 or later. Select Xcode 27 or later for the Swift toolchain and SDK.

```sh
printf '%s\n' 'Summarize the requirements for an export-readiness checklist.' |
  npm run --silent agent:apple -- on-device
```

On-device mode requires Apple Intelligence to be enabled. Hosted mode sends the
prompt to the configured Chat Completions provider through Apple's
`FoundationModelsUtilities` package.

```sh
export KEYSTONE_APPLE_BASE_URL='https://ark.ap-southeast.bytepluses.com/api/v3'
export KEYSTONE_APPLE_MODEL='<your ModelArk endpoint or model ID>'
# Supply KEYSTONE_APPLE_API_KEY through the environment if the provider requires it.
npm run --silent agent:apple -- hosted < prompt.txt
```

Use a provider base URL such as `/v1` or `/api/v3`. The client appends the
chat-completions path. For a local compatible server, use a loopback HTTP URL.

## Security

Do not use the repository's placeholder or mock server configuration as a substitute
for a production authentication or authorization boundary. The API endpoints in
`server.py` are simulated application routes unless an explicit integration is wired
and reviewed.

The GitHub Pages workflow currently publishes repository contents. Do not place
credentials, private configuration, or operator-only documentation in tracked files;
GitHub Actions secrets are not published as repository content.

Report security issues privately according to [`SECURITY.md`](SECURITY.md).
