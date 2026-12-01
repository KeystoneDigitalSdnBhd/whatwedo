# whatwedo MCP gateway

Serves the [Lazada](../lazada/README.md), [Shopee](../shopee/README.md) and
[SSM register](../ssm/README.md) MCP tools over Streamable HTTP at one URL, for
`https://api.keystonedigital.com.my/mcp`.

The tools reach live seller accounts (orders, payouts, buyer data, and price or stock
writes when enabled), so the gateway **will not start without bearer tokens**.

## What it does

| Path | Method | Auth | Purpose |
|---|---|---|---|
| `/mcp` | POST | `Authorization: Bearer <token>` | MCP Streamable HTTP, stateless, JSON responses |
| `/mcp` | GET, DELETE | | 405: there are no sessions or server-initiated streams |
| `/healthz` | GET | none | `{"status":"ok"}` and nothing else |

- 41 tools: 16 `lazada_*`, 21 `shopee_*`, 3 `ssm_*` (the same as the stdio servers), plus
  `kyb_verify_lazada_seller`, which reads the connected Lazada seller's company name and
  verifies it, with the applicant's registration number and name, against the SSM register.
  It returns VERIFIED, REVIEW or REJECTED; see [the SSM README](../ssm/README.md) for the rules.
- One Lazada client and one Shopee client are built at start-up and shared by all
  requests, so tokens refresh in one place. Use `LAZADA_TOKEN_FILE` and
  `SHOPEE_TOKEN_FILE` on persistent storage. Shopee rotates refresh tokens, so a
  restart without the token file loses access.
- Writes stay off unless `LAZADA_ENABLE_WRITES` or `SHOPEE_ENABLE_WRITES` is `true`.
  Buyer personal data is redacted by default.
- Requests are refused when the `Host` header is not in `MCP_ALLOWED_HOSTS` (DNS
  rebinding), when a browser `Origin` is not in `MCP_ALLOWED_ORIGINS`, or when the
  body is over `MCP_MAX_BODY_BYTES`.
- Logs record method, path, status and duration only. Never headers or bodies.

## Run it

```bash
cd mcp/gateway
cp .env.example .env      # fill in tokens and marketplace credentials; never commit .env
npm ci && npm run build
set -a && . ./.env && set +a
npm start                 # listens on 127.0.0.1:8787
```

Or with Docker, built from the `mcp/` directory:

```bash
cd mcp
docker build -f gateway/Dockerfile -t whatwedo-mcp-gateway .
docker run -d --name whatwedo-mcp --restart unless-stopped \
  --env-file gateway/.env -p 127.0.0.1:8787:8787 \
  -v whatwedo-mcp-data:/data whatwedo-mcp-gateway
```

## Put it at api.keystonedigital.com.my/mcp

The gateway needs a long-running host with a disk for the token files. It is not a fit
for serverless functions such as Vercel.

**Cloudflare Tunnel** (the setup `server.py` describes for this hostname): on the
machine running the gateway, add a path rule for `/mcp` **above** the existing rule
for the hostname in the `cloudflared` config, then restart `cloudflared`:

```yaml
ingress:
  - hostname: api.keystonedigital.com.my
    path: ^/mcp$
    service: http://localhost:8787
  - hostname: api.keystonedigital.com.my
    service: http://localhost:8000      # existing API, unchanged
  - service: http_status:404
```

Then check it from anywhere:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.keystonedigital.com.my/mcp   # 401
```

## Connect a client

Claude Code:

```bash
claude mcp add --transport http keystone-marketplaces https://api.keystonedigital.com.my/mcp \
  --header "Authorization: Bearer <token>"
```

Any client that can send a custom header works the same way. Custom connectors in the
claude.ai apps sign in with OAuth rather than a fixed header, so they cannot use these
tokens. That needs an OAuth layer, for example Cloudflare Access in front of `/mcp`.

## Tokens

Give each person or client its own token in `MCP_GATEWAY_TOKENS`
(`openssl rand -hex 32`), so one can be revoked by removing it and restarting. Tokens
must be at least 32 characters.

## Tests

`npm test` builds, then runs end-to-end checks with a real MCP client: missing and wrong
tokens, Host and Origin checks, body limits, both tool sets listed, a tool call, and
writes refused while disabled. No marketplace calls are made.
