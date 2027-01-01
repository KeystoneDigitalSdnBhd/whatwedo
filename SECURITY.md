# Security Policy

This repository-specific policy supplements the
[Keystone Digital organization security policy](https://github.com/KeystoneDigitalSdnBhd/.github/blob/main/SECURITY.md).

## Reporting a vulnerability

Please report suspected vulnerabilities privately through GitHub Security Advisories:

1. Open the repository's **Security** tab.
2. Select **Report a vulnerability**.
3. Provide affected files or components, reproduction steps, impact, and any suggested
   remediation.

Do not disclose security vulnerabilities in public issues or pull requests.

We will acknowledge a report when possible and coordinate a fix and disclosure before
publishing details.

## Authorized testing

The presence of an MCP integration does not authorize testing against live marketplace,
cloud, financial, or other third-party systems. Obtain explicit authorization before
testing beyond ordinary permitted access. Use mocks or isolated test accounts, and stop
if testing reveals data or access that was not intended for you.

## Supported code

Security fixes apply to the latest code on the repository's default branch. Release
snapshots and third-party integrations are not covered unless they are maintained in
this repository.

## Secret handling

- Never commit API keys, app secrets, OAuth access or refresh tokens, or
  `*.tokens.json` files.
- Use environment variables or protected CI environments for credentials.
- Lazada and Shopee credentials must be isolated by seller or shop.
- Use one token file per marketplace account and keep token files owner-readable only.
- If a credential is committed or exposed, revoke and rotate it immediately, even if
  it appears in a non-production or mock configuration.

## Marketplace write safety

Lazada and Shopee write operations are disabled by default:

- `LAZADA_ENABLE_WRITES=true` enables Lazada write operations and writes through
  `lazada_api_call`.
- `SHOPEE_ENABLE_WRITES=true` enables Shopee stock and price operations and writes
  through `shopee_api_call`.

Keep these variables unset or `false` for read-only use. Enable them only for an
approved operator session, and review the exact shop, account, endpoint, and payload
before execution.

## Published artifacts

The GitHub Pages deployment uploads repository contents. Tracked files that are
published through Pages must not contain secrets or private operator data. Add a
secret or generated credential file to `.gitignore` and verify a build artifact before
publication.

## Dependency and CI security

- Run `npm ci`, typechecks, tests, and builds for the MCP servers before deployment.
- Review Dependabot updates for npm and GitHub Actions dependencies.
- The manual marketplace live-check workflow must not run on pull requests and must
  read credentials only from protected environments.
- Public pull requests must not receive write credentials or live refresh tokens.

## Branch and approval policy

- Every change must be developed on a new branch.
- Direct changes to `main` are prohibited.
- Owen Lim must approve the branch or pull request before it is merged into `main`.
- 2FA is required for access to and approval of `main`.
- Protected workflows and deployments to `main` must remain disabled or blocked until
  the required approval is present.
