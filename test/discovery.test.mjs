import assert from "node:assert/strict";
import test from "node:test";
import {
  advertisersInput, feedsInput, listProductFeeds, listPromotionalProperties, lookupAdvertisers, productsInput,
  propertiesInput, searchProducts,
} from "../dist/discovery.js";

process.env.CJ_PERSONAL_ACCESS_TOKEN = "synthetic-discovery";
process.env.CJ_PUBLISHER_CID = "100";
process.env.CJ_WEBSITE_PID = "200";

const graph = (name, resultList, totalCount = resultList.length) =>
  Response.json({ data: { [name]: { totalCount, count: resultList.length, resultList } } });
const product = async input => searchProducts(productsInput.parse(input));
const lookup = async input => lookupAdvertisers(advertisersInput.parse(input));
const advertisers = (rows, count, page = 1) => new Response(
  '<cj-api><advertisers total-matched="' + count + '" records-returned="' + count +
  '" page-number="' + page + '">' + rows + "</advertisers></cj-api>",
);

test("discovers feed IDs with the all-vertical CJ root and provider pagination", async t => {
  const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.href, "https://ads.api.cj.com/query");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.get("Authorization"), "Bearer synthetic-discovery");
    const { query } = JSON.parse(options.body);
    assert.match(query, /productFeeds\(companyId: "100", partnerIds: \["007"\], limit: 2, offset: 1\)/);
    assert.match(query, /adId feedName advertiserId .*productCount currency language sourceFeedType lastUpdated/);
    return graph("productFeeds", [{ adId: "010", feedName: "Example", productCount: 5, currency: "USD" }], 10);
  });
  const page = await listProductFeeds(feedsInput.parse({ partnerIds: ["007"], limit: 2, offset: 1 }));
  assert.equal(page.resultList[0].adId, "010");
  assert.equal(page.nextOffset, 2);
  assert.equal(mock.mock.callCount(), 1);
});

test("serializes Shopping inputs as typed literals and uses the selected promotional property", async t => {
  const mock = t.mock.method(globalThis, "fetch", async (_, options) => {
    const query = JSON.parse(options.body).query;
    assert.match(query, /companyId: "123"/);
    assert.match(query, /keywords: \["backpack","carry-on"\]/);
    assert.match(query, /partnerIds: \["40"\], adIds: \["50"\]/);
    assert.match(query, /gtin: "001234567890", advertiserCountries: \["NL"\], serviceableAreas: \["NL"\]/);
    assert.match(query, /partnerStatus: NOT_JOINED, availability: IN_STOCK/);
    assert.match(query, /lowPrice: 1.5, highPrice: 100, currency: "EUR"/);
    assert.match(query, /price \{ amount currency \} salePrice \{ amount currency \}/);
    assert.match(query, /mpn linkCode\(pid: "456"\) \{ clickUrl \}/);
    return graph("shoppingProducts", [{
      id: "sku-1", price: { amount: "1.50", currency: "EUR" },
      linkCode: { clickUrl: "https://example.test/affiliate" },
    }]);
  });
  const page = await product({ companyId: "123", websiteId: "456", keywords: ["backpack", "carry-on"],
    partnerIds: ["40"], adIds: ["50"], partnerStatus: "NOT_JOINED", availability: "IN_STOCK",
    gtin: "001234567890", advertiserCountries: ["nl"], serviceableAreas: ["NL"],
    lowPrice: 1.5, highPrice: 100, currency: "EUR", extraFields: ["mpn", "mpn"] });
  assert.equal(page.attributedWebsitePid, "456");
  assert.equal(page.products[0].price.amount, "1.50");
  assert.equal(page.products[0].linkCode.clickUrl, "https://example.test/affiliate");
  assert.equal(mock.mock.callCount(), 1);
});

