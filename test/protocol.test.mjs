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
    const fixture = await mkdtemp(join(tmpdir(), "cj-wire-test-"));
    t.after(() => rm(fixture, { recursive: true, force: true }));
    const mock = join(fixture, "mock.mjs");
    await writeFile(mock, `
      globalThis.fetch = async (url, options) => {
        if (options.headers.get("authorization") !== "Bearer synthetic-properties") {
          return new Response(null, { status: 400 });
        }
        const query = options.body ? JSON.parse(options.body).query : "";
        if (url.hostname === "accounts.api.cj.com") {
          if (!query.includes('publisherId: "991"')) return new Response(null, { status: 400 });
          const statusMatch = /status: (\\w+)/.exec(query);
          const status = statusMatch ? statusMatch[1] : "ACTIVE";
          const ids = { ACTIVE: "992", ARCHIVED: "993", TERMINATED: "994" };
          return Response.json({ data: { promotionalProperties: { totalCount: 1, resultList: [
            { id: ids[status] || "992", publisherId: "991", name: "Example", status, isPrimary: true,
              propertyTypeDetails: { type: "WEBSITE" } },
          ] } } });
        }
        if (url.hostname === "commissions.api.cj.com") {
          if (!query.includes('forPublishers: ["991"]')) return new Response(null, { status: 400 });
          return Response.json({ data: { publisherCommissions: {
            count: 0, payloadComplete: true, maxCommissionId: null, records: [],
          } } });
        }
        if (url.hostname === "graph.cj.com") {
          return Response.json({ data: { itemList: { id: "61273", name: "Venlo-NL",
            items: { nextPage: null, records: [{ sku: "A1", name: "Item A" }] } } } });
        }
        if (url.hostname === "link-search.api.cj.com") {
          if (url.searchParams.get("advertiser-ids") === "555") {
            return new Response('<cj-api><links total-matched="1" records-returned="1" page-number="1"><link>' +
              '<link-id>999</link-id><advertiser-id>555</advertiser-id><advertiser-name>Example</advertiser-name>' +
              '<relationship-status>joined</relationship-status><allow-deep-linking>true</allow-deep-linking>' +
              '<seven-day-epc>1.00</seven-day-epc><three-month-epc>2.00</three-month-epc>' +
              '<destination>https://www.example.com/</destination>' +
              '<clickUrl>https://www.tkqlhce.com/click-992-999</clickUrl></link></links></cj-api>');
          }
          return new Response('<cj-api><links total-matched="0" records-returned="0" page-number="1"/></cj-api>');
        }
        if (url.hostname === "advertiser-lookup.api.cj.com") {
          return new Response('<cj-api><advertisers total-matched="0" records-returned="0" page-number="1"/></cj-api>');
        }
        if (url.hostname === "programs.api.cj.com") {
          return Response.json({ data: { publisher: { contracts: { totalCount: 0, count: 0, resultList: [] } } } });
        }
        if (url.hostname === "ads.api.cj.com") {
          if (query.includes("productFeeds(")) {
            return Response.json({ data: { productFeeds: { totalCount: 0, count: 0, resultList: [] } } });
          }
          if (query.includes("shoppingProducts(")) {
            return Response.json({ data: { shoppingProducts: { totalCount: 1, count: 1, resultList: [{ id: "p1" }] } } });
          }
          if (query.includes("products(")) {
            return Response.json({ data: { products: { totalCount: 1, count: 1, nextPage: null, resultList: [{ id: "p1" }] } } });
          }
        }
        return new Response(null, { status: 400 });
      };
    `);
    const env = { PATH: process.env.PATH, CJ_PERSONAL_ACCESS_TOKEN: "synthetic-properties" };
    const child = spawn(process.execPath, ["--import", mock, join(root, "dist/server.js")], { cwd: fixture, env });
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
      "cj_analyze_earnings", "cj_build_deep_link", "cj_get_commissions", "cj_get_item_list", "cj_get_program_terms",
      "cj_list_product_feeds", "cj_list_promotional_properties", "cj_lookup_advertisers", "cj_search_links", "cj_search_products",
    ]);
    for (const tool of result.tools) {
      assert.deepEqual(tool.annotations,
        { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });
      assert.ok(typeof tool.title === "string" && tool.title.length > 0, tool.name + " title");
      assert.equal(tool.outputSchema?.type, "object", tool.name + " outputSchema");
    }
    if (process.env.CJ_SCHEMA_OUTPUT) {
      for (const tool of result.tools) {
        await writeFile(join(process.env.CJ_SCHEMA_OUTPUT, tool.name + ".json"), JSON.stringify(tool));
      }
    }
    const properties = await rpc("tools/call", {
      ...meta, name: "cj_list_promotional_properties", arguments: { publisherId: "991" },
    });
    assert.ok(!properties.isError, JSON.stringify(properties));
    assert.equal(properties.structuredContent.properties[0].id, "992");
    assert.deepEqual(properties.structuredContent, JSON.parse(properties.content[0].text));
    const calls = [
      ["cj_get_commissions", { publisherIds: ["991"] }, output => assert.equal(output.count, 0)],
      ["cj_search_links", { websiteId: "992" }, output => assert.deepEqual(output.links, [])],
      ["cj_list_product_feeds", { companyId: "991" }, output => assert.deepEqual(output.resultList, [])],
      ["cj_search_products", { companyId: "991", websiteId: "992" }, output => assert.equal(output.products[0].id, "p1")],
      ["cj_search_products", { companyId: "991", websiteId: "992", paginationMode: "cursor" },
        output => assert.equal(output.nextPageToken, null)],
      ["cj_search_products", { companyId: "991", websiteIds: ["992", "993"] },
        output => assert.equal(output.propertyPages.length, 2)],
      ["cj_lookup_advertisers", { requestorCid: "991" }, output => assert.deepEqual(output.advertisers, [])],
      ["cj_list_promotional_properties", { publisherId: "991", all: true },
        output => assert.deepEqual(output.propertyIds, ["992", "993", "994"])],
      ["cj_get_program_terms", { publisherId: "991" },
        output => { assert.deepEqual(output.terms, []); assert.equal(output.termRowCount, 0); }],
      ["cj_analyze_earnings", { publisherIds: ["991"] },
        output => { assert.equal(output.totalRecordsAggregated, 0); assert.deepEqual(output.groups, []); }],
      ["cj_get_item_list", { itemListId: "61273" },
        output => { assert.equal(output.items[0].sku, "A1"); assert.equal(output.itemListName, "Venlo-NL"); }],
      ["cj_build_deep_link", { advertiserId: "555", websiteId: "992", destinationUrl: "https://www.example.com/item", sid: "camp-1" },
        output => {
          assert.equal(output.baseLinkId, "999");
          assert.ok(output.deepLinkUrl.includes("camp-1"));
          assert.ok(output.deepLinkUrl.includes("url="));
        }],
    ];
    for (const [name, args, check] of calls) {
      const result = await rpc("tools/call", { ...meta, name, arguments: args });
      assert.ok(!result.isError, name + " " + JSON.stringify(result));
      assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
      check(result.structuredContent);
    }
    // Hidden write tools must reject calls when CJ_ENABLE_WRITES is off (default env).
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call",
      params: { ...meta, name: "cj_create_promotional_property", arguments: { name: "X", dryRun: true } } }) + "\n");
    const hidden = JSON.parse((await lines.next()).value);
    assert.ok(hidden.error || hidden.result?.isError, JSON.stringify(hidden));
    // MCP SDK 2.6.0 (#2492): schema-invalid spec-method params return -32602 Invalid params.
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call",
      params: { ...meta, name: 123 } }) + "\n");
    const invalidParams = JSON.parse((await lines.next()).value);
    assert.equal(invalidParams.id, id);
    assert.equal(invalidParams.error?.code, -32602, JSON.stringify(invalidParams));
    if (modern) {
      const oversized = await rpc("tools/call", {
        ...meta, name: "cj_search_products", arguments: { keywords: Array(300).fill("k") },
      });
      assert.equal(oversized.isError, true);
      assert.match(oversized.content[0].text, /maximum of 250 elements/);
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
  assert.equal(response.result.structuredContent.count, 0);
  assert.deepEqual(response.result.structuredContent, JSON.parse(response.result.content[0].text));
  child.stdin.end();
  await once(child, "exit");
});

