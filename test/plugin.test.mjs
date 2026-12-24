import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const readJson = relative => JSON.parse(readFileSync(join(root, relative), "utf8"));
const pkg = readJson("package.json");

test("Agent Plugins 1.0.0 manifests use the closed schemas and the package version", () => {
  const plugin = readJson("plugin.json");
  assert.deepEqual(Object.keys(plugin).sort(),
    ["$schema", "author", "description", "extensions", "homepage", "keywords", "license", "name", "repository", "version"]);
  assert.equal(plugin.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.match(plugin.name, /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/);
  assert.doesNotMatch(plugin.name, /--|\.\./);
  assert.equal(plugin.version, pkg.version);

  const mcp = readJson("mcp.json");
  assert.deepEqual(Object.keys(mcp).sort(), ["$schema", "mcpServers"]);
  assert.equal(mcp.$schema, "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");
  const server = mcp.mcpServers["cj-affiliate"];
  assert.equal(server.type, "stdio");
  assert.equal(server.command, "node");
  assert.deepEqual(server.args, ["${PLUGIN_ROOT}/dist/server.js"]);
  assert.equal(server.cwd, "${PLUGIN_ROOT}");
});

test("Claude Code, Codex, Antigravity, Gemini CLI, and OpenCode manifests wire the same root skills and stdio server", () => {
  const claudeMcp = readJson(".mcp.json").mcpServers["cj-affiliate"];
  assert.deepEqual(claudeMcp.args, ["${CLAUDE_PLUGIN_ROOT}/dist/server.js"]);

  const claudePlugin = readJson(".claude-plugin/plugin.json");
  assert.equal(claudePlugin.name, "cj-affiliate");
  assert.equal(claudePlugin.version, pkg.version);
  assert.equal(readJson(".claude-plugin/marketplace.json").plugins[0].source, "./");

  const codexPlugin = readJson(".codex-plugin/plugin.json");
  assert.equal(codexPlugin.name, "cj-affiliate");
  assert.equal(codexPlugin.version, pkg.version);
  assert.equal(codexPlugin.skills, "./skills");

  const antigravity = readJson(".antigravity-plugin/plugin.json");
  const antigravityFields = new Set(["$schema", "name", "displayName", "description", "version", "disabled",
    "logo", "suggestedPrompts", "skills", "author", "homepage", "repository", "license", "keywords", "extensions"]);
  assert.ok(Object.keys(antigravity).every(key => antigravityFields.has(key)), "Antigravity manifest uses only schema fields");
  assert.equal(antigravity.$schema, "https://antigravity.google/schemas/v1/plugin.json");
  assert.match(antigravity.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(antigravity.version, pkg.version);
  assert.ok(antigravity.suggestedPrompts.length <= 3 && antigravity.suggestedPrompts.every(prompt => /\S/.test(prompt)));

  const antigravityMcp = readJson("mcp_config.json").mcpServers["cj-affiliate"];
  assert.deepEqual(antigravityMcp.args, ["${PLUGIN_ROOT}/dist/server.js"]);

  const opencode = readJson("opencode.json");
  assert.ok(opencode.skills.includes("./skills"));
  const opencodeServer = opencode.mcp.servers["cj-affiliate"];
  assert.equal(opencodeServer.type, "local");
  assert.deepEqual(opencodeServer.command, ["node", "./dist/server.js"]);

  const gemini = readJson("gemini-extension.json");
  assert.equal(gemini.name, "cj-affiliate");
  assert.equal(gemini.version, pkg.version);
  assert.deepEqual(gemini.mcpServers["cj-affiliate"].args, ["${extensionPath}/dist/server.js"]);

  assert.equal(readJson(".agents/skills.json").entries[0].path, "skills");
});

test("Official MCP Registry server.json matches package.json metadata and schema constraints", () => {
  const server = readJson("server.json");
  assert.equal(server.$schema, "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json");
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  assert.ok(server.description.length > 0 && server.description.length <= 100, "server.json description <= 100 chars");
  assert.equal(server.repository?.source, "github");
  assert.equal(server.repository?.url, "https://github.com/savethepolarbears/cj-affiliate-mcp");
  assert.equal(Array.isArray(server.packages) && server.packages.length, 1);
  const npmPkg = server.packages[0];
  assert.equal(npmPkg.registryType, "npm");
  assert.equal(npmPkg.identifier, pkg.name);
  assert.equal(npmPkg.version, pkg.version);
  assert.equal(npmPkg.transport?.type, "stdio");
  const tokenEnv = npmPkg.environmentVariables?.find(entry => entry.name === "CJ_PERSONAL_ACCESS_TOKEN");
  assert.equal(tokenEnv?.isRequired, true);
  assert.equal(tokenEnv?.isSecret, true);
});

function parseFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(match, "SKILL.md starts with YAML frontmatter");
  const fields = {};
  let inMetadata = false;
  for (const line of match[1].split("\n")) {
    if (/^metadata:\s*$/.test(line)) { inMetadata = true; fields.metadata = {}; continue; }
    if (inMetadata && /^  \S/.test(line)) {
      const [, key, value] = /^  ([\w-]+):\s*(.*)$/.exec(line);
      fields.metadata[key] = value.replace(/^"|"$/g, "");
      continue;
    }
    inMetadata = false;
    const parsed = /^([a-z-]+):\s?(.*)$/.exec(line);
    if (parsed) fields[parsed[1]] = parsed[2];
  }
  return { fields, body: text.slice(match[0].length) };
}

test("skills use only portable Agent Skills frontmatter and document current CJ surfaces", () => {
  const allowed = new Set(["name", "description", "license", "compatibility", "allowed-tools", "metadata"]);
  const names = readdirSync(join(root, "skills")).sort();
  assert.deepEqual(names, ["cj-cli-pipelines", "cj-commission-audit", "cj-offer-monetization",
    "cj-program-discovery", "cj-property-management", "cj-revenue-intelligence"]);
  const bodies = {};
  for (const name of names) {
    const { fields, body } = parseFrontmatter(readFileSync(join(root, "skills", name, "SKILL.md"), "utf8"));
    assert.ok(Object.keys(fields).every(key => allowed.has(key)), name + " frontmatter keys are portable");
    assert.equal(fields.name, name);
    assert.match(fields.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(fields.description.length >= 1 && fields.description.length <= 1024, name + " description length");
    if (fields.compatibility) assert.ok(fields.compatibility.length <= 500, name + " compatibility length");
    assert.ok(Object.values(fields.metadata ?? {}).every(value => value.length > 0), name + " metadata values are strings");
    assert.match(body, /^# /m);
    bodies[name] = body;
  }
  const all = Object.values(bodies).join("\n");
  assert.doesNotMatch(all, /catalogType|--full/);
  assert.match(bodies["cj-offer-monetization"], /vertical/);
  assert.match(bodies["cj-offer-monetization"], /shopperId/);
  assert.match(bodies["cj-commission-audit"], /shopperId/);
  assert.match(bodies["cj-cli-pipelines"], /doctor --offline/);
  assert.match(bodies["cj-cli-pipelines"], /--max-bytes/);
  assert.match(bodies["cj-revenue-intelligence"], /cj_analyze_earnings/);
  assert.match(bodies["cj-revenue-intelligence"], /cj_get_item_list/);
  assert.match(bodies["cj-property-management"], /dryRun/);
  assert.match(bodies["cj-property-management"], /CJ_ENABLE_WRITES/);
});
