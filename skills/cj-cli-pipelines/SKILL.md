---
name: cj-cli-pipelines
description: Execute local CJ Affiliate CLI workflows for environment diagnostics (cj doctor), untruncated-by-default JSON batch exports, and shell/jq transformations without filling the model context window. Use when exporting large link, product, property, or commission datasets to disk or diagnosing CJ authentication and rate-limit issues.
license: MIT
compatibility: Requires Node.js >=26, a built dist/ directory (npm run build), and jq for shell filtering.
allowed-tools: Bash(node dist/cli.js:*) Bash(cj:*) Bash(jq:*)
metadata:
  domain: cli-automation
  read-only: "true"
---

# CJ CLI Batch Pipelines & Diagnostics

Prefer the local CLI (`node dist/cli.js` or linked `cj`) over MCP tool calls whenever downstream scripts need full JSON payloads exceeding the 7,500-byte MCP preview budget or when troubleshooting local credentials.

## 1. Environment & Auth Smoke Check

Run the zero-secret diagnostic command first when onboarding or debugging failures:

```sh
node dist/cli.js doctor --offline --pretty
```

`doctor` verifies `.env` resolution (`CJ_ENV_FILE` relative paths resolve against the caller's working directory; the default `.env` stays anchored to the project checkout) and POSIX file-mode hygiene without printing secret values, reports whether `CJ_PERSONAL_ACCESS_TOKEN`, `CJ_PUBLISHER_CID`, and `CJ_WEBSITE_PID` are configured, and — unless `--offline` is passed — probes CJ's Promotional Properties GraphQL surface for the active property count. A failed live probe still prints the JSON report but exits `1`.

## 2. Full-Payload Exports

- The CLI is **unlimited by default**: it emits every row in the fetched CJ page (up to 100 links/advertisers, 500 products, or 10,000 commissions) in a single call, ready for `jq`.
- Re-apply the 7,500-byte preview cap only when output must fit a chat context window, with `--max-bytes <n>`:

```sh
node dist/cli.js properties --status ACTIVE | jq '.properties[] | {id, name, isPrimary}'
node dist/cli.js commissions --record-limit 50 | jq '{totals: .batchTotalsUsd, count, payloadComplete}'
node dist/cli.js products --keywords backpack --max-bytes 7500
```

## 3. Respect Local Rate Budgets & Exit Codes

- Exit code `0`: Success (valid JSON on `stdout`).
- Exit code `2`: CLI flag or schema validation error (`stderr` names the offending `--flag`, including Node's exact unknown-option message; fix arguments before retrying).
- Exit code `1`: Missing credentials, upstream CJ error, or exhausted local rate-limit budget (25 req/min on `links` and `advertisers`; 30 req/min on program `terms`; 120 req/min on `properties`; 200 req/5m on `commissions`; 500 req/5m on `products`). Back off when HTTP 429 (`Retry-After` is surfaced) or local budget exhaustion is reported.