test("validates pagination and prices before fetch and attaches links only with an available PID", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => graph("shoppingProducts", [], 10_000));
  await assert.rejects(product({ offset: 9999, limit: 2 }), /10000/);
  await assert.rejects(product({ lowPrice: 2, highPrice: 1 }), /highPrice/);
  await assert.rejects(product({ keywords: "bags" }));
  await assert.rejects(product({ extraFields: ["seller { name }"] }));
  assert.equal(fetch.mock.callCount(), 0);
  const last = await product({ offset: 9999, limit: 1 });
  assert.equal(last.attributedWebsitePid, "200");
  assert.equal(last.nextOffset, null);
  assert.match(JSON.parse(fetch.mock.calls[0].arguments[1].body).query, /linkCode\(pid: "200"\)/);
  const disabled = await product({ includeLinkCode: false, websiteId: "300" });
  assert.equal(disabled.attributedWebsitePid, null);
  assert.doesNotMatch(JSON.parse(fetch.mock.calls[1].arguments[1].body).query, /linkCode/);
  const previous = process.env.CJ_WEBSITE_PID;
  delete process.env.CJ_WEBSITE_PID;
  try {
    assert.equal((await product({})).attributedWebsitePid, null);
    assert.doesNotMatch(JSON.parse(fetch.mock.calls[2].arguments[1].body).query, /linkCode/);
  } finally {
    process.env.CJ_WEBSITE_PID = previous;
  }
});

test("normalizes Advertiser Lookup singleton XML with item-list rates and leading zeros", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.origin + url.pathname, "https://advertiser-lookup.api.cj.com/v2/advertiser-lookup");
    assert.equal(url.searchParams.get("requestor-cid"), "100");
    assert.equal(url.searchParams.get("advertiser-ids"), "joined");
    assert.equal(url.searchParams.get("records-per-page"), "5");
    assert.equal(options.headers.get("Accept"), "application/xml");
    return advertisers('<advertiser><advertiser-id>00123</advertiser-id><advertiser-name>Example</advertiser-name>' +
      '<seven-day-epc>20.00</seven-day-epc><three-month-epc>25.00</three-month-epc><network-rank>5</network-rank>' +
      '<primary-category><parent>Home &amp; Garden</parent><child>Utilities</child></primary-category>' +
      '<actions><action><name>Sale</name><type>advanced sale</type><id>009</id><commission>' +
      '<itemlist id="007" name="Promo">USD 1.00</itemlist><default>5.00%</default></commission></action></actions>' +
      '<link-types><link-type>Text Link</link-type></link-types></advertiser>', 1);
  });
  const [match] = (await lookup({ recordsPerPage: 5 })).advertisers;
  assert.equal(match.advertiserId, "00123");
  assert.equal(match.sevenDayEpc, "20.00");
  assert.equal(match.threeMonthEpc, "25.00");
  assert.equal(match.networkRank, "5");
  assert.deepEqual(match.primaryCategory, { parent: "Home & Garden", child: "Utilities" });
  assert.deepEqual(match.linkTypes, ["Text Link"]);
  assert.deepEqual(match.actions, [{ id: "009", name: "Sale", type: "advanced sale",
    defaultCommission: "5.00%", itemListCommissions: [{ id: "007", name: "Promo", rate: "USD 1.00" }] }]);
});

test("defaults mobile-only lookup to joined advertisers and maps mobile response fields", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.searchParams.get("advertiser-ids"), "joined");
    assert.equal(url.searchParams.get("mobile-tracking-certified"), "true");
    return advertisers('<advertiser><advertiser-id>7</advertiser-id><mobile-supported>true</mobile-supported>' +
      '<mobile-tracking-certified>true</mobile-tracking-certified><cookieless-tracking-enabled>false</cookieless-tracking-enabled></advertiser>', 1);
  });
  const [match] = (await lookup({ mobileTrackingCertified: true })).advertisers;
  assert.equal(match.mobileSupported, "true");
  assert.equal(match.cookielessTrackingEnabled, "false");
  assert.equal(fetch.mock.callCount(), 1);
});

test("fans out multi-PID product searches in parallel", async t => {
  let active = 0;
  let maxActive = 0;
  t.mock.method(globalThis, "fetch", async () => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 15));
    active--;
    return graph("shoppingProducts", [{ id: "same-product" }]);
  });
  const result = await product({ websiteIds: ["200", "300"] });
  assert.equal(maxActive, 2);
  assert.deepEqual(result.propertyPages.map(page => page.websiteId), ["200", "300"]);
});

