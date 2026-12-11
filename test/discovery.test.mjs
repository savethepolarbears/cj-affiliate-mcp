import assert from "node:assert/strict";
import test from "node:test";
import {
  advertisersInput, feedsInput, listProductFeeds, lookupAdvertisers, productsInput, searchProducts,
} from "../dist/discovery.js";

process.env.CJ_PERSONAL_ACCESS_TOKEN = "synthetic-discovery";
process.env.CJ_PUBLISHER_CID = "100";
process.env.CJ_WEBSITE_PID = "200";

const graph = (name, resultList, totalCount = resultList.length) =>
  Response.json({ data: { [name]: { totalCount, count: resultList.length, resultList } } });
const product = async input => JSON.parse(await searchProducts(productsInput.parse(input)));
const lookup = async input => JSON.parse(await lookupAdvertisers(advertisersInput.parse(input)));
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
  const page = JSON.parse(await listProductFeeds(feedsInput.parse({ partnerIds: ["007"], limit: 2, offset: 1 })));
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

test("preserves explicit lookup filters, supports empty pages and rejects disallowed XML", async t => {
  const replies = [
    advertisers("", 0, 2),
    new Response("<!DOCTYPE cj-api><cj-api/>"),
    new Response("<cj-api><error-message>synthetic-discovery</error-message></cj-api>"),
    advertisers("", 1),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => replies.shift());
  const empty = await lookup({ requestorCid: "123", advertiserName: "Example", keywords: "+coffee -grinder", pageNumber: 2 });
  assert.deepEqual(empty.advertisers, []);
  assert.equal(empty.pageNumber, 2);
  const args = fetch.mock.calls[0].arguments[0].searchParams;
  assert.equal(args.get("requestor-cid"), "123");
  assert.equal(args.get("advertiser-name"), "Example");
  assert.equal(args.get("keywords"), "+coffee -grinder");
  assert.equal(args.has("advertiser-ids"), false);
  await assert.rejects(lookup({}), /prohibited/);
  await assert.rejects(lookup({}), error => /API error/.test(error.message) && !error.message.includes("synthetic-discovery"));
  await assert.rejects(lookup({}), /pagination metadata/);
});

test("reports bounded previews and does not expose GraphQL upstream error text", async t => {
  const rows = Array.from({ length: 40 }, (_, id) => ({ id, description: "x".repeat(270) }));
  const replies = [
    graph("shoppingProducts", rows, 200),
    graph("shoppingProducts", rows, 200),
    Response.json({ data: {}, errors: [{ message: "synthetic-discovery" }] }),
  ];
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  const raw = await searchProducts(productsInput.parse({ limit: 40 }));
  assert.ok(Buffer.byteLength(raw) <= 7500);
  const first = JSON.parse(raw);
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
