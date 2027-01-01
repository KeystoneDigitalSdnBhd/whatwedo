# Congress.gov MCP server

A read-only [MCP](https://modelcontextprotocol.io) server that gives an AI agent
official US federal legislative data from the
[Congress.gov API](https://github.com/LibraryOfCongress/api.congress.gov) (Library of
Congress): bills, laws, members, CRS bill summaries, and the rest of API v3.

Its main job is the **VERIFIED tier** of the partner verification engine: before an
agent states a fact about a US bill or law, `congress_verify_citation` checks the
citation against the official record and returns the fields verbatim with the source
URL and retrieval time. Anything the agent writes beyond those fields is AI-processed.

- Transport: stdio. Runtime: Node.js 22+.
- Dependencies: `@modelcontextprotocol/sdk` and `zod` only.
- Read-only. No writes exist in the API.
- The key is sent in the `X-Api-Key` header, never in a URL, and is stripped from any
  link the API echoes back.
- Identical requests are cached in memory for 15 minutes to save quota.

## Tools (9)

| Tool | Congress.gov API |
|---|---|
| `congress_verify_citation` | `/bill/{congress}/{type}/{number}` or `/law/{congress}/{type}/{number}`, returns `VERIFIED`, `UNVERIFIED` or `NOT_FOUND` |
| `congress_get_bill` | `/bill/{congress}/{type}/{number}[/actions, amendments, committees, cosponsors, relatedbills, subjects, summaries, text, titles]` |
| `congress_list_bills` | `/bill[/{congress}[/{type}]]` with update-date window |
| `congress_get_law` | `/law/{congress}/{pub or priv}/{number}` |
| `congress_list_laws` | `/law/{congress}[/{pub or priv}]` |
| `congress_get_member` | `/member/{bioguideId}[/sponsored-legislation, cosponsored-legislation]` |
| `congress_list_members` | `/member`, `/member/congress/{congress}`, `/member/{state}[/{district}]` |
| `congress_list_summaries` | `/summaries[/{congress}[/{type}]]` (CRS plain-language summaries) |
| `congress_api_call` | any GET under the 21 published collections (committees, nominations, treaties, hearings, house votes, Congressional Record, CRS reports and more) |

Citations it reads: `H.R. 8552, 119th Congress`, `S. 5 (118th Congress)`,
`H.J.Res. 12` with a `congress` argument, `Public Law 119-149`, `Pub. L. No. 119-149`,
`P.L. 118-5`, `Private Law 117-1`. It never guesses: a bill without a Congress, or text
it cannot read, is an error rather than a best guess.

Example `congress_verify_citation` result (live, 2 December 2026):

```json
{
  "tier": "VERIFIED",
  "citation_input": "Public Law 119-149",
  "resolved_as": "Public Law 119-149",
  "record": { "congress": 119, "type": "HR", "number": "8552", "title": "Veterans’ Compensation Cost-of-Living Adjustment Act of 2026", "...": "..." },
  "congress_gov_url": "https://www.congress.gov/bill/119th-congress/house-bill/8552",
  "source": "Congress.gov API, Library of Congress",
  "api_url": "https://api.congress.gov/v3/law/119/pub/149?format=json",
  "retrieved_at": "2026-12-02T07:58:29.000Z",
  "attribution": "Data retrieved from Congress.gov (https://www.congress.gov/)"
}
```

## Setup

1. Get a free key at <https://api.congress.gov/sign-up/> (issued by api.data.gov, 5,000
   requests per hour). `DEMO_KEY` works for a quick try but allows only a few requests
   per hour and is shared.
2. `npm ci && npm run build`
3. Add it to your MCP client:

```json
{
  "mcpServers": {
    "congress": {
      "command": "node",
      "args": ["/path/to/whatwedo/mcp/congress/dist/index.js"],
      "env": { "CONGRESS_API_KEY": "<your key>" }
    }
  }
}
```

Settings are in [`.env.example`](.env.example).

## Limits worth knowing

- **No keyword search.** The API filters by Congress, type and dates only. Finding "the
  bill about stablecoins" needs a citation first, or an index you build from
  `congress_list_bills` and `congress_list_summaries`.
- **US federal only.** No state law, case law, regulations (that is the Federal Register
  and eCFR), and nothing Malaysian. It is not legal advice.
- **Data lags the chambers.** Congress.gov publishes what the House and Senate deliver;
  see [coverage dates](https://www.congress.gov/help/coverage-dates).
- **Bill text** comes as links to PDF, HTML and XML versions from `congress_get_bill`
  with `part: "text"`; the server does not download the documents.

## Checks

- `npm run typecheck`, `npm test` (unit and MCP protocol tests, no network), `npm run smoke` (built server over stdio).
- `CONGRESS_API_KEY=... npm run live-check`: three read-only requests against the real
  API. In CI it runs only on manual dispatch with `live` ticked, and needs a
  `congress-live` environment holding the `CONGRESS_API_KEY` secret; without it the job
  is skipped with a warning.
