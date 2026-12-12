# CJ Affiliate local plugin

Find joined CJ advertisers, verify PID attribution and program terms, reconcile commissions and preview property changes. The standalone folder includes skills, a CLI and a stdio MCP server. Use Node.js `>=26.0.0`. Each client launches its own local process on demand. Choose one registration per client and check for existing entries first.

## Build or use a prepared package

From a developer checkout with lockfile dependencies installed, run the following. Skip this block for a prepared package.

```sh
npm run plugin:check
PLUGIN="$(npm run --silent plugin:pack)"
cd "$PLUGIN"
```

Use the generated directory under `plugin-build/` for installation. Do not install or distribute a working checkout containing local secrets. In a prepared distribution, start in `plugins/cj-affiliate` inside the marketplace. Keep this directory at a stable path. No dependency installation is needed there. The CLI shorthand `cj` in skills means `node dist/cli.js` from this folder when the shorthand is unavailable.

## Local smoke test and access

```sh
node dist/cli.js doctor --offline
```

Pass `CJ_ENV_FILE` to the server process as the absolute path to a private environment file outside the package. Restrict file access to its owner. Some clients filter inherited variables. In that case use the client's environment settings for the path. Never paste credential values into a manifest or chat.

For authorized reads configure `CJ_PERSONAL_ACCESS_TOKEN` and `CJ_PUBLISHER_CID`. Verify the active property before using `CJ_WEBSITE_PID`. Leave `CJ_ENABLE_WRITES` unset. The two property mutation tools require explicit opt-in. An update preview still reads existing property data.

Try “Diagnose the CJ CLI offline.” Expect `apiProbe.skipped` to be true. With live access, ask for the active PID for one domain or reconcile a fixed posting window. Keep partial batches visible. CLI exit 2 indicates invalid input, 3 authorization or a write gate, 11 throttling and 1 other failures.

## Choose a client

Run commands from the prepared plugin folder containing `plugin.json`. A standalone ZIP contains only this folder. For Claude Code use `claude --plugin-dir "$PWD"`. For Codex, build the marketplace from source for skills plus tools, or register just the server with `codex mcp add cj-affiliate -- node "$PWD/dist/server.js"`.

The marketplace commands below apply only to a source build with `../../.agents/plugins/marketplace.json` and `../../.claude-plugin/marketplace.json`. Check those paths before registration. Keep hidden directories when moving the marketplace.

| Client | Setup |
| --- | --- |
| Codex marketplace | Run `codex plugin marketplace add "$(cd ../.. && pwd)"` then `codex plugin add cj-affiliate@cj-affiliate-plugins`. |
| Claude Code | Try `claude --plugin-dir "$PWD"` or run `claude plugin marketplace add "$(cd ../.. && pwd)"` then `claude plugin install cj-affiliate@cj-affiliate-plugins`. |
| Antigravity | Check `agy plugin validate .` then use `agy plugin install "$PWD"`. The native adapter reads `mcp_config.json`. |
| Gemini CLI | From a configured client run `gemini extensions install "$PWD"`. Review access and check `gemini extensions list`. |
| GitHub Copilot CLI | Mount with `copilot --plugin-dir "$PWD"`. Verify discovery with `copilot --plugin-dir "$PWD" plugin list`. |
| Agent Plugins 1.0 | Select the folder containing `plugin.json` and `mcp.json` in a host supporting local stdio and plugin root expansion. |
| OpenCode v2 (experimental) | Version 2.5.1 parsed the configuration but listed no servers in an isolated test. Print `node client-config.mjs opencode`. Merge only the named server and skills path into the active config. Check `opencode debug config` and `opencode mcp list` for a connection. |
| VS Code | Print `node client-config.mjs vscode` and merge the server into the chosen MCP configuration. |
| Claude Desktop, Cursor and other local stdio clients | Print `node client-config.mjs stdio` and merge the named `mcpServers` entry into the client settings. |

Snippets use absolute paths and never edit settings. Regenerate them after moving the folder or Node. A stdio registration provides tools. Load the supplied `skills/` separately if the host supports them. Verify the tool list and one harmless request before relying on the connection. A cloud-only client would need a separately hosted service.

## Review a recurring failure

Did a summary double count a commission page? Compare upstream cursors with row offsets. Adjust only the reconciliation guidance. Check a separate mixed reversal batch and a repeated cursor. A missing token or a rate limit is an access issue.

Only a maintainer runs this review. Save the failing synthetic case and passing controls with the exact source diff and `npm run plugin:check` receipt. Classify the failure by observed result, responsible step and mechanism. If it recurs, propose one small skill edit and record the expected effect. Keep runtime code, costs, permissions and evaluators outside the editable scope.

The included tests are visible regression checks. An independent reviewer must keep a separate unseen set, run baseline and candidate on both sets and reject any regression, empty diff or lack of improvement. Retain rejected results and sanitized fixture outputs. No automatic training, schedule, edits, acceptance or deployment is enabled. Roll back by disabling this registration and restoring the previously verified package.
