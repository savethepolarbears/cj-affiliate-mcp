import assert from "node:assert/strict";
import test from "node:test";
import { analyzeEarnings, buildDeepLink, deepLinkInput, earningsReportInput, getItemList, itemListInput } from "../dist/analytics.js";

process.env.CJ_PERSONAL_ACCESS_TOKEN = "synthetic-analytics";
process.env.CJ_PUBLISHER_CID = "101";
process.env.CJ_WEBSITE_PID = "202";

const commissionBatch = records => Response.json({
  data: { publisherCommissions: { count: records.length, payloadComplete: true, maxCommissionId: null, records } },
});
const rec = (overrides = {}) => ({
  commissionId: "1", orderId: "o1", original: true, actionStatus: "new",
  advertiserId: "555", advertiserName: "Example Travel", websiteId: "202", websiteName: "Site",
  clickDate: "2026-10-02T00:00:00Z", eventDate: "2026-10-03T00:00:00Z",
  postingDate: "2026-10-03T01:00:00Z", lockingDate: "2026-11-10T00:00:00Z",
  pubCommissionAmountUsd: "10.00", saleAmountUsd: "100.00", pubCommissionAmountPubCurrency: "9.00",
  clickReferringURL: "https://example.test/post?utm_source=x#frag",
  ...overrides,
});

test("analyzeEarnings chunks a 90-day window into <=31-day calls and groups by referringUrl", async t => {
  const windows = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const { query } = JSON.parse(options.body);
    const since = /sincePostingDate: "([^"]+)"/.exec(query)?.[1];
    windows.push(since);
    assert.doesNotMatch(query, /verticalAttributes/);
    assert.doesNotMatch(query, /items \{/);
    return commissionBatch([rec()]);
  });
  const report = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101"], sinceDate: "2026-10-01T00:00:00Z", beforeDate: "2026-12-30T00:00:00Z",
    groupBy: "referringUrl", maxBatches: 10,
  }));
  assert.equal(windows.length, 3);
  assert.deepEqual(windows, ["2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z", "2026-12-02T00:00:00Z"]);
  assert.equal(report.window.complete, true);
  assert.equal(report.window.apiCallsUsed, 3);
  assert.equal(report.window.chunksPlanned, 3);
  // Same commissionId in every chunk window is deduplicated server-side by the engine.
  assert.equal(report.totalRecordsAggregated, 1);
  assert.equal(report.groups[0].key, "https://example.test/post");
  assert.equal(report.groups[0].netCommissionUsd, "10.00");
  assert.equal(report.groups[0].effectiveCommissionRatePct, "10.00");
  assert.equal(report.groups[0].medianClickToConversionHours, 24);
  assert.equal(report.summaryTotalsUsd.payoutPipelineUsd.newUnconfirmedUsd, "10.00");
});

test("analyzeEarnings honors maxBatches truncation and dedupes cursor repeats", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => commissionBatch([rec()]));
  const report = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101"], sinceDate: "2026-10-01T00:00:00Z", beforeDate: "2026-12-30T00:00:00Z", maxBatches: 1,
  }));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(report.window.truncatedByMaxBatches, true);
  assert.equal(report.window.complete, false);
  await assert.rejects(
    analyzeEarnings(earningsReportInput.parse({ sinceDate: "2026-01-01T00:00:00Z", beforeDate: "2027-06-01T00:00:00Z" })),
    /366 days/);
});

test("analyzeEarnings separates reversals and reports correction reasons", async t => {
  t.mock.method(globalThis, "fetch", async () => commissionBatch([
    rec({ commissionId: "1" }),
    rec({ commissionId: "2", original: false, correctionReason: "RETURNED_MERCHANDISE", pubCommissionAmountUsd: "-10.00", saleAmountUsd: "-100.00", actionStatus: "closed" }),
  ]));
  const report = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101"], sinceDate: "2026-10-01T00:00:00Z", beforeDate: "2026-10-10T00:00:00Z", groupBy: "advertiser",
  }));
  assert.equal(report.groups[0].grossOriginalCommissionUsd, "10.00");
  assert.equal(report.groups[0].adjustmentsCommissionUsd, "-10.00");
  assert.equal(report.groups[0].netCommissionUsd, "0.00");
  assert.equal(report.groups[0].reversalRatePct, "100.00");
  assert.deepEqual(report.correctionReasonsBreakdown, {
    RETURNED_MERCHANDISE: { count: 1, adjustmentsCommissionUsd: "-10.00" },
  });
});

test("getItemList uses CJ's PositiveInt/PageToken variable types and pages by token", async t => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.toString(), "https://graph.cj.com/publishers");
    bodies.push(JSON.parse(options.body));
    return Response.json({ data: { itemList: {
      id: "61273", name: "Venlo-NL",
      items: { nextPage: "tok-2", records: [{ sku: "A1", name: "Item A" }] },
    } } });
  });
  const page = await getItemList(itemListInput.parse({ itemListId: "61273", pageSize: 1 }));
  assert.match(bodies[0].query, /\$pageSize: PositiveInt!/);
  assert.match(bodies[0].query, /\$page: PageToken/);
  assert.deepEqual(bodies[0].variables, { itemListId: "61273", pageSize: 1, page: null });
  assert.equal(page.items[0].sku, "A1");
  assert.equal(page.nextPageToken, "tok-2");
  await assert.rejects(getItemList(itemListInput.parse({ itemListId: "61273", pageToken: "tok-2" })), /non-advancing/);
});

