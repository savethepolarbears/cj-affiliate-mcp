---
name: cj-cli-pipelines
description: Use when diagnosing CJ CLI access or exporting paged JSON for batch analysis.
---

# Diagnose and export with CJ

Run `cj doctor --offline --pretty` first (or `node dist/cli.js doctor --offline` from the package). Check configuration presence and file permissions without printing credentials. Relative `CJ_ENV_FILE` paths follow the caller. Omitting `--offline` probes live properties.

CLI output normally includes the entire fetched page. For a small preview use `--max-bytes 7500`. For exports, filter full pages locally, for example `cj properties --status ACTIVE | jq '.properties[] | {id, name, isPrimary}'`. Check both process exits and pagination. A preview or single page cannot establish account totals.

Exit 0 means the command succeeded. For exit 2 correct arguments. For 3 check authorization or a write gate without enabling it. For 11 respect Retry-After and stop automated retries. For 1 inspect the sanitized diagnostic. Keep raw exports private.
