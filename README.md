# whatwedo
whatwedo

## MCP servers

- [`mcp/lazada`](mcp/lazada/README.md): Lazada Open Platform (orders, products, finance, logistics) for AI agents.
- [`mcp/shopee`](mcp/shopee/README.md): Shopee Open Platform v2 (orders, products, payments, logistics, returns) for AI agents.

- [`mcp/ssm`](mcp/ssm/README.md): verifies businesses against the SSM register (via SSM Search) for seller onboarding: VERIFIED, REVIEW or REJECTED, with no personal identifiers in the output.
- [`mcp/gateway`](mcp/gateway/README.md): serves all three, plus a combined Lazada seller check, over Streamable HTTP at `https://api.keystonedigital.com.my/mcp`, behind bearer-token authentication.

CI for all four: `.github/workflows/mcp-servers.yml`.
