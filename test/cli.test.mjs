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
  for (const command of ["commissions", "links", "feeds", "products", "advertisers", "properties", "terms",
    "report", "deeplink", "item-list", "create-property", "update-property"]) {
    assert.match(result.stdout, new RegExp(command));
  }
  const help = cli(["products", "--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--keywords.*repeat/);
  assert.match(help.stdout, /--no-include-link-code/);
  const version = cli(["--version"]);
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout, /^\d+\.\d+\.\d+\n$/);
  assert.match(result.stdout, /create-property {2,}Create a CJ promotional property/);
  assert.match(result.stdout, /update-property {2,}Update a CJ promotional property/);
  assert.match(result.stdout, /doctor {2,}Verify.*--offline/);
  const doctor = cli(["doctor", "--help"]);
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.match(doctor.stdout, /--offline.*skip.*CJ/i);
});

test("CJ CLI surfaces the exact unknown flag name", () => {
  const result = cli(["links", "--advertiser-id", "joined"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown option '--advertiser-id'\. Run cj links --help\./);
});

test("CJ CLI argument errors omit stray values and unsafe option names", () => {
  for (const [command, ...args] of [
    ["doctor", "--offline", "synthetic-private"],
    ["links", "--", "synthetic-private"],
    ["doctor", "--bad\nsynthetic-private"],
    ["products", "--unknown=synthetic-private"],
  ]) {
    const result = cli([command, ...args]);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /synthetic-private/);
    assert.ok(result.stderr.endsWith("Run cj " + command + " --help.\n"));
  }
});