const linkXml = inner => '<cj-api><links total-matched="1" records-returned="1" page-number="1">' + inner + "</links></cj-api>";
const deepLinkRow = (destination, clickUrl) => linkXml(
  "<link><link-id>999</link-id><advertiser-id>555</advertiser-id><advertiser-name>Example</advertiser-name>" +
  "<allow-deep-linking>true</allow-deep-linking><seven-day-epc>12.50</seven-day-epc><three-month-epc>20.00</three-month-epc>" +
  "<destination>" + destination + "</destination><clickUrl>" + clickUrl + "</clickUrl></link>");

test("buildDeepLink appends ?url= to a verified clickUrl and stamps sid", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.searchParams.get("allow-deep-linking"), "true");
    assert.equal(url.searchParams.get("advertiser-ids"), "555");
    return new Response(deepLinkRow("https://www.example.co.uk/", "https://www.tkqlhce.com/click-202-999"));
  });
  const built = await buildDeepLink(deepLinkInput.parse({
    advertiserId: "555", destinationUrl: "https://shop.example.co.uk/item?color=red", sid: "camp-1",
  }));
  assert.equal(built.attributedWebsitePid, "202");
  assert.equal(built.baseLinkId, "999");
  const url = new URL(built.deepLinkUrl);
  assert.equal(url.searchParams.get("url"), "https://shop.example.co.uk/item?color=red");
  assert.equal(url.searchParams.get("sid"), "camp-1");
});

test("buildDeepLink rejects cross-domain and multi-part-suffix lookalike destinations", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    new Response(deepLinkRow("https://www.example.co.uk/", "https://www.tkqlhce.com/click-202-999")));
  await assert.rejects(
    buildDeepLink(deepLinkInput.parse({ advertiserId: "555", destinationUrl: "https://evil.co.uk/item" })),
    /does not match/);
  await assert.rejects(
    buildDeepLink(deepLinkInput.parse({ advertiserId: "555", destinationUrl: "https://example.com/item" })),
    /does not match/);
});

test("cross-device share counts originals only, so a reversed cross-device order stays at 100%", async t => {
  t.mock.method(globalThis, "fetch", async () => commissionBatch([
    rec({ commissionId: "1", isCrossDevice: true }),
    rec({ commissionId: "2", original: false, isCrossDevice: true, pubCommissionAmountUsd: "-10.00", saleAmountUsd: "-100.00" }),
  ]));
  const report = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101"], sinceDate: "2026-10-01T00:00:00Z", beforeDate: "2026-10-10T00:00:00Z", groupBy: "advertiser",
  }));
  assert.equal(report.groups[0].crossDeviceSharePct, "100.00");
});

test("analyzeEarnings floors a fractional Date.now() default end to whole seconds", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-11-01T00:00:00.500Z"));
  t.mock.method(globalThis, "fetch", async () => commissionBatch([]));
  const report = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101"], sinceDate: "2026-10-01T00:00:00Z",
  }));
  assert.equal(report.window.chunksPlanned, 1);
  assert.equal(report.window.beforeDate, "2026-11-01T00:00:00Z");
});

test("averageOrderSaleUsd rounds half-up at micro precision", async t => {
  t.mock.method(globalThis, "fetch", async () => commissionBatch([
    rec({ commissionId: "1", saleAmountUsd: "5.000001" }),
    rec({ commissionId: "2", saleAmountUsd: "5.000000" }),
  ]));
  const report = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101"], sinceDate: "2026-10-01T00:00:00Z", beforeDate: "2026-10-10T00:00:00Z", groupBy: "advertiser",
  }));
  assert.equal(report.groups[0].averageOrderSaleUsd, "5.000001");
});

test("publisher-currency totals move out of summaryTotalsUsd and null out for mixed publishers", async t => {
  t.mock.method(globalThis, "fetch", async () => commissionBatch([
    rec({ commissionId: "1", publisherId: "101" }),
  ]));
  const single = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101"], sinceDate: "2026-10-01T00:00:00Z", beforeDate: "2026-10-10T00:00:00Z",
  }));
  assert.equal("netCommissionPubCurrency" in single.summaryTotalsUsd, false);
  assert.equal(single.summaryTotalsPubCurrency.netCommissionPubCurrency, "9.00");

  t.mock.method(globalThis, "fetch", async () => commissionBatch([
    rec({ commissionId: "1", publisherId: "101" }),
    rec({ commissionId: "2", publisherId: "102" }),
  ]));
  const mixed = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101", "102"], sinceDate: "2026-10-01T00:00:00Z", beforeDate: "2026-10-10T00:00:00Z", groupBy: "advertiser",
  }));
  assert.equal(mixed.summaryTotalsPubCurrency, null);
  assert.equal(mixed.groups[0].netCommissionPubCurrency, null);
  assert.equal(mixed.groups[0].netCommissionUsd, "20.00");
});

