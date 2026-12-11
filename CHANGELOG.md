# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Official MCP Registry manifest (`server.json`) paired with `package.json` `mcpName` (`io.github.savethepolarbears/cj-affiliate-mcp`).
- Public npm package metadata (`keywords`, `repository`, `homepage`, `bugs`, `publishConfig`) and `prepublishOnly` validation gate.
- Automated tag-driven GitHub Actions release workflow (`.github/workflows/release.yml`) for npm provenance publishing, Official MCP Registry publishing via GitHub OIDC, and GitHub Releases.
- Community health files (`CHANGELOG.md`, `CONTRIBUTING.md`, issue templates, pull request template) and README API coverage & FAQ documentation.

## [1.4.0] - 2026-12-11

### Added
- Multi-month earnings analytics (`cj report` / `cj_analyze_earnings`) supporting up to 366-day auto-chunked windows, cursor deduplication, micro-dollar USD rollups, reversal metrics, and payout pipeline breakdowns.
- Advertiser item-list inspection (`cj item-list` / `cj_get_item_list`) and `--item-list-ids` product filtering.
- Domain-verified deep link builder (`cj deeplink` / `cj_build_deep_link`) with Sub-ID (`sid`) support.
- Opt-in promotional property create/update mutations (`cj create-property`, `cj update-property` / `cj_create_promotional_property`, `cj_update_promotional_property`) gated behind `CJ_ENABLE_WRITES=true` / `--enable-writes` with `--dry-run` previews.
- Six portable CJ workflow skills (`cj-program-discovery`, `cj-offer-monetization`, `cj-commission-audit`, `cj-revenue-intelligence`, `cj-property-management`, `cj-cli-pipelines`) and multi-client plugin manifests for Agent Plugins 1.0.0, Claude Code, Codex, Antigravity, and OpenCode.
- `cj doctor --offline` diagnostics and local request rate-budget guards.