test("CJ CLI resolves a relative CJ_ENV_FILE against the caller's working directory", async t => {
  const project = await mkdtemp(join(tmpdir(), "cj-cli-envfile-"));
  const caller = await mkdtemp(join(tmpdir(), "cj-cli-caller-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  t.after(() => rm(caller, { recursive: true, force: true }));
  await cp(join(root, "dist"), join(project, "dist"), { recursive: true });
  await cp(join(root, "package.json"), join(project, "package.json"));
  await symlink(join(root, "node_modules"), join(project, "node_modules"), "dir");
  await writeFile(join(caller, "custom.env"), "CJ_PUBLISHER_CID=991\nCJ_PERSONAL_ACCESS_TOKEN=synthetic-envfile\n", { mode: 0o600 });
  const mock = join(project, "mock.mjs");
  await writeFile(mock, `
    globalThis.fetch = async (url, options) => {
      if (options.headers.get("authorization") !== "Bearer synthetic-envfile" ||
          !JSON.parse(options.body).query.includes('forPublishers: ["991"]')) {
        return new Response(null, { status: 400 });
      }
      return Response.json({ data: { publisherCommissions: {
        count: 0, payloadComplete: true, maxCommissionId: null, records: [],
      } } });
    };
  `);
  const child = spawnSync(process.execPath, ["--import", mock, join(project, "dist/cli.js"), "commissions"], {
    cwd: caller, env: { PATH: process.env.PATH, CJ_ENV_FILE: "custom.env" }, encoding: "utf8", timeout: 5000,
  });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(JSON.parse(child.stdout).count, 0);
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

test("CJ CLI defaults to unlimited output and honors --max-bytes", async t => {
  const project = await mkdtemp(join(tmpdir(), "cj-cli-maxbytes-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  await cp(join(root, "dist"), join(project, "dist"), { recursive: true });
  await cp(join(root, "package.json"), join(project, "package.json"));
  await symlink(join(root, "node_modules"), join(project, "node_modules"), "dir");
  await writeFile(join(project, ".env"), "CJ_PUBLISHER_CID=991\nCJ_PERSONAL_ACCESS_TOKEN=synthetic-maxbytes\n", { mode: 0o600 });
  const mock = join(project, "mock.mjs");
  await writeFile(mock, `
    globalThis.fetch = async (url, options) => {
      if (options.headers.get("authorization") !== "Bearer synthetic-maxbytes") {
        return new Response(null, { status: 401 });
      }
      const rows = [0, 1, 2].map(index => ({ id: "p" + index, description: "x".repeat(300) }));
      return Response.json({ data: { shoppingProducts: { totalCount: 3, count: 3, resultList: rows } } });
    };
  `);
  const unlimited = cli(["products", "--limit", "3"], project, ["--import", mock]);
  assert.equal(unlimited.status, 0, unlimited.stderr);
  const unlimitedPage = JSON.parse(unlimited.stdout);
  assert.equal(unlimitedPage.products.length, 3);
  assert.equal(unlimitedPage.nextRowOffset, null);
  const bounded = cli(["products", "--limit", "3", "--max-bytes", "700"], project, ["--import", mock]);
  assert.equal(bounded.status, 0, bounded.stderr);
  const boundedPage = JSON.parse(bounded.stdout);
  assert.ok(boundedPage.products.length < 3);
  assert.ok(boundedPage.nextRowOffset !== null);
  assert.ok(Buffer.byteLength(bounded.stdout) <= 701);
  const invalid = cli(["products", "--max-bytes", "0"], project, ["--import", mock]);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /--max-bytes/);
  const fractional = cli(["products", "--max-bytes", "0.5"], project, ["--import", mock]);
  assert.equal(fractional.status, 2);
  assert.match(fractional.stderr, /--max-bytes must be a positive integer\./);
  assert.match(cli(["products", "--help"]).stdout, /--max-bytes <number>/);
});

test("CJ CLI shares project env, query handling and JSON output for all seven commands", async t => {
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
      if (url.searchParams.get("website-id") !== "992" || url.searchParams.get("allow-deep-linking") !== "false" ||
          url.searchParams.get("targeted-country") !== "NL") {
        return Promise.resolve(new Response(null, { status: 400 }));
      }
      return Promise.resolve(new Response('<cj-api><links total-matched="0" records-returned="0" page-number="1"/></cj-api>'));
    }
    if (url.hostname === "advertiser-lookup.api.cj.com") {
      if (url.searchParams.get("requestor-cid") !== "991") return Promise.resolve(new Response(null, { status: 400 }));
      return Promise.resolve(new Response('<cj-api><advertisers total-matched="0" records-returned="0" page-number="1"/></cj-api>'));
    }
    const query = JSON.parse(options.body).query;
    if (url.hostname === "programs.api.cj.com" &&
        query.includes('contracts(publisherId: "991", limit: 1, offset: 0, filters: {advertiserId: "101"}')) {
      return Promise.resolve(Response.json({ data: { publisher: { contracts: {
        totalCount: 2, count: 1, resultList: [{
          advertiserId: "101", startTime: null, endTime: null, status: "ACTIVE",
          programTerms: { id: "111", name: "Example terms", actionTerms: [{
            id: "1", actionTracker: { id: "2", name: "Online Sale", type: "SALE" },
            referralPeriod: 30, referralOccurrences: 1, lockingMethod: null,
            commissions: [
              { rank: 1, promotionalProperties: [{ id: "992", name: "Example Website" }],
                situation: { id: "99", name: "Example situation" }, rate: { type: "PERCENTAGE", value: "12" } },
              { rank: 2, rate: { type: "PERCENTAGE", value: "5" } },
            ],
          }] },
        }],
      } } } }));
    }
    if (url.hostname === "accounts.api.cj.com" &&
        query.split("{").length !== query.split("}").length) {
      return Promise.resolve(new Response(null, { status: 400 }));
    }
    if (url.hostname === "accounts.api.cj.com") {
      const status = /status: (\w+)/.exec(query)?.[1];
      const offset = Number(/offset: (\d+)/.exec(query)[1]);
      const limit = Number(/limit: (\d+)/.exec(query)[1]);
      const properties = [
        { id: "992", publisherId: "991", status: "ACTIVE", name: "Example Website", isPrimary: true },
        { id: "995", publisherId: "991", status: "ACTIVE", name: "Example", isPrimary: false },
        { id: "993", publisherId: "991", status: "ARCHIVED", name: "Example", isPrimary: false },
        { id: "994", publisherId: "991", status: "TERMINATED", name: "Example", isPrimary: false },
      ].filter(property => !status || property.status === status);
      return Promise.resolve(Response.json({ data: { promotionalProperties: {
        totalCount: properties.length, resultList: properties.slice(offset, offset + limit).map(property => ({
          ...property, propertyTypeDetails: { type: "WEBSITE" },
        })),
      } } }));
    }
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
    [["links", "--no-allow-deep-linking", "--targeted-country", "nl"], "links"],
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
  const properties = cli(["properties", "--limit", "1"], project, ["--import", mock]);
  assert.equal(properties.status, 0, properties.stderr);
  const page = JSON.parse(properties.stdout);
  assert.equal(page.nextOffset, 1);
  assert.equal(page.properties[0].id, "992");
  assert.equal(page.properties[0].propertyType, "WEBSITE");
  const inventory = cli(["properties", "--all", "--limit", "1"], project, ["--import", mock]);
  assert.equal(inventory.status, 0, inventory.stderr);
  const inventoryPage = JSON.parse(inventory.stdout);
  assert.deepEqual(inventoryPage.propertyIds, ["992", "995", "993", "994"]);
  assert.equal(inventoryPage.totalCount, 4);
  assert.equal(inventoryPage.nextRowOffset, null);
  const terms = cli(["terms", "--advertiser-id", "101", "--limit", "1"], project, ["--import", mock]);
  assert.equal(terms.status, 0, terms.stderr);
  const ratePage = JSON.parse(terms.stdout);
  assert.equal(ratePage.nextOffset, 1);
  assert.equal(ratePage.termRowCount, 2);
  assert.equal(ratePage.terms[0].commission.promotionalProperties[0].id, "992");
  assert.equal(ratePage.terms[0].commission.situation.id, "99");
  assert.equal(ratePage.terms[1].commission.rate.value, "5");
  const failure = cli(["products", "--keywords", "no match"], project, ["--import", mock]);
  assert.equal(failure.status, 1, failure.stderr);
  assert.equal(failure.stdout, "");
  assert.match(failure.stderr, /HTTP 400/);
  assert.doesNotMatch(failure.stderr, /synthetic-cli/);
});

test("CJ CLI doctor --offline reports configuration and file mode without printing secrets", async t => {
  const project = await mkdtemp(join(tmpdir(), "cj-cli-doctor-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  await cp(join(root, "dist"), join(project, "dist"), { recursive: true });
  await cp(join(root, "package.json"), join(project, "package.json"));
  await symlink(join(root, "node_modules"), join(project, "node_modules"), "dir");
  await writeFile(join(project, ".env"),
    "CJ_PUBLISHER_CID=991\nCJ_WEBSITE_PID=992\nCJ_PERSONAL_ACCESS_TOKEN=synthetic-doctor\n", { mode: 0o600 });
  const result = cli(["doctor", "--offline", "--pretty"], project);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout);
  assert.match(report.version, /^\d+\.\d+\.\d+$/);
  assert.equal(report.envFile.exists, true);
  assert.equal(report.envFile.explicit, false);
  assert.equal(report.envFile.modeOctal, "600");
  assert.equal(report.envFile.worldReadableWarning, false);
  assert.deepEqual(report.configured, {
    hasPersonalAccessToken: true, hasPublisherCid: true, hasDefaultWebsitePid: true, writesEnabled: false,
  });
  assert.deepEqual(report.apiProbe, { skipped: true });
  assert.doesNotMatch(result.stdout, /synthetic-doctor|Bearer/);
  assert.match(cli([]).stdout, /doctor/);
  const unknown = cli(["doctor", "--unknown-flag"], project);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Unknown option '--unknown-flag'\. Run cj doctor --help\./);
});

test("CJ CLI property writes are dry-run-only by default and exit 3 when the gate blocks a live write", async t => {
  const project = await mkdtemp(join(tmpdir(), "cj-cli-writes-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  await cp(join(root, "dist"), join(project, "dist"), { recursive: true });
  await cp(join(root, "package.json"), join(project, "package.json"));
  await symlink(join(root, "node_modules"), join(project, "node_modules"), "dir");
  await writeFile(join(project, ".env"),
    "CJ_PUBLISHER_CID=991\nCJ_PERSONAL_ACCESS_TOKEN=synthetic-writes\n", { mode: 0o600 });
  const mock = join(project, "mock.mjs");
  await writeFile(mock, `
    globalThis.fetch = async (url, options) => {
      if (options.headers.get("authorization") !== "Bearer synthetic-writes") return new Response(null, { status: 401 });
      const body = JSON.parse(options.body);
      if (!body.query.includes("createPromotionalProperty")) return new Response(null, { status: 400 });
      if (body.variables?.input?.name !== "Test Site") return new Response(null, { status: 400 });
      return Response.json({ data: { createPromotionalProperty: { id: "777", name: "Test Site", status: "ACTIVE" } } });
    };
  `);
  const dryRun = cli(["create-property", "--name", "Test Site", "--website-url", "https://example.test", "--dry-run"], project, ["--import", mock]);
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.equal(JSON.parse(dryRun.stdout).dryRun, true);
  const blocked = cli(["create-property", "--name", "Test Site", "--website-url", "https://example.test"], project, ["--import", mock]);
  assert.equal(blocked.status, 3, blocked.stderr);
  assert.match(blocked.stderr, /CJ_ENABLE_WRITES/);
  const live = cli(["create-property", "--name", "Test Site", "--website-url", "https://example.test", "--enable-writes"], project, ["--import", mock]);
  assert.equal(live.status, 0, live.stderr);
  assert.equal(JSON.parse(live.stdout).created.id, "777");
  assert.match(cli(["create-property", "--help"], project).stdout, /--enable-writes/);
  const readOnlyFlag = cli(["products", "--enable-writes"], project, ["--import", mock]);
  assert.equal(readOnlyFlag.status, 2, readOnlyFlag.stderr);
  assert.match(readOnlyFlag.stderr, /Unknown option '--enable-writes'/);
});

test("CJ CLI doctor maps a live auth probe failure to exit 3", async t => {
  const project = await mkdtemp(join(tmpdir(), "cj-cli-doctor-auth-"));
  t.after(() => rm(project, { recursive: true, force: true }));
  await cp(join(root, "dist"), join(project, "dist"), { recursive: true });
  await cp(join(root, "package.json"), join(project, "package.json"));
  await symlink(join(root, "node_modules"), join(project, "node_modules"), "dir");
  await writeFile(join(project, ".env"),
    "CJ_PUBLISHER_CID=991\nCJ_PERSONAL_ACCESS_TOKEN=synthetic-doctor-auth\n", { mode: 0o600 });
  const mock = join(project, "mock.mjs");
  await writeFile(mock, "globalThis.fetch = async () => new Response(null, { status: 401 });");
  const result = cli(["doctor"], project, ["--import", mock]);
  assert.equal(result.status, 3, result.stderr);
  assert.equal(JSON.parse(result.stdout).apiProbe.ok, false);
});
