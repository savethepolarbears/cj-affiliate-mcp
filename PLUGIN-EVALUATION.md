# cj-affiliate evaluation · 2026-12-12

Local working tree based on `4a770c4a7879aced8ce1346e709089b33b39365d`, package version `1.4.0`. See the [installation and workflow guide](PLUGIN.md). Running `npm run plugin:pack` produces a plugin directory and local marketplace manifests. The separate `npm run plugin:check` command writes a receipt under the temporary directory. ZIPs and evaluation reports were created separately for the local review and are excluded from Git.

## CLI and use case

Resolve the active property before generating links. Reconcile by upstream cursor so row previews cannot inflate reported commissions. The CLI exposes `doctor --offline` in help, suppresses stray positional values in parser errors and preserves useful flag names. The offline diagnostic skipped the API. An MCP request using a synthetic response matched property 992 to publisher 991. Live account access and commercial attribution remain unverified.

A copy of the previous compiled server without its dependencies failed with `ERR_MODULE_NOT_FOUND`. The new build bundles those dependencies and preserves the existing plugin ID, six skills and default write gate. The two gated property tools are absent in the default inventory.

## Static evaluation

Plugin Eval package 0.1.2 (result engine 0.1.0) scored the prepared plugin **53/100**, with three failing checks. The initial CJ package scored 0/100. The six individual skills scored 77–91. Estimated active text fell from 5,693 to 2,107 tokens. The packaged dependency notices increased deferred text. The checker also flags the combined size of the six skill bodies.

| Skill | Initial | Prepared |
| --- | ---: | ---: |
| `cj-cli-pipelines` | 91 | 100 |
| `cj-commission-audit` | 86 | 100 |
| `cj-offer-monetization` | 77 | 100 |
| `cj-program-discovery` | 86 | 100 |
| `cj-property-management` | 91 | 100 |
| `cj-revenue-intelligence` | 81 | 100 |

The checker expects published privacy and terms URLs. Neither was verified for this integration. The package retains third-party license notices, which account for most of the deferred text. Estimated active text is 2,107 tokens and deferred text is 11,132. These are static estimates. No paid model benchmarks, measured usage, directory submission or publication occurred.

To repeat with Plugin Eval available, ask “Evaluate this plugin” or run the following from the checkout.

```sh
PLUGIN="$(npm run --silent plugin:pack)"
plugin-eval start "$PLUGIN" --request "Evaluate this plugin." --format markdown
plugin-eval analyze "$PLUGIN" --format markdown
```

## Execution evidence

- `npm run typecheck`, `npm test` (90 passed, none skipped), `npm run build`, `npm pack --dry-run --ignore-scripts --offline` and `git diff --check` exited 0. No lint script is declared. The three new packaging scripts passed `node --check`.
- `npm run plugin:check` passed on Node 26.15.0. The same check passed on 26.0.0. Both produced the same file digest. Agent Plugins 1.0.0 schemas and skill YAML parsed and validated.
- In temporary homes Codex 0.177.3, Claude Code 2.1.346 and Antigravity 1.5.30 installed and listed the package. Claude strict validation passed. Antigravity reported expected alternate-file notices and a generic icon. No tool name exceeded its limit.
- Verified all payload files in each installed copy and extracted ZIP against the source package. Each copy independently initialized over stdio, listed 10 tools and answered `cj_list_promotional_properties` on a synthetic fixture. These direct process tests do not establish a model's tool choice.
- Copilot CLI discovered the external plugin. Gemini CLI 0.35.0's installed manifest loader expanded the correct server path. Extension installation in the blank profile stopped with exit 41 for missing authentication. OpenCode 2.5.1 parsed the generated config, but standalone MCP discovery reported no configured servers. VS Code and generic stdio snippets passed local path checks. No end-to-end chat or live provider session was tested.

## Proposed feedback loop

Use synthetic cursor batches with repeated previews and corrections. Count duplicate batches, wrongly attributed PIDs and premature claims of completeness. Reserve a distinct reversal and boundary-date case for independent review. Any disclosure of a credential or an unapproved write is a hard failure.

Use the [review procedure](PLUGIN.md#review-a-recurring-failure) only after observing repeated failures with the same cause. Store the fixture trace, proposed single-skill diff, exact package hash and both split results. Reject any regression or tie. Keep rejected proposals for comparison. The independent holdout, runtime isolation for an optimizer and model capability trial have not been established. No autonomous editing or promotion is enabled.

## Rollback

Disable the new registration and restore the prior verified package. Keep the old directory until its replacement is confirmed.

Format references checked on 2026-12-12 include [Agent Plugins](https://agent-plugins.org/specification), [OpenAI packaging](https://developers.openai.com/plugins/build/plugins), [Claude Code](https://code.claude.com/docs/en/plugins/manifest-reference), [Antigravity](https://antigravity.google/docs/build-plugins/), [Gemini CLI](https://geminicli.com/docs/extensions/reference/), [Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference) and [OpenCode](https://opencode.ai/docs/mcp-servers/). Local test results above apply to the inspected versions.