test("write tools are hidden by default and exposed only with CJ_ENABLE_WRITES=true", { timeout: 8000 }, async t => {
  const fixture = await mkdtemp(join(tmpdir(), "cj-wire-writes-"));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, CJ_PERSONAL_ACCESS_TOKEN: "synthetic-properties", CJ_ENABLE_WRITES: "true" };
  const child = spawn(process.execPath, [join(root, "dist/server.js")], { cwd: fixture, env });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"gate","version":"1.0.0"}}}\n');
  const init = JSON.parse((await lines.next()).value);
  assert.equal(init.id, 1);
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
  const frame = JSON.parse((await lines.next()).value);
  assert.equal(frame.id, 2);
  const tools = frame.result.tools;
  assert.equal(tools.length, 12);
  const writes = tools.filter(tool => tool.annotations.readOnlyHint === false);
  assert.deepEqual(writes.map(tool => tool.name).sort(),
    ["cj_create_promotional_property", "cj_update_promotional_property"]);
  const byName = Object.fromEntries(tools.map(tool => [tool.name, tool]));
  assert.equal(byName.cj_create_promotional_property.annotations.idempotentHint, false);
  assert.equal(byName.cj_update_promotional_property.annotations.destructiveHint, true);
  assert.equal(byName.cj_update_promotional_property.annotations.idempotentHint, true);
  assert.ok(tools.filter(tool => !writes.includes(tool)).every(tool => tool.annotations.readOnlyHint === true));
  // Wire-level dry-run call: validates outputSchema at runtime without any CJ write.
  child.stdin.write('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"cj_create_promotional_property","arguments":{"publisherId":"991","name":"Gate Site","websiteUrl":"https://example.com","dryRun":true}}}\n');
  const callFrame = JSON.parse((await lines.next()).value);
  assert.equal(callFrame.id, 3);
  assert.ok(!callFrame.result?.isError, JSON.stringify(callFrame));
  assert.equal(callFrame.result.structuredContent.dryRun, true);
  assert.equal(callFrame.result.structuredContent.mutationInput.name, "Gate Site");
  child.stdin.end();
  await once(child, "exit");
});
