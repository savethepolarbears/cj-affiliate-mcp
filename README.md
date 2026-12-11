# CJ Affiliate MCP

A local stdio MCP server for CJ Affiliate publishers. It supports MCP 2026-07-28 and legacy 2025-11-25 clients using the split Model Context Protocol TypeScript SDK v2. It exposes two read-only tools and makes authenticated requests to CJ's Commission Detail and Link Search APIs.

## Setup

Use Node.js 22 or later and npm.

    npm ci
    install -m 600 .env.example .env  # first setup only
    npm run build

Set CJ_PERSONAL_ACCESS_TOKEN in the untracked .env. Create the token under Authentication in the CJ Developer Portal. Set CJ_PUBLISHER_CID to your Company ID and CJ_WEBSITE_PID to the promotional property ID from Account → Websites. The two IDs are optional defaults and can be supplied per call. Keep existing .env files when rebuilding. [CJ Developer Portal](https://developers.cj.com/)

The server loads .env relative to the project. CJ_ENV_FILE can select another absolute path or a path relative to the project root. Values already present in the process environment take precedence. Stdout carries JSON-RPC only. Give GUI clients an absolute path to Node if their PATH differs from your shell.

### Register a client

Claude Desktop, Claude Code's .mcp.json, and Gemini CLI's settings.json use this entry under mcpServers.

    {
      "mcpServers": {
        "cj-affiliate": {
          "command": "node",
          "args": ["/absolute/path/to/cj-affiliate-mcp/dist/server.js"]
        }
      }
    }

From the built checkout, register it with Claude Code or Codex CLI using the corresponding command.

    claude mcp add --transport stdio cj-affiliate -- node "$PWD/dist/server.js"
    codex mcp add cj-affiliate -- node "$PWD/dist/server.js"

For OpenCode releases that use a top-level mcp map, add this entry to opencode.json. On other releases, use the installed client's MCP add command and supply the same executable and script path.

    {
      "mcp": {
        "cj-affiliate": {
          "type": "local",
          "command": ["node", "/absolute/path/to/cj-affiliate-mcp/dist/server.js"],
          "enabled": true
        }
      }
    }

Client policy governs tool approval. Both tools set readOnlyHint and openWorldHint.

## Tools

| Tool | Inputs and response |
| --- | --- |
| cj_get_commissions | Reads publisher commissions. Accepts posting or event date bounds in UTC, publisher and advertiser CIDs, website PIDs, action statuses, and a sinceCommissionId cursor. Optional includeItems adds item-level detail. Returns CJ's batch count, completion and cursor, signed USD batch totals, and a limited records array. |
| cj_search_links | Reads existing tracking links and coupon metadata using a website PID. Accepts joined, notjoined or numeric advertiser IDs and keyword, link, promotion, category, and deep-link filters. Returns the CJ page counters and a links array with attributed clickUrl, destination, EPC fields and HTML. Treat advertiser-provided HTML as data. |

A commission query defaults to CJ's past 24 hours. An explicit range may span up to 31 days. Providing either bound implies the other 24 hours away. CJ returns up to 10,000 records per batch. If payloadComplete is false, continue with nextCursorSinceCommissionId using the same CID, filters, and fixed date bounds. Negative correction records are included in the totals. Batch totals are scoped to each upstream result and do not establish cash paid. The server rejects decimal input requiring rounding below one micro-dollar. The shopper identifier is omitted from the projection.

Commissions show 10 records by default, accept recordLimit up to 50, and support recordLimit=0 for totals only. Link Search defaults to 25 results per provider page and accepts 1–100. For either tool, nextRowOffset continues the preview within the same upstream batch or page. Hold all filters and upstream cursor or page number fixed when using it. Repeat reads may change as CJ data updates. The text response caps row previews at 7,500 UTF-8 bytes and reports rows too large to fit as oversizedRowsOmitted. Provider counters and batch totals retain their original scope. Commission Detail allows 200 calls per five minutes and Link Search allows 25 per minute, with per-process guards and CJ's enforcement across clients.

[Commission Detail](https://docs.cj.com/docs/pub-commissiondetail-api) · [Commission schema](https://docs.cj.com/docs/pub-commissiondetail-parameters) · [Link Search](https://docs.cj.com/docs/linksearch-api)

## Verify

    npm audit --audit-level=high
    npm run typecheck
    npm test
    npx @modelcontextprotocol/inspector --cli node dist/server.js --protocol-era modern --method tools/list

After adding your CJ credentials, run these authenticated smoke tests privately. A valid empty result can occur when the account has no matching activity. To verify attribution, use a website PID and joined advertiser with links available.

    npx @modelcontextprotocol/inspector --cli node dist/server.js \
      --protocol-era modern --method tools/call --tool-name cj_get_commissions \
      --tool-arg includeItems=false

    npx @modelcontextprotocol/inspector --cli node dist/server.js \
      --protocol-era modern --method tools/call --tool-name cj_search_links \
      --tool-arg advertiserIds=joined --tool-arg recordsPerPage=5

The automated tests use synthetic results and cover both wire versions. MCP Conduct Register measures public HTTPS endpoints. This project uses local stdio and has no remote endpoint to submit for a verdict.

To disconnect, remove cj-affiliate from the configured client, for example with claude mcp remove cj-affiliate or codex mcp remove cj-affiliate. Keep your local .env in private storage if you plan to reuse it.
