import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function cli(args, project = root, imports = []) {
  const child = spawnSync(process.execPath, [...imports, join(project, "dist/cli.js"), ...args], {
    cwd: tmpdir(), env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 5000,
  });
  assert.ifError(child.error);
  return child;
}

test("CJ CLI help and version work without credentials", () => {
  const result = cli([]);
  assert.equal(result.status, 0, result.stderr);
  for (const command of ["commissions", "links", "feeds", "products", "advertisers"]) {
    assert.match(result.stdout, new RegExp(command));
  }
  const help = cli(["products", "--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--keywords.*repeat/);
  assert.match(help.stdout, /--no-include-link-code/);
  const version = cli(["--version"]);
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout, /^\d+\.\d+\.\d+\n$/);
});

test("CJ CLI rejects unknown commands, flags, invalid numbers and conflicting switches", () => {
  for (const args of [
    ["unknown"], ["products", "--unrecognized"],
    ["products", "--limit", "zero"], ["products", "--limit", "0"],
    ["products", "--include-link-code", "--no-include-link-code"],
  ]) {
    const result = cli(args);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.length > 0);
  }
});

test("CJ CLI shares project env, query handling and JSON output for all five commands", async t => {
  const project = await mkdtemp(join(tmpdir(), "cj-cli-test-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  await cp(join(root, "dist"), join(project, "dist"), { recursive: true });
  await cp(join(root, "package.json"), join(project, "package.json"));
  await symlink(join(root, "node_modules"), join(project, "node_modules"), "dir");
  await writeFile(join(project, ".env"), "CJ_PUBLISHER_CID=991\nCJ_WEBSITE_PID=992\nCJ_PERSONAL_ACCESS_TOKEN=synthetic-cli\n", { mode: 0o600 });
  const mock = join(project, "mock.mjs");
  function fakeFetch(url, options) {
    if (options.headers.get("authorization") !== "Bearer synthetic-cli") return Promise.resolve(new Response(null, { status: 401 }));
    if (url.hostname === "link-search.api.cj.com") {
      if (url.searchParams.get("website-id") !== "992" || url.searchParams.get("allow-deep-linking") !== "false") {
        return Promise.resolve(new Response(null, { status: 400 }));
      }
      return Promise.resolve(new Response('<cj-api><links total-matched="0" records-returned="0" page-number="1"/></cj-api>'));
    }
    if (url.hostname === "advertiser-lookup.api.cj.com") {
      if (url.searchParams.get("requestor-cid") !== "991") return Promise.resolve(new Response(null, { status: 400 }));
      return Promise.resolve(new Response('<cj-api><advertisers total-matched="0" records-returned="0" page-number="1"/></cj-api>'));
    }
    const query = JSON.parse(options.body).query;
    if (query.includes('forPublishers: ["991"]')) {
      return Promise.resolve(Response.json({ data: { publisherCommissions: {
        count: 0, payloadComplete: true, maxCommissionId: null, records: [],
      } } }));
    }
    if (query.includes('productFeeds(companyId: "991"')) {
      return Promise.resolve(Response.json({ data: { productFeeds: { totalCount: 0, count: 0, resultList: [] } } }));
    }
    if (query.includes('companyId: "991"') && query.includes('keywords: ["backpack","carry-on"]') &&
        query.includes('limit: 2') && query.includes('linkCode(pid: "992")')) {
      return Promise.resolve(Response.json({ data: { shoppingProducts: { totalCount: 0, count: 0, resultList: [] } } }));
    }
    return Promise.resolve(new Response(null, { status: 400 }));
  }
  await writeFile(mock, "globalThis.fetch = " + fakeFetch.toString());
  for (const [args, outputKey] of [
    [["commissions"], "records"],
    [["links", "--no-allow-deep-linking"], "links"],
    [["feeds"], "resultList"],
    [["products", "--keywords", "backpack", "--keywords", "carry-on", "--limit", "2", "--pretty"], "products"],
    [["advertisers"], "advertisers"],
  ]) {
    const result = cli(args, project, ["--import", mock]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout)[outputKey], []);
    if (args.includes("--pretty")) assert.ok(result.stdout.includes("\n  "));
  }
  const failure = cli(["products", "--keywords", "no match"], project, ["--import", mock]);
  assert.equal(failure.status, 1, failure.stderr);
  assert.equal(failure.stdout, "");
  assert.match(failure.stderr, /HTTP 400/);
  assert.doesNotMatch(failure.stderr, /synthetic-cli/);
});
