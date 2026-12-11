import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const clientInfo = { name: "cj-wire-test", version: "1.0.0" };

for (const modern of [true, false]) {
  test((modern ? "modern 2026-07-28" : "legacy 2025-11-25") + " clean stdio and tool annotations", { timeout: 8000 }, async t => {
    const env = { PATH: process.env.PATH };
    const child = spawn(process.execPath, [join(root, "dist/server.js")], { cwd: tmpdir(), env });
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let stderr = "";
    child.stderr.on("data", chunk => { stderr += String(chunk); });
    let id = 0;
    async function rpc(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
      const line = await lines.next();
      assert.ok(line.value, stderr);
      const frame = JSON.parse(line.value);
      assert.equal(frame.id, id);
      assert.ok(!frame.error, JSON.stringify(frame.error));
      return frame.result;
    }
    const meta = modern ? { _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": clientInfo,
      "io.modelcontextprotocol/clientCapabilities": {},
    } } : {};
    if (!modern) {
      const init = await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo, capabilities: {} });
      assert.equal(init.protocolVersion, "2025-11-25");
      child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    }
    const result = await rpc("tools/list", meta);
    if (modern) assert.equal(result.resultType, "complete");
    assert.deepEqual(result.tools.map(tool => tool.name).sort(), [
      "cj_get_commissions", "cj_list_product_feeds", "cj_lookup_advertisers", "cj_search_links", "cj_search_products",
    ]);
    for (const tool of result.tools) {
      assert.deepEqual(tool.annotations, { readOnlyHint: true, openWorldHint: true });
    }
    if (process.env.CJ_SCHEMA_OUTPUT) {
      for (const tool of result.tools) {
        await writeFile(join(process.env.CJ_SCHEMA_OUTPUT, tool.name + ".json"), JSON.stringify(tool));
      }
    }
    assert.equal(stderr, "");
    child.stdin.end();
    await once(child, "exit");
  });
}

test("loads the project .env from an unrelated working directory", { timeout: 8000 }, async t => {
  const project = await mkdtemp(join(tmpdir(), "cj-env-test-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  await cp(join(root, "dist"), join(project, "dist"), { recursive: true });
  await symlink(join(root, "node_modules"), join(project, "node_modules"), "dir");
  await cp(join(root, "package.json"), join(project, "package.json"));
  await writeFile(join(project, ".env"), "CJ_PUBLISHER_CID=991\nCJ_PERSONAL_ACCESS_TOKEN=synthetic-stdio\n", { mode: 0o600 });
  const mock = join(project, "mock.mjs");
  await writeFile(mock, `
    globalThis.fetch = async (url, options) => {
      if (url.hostname !== "commissions.api.cj.com" ||
          options.headers.get("authorization") !== "Bearer synthetic-stdio" ||
          !JSON.parse(options.body).query.includes('forPublishers: ["991"]')) {
        return new Response(null, { status: 400 });
      }
      return Response.json({ data: { publisherCommissions: {
        count: 0, payloadComplete: true, maxCommissionId: null, records: [],
      } } });
    };
  `);
  const child = spawn(process.execPath, ["--import", mock, join(project, "dist/server.js")], { cwd: "/", env: {} });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.write(JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "cj_get_commissions", arguments: {},
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": clientInfo,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  }) + "\n");
  const response = JSON.parse((await lines.next()).value);
  assert.ok(!response.error, JSON.stringify(response.error));
  assert.ok(!response.result.isError, JSON.stringify(response.result));
  assert.equal(JSON.parse(response.result.content[0].text).count, 0);
  child.stdin.end();
  await once(child, "exit");
});
