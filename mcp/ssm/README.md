# SSM register MCP server

Verifies Malaysian businesses against the SSM register for seller onboarding, through the
[SSM Search API](https://ssmsearch.com/api). SSM Search is operated by Infomina Berhad and
certified by SSM. It is a licensed reseller, not SSM itself.

## Tools

| Tool | What it does |
|---|---|
| `ssm_verify_entity` | The onboarding check. Returns `VERIFIED`, `REVIEW` or `REJECTED` with the reason for each check. |
| `ssm_search_entity` | Finds entities by name. A search hit is not a verification. |
| `ssm_status` | Shows credentials, environment and thresholds. Makes no API call. |

The gateway also has `kyb_verify_lazada_seller`, which adds the connected Lazada seller's
company name to the same check.

## How a decision is made

Each check passes, goes to review, or fails. One failure rejects; one review means a
person decides. **Only all-pass is VERIFIED.**

| Check | Pass | Review (a person decides) | Fail (reject) |
|---|---|---|---|
| Registration number | Valid new (`202601031998`) or old (`1694093-U`, `PG0591671-U`) format | | Not a possible number (no API call is made) |
| On the register | SSM returns the entity for that number | SSM returns a different number in the same format | Not found |
| Status | In `SSM_ACTIVE_STATUSES` | Missing or unrecognised code | Dissolved, struck off, wound up, terminated |
| Each name (applicant, Lazada) | Equal to the registered name after normalisation | Typo, extra or missing word, the former name | Different business |
| Representative (optional) | A current director/officer, or business owner | Not on the register (ask for a letter of authority) | |

Normalisation treats these as the same: `Sdn. Bhd.` / `Sdn Bhd` / `Sendirian Berhad` / `S/B`,
`&` / `AND`, `Ent.` / `Enterprise(s)`, `(M)` / `Msia` / `Malaysia`, `Intl` / `International`,
`Technologies` / `Technology`, accents, apostrophes and spacing. A different legal form
(`Sdn Bhd` vs `Bhd` vs `Enterprise`) is **not** the same name.

Similarity is only used to tell a near miss (review) from a different business (reject). It
never approves anything.

## Accuracy

`npm test` runs a labelled set of Malaysian name pairs (`test/match.test.ts`):

| | Result |
|---|---|
| True variants of the same name auto-approved | 20 / 20 |
| Typos and near misses sent to review | 5 / 5 |
| Look-alikes and different businesses approved | **0** |

The test fails if a single different business is approved. The set is hand-made. Before
production use, run real onboarding applications through `REVIEW` for a few weeks, check
how often reviewers overturn a decision, and add those cases to the test set.

**Known limits**
- SSM status codes are not documented in the API spec. Only codes listed in
  `SSM_ACTIVE_STATUSES` pass; any other code goes to review. Check the first real
  responses and adjust the list.
- LLPs are found by search but their status is not read yet, so they always go to review.
- A verified company proves the business exists and is active. It does not prove the
  applicant may act for it unless `representative_name` passes.

## Privacy

Company profiles include directors' and shareholders' IC numbers, dates of birth and home
addresses. The tools use officer and owner names only to match the representative, and
never return them or any other personal identifier. Tests check this.

## Cost

`dev` (`https://cidp.ssmsearch.com`) is free and only answers for the masked sample
companies in the API documentation. `production` is billed per call. A check costs one
call for companies and businesses with a recognisable number, and two when the entity type
has to be looked up first. Results are cached per registration number for
`SSM_CACHE_TTL_MS` (default 24 hours) so a re-check is not billed again.

## Setup

```bash
cd mcp/ssm && npm ci && npm run build
claude mcp add ssm -e SSM_API_KEY=... -e SSM_API_SECRET=... -e SSM_ENV=dev -- node /path/to/whatwedo/mcp/ssm/dist/index.js
```

See `.env.example` for every setting. `npm run live-check` calls the sandbox and refuses to
call production unless `SSM_LIVE_ALLOW_BILLED=true`.