test("groupBy website falls back to the PID when websiteName is null", async t => {
  t.mock.method(globalThis, "fetch", async () => commissionBatch([
    rec({ websiteId: "202", websiteName: null }),
  ]));
  const report = await analyzeEarnings(earningsReportInput.parse({
    publisherIds: ["101"], sinceDate: "2026-10-01T00:00:00Z", beforeDate: "2026-10-10T00:00:00Z", groupBy: "website",
  }));
  assert.equal(report.groups[0].label, "202");
});

test("getItemList tolerates a null items page on empty lists", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    data: { itemList: { id: "61273", name: "Venlo-NL", items: null } },
  }));
  const page = await getItemList(itemListInput.parse({ itemListId: "61273" }));
  assert.equal(page.count, 0);
  assert.deepEqual(page.items, []);
  assert.equal(page.nextPageToken, null);
});

test("buildDeepLink rejects unlisted ccSLD lookalikes and IP-literal collisions", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    new Response(deepLinkRow("https://merchant.me.uk/", "https://www.tkqlhce.com/click-202-999")));
  await assert.rejects(
    buildDeepLink(deepLinkInput.parse({ advertiserId: "555", destinationUrl: "https://evil.me.uk/item" })),
    /does not match/);
  const ok = await buildDeepLink(deepLinkInput.parse({
    advertiserId: "555", destinationUrl: "https://shop.merchant.me.uk/item",
  }));
  assert.ok(ok.deepLinkUrl.includes("merchant.me.uk"));

  t.mock.method(globalThis, "fetch", async () =>
    new Response(deepLinkRow("https://192.168.1.1/", "https://www.tkqlhce.com/click-202-999")));
  await assert.rejects(
    buildDeepLink(deepLinkInput.parse({ advertiserId: "555", destinationUrl: "https://10.0.1.1/item" })),
    /does not match/);
});

test("buildDeepLink matches across all candidates for multi-domain advertisers", async t => {
  const twoLinks = linkXml(
    "<link><link-id>111</link-id><advertiser-id>555</advertiser-id><relationship-status>joined</relationship-status>" +
    "<allow-deep-linking>true</allow-deep-linking><destination>https://merchant.co.uk/</destination>" +
    "<clickUrl>https://www.tkqlhce.com/click-202-111</clickUrl></link>" +
    "<link><link-id>222</link-id><advertiser-id>555</advertiser-id><relationship-status>joined</relationship-status>" +
    "<allow-deep-linking>true</allow-deep-linking><destination>https://merchant.com/</destination>" +
    "<clickUrl>https://www.tkqlhce.com/click-202-222</clickUrl></link>");
  t.mock.method(globalThis, "fetch", async () => new Response(twoLinks.replace('total-matched="1" records-returned="1"', 'total-matched="2" records-returned="2"')));
  const built = await buildDeepLink(deepLinkInput.parse({
    advertiserId: "555", destinationUrl: "https://merchant.com/item",
  }));
  assert.equal(built.baseLinkId, "222");
});

test("buildDeepLink rejects notjoined links, userinfo destinations, and malformed clickUrls", async t => {
  assert.throws(() => deepLinkInput.parse({
    advertiserId: "555", destinationUrl: "https://evil.com@merchant.com/item",
  }), /embedded credentials/);
  t.mock.method(globalThis, "fetch", async () => new Response(linkXml(
    "<link><link-id>999</link-id><advertiser-id>555</advertiser-id><relationship-status>notjoined</relationship-status>" +
    "<allow-deep-linking>true</allow-deep-linking><destination>https://merchant.com/</destination>" +
    "<clickUrl>https://www.tkqlhce.com/click-202-999</clickUrl></link>")));
  await assert.rejects(
    buildDeepLink(deepLinkInput.parse({ advertiserId: "555", destinationUrl: "https://merchant.com/x" })),
    /No active deep-link-enabled/);
  t.mock.method(globalThis, "fetch", async () => new Response(deepLinkRow("https://merchant.com/", "not a url")));
  await assert.rejects(
    buildDeepLink(deepLinkInput.parse({ advertiserId: "555", destinationUrl: "https://merchant.com/x" })),
    error => error.kind === "upstream" && /unparseable tracking/.test(error.message));
});

test("buildDeepLink rejects advertisers without a deep-link-enabled link", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(linkXml(
    "<link><link-id>999</link-id><allow-deep-linking>false</allow-deep-linking>" +
    "<destination>https://www.example.com/</destination><clickUrl>https://www.tkqlhce.com/click-202-999</clickUrl></link>")));
  await assert.rejects(
    buildDeepLink(deepLinkInput.parse({ advertiserId: "555", destinationUrl: "https://www.example.com/x" })),
    /No active deep-link-enabled/);
});
