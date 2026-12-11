# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub's
[private vulnerability reporting](https://github.com/savethepolarbears/cj-affiliate-mcp/security/advisories/new).
Do not open a public issue for a suspected vulnerability.

Include the affected version or commit, steps to reproduce, and the impact you observed.
Never include a real CJ personal access token, CID or PID in a report; use placeholders.

## Supported versions

Only the latest commit on `main` receives security fixes.

## Scope

This project is a read-only client for CJ Affiliate APIs by default. The only write operations are
the CJ Promotional Property GraphQL mutations (`createPromotionalProperty` /
`updatePromotionalProperty` on `accounts.api.cj.com`), which require explicit local opt-in via
`CJ_ENABLE_WRITES=true` in the server process environment or `--enable-writes` on the CLI
(`--dry-run` previews never write). It reads `CJ_PERSONAL_ACCESS_TOKEN` from the local environment
and sends it only to CJ API hosts. Issues in CJ's own APIs should be reported to CJ.