test("preserves explicit lookup filters, supports empty pages and rejects disallowed XML", async t => {
  const replies = [
    advertisers("", 0, 2),
    new Response("<!DOCTYPE cj-api><cj-api/>"),
    new Response("<cj-api><error-message>synthetic-discovery</error-message></cj-api>"),
    advertisers("", 1),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => replies.shift());
  const empty = await lookup({ requestorCid: "123", advertiserName: "Example", keywords: "+coffee -grinder", mobileTrackingCertified: false, pageNumber: 2 });
  assert.deepEqual(empty.advertisers, []);
  assert.equal(empty.pageNumber, 2);
  const args = fetch.mock.calls[0].arguments[0].searchParams;
  assert.equal(args.get("requestor-cid"), "123");
  assert.equal(args.get("advertiser-name"), "Example");
  assert.equal(args.get("keywords"), "+coffee -grinder");
  assert.equal(args.has("advertiser-ids"), false);
  assert.equal(args.get("mobile-tracking-certified"), "false");
  await assert.rejects(lookup({}), /prohibited/);
  await assert.rejects(lookup({}), error => /API error/.test(error.message) && !error.message.includes("synthetic-discovery"));
  await assert.rejects(lookup({}), /pagination metadata/);
});

test("reports bounded previews and redacts token-bearing GraphQL errors", async t => {
  const rows = Array.from({ length: 40 }, (_, id) => ({ id, description: "x".repeat(270) }));
  const replies = [
    graph("shoppingProducts", rows, 200),
    graph("shoppingProducts", rows, 200),
    Response.json({ data: {}, errors: [{ message: "synthetic-discovery" }] }),
  ];
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  const first = await product({ limit: 40 });
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= 7500);
  assert.equal(first.count, 40);
  assert.ok(first.nextRowOffset > 0 && first.nextRowOffset < first.count);
  assert.equal((await product({ limit: 40, recordOffset: first.nextRowOffset })).products[0].id, first.nextRowOffset);
  await assert.rejects(product({}), error => /GraphQL/.test(error.message) && !error.message.includes("synthetic-discovery"));
});

test("guards Advertiser Lookup's 25-call window before execution and allows a later request", async t => {
  let now = Date.now() + 61_000;
  t.mock.method(Date, "now", () => now);
  const fetch = t.mock.method(globalThis, "fetch", async () => advertisers("", 0));
  for (let call = 0; call < 25; call++) await lookup({});
  await assert.rejects(lookup({}), /budget exhausted/);
  assert.equal(fetch.mock.callCount(), 25);
  now += 60_000;
  await lookup({});
  assert.equal(fetch.mock.callCount(), 26);
});

test("does not apply the configured PID to a different publisher", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => graph("shoppingProducts", []));
  assert.equal((await product({ companyId: "123" })).attributedWebsitePid, null);
  assert.doesNotMatch(JSON.parse(fetch.mock.calls[0].arguments[1].body).query, /linkCode/);
  assert.equal((await product({ companyId: "100" })).attributedWebsitePid, "200");
});

