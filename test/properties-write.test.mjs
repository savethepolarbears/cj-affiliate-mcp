import assert from "node:assert/strict";
import test from "node:test";
import { createPromotionalProperty, createPropertyInput, updatePromotionalProperty, updatePropertyInput } from "../dist/properties-write.js";
import { writesEnabled } from "../dist/config.js";

process.env.CJ_PERSONAL_ACCESS_TOKEN = "synthetic-writes";
process.env.CJ_PUBLISHER_CID = "101";
delete process.env.CJ_ENABLE_WRITES;

test("writes are disabled by default and the CLI override enables them", () => {
  assert.equal(writesEnabled(), false);
  assert.equal(writesEnabled(true), true);
  process.env.CJ_ENABLE_WRITES = "true";
  try {
    assert.equal(writesEnabled(), true);
  } finally {
    delete process.env.CJ_ENABLE_WRITES;
  }
});

test("dry-run create returns the exact mutation input without any network call", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("must not fetch"); });
  const preview = await createPromotionalProperty(createPropertyInput.parse({
    name: "Test Site", websiteUrl: "https://example.test", tags: ["travel", "travel"],
    secondaryModels: ["COUPON_DEAL"], dryRun: true,
  }));
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.mutationInput.publisherId, "101");
  assert.deepEqual(preview.mutationInput.propertyTypeDetails, { type: "WEBSITE", websiteUrl: "https://example.test" });
  assert.deepEqual(preview.mutationInput.promotionalModels, [
    { type: "CONTENT_BLOG_MEDIA", isPrimary: true }, { type: "COUPON_DEAL", isPrimary: false },
  ]);
  assert.deepEqual(preview.mutationInput.tags, [{ name: "travel" }]);
});

test("live create is blocked by the write gate with an auth-kind error before any fetch", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("must not fetch"); });
  await assert.rejects(
    createPromotionalProperty(createPropertyInput.parse({ name: "Test Site", websiteUrl: "https://example.test" })),
    error => error.kind === "auth" && /CJ_ENABLE_WRITES/.test(error.message));
  assert.equal(fetch.mock.callCount(), 0);
});

test("live create sends a parameterized mutation once writes are enabled", async t => {
  let body = null;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    body = JSON.parse(options.body);
    return Response.json({ data: { createPromotionalProperty: { id: "777", name: "Test Site", status: "ACTIVE" } } });
  });
  const created = await createPromotionalProperty(
    createPropertyInput.parse({ name: "Test Site", websiteUrl: "https://example.test" }), true);
  assert.equal(created.dryRun, false);
  assert.equal(created.created.id, "777");
  assert.match(body.query, /mutation CreatePromotionalProperty\(\$input: CreatePromotionalPropertyInput!\)/);
  assert.equal(body.variables.input.name, "Test Site");
});

test("create requires type-specific details", async t => {
  await assert.rejects(
    createPromotionalProperty(createPropertyInput.parse({ name: "X", propertyType: "SOCIAL_MEDIA", dryRun: true })),
    /socialMediaPlatform/);
  await assert.rejects(
    createPromotionalProperty(createPropertyInput.parse({ name: "X", propertyType: "OTHER", dryRun: true })),
    /typeDescription/);
});

test("update dry-run merges over the fetched property and converts email strings to numbers", async t => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({ data: { promotionalProperty: {
      id: "555", publisherId: "101", name: "Newsletter", description: "News", status: "ACTIVE", isPrimary: false,
      tags: [{ name: "deals" }],
      promotionalModels: [{ type: "CONTENT_BLOG_MEDIA", description: null, isPrimary: true }],
      propertyTypeDetails: { type: "EMAIL", emailAddress: "news@example.test", emailMailingListSize: "2500", emailOpenRate: "18.5" },
    } } });
  });
  const preview = await updatePromotionalProperty(updatePropertyInput.parse({
    id: "555", name: "Newsletter 2", dryRun: true,
  }));
  assert.equal(bodies.length, 1);
  assert.match(bodies[0].query, /promotionalProperty\(id: \$id\)/);
  assert.deepEqual(bodies[0].variables, { id: "555" });
  assert.equal(preview.dryRun, true);
  assert.equal(preview.previous.name, "Newsletter");
  assert.equal(preview.mutationInput.name, "Newsletter 2");
  assert.deepEqual(preview.mutationInput.propertyTypeDetails, {
    type: "EMAIL", emailAddress: "news@example.test", emailMailingListSize: 2500, emailOpenRate: 18.5,
  });
  assert.deepEqual(preview.mutationInput.tags, [{ name: "deals" }]);
});

const mockCurrentProperty = (t, property) => t.mock.method(globalThis, "fetch", async () =>
  Response.json({ data: { promotionalProperty: property } }));
