# CJ Affiliate CLI and MCP server

[![CI](https://github.com/savethepolarbears/cj-affiliate-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/savethepolarbears/cj-affiliate-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/cj-affiliate-mcp?label=npm)](https://www.npmjs.com/package/cj-affiliate-mcp)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%7C%202026--07--28-blue)](https://modelcontextprotocol.io/)
[![Node.js >=26](https://img.shields.io/badge/node-%3E%3D26-brightgreen)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-savethepolarbears-cj-affiliate-mcp-60f1eb27/badge.svg)](https://www.tensorblock.co/mcp/servers/github-savethepolarbears-cj-affiliate-mcp-60f1eb27)

<a href="https://glama.ai/mcp/servers/savethepolarbears/cj-affiliate-mcp">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/savethepolarbears/cj-affiliate-mcp/badge" alt="CJ Affiliate MCP server on Glama" />
</a>

Browse the server's tools and quality score on the [Glama MCP server listing](https://glama.ai/mcp/servers/savethepolarbears/cj-affiliate-mcp), or inspect it online with [MCP Inspector](https://glama.ai/mcp/inspector).

TypeScript CLI, local stdio MCP server (`io.github.savethepolarbears/cj-affiliate-mcp`), and multi-client agent skills for **CJ Affiliate (Commission Junction)** publisher APIs. Works with **Claude Code**, **Claude Desktop**, **OpenAI Codex**, **Antigravity**, **Cursor**, and **OpenCode** to search product feeds, find tracking links and coupons, build domain-verified deep links, compare advertiser commission terms, analyze publisher earnings across up to 366 days, and manage promotional properties. Ten read operations are always available; the two promotional-property write mutations are hidden and disabled unless you explicitly opt in with `CJ_ENABLE_WRITES=true` (or CLI `--enable-writes`).

[Quick start](#quick-start) · [API coverage](#cj-affiliate-api-coverage) · [Publisher workflows](#publisher-workflows) · [MCP setup and tools](#connect-an-mcp-client) · [Agent plugins and skills](#agent-plugins-and-skills) · [FAQ](#faq) · [Troubleshooting](#output-and-troubleshooting)

## Quick start

Use Node.js 26 or later, npm, and a CJ publisher account. Create a personal access token in the CJ Developer Portal. [CJ authentication](https://developers.cj.com/authentication/overview)

Install globally from npm (once published) or run the MCP server directly with `npx`:

```sh
npm install -g cj-affiliate-mcp
cj --help
```

Or from a local repository checkout:

```sh
npm ci
test -e .env || install -m 600 .env.example .env
npm run build
npm run --silent cli -- --help
```

Set `CJ_PERSONAL_ACCESS_TOKEN` and `CJ_PUBLISHER_CID` in your local `.env` or process environment. `CJ_PUBLISHER_CID` is the company ID. Set `CJ_WEBSITE_PID` if you want one default promotional property for attributed links. Find PIDs with `properties`, then pass them explicitly when working across properties.

```sh
npm run --silent cli -- properties --limit 5
npm run --silent cli -- advertisers --advertiser-ids joined --records-per-page 5
npm run --silent cli -- terms --advertiser-id 345678 --limit 2
```

The CLI and MCP server load `.env` relative to the project directory. `CJ_ENV_FILE` can point to a different file; a relative path resolves against your current working directory, not the project directory. Process environment values take precedence. Keep your token in that private file or environment. Use `npm link` from the checkout if you want the shorter `cj` command.

## CJ Affiliate API coverage

| CJ Publisher API | Protocol | CLI command(s) | MCP tool(s) | Key capabilities |
| --- | --- | --- | --- | --- |
| Promotional Properties API | GraphQL | `properties`, `create-property`\*, `update-property`\* | `cj_list_promotional_properties`, `cj_create_promotional_property`\*, `cj_update_promotional_property`\* | List active/archived/terminated PIDs, match domains/tags, dry-run & opt-in writes |
| Link Search API | REST / XML | `links`, `deeplink` | `cj_search_links`, `cj_build_deep_link` | Search offers/coupons across up to 5 PIDs, append Sub-ID (`sid`), domain-verified deep links |
| Product Feed Search API | GraphQL | `products`, `feeds` | `cj_search_products`, `cj_list_product_feeds` | Shopping, Travel, and Finance verticals; offset & cursor pagination; server-side `shopperId` |
| Advertiser Lookup API | REST / XML | `advertisers` | `cj_lookup_advertisers` | Filter joined/prospective programs, inspect 7-day & 3-month EPC |
| Program Terms API | GraphQL | `terms` | `cj_get_program_terms` | Commission rates, performance incentives, item-list conditions, optional `specialTerms` |
| Item List API | GraphQL | `item-list` | `cj_get_item_list` | Resolve advertiser SKU lists referenced by Program Terms |
| Commission Detail API | GraphQL | `commissions`, `report` | `cj_get_commissions`, `cj_analyze_earnings` | Exact micro-dollar USD & publisher-currency totals, reversals, payout pipeline, 366-day rollups by URL/Sub-ID/advertiser/month |

## Publisher workflows

### Get links for more than one promotional property

```sh
cj properties --publisher-id 123456 --all
cj links --website-ids 101001 --website-ids 101002 --promotion-type coupon --targeted-country NL
cj products --website-ids 101001 --website-ids 101002 --keywords backpack --limit 5
```

Replace the example IDs with yours. Use `cj properties --all` or MCP `cj_list_promotional_properties` with `{"all":true}` for a complete ID inventory across all CJ property statuses for the selected publisher. Add `--status ACTIVE` to export only active PIDs. This mode queries each status separately and returns `propertyIds` without names, within the 7,500-byte preview budget. Follow `nextRowOffset` with `--record-offset` (MCP `recordOffset`) for the rest of the IDs. Each call refetches the inventory. For a paged list with names, use `cj properties --status ACTIVE` (or `ARCHIVED`, `TERMINATED`) and follow `nextRowOffset` and `nextOffset`. `--status ALL` on a single page omits CJ's status filter, and CJ does not document what that returns. In MCP, pass an array such as `{"websiteIds":["101001","101002"]}`. For link and Shopping searches, `websiteIds` accepts up to five PIDs and runs one CJ request per distinct PID. Results have an `attributedWebsitePid` on each row and separate counters in `propertyPages`. Use `nextRowOffset` to finish the current preview. To continue one property independently, call again with that PID in `websiteId` and its next provider page. Any upstream property failure fails the combined call.

Use a single `websiteId` or the configured PID for one property. When selecting a different product `companyId`, supply the PID for that company to request link code. Check the returned `clickUrl` or `linkCode.clickUrl` before using a result. For Link Search results, `--sid <value>` (MCP `sid`, 1–64 URL-safe characters, never `0`) appends a Sub-ID to each returned `clickUrl`; product searches use `--shopper-id` instead, which CJ applies server-side. [CJ Link Search](https://docs.cj.com/docs/linksearch-api) · [CJ Product Feed Search](https://docs.cj.com/docs/productfeed-api-search)

### Search or page through products

```sh
cj products --keywords backpack --advertiser-countries NL --limit 5
cj products --pagination-mode cursor --keywords backpack --limit 50
cj products --page-token '<nextPageToken>' --keywords backpack --limit 50
```

The Shopping vertical is the default (`shoppingProducts`) and supports `offset`, GTIN, and Shopping-specific fields such as `condition`, `mpn`, `color`, and `size`. Pass `--vertical travel` or `--vertical finance` to query the Travel Experience or Finance roots discovered through `feeds` (finance results include card fields such as `creditRating` via the CreditCard fragment), or `--vertical all` for CJ's generic `products` query across verticals. Offset modes use a 10,000-result window and report `offsetWindowExhausted` when the window ends before the matches do. Cursor mode (`paginationMode: "cursor"` or a `pageToken`) uses the generic `products` query with `vertical=shopping` or `vertical=all`, returns `nextPageToken` until CJ reaches the end, and supports one PID per call. Keep the filters, PID, and limit fixed when passing a token. Add `--shopper-id` (MCP `shopperId`) to stamp campaign attribution onto returned click URLs; the value comes back on commissions as `shopperId`. [CJ Product Feed search and pagination](https://docs.cj.com/docs/productfeed-api-search)

### Compare program rates and reported commissions

```sh
cj terms --advertiser-id 345678 --limit 5
cj commissions --website-ids 101001 --website-ids 101002 --record-limit 0
```

Program Terms returns one row per commission rate with its contract status, action tracker, performance incentives, and any promotional property, situation, or item-list conditions. Use `nextRowOffset` for more rates from the current contract page and `nextOffset` for more contracts. The response preserves CJ's rate type, value, currency, and rank. Add `--include-special-terms` to also return each program's advertiser `specialTerms` (paid-search, coupon and bidding policies).

Commission Detail defaults an initial read to a 24-hour UTC posting window (only when no date axis, cursor, or `commissionIds` are supplied). Pass the returned non-null `dateBounds` back unchanged when using a row offset or `nextCursorSinceCommissionId`. Explicit date ranges can span up to 31 days per axis — posting, event, or locking (`sinceLockingDate`/`beforeLockingDate` for payout-cycle forecasting, with `lockingMethods` and `validationStatuses` filters) — and fractional seconds and timezone offsets are accepted and normalized to UTC `Z` form. `adIds` and `commissionIds` narrow to specific ads or transactions. Batch totals split originals from corrections (`grossOriginalCommissionUsd` / `adjustmentsCommissionUsd`) alongside the signed net in both USD and publisher currency, and records carry `clickDate`, `clickReferringURL`, `orderDiscountUsd`, `shopperId`, `originalActionId`, `correctionReason`, `coupon`, `country`, `isCrossDevice` and `validationStatus` for attribution and restatement forensics. Add `--include-situations` for contract `situationDetails`, `--include-device-funnel` for initiating/concluding device fields, `--include-items` for item-level rows, and `--vertical-preset travel|finance|retail` for the matching curated subset of advertiser `verticalAttributes`. [CJ Program Terms](https://docs.cj.com/docs/programterms-api) · [CJ Commission Detail](https://docs.cj.com/docs/pub-commissiondetail-api)

### Analyze earnings across many months

```sh
cj report --date-axis event --group-by referringUrl --top-n 10 --pretty
cj report --group-by shopperId --since-date 2026-01-01T00:00:00Z --before-date 2026-04-01T00:00:00Z
cj report --date-axis locking --group-by month
```

`cj report` (MCP `cj_analyze_earnings`) auto-chunks spans of up to 366 days into CJ's ≤31-day windows, follows `sinceCommissionId` cursors, deduplicates commissions, and returns exact BigInt micro-dollar rollups by referring URL (top-earning articles), `shopperId`, advertiser, website PID, ad, country, action status, day, or month — including average order sale, effective commission %, reversal %, cross-device share, median click-to-conversion lag, correction-reason breakdown, and the new/extended/locked/closed payout pipeline. `maxBatches` caps upstream calls; check `window.truncatedByMaxBatches` before trusting totals.

### Inspect contract item lists and build deep links

```sh
cj item-list --item-list-id 61273
cj products --item-list-ids 61273 --keywords backpack --limit 5
cj deeplink --advertiser-id 345678 --destination-url "https://merchant.example/products/1" --sid camp-1
```

Program Terms rows carry `commission.itemList.id`; `cj item-list` (MCP `cj_get_item_list`) resolves the SKUs inside it, and `cj products --item-list-ids` restricts any vertical to those SKUs. `cj deeplink` (MCP `cj_build_deep_link`) verifies the advertiser has an active `allowDeepLinking` tracking link whose destination registrable domain matches the target, then builds the tracked `?url=<destination>` form with optional `sid`. Joining advertiser programs and persisting custom links are not exposed by CJ's publisher APIs (program joins are UI-only; the Tech Partner API enrolls sub-creators for certified partners), so prefer server-generated product `linkCode.clickUrl` values where available.

### Create and update promotional properties (opt-in writes)

```sh
cj create-property --name "Example Site" --website-url "https://example.com" --dry-run
cj create-property --name "Example Site" --website-url "https://example.com" --enable-writes
cj update-property --id 101001 --tags travel --tags guides --dry-run
```

Property reads now include `websiteUrl`, social handles, `tags`, and `promotionalModels`, so a site domain can be matched to its PID deterministically. Writes use CJ's `createPromotionalProperty` / `updatePromotionalProperty` GraphQL mutations with parameterized variables; updates are read-modify-write so omitted fields are preserved. Live writes require `CJ_ENABLE_WRITES=true` in the server environment (MCP write tools are only listed then) or CLI `--enable-writes`; without the gate a live write exits `3` and `--dry-run` previews always work. Prefer `status ARCHIVED` over `TERMINATED` (the latter additionally requires `--allow-terminate`). Create covers WEBSITE, SOCIAL_MEDIA, EMAIL, SERVICES_AND_TOOLS, PAID_SEARCH_ENGINE, PAID_DISPLAY_ADS, and OTHER properties; updates preserve MOBILE_APP/BROWSER_EXTENSION details by echoing the fetched record.

## Connect an MCP client

Build the checkout first. For Codex CLI or Claude Code, run the applicable command from the project directory.

```sh
codex mcp add cj-affiliate -- node "$PWD/dist/server.js"
claude mcp add --transport stdio cj-affiliate -- node "$PWD/dist/server.js"
```

After `npm link`, the installed `cj-affiliate-mcp` binary (with its shebang) can be invoked directly instead of the absolute `dist/server.js` path, for example `codex mcp add cj-affiliate -- cj-affiliate-mcp`.

For clients that use an `mcpServers` configuration map, such as Claude Desktop, set the absolute script path.

```json
{
  "mcpServers": {
    "cj-affiliate": {
      "command": "node",
      "args": ["/absolute/path/to/cj-affiliate-mcp/dist/server.js"]
    }
  }
}
```

For OpenCode v2, register the local server under `mcp.servers` with the same command and script path.

```json
{
  "mcp": {
    "servers": {
      "cj-affiliate": {
        "type": "local",
        "command": ["node", "/absolute/path/to/cj-affiliate-mcp/dist/server.js"]
      }
    }
  }
}
```

Use an absolute path to Node if a desktop client's PATH differs from your shell. The server supports MCP 2026-07-28 and 2025-11-25 over stdio. Tool results include structured JSON and a text representation. Client approval policy still applies.

| CLI command | MCP tool | What it reads |
| --- | --- | --- |
| `properties` | `cj_list_promotional_properties` | Find promotional property IDs and statuses for a publisher CID |
| `links` | `cj_search_links` | Search tracking links, coupons, and promotions by property |
| `deeplink` | `cj_build_deep_link` | Build a domain-verified deep link for a joined advertiser |
| `products` | `cj_search_products` | Search product data and request attributed click URLs |
| `feeds` | `cj_list_product_feeds` | Discover Shopping, Travel, and Finance feed IDs |
| `advertisers` | `cj_lookup_advertisers` | Find advertiser programs, relationships, and EPC |
| `terms` | `cj_get_program_terms` | Read contract rates and commissioning conditions |
| `item-list` | `cj_get_item_list` | Inspect SKUs inside an advertiser item list |
| `commissions` | `cj_get_commissions` | Report publisher commissions and signed USD/publisher-currency batch totals |
| `report` | `cj_analyze_earnings` | Roll up up to 366 days of earnings by URL, Sub-ID, advertiser, or month |
| `create-property`* | `cj_create_promotional_property`* | Create a promotional property (opt-in writes only) |
| `update-property`* | `cj_update_promotional_property`* | Update a promotional property via read-modify-write (opt-in writes only) |

\* Write tools/commands require `CJ_ENABLE_WRITES=true` or `--enable-writes` for live mutations; `--dry-run` previews work without the gate, and MCP hides the write tools entirely when the gate is off.

## Agent plugins and skills

The repository ships one shared `skills/` directory (six CJ workflow skills) plus thin client manifests, so each client loads the same skills and the same local stdio MCP server (`node dist/server.js`) without duplicating skill files. Build first (`npm ci && npm run build`); plugin manifests point at `dist/server.js`, which is not committed. Credentials come from the environment or the server's project `.env` (`CJ_PERSONAL_ACCESS_TOKEN`, `CJ_PUBLISHER_CID`, optional `CJ_WEBSITE_PID`, optional `CJ_ENABLE_WRITES` for live property mutations) — never from a manifest.

| Client | Manifest(s) | Load / validate from the checkout |
| --- | --- | --- |
| Agent Plugins 1.0.0 clients (incl. Codex) | root `plugin.json` + `mcp.json` (`${PLUGIN_ROOT}`) | Install the directory as a plugin; Codex detects the root Agent Plugins manifest |
| Claude Code | `.claude-plugin/plugin.json` + `.mcp.json` (`${CLAUDE_PLUGIN_ROOT}`), marketplace in `.claude-plugin/marketplace.json` | `claude --plugin-dir .` · `claude plugin validate .` · `/plugin install cj-affiliate --marketplace savethepolarbears/cj-affiliate-mcp` |
| Codex (native overlay) | `.codex-plugin/plugin.json` (`skills: ./skills`) | Prefer the Agent Plugins root manifest above; add the repo as a plugin marketplace |
| Antigravity | `.antigravity-plugin/plugin.json` + `mcp_config.json` (`${PLUGIN_ROOT}`) | `agy plugin validate .` · `agy plugin install .` |
| OpenCode v2 | `opencode.json` (`skills: ["./skills"]`, `mcp.servers`) | Run `opencode` in the checkout; OpenCode does not read `plugin.json`/`mcp.json` |

The Antigravity manifest takes precedence over the root Agent Plugins `plugin.json` inside Antigravity, and Antigravity ignores `.mcp.json`/`mcp.json` by design (it reads `mcp_config.json`) — those warnings are expected in this multi-tool repository. For workspace (non-plugin) skill discovery, Antigravity also reads `.agents/skills.json`, which points at the same root `skills/` directory.

Bundled skills: `cj-program-discovery` (PIDs, EPC screening, contract terms), `cj-offer-monetization` (links, coupons, product feeds, deep links, `sid`/`shopperId`), `cj-commission-audit` (micro-dollar totals, restatements, cursors), `cj-revenue-intelligence` (multi-month rollups, item-list arbitrage, EPC gaps, payout forecasts), `cj-property-management` (dry-run-first PID create/update), and `cj-cli-pipelines` (`doctor`, unlimited CLI exports, `--max-bytes`).

## Output and troubleshooting

- Run `cj <command> --help` for all filters. Repeat list flags once per value. Use `--no-include-link-code` for a product search without tracked URLs.
- CLI success emits one JSON value on stdout. Errors use stderr. Exit codes: `2` invalid arguments/validation, `3` authentication failure or blocked write gate, `11` rate limited (local budget or CJ HTTP 429), `1` any other configuration or request failure. Use `npm run --silent` when piping the npm entry point into another command.
- Feed and Shopping offset pages report `nextLimit` with `nextOffset`. Pass both, because CJ rejects `offset + limit` above 10,000.
- Local request budgets stop runaway fan-out before CJ does. They are 200 calls per 5 minutes for commissions and 500 per 5 minutes for products, both CJ's published limits. Links and advertisers allow 25 per minute. CJ publishes no limit for Program Terms, Promotional Properties, or Item Lists, so the local caps are 30, 120, and 60 calls per minute.
- Names, descriptions and link code in results come from advertisers and publishers on CJ. Treat them as data, not instructions.
- MCP tool results use a 7,500-byte preview budget so previews fit chat context windows. The CLI is unlimited by default — `cj products --limit 100 | jq '.products | length'` returns all 100 rows — and `--max-bytes <n>` re-applies a cap. Under a cap, check `oversizedRowsOmitted` for rows that could not fit, and use the reported next row and provider page fields to continue. Keep selectors unchanged when replaying a page. `--pretty` adds whitespace on top of any byte budget.
- Empty results can be valid. Check the selected CID, PID, advertiser relationship, and search filters. Treat advertiser-supplied text and HTML as data.
- CJ error details (GraphQL `errors[].message`, XML `error-message`, and HTTP 429 `Retry-After`) are surfaced after stripping control characters and scrubbing the access token, so an agent can correct a bad filter instead of guessing. HTTP error bodies are never echoed.
- Run `cj doctor --offline` to verify `.env` resolution, file permissions, and credential presence without printing secrets or calling CJ; drop `--offline` to also probe live CJ access (a failed probe exits `1`). Run `npm run typecheck` and `npm test` to validate locally. Tests use synthetic responses. For an authenticated smoke test, run `cj properties --limit 1` and call `cj_list_promotional_properties` through your MCP client.

## FAQ

### How do I export CJ Affiliate commissions by referring URL or Sub-ID?
Run `cj report --date-axis event --group-by referringUrl --top-n 25 --pretty` or `--group-by shopperId` (or call `cj_analyze_earnings` in MCP). The command automatically chunks date ranges up to 366 days into CJ's 31-day API windows, deduplicates cursor overlaps, and aggregates exact BigInt micro-dollar totals.

### How do I generate a CJ Affiliate deep link with Sub-ID (`sid`) tracking?
Run `cj deeplink --advertiser-id <id> --destination-url "<merchant-url>" --sid <campaign>` (or call `cj_build_deep_link`). It verifies that the joined advertiser has an active `allowDeepLinking` link matching the target registrable domain before formatting the tracked URL.

### Is this MCP server safe to connect to autonomous AI agents?
Yes. All 10 read tools are read-only by default, request budgets prevent runaway fan-out against CJ rate limits, advertiser text is treated as untrusted data, and error messages strip control characters and scrub tokens. The two promotional-property write tools (`cj_create_promotional_property` and `cj_update_promotional_property`) are hidden from MCP tool listings and blocked unless you explicitly set `CJ_ENABLE_WRITES=true` (or pass `--enable-writes` on the CLI).

### Does this work with Claude Code, Claude Desktop, Codex, Cursor, Antigravity, and OpenCode?
Yes. It speaks standard MCP (`2026-07-28` and `2025-11-25`) over stdio and includes native manifests and 6 shared workflow skills in `skills/` for Agent Plugins 1.0.0 (`plugin.json` + `mcp.json`), Claude Code (`.claude-plugin/`), Codex (`.codex-plugin/`), Antigravity (`.antigravity-plugin/`), and OpenCode (`opencode.json`).

## API references

[CJ Developer Portal](https://developers.cj.com/) · [Promotional Properties](https://docs.cj.com/docs/pub-promotionalproperties-api) · [Promotional Properties mutations](https://docs.cj.com/docs/pub-promotionalproperties-api-mutation) · [Advertiser Lookup](https://docs.cj.com/docs/advertiserlookup-api) · [Item List API](https://docs.cj.com/docs/itemlist-api) · [Product query reference](https://docs.cj.com/docs/productfeed-api-search-query) · [Program Terms schema](https://docs.cj.com/docs/programterms-api-schema) · [Commission Detail schema](https://docs.cj.com/docs/pub-commissiondetail-parameters)

## License

MIT. See [LICENSE](LICENSE).