test("uses general Products for cursor pagination and preserves Shopping offset mode", async t => {
  const mocked = t.mock.method(globalThis, "fetch", async (_, options) => {
    const query = JSON.parse(options.body).query;
    assert.match(query, /\{ products\(/);
    assert.match(query, /nextPage/);
    assert.doesNotMatch(query, /offset:/);
    const nextPage = query.includes('page: "opaque token"') ? null : "opaque token";
    return Response.json({ data: { products: { totalCount: 2, count: 1, nextPage, resultList: [{ id: "abc" }] } } });
  });
  const first = await product({ paginationMode: "cursor", limit: 1, includeLinkCode: false });
  assert.equal(first.nextPageToken, "opaque token");
  assert.equal((await product({ pageToken: first.nextPageToken, limit: 1, includeLinkCode: false })).nextPageToken, null);
  await assert.rejects(product({ pageToken: "opaque token", offset: 1 }), /Cursor mode/);
  await assert.rejects(product({ paginationMode: "cursor", gtin: "12345678" }), /Cursor mode/);
  assert.equal(mocked.mock.callCount(), 2);
});

test("keeps multi-property product results and attribution separate", async t => {
  const mock = t.mock.method(globalThis, "fetch", async (_, options) => {
    const query = JSON.parse(options.body).query;
    const pids = [...query.matchAll(/linkCode\(pid: "(\d+)"\)/g)];
    assert.equal(pids.length, 1);
    return graph("shoppingProducts", [{ id: "same-product", linkCode: { clickUrl: "https://example.test/" + pids[0][1] } }]);
  });
  const result = await product({ websiteIds: ["200", "300", "200"] });
  assert.deepEqual(result.propertyPages.map(page => page.websiteId), ["200", "300"]);
  assert.deepEqual(result.products.map(row => row.attributedWebsitePid), ["200", "300"]);
  assert.equal(mock.mock.callCount(), 2);
  await assert.rejects(product({ websiteId: "200", websiteIds: ["300"] }), /Use websiteId or websiteIds/);
});

test("routes travel, finance and all verticals to their CJ roots with valid selections", async t => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const query = JSON.parse(options.body).query;
    seen.push(query);
    if (query.includes("travelExperienceProducts(")) return graph("travelExperienceProducts", [{ id: "tr-1" }]);
    if (query.includes("financeProducts(")) return graph("financeProducts", [{ id: "fi-1" }]);
    return graph("products", [{ id: "all-1" }]);
  });
  assert.equal((await product({ vertical: "travel", keywords: ["hotel"] })).products[0].id, "tr-1");
  assert.match(seen[0], /travelExperienceProducts\(companyId:/);
  assert.match(seen[0], /linkCode\(pid: "200"\)/);
  assert.doesNotMatch(seen[0], /shoppingProducts/);
  assert.equal((await product({ vertical: "finance", keywords: ["card"] })).products[0].id, "fi-1");
  assert.match(seen[1], /financeProducts\(companyId:/);
  assert.match(seen[1], /\.\.\. on CreditCard \{ creditRating marketingCopy cardType \}/);
  assert.equal((await product({ vertical: "all", offset: 5, limit: 3 })).products[0].id, "all-1");
  assert.match(seen[2], /products\(companyId:[^)]*offset: 5/);
});

test("passes shopperId to linkCode and rejects vertical-incompatible filters before fetch", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (_, options) => {
    assert.match(JSON.parse(options.body).query, /linkCode\(pid: "456", shopperId: "camp-1"\)/);
    return graph("shoppingProducts", [{ id: "sku-1" }]);
  });
  await product({ websiteId: "456", shopperId: "camp-1" });
  assert.equal(fetch.mock.callCount(), 1);
  await assert.rejects(product({ shopperId: "bad id!" }));
  await assert.rejects(product({ shopperId: "0" }), /must not be 0/);
  await assert.rejects(product({ paginationMode: "cursor", vertical: "travel" }), /Cursor pagination/);
  await assert.rejects(product({ vertical: "finance", currency: "USD" }), /Finance vertical/);
  await assert.rejects(product({ vertical: "travel", gtin: "12345678" }), /vertical=shopping/);
  await assert.rejects(product({ vertical: "all", extraFields: ["mpn"] }), /vertical=shopping/);
  await assert.rejects(product({ vertical: "travel", availability: "IN_STOCK" }), /not supported with vertical=travel/);
  await assert.rejects(product({ shopperId: "camp-1", includeLinkCode: false }), /shopperId requires includeLinkCode/);
  await assert.rejects(product({ companyId: "123", shopperId: "camp-1" }),
    error => /shopperId requires a promotional property/.test(error.message) && error.kind === "validation");
  assert.equal(fetch.mock.callCount(), 1);
});

test("shrinks nextLimit at the CJ offset window so the next page stays valid", async t => {
  const rows = Array.from({ length: 25 }, (_, index) => ({ id: String(index) }));
  t.mock.method(globalThis, "fetch", async () => graph("shoppingProducts", rows, 20_000));
  const page = await product({ offset: 9960, limit: 25, recordLimit: 0 });
  assert.equal(page.nextOffset, 9985);
  assert.equal(page.nextLimit, 15);
  assert.equal(page.offsetWindowExhausted, false);
  assert.doesNotThrow(() => productsInput.parse({ offset: page.nextOffset, limit: page.nextLimit }));
  const edge = await product({ offset: 9975, limit: 25 });
  assert.equal(edge.nextOffset, null);
  assert.equal(edge.nextLimit, null);
  assert.equal(edge.offsetWindowExhausted, true);
});

const propertyPage = (rows, totalCount) => Response.json({ data: { promotionalProperties: {
  totalCount, resultList: rows.map(row => ({
    publisherId: "100", name: "P", isPrimary: false, propertyTypeDetails: { type: "WEBSITE" }, ...row,
  })),
} } });
const properties = async input => listPromotionalProperties(propertiesInput.parse(input));

