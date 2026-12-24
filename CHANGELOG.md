# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Self-contained standalone plugin packager (`npm run plugin:pack`), offline verification script (`npm run plugin:check`), Gemini CLI / GitHub Copilot CLI / VS Code adapter support, and `PLUGIN.md` / `PLUGIN-EVALUATION.md` (#15).
- CI and release workflow `npm run plugin:check` gate and `gemini-extension.json` manifest parity checks.

### Changed
- Upgraded `@modelcontextprotocol/server` to `^2.6.0`, `fast-xml-parser` to `^5.12.2`, `typescript` to `^7.1.2`, `@types/node` to `^26.6.12`, `tsx` to `^4.23.16`, and `mcp-publisher` in release CI to `v1.8.42`.
- Refreshed `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, and `.github/PULL_REQUEST_TEMPLATE.md` to reflect npm publication, supported clients, and `plugin:check`.

### Fixed
- Configured a stdio-safe `logger` on `McpServer` so SDK diagnostics never write to stdout (discarding debug messages and routing warnings to stderr).
- Added wire-level `-32602` invalid-params regression assertions for `tools/call` across both MCP `2026-07-28` and `2025-11-25`.

## [1.4.0] - 2026-12-11

### Added
- Official MCP Registry manifest (`server.json`) paired with `package.json` `mcpName` (`io.github.savethepolarbears/cj-affiliate-mcp`), public npm metadata, `prepublishOnly` validation gate, community health files (`CHANGELOG.md`, `CONTRIBUTING.md`, issue/PR templates), and README API coverage & FAQ documentation (#11).
- Glama MCP server badge and `glama.json` maintainer manifest (#12).
- Automated tag-driven GitHub Actions release workflow (`.github/workflows/release.yml`) for npm provenance publishing, Official MCP Registry publishing via GitHub OIDC, and GitHub Releases, made idempotent for already-published npm versions (#11, #13).
- Multi-month earnings analytics (`cj report` / `cj_analyze_earnings`) supporting up to 366-day auto-chunked windows, cursor deduplication, micro-dollar USD rollups, reversal metrics, and payout pipeline breakdowns.
- Advertiser item-list inspection (`cj item-list` / `cj_get_item_list`) and `--item-list-ids` product filtering.
- Domain-verified deep link builder (`cj deeplink` / `cj_build_deep_link`) with Sub-ID (`sid`) support.
- Opt-in promotional property create/update mutations (`cj create-property`, `cj update-property` / `cj_create_promotional_property`, `cj_update_promotional_property`) gated behind `CJ_ENABLE_WRITES=true` / `--enable-writes` with `--dry-run` previews.
- Six portable CJ workflow skills (`cj-program-discovery`, `cj-offer-monetization`, `cj-commission-audit`, `cj-revenue-intelligence`, `cj-property-management`, `cj-cli-pipelines`) and multi-client plugin manifests for Agent Plugins 1.0.0, Claude Code, Codex, Antigravity, and OpenCode.
- `cj doctor --offline` diagnostics and local request rate-budget guards.
