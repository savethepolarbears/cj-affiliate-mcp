# Contributing to cj-affiliate-mcp

Thank you for contributing to `cj-affiliate-mcp`!

## Development setup

Requirements:
- Node.js 26 or later
- npm

```sh
git clone https://github.com/savethepolarbears/cj-affiliate-mcp.git
cd cj-affiliate-mcp
npm ci
npm run typecheck
npm test
npm run plugin:check
```

All tests use synthetic HTTP/GraphQL/XML fixtures and run completely offline without CJ credentials.

## Guidelines

- **Read-only by default:** Never weaken the `CJ_ENABLE_WRITES=true` / `--enable-writes` write gate or log/echo `CJ_PERSONAL_ACCESS_TOKEN`.
- **Keep manifests synchronized:** When bumping versions, update `package.json`, `server.json`, `plugin.json`, `gemini-extension.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `.codex-plugin/plugin.json`, and `.antigravity-plugin/plugin.json`. `npm test` and `npm run plugin:check` verify manifest consistency.
- **Single source of truth for skills:** Edit shared skills in `skills/<skill-name>/SKILL.md` rather than duplicating skill definitions across client directories.
- **Conventional commits:** Use `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, or `chore:` commit prefixes.
- **No secrets or real CJ data:** Never commit `.env` files, real tokens, or live publisher commission dumps.

## Pull requests

1. Branch from the latest `main`.
2. Add or update unit tests in `test/*.test.mjs`.
3. Verify `npm run typecheck`, `npm test`, and `npm run plugin:check` pass locally.
4. Open a pull request describing what changed, why, and how you verified it.

## Security

Do not open public issues for security vulnerabilities. Follow [SECURITY.md](SECURITY.md) to report privately via GitHub Security Advisories.