const baseProperty = overrides => ({
  id: "555", publisherId: "101", name: "Site", description: "Desc", status: "ACTIVE", isPrimary: false,
  tags: [{ name: "travel" }],
  promotionalModels: [
    { type: "CONTENT_BLOG_MEDIA", description: null, isPrimary: true },
    { type: "COUPON_DEAL", description: null, isPrimary: false },
    { type: "INFLUENCER", description: null, isPrimary: false },
  ],
  propertyTypeDetails: { type: "WEBSITE", websiteUrl: "https://example.test" },
  ...overrides,
});

test("update merges models independently: secondary-only applies, primary-only preserves secondaries", async t => {
  mockCurrentProperty(t, baseProperty());
  const secondaryOnly = await updatePromotionalProperty(updatePropertyInput.parse({
    id: "555", secondaryModels: ["PAY_PER_CALL"], dryRun: true,
  }));
  assert.deepEqual(secondaryOnly.mutationInput.promotionalModels, [
    { type: "CONTENT_BLOG_MEDIA", isPrimary: true }, { type: "PAY_PER_CALL", isPrimary: false },
  ]);
  const primaryOnly = await updatePromotionalProperty(updatePropertyInput.parse({
    id: "555", primaryModel: "INFLUENCER", dryRun: true,
  }));
  assert.deepEqual(primaryOnly.mutationInput.promotionalModels, [
    { type: "INFLUENCER", isPrimary: true }, { type: "COUPON_DEAL", isPrimary: false },
  ]);
});

test("update preserves an OTHER primary description and accepts a replacement", async t => {
  mockCurrentProperty(t, baseProperty({
    promotionalModels: [
      { type: "OTHER", description: "hand-picked guides", isPrimary: true },
      { type: "COUPON_DEAL", description: null, isPrimary: false },
    ],
  }));
  const preserved = await updatePromotionalProperty(updatePropertyInput.parse({ id: "555", dryRun: true }));
  assert.deepEqual(preserved.mutationInput.promotionalModels[0],
    { type: "OTHER", isPrimary: true, description: "hand-picked guides" });
  const replaced = await updatePromotionalProperty(updatePropertyInput.parse({
    id: "555", primaryModelDescription: "curated picks", dryRun: true,
  }));
  assert.equal(replaced.mutationInput.promotionalModels[0].description, "curated picks");
});

test("update drops empty emailOpenRate instead of coercing it to 0 and skips oversized mailing lists", async t => {
  mockCurrentProperty(t, baseProperty({
    promotionalModels: [{ type: "CONTENT_BLOG_MEDIA", description: null, isPrimary: true }],
    propertyTypeDetails: {
      type: "EMAIL", emailAddress: "news@example.test",
      emailMailingListSize: "9999999999", emailOpenRate: "  ",
    },
  }));
  const preview = await updatePromotionalProperty(updatePropertyInput.parse({ id: "555", dryRun: true }));
  assert.deepEqual(preview.mutationInput.propertyTypeDetails, {
    type: "EMAIL", emailAddress: "news@example.test",
  });
});

test("websiteUrl inputs reject non-HTTP(S) schemes and embedded credentials", () => {
  assert.throws(() => createPropertyInput.parse({ name: "X", websiteUrl: "javascript:alert(1)" }), /HTTP\(S\) URL/);
  assert.throws(() => createPropertyInput.parse({ name: "X", websiteUrl: "https://user:pass@example.test/" }), /HTTP\(S\) URL/);
  assert.throws(() => updatePropertyInput.parse({ id: "555", websiteUrl: "ftp://example.test/" }), /HTTP\(S\) URL/);
  assert.throws(() => createPropertyInput.parse({
    name: "X", propertyType: "EMAIL", emailAddress: "a@example.test", emailMailingListSize: 3_000_000_000,
  }));
});

test("update rejects websiteUrl overrides on non-website properties and unguarded TERMINATED", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { promotionalProperty: {
    id: "555", publisherId: "101", name: "Social", status: "ACTIVE", isPrimary: false,
    tags: [], promotionalModels: [{ type: "INFLUENCER", description: null, isPrimary: true }],
    propertyTypeDetails: { type: "SOCIAL_MEDIA", socialMediaPlatform: "INSTAGRAM", socialMediaHandle: "@x" },
  } } }));
  await assert.rejects(
    updatePromotionalProperty(updatePropertyInput.parse({ id: "555", websiteUrl: "https://example.test", dryRun: true })),
    /only applies to WEBSITE/);
  assert.throws(() => updatePropertyInput.parse({ id: "555", status: "TERMINATED" }), /allowTerminate/);
  assert.doesNotThrow(() => updatePropertyInput.parse({ id: "555", status: "TERMINATED", allowTerminate: true }));
});