test("queries each status for an ALL inventory and caps the returned ID list", async t => {
  const active = Array.from({ length: 3000 }, (_, index) => ({ id: String(500_000 + index), status: "ACTIVE" }));
  const fetch = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const query = JSON.parse(options.body).query;
    const status = /status: (\w+)/.exec(query)?.[1];
    const offset = Number(/offset: (\d+)/.exec(query)[1]);
    const rows = status === "ACTIVE" ? active : status === "ARCHIVED" ? [{ id: "9", status: "ARCHIVED" }] : [];
    return propertyPage(rows.slice(offset, offset + 100), rows.length);
  });
  const first = await properties({ all: true });
  const queries = fetch.mock.calls.map(call => JSON.parse(call.arguments[1].body).query);
  assert.ok(queries.every(query => /status: (ACTIVE|ARCHIVED|TERMINATED)/.test(query)));
  assert.equal(first.totalCount, 3001);
  assert.ok(first.propertyIds.length > 0 && first.propertyIds.length < 3001);
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= 7_500);
  assert.equal(first.nextRowOffset, first.propertyIds.length);
  const last = await properties({ all: true, recordOffset: 3000 });
  assert.deepEqual(last.propertyIds, ["9"]);
  assert.equal(last.nextRowOffset, null);
});

test("fails fast after head pages when the property inventory exceeds the cap", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const query = JSON.parse(options.body).query;
    const status = /status: (\w+)/.exec(query)[1];
    const rows = Array.from({ length: 100 }, (_, index) => ({ id: String(index), status }));
    return propertyPage(rows, 6_000);
  });
  await assert.rejects(properties({ all: true }), /10,000 properties/);
  assert.equal(fetch.mock.callCount(), 3);
});

test("rejects a property whose status differs from the requested status", async t => {
  t.mock.method(globalThis, "fetch", async () => propertyPage([{ id: "1", status: "ARCHIVED" }], 1));
  await assert.rejects(properties({ status: "ACTIVE" }), /inconsistent promotional properties/);
});

test("surfaces website URLs, tags, models and string-typed email details on properties", async t => {
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const query = JSON.parse(options.body).query;
    assert.match(query, /\.\.\. on PromotionalPropertyWebsiteDetails \{ websiteUrl \}/);
    assert.match(query, /\.\.\. on PromotionalPropertyEmailDetails \{ emailAddress emailMailingListSize emailOpenRate \}/);
    assert.match(query, /\.\.\. on PromotionalPropertyMobileAppDetails/);
    assert.match(query, /\.\.\. on PromotionalPropertyBrowserExtensionDetails/);
    assert.doesNotMatch(query, /browserExtensionTrackingConsentType/);
    assert.match(query, /tags \{ name \} promotionalModels \{ type description isPrimary \}/);
    return propertyPage([
      { id: "10", status: "ACTIVE", description: "Travel site", tags: [{ name: "travel" }],
        promotionalModels: [{ type: "CONTENT_BLOG_MEDIA", description: null, isPrimary: true }],
        propertyTypeDetails: { type: "WEBSITE", websiteUrl: "https://example.test" } },
      { id: "11", status: "ACTIVE",
        propertyTypeDetails: { type: "EMAIL", emailAddress: "news@example.test", emailMailingListSize: "2500", emailOpenRate: "18.5" } },
    ], 2);
  });
  const page = await properties({ status: "ACTIVE", limit: 2 });
  assert.equal(page.properties[0].websiteUrl, "https://example.test");
  assert.deepEqual(page.properties[0].tags, ["travel"]);
  assert.equal(page.properties[0].promotionalModels[0].type, "CONTENT_BLOG_MEDIA");
  assert.equal(page.properties[1].propertyTypeDetails.emailMailingListSize, "2500");
  assert.equal(typeof page.properties[1].propertyTypeDetails.emailOpenRate, "string");
});

test("passes itemListIds to product searches so contract item lists can be browsed", async t => {
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const query = JSON.parse(options.body).query;
    assert.match(query, /itemListIds: \["61273"\]/);
    return graph("shoppingProducts", [{ id: "sku-9" }]);
  });
  const page = await product({ itemListIds: ["61273"], includeLinkCode: false });
  assert.equal(page.products[0].id, "sku-9");
});
