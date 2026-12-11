import assert from "node:assert/strict";
import test from "node:test";
import { commissionsInput, formatRows, getCommissions, linksInput, requiredId, sanitizeDetail, searchLinks, sidInput, withSid } from "../dist/cj.js";

process.env.CJ_PERSONAL_ACCESS_TOKEN = "synthetic-fixture";
process.env.CJ_PUBLISHER_CID = "101";
process.env.CJ_WEBSITE_PID = "202";

const record = (id, commission, sale, original = true) => ({
  commissionId: id, original, pubCommissionAmountUsd: commission, saleAmountUsd: sale,
});
const batch = (records, complete = true, cursor = null) => Response.json({
  data: { publisherCommissions: { count: records.length, records, payloadComplete: complete, maxCommissionId: cursor } },
});
const commission = async (args = {}) => getCommissions(commissionsInput.parse(args));
const links = (args = {}) => searchLinks(linksInput.parse(args));
const xml = (inner, count = 1) => '<cj-api><links total-matched="' + count +
  '" records-returned="' + count + '" page-number="1">' + inner + '</links></cj-api>';

test("validates dates before network and accepts the exact 31-day boundary", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => batch([]));
  const start = "2026-10-01T00:00:00Z";
  await assert.rejects(commission({ sincePostingDate: start, beforePostingDate: "2026-11-02T00:00:00Z" }), /31 days/);
  await assert.rejects(commission({ sinceEventDate: start, beforeEventDate: start }), /positive/);
  await assert.rejects(commission({ sincePostingDate: "2026-02-30T00:00:00Z" }));
  assert.equal(fetch.mock.callCount(), 0);
  await commission({ sincePostingDate: start, beforePostingDate: "2026-11-01T00:00:00Z" });
  await commission({ beforeEventDate: "2026-10-02T00:00:00Z" });
  assert.match(JSON.parse(fetch.mock.calls[1].arguments[1].body).query, /sinceEventDate: "2026-10-01T00:00:00Z"/);
});

test("sums large USD strings and negative corrections exactly, passes cursor and selects items on demand", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.toString(), "https://commissions.api.cj.com/query");
    assert.equal(options.headers.get("authorization"), "Bearer synthetic-fixture");
    const { query } = JSON.parse(options.body);
    assert.match(query, /forPublishers: \["303"\]/);
    assert.match(query, /sinceCommissionId: "100"/);
    assert.match(query, /items \{ commissionItemId sku quantity itemListId perItemSaleAmountUsd totalCommissionUsd discountUsd/);
    return batch([record("101", "9007199254740993.000001", "81.123456"),
      record("102", "-0.000002", "-81.123456", false)], false, "102");
  });
  const result = await commission({ publisherIds: ["303"], sinceCommissionId: "100", includeItems: true });
  assert.equal(result.nextCursorSinceCommissionId, "102");
  assert.deepEqual(result.batchTotalsUsd, {
    grossOriginalCommissionUsd: "9007199254740993.000001",
    adjustmentsCommissionUsd: "-0.000002",
    netPubCommissionUsd: "9007199254740992.999999",
    netSaleAmountUsd: "0.00",
    netOrderDiscountUsd: "0.00",
  });
  assert.equal(result.records[1].original, false);
});

test("rejects partial GraphQL errors, invalid decimals and non-advancing cursors", async t => {
  const responses = [
    Response.json({ errors: [{ message: "synthetic-fixture" }], data: {} }),
    batch([record("101", "0.1234567", null)]),
    batch([], false, "100"),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  await assert.rejects(commission(), error => /GraphQL/.test(error.message) && !error.message.includes("synthetic-fixture"));
  await assert.rejects(commission(), /precision/);
  await assert.rejects(commission({ sinceCommissionId: "100" }), /advancing/);
});

test("bounds row previews without changing batch totals", async t => {
  const rows = Array.from({ length: 50 }, (_, index) => ({
    ...record(String(index + 100), "0.000001", null), advertiserName: "a".repeat(210),
  }));
  t.mock.method(globalThis, "fetch", async () => batch(rows));
  const output = await commission({ recordLimit: 50 });
  assert.ok(Buffer.byteLength(JSON.stringify(output)) <= 7500);
  assert.ok(output.nextRowOffset > 0 && output.nextRowOffset < rows.length);
  assert.equal(output.batchTotalsUsd.netPubCommissionUsd, "0.00005");
  const next = await commission({ recordLimit: 50, recordOffset: output.nextRowOffset });
  assert.equal(next.records[0].commissionId, rows[output.nextRowOffset].commissionId);
});

test("normalizes single-link XML, preserves identifiers and embeds, and uses CJ parameter names", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.origin + url.pathname, "https://link-search.api.cj.com/v2/link-search");
    assert.equal(url.searchParams.get("website-id"), "202");
    assert.equal(url.searchParams.get("advertiser-ids"), "joined");
    assert.equal(url.searchParams.get("keywords"), "+coffee -grinder");
    assert.equal(url.searchParams.get("allow-deep-linking"), "true");
    assert.equal(url.searchParams.get("link-Id"), "0007");
    assert.equal(url.searchParams.get("targeted-country"), "NL");
    assert.equal(options.redirect, "error");
    return new Response(xml('<link><link-id>0007</link-id><coupon-code>0010</coupon-code>' +
      '<clickURL>https://example.test/path?a=1&amp;b=2</clickURL><link-code-html>' +
      '<a href="https://example.test/?a=1&amp;b=2">Offer</a></link-code-html></link>'));
  });
  const result = await links({ keywords: "+coffee -grinder", allowDeepLinking: true, linkId: "0007", targetedCountry: "nl" });
  assert.equal(result.totalMatched, 1);
  assert.equal(result.links[0].linkId, "0007");
  assert.equal(result.links[0].couponCode, "0010");
  assert.equal(result.links[0].clickUrl, "https://example.test/path?a=1&b=2");
  assert.equal(result.links[0].linkCodeHtml, '<a href="https://example.test/?a=1&amp;b=2">Offer</a>');
});

test("rejects XML declarations and invalid envelopes, preserves empty results and redacts HTTP errors", async t => {
  const responses = [
    new Response("<!DOCTYPE cj-api><cj-api/>"),
    new Response("<unrelated/>"),
    new Response(xml("", 0)),
    new Response("synthetic-fixture", { status: 401 }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  await assert.rejects(links(), /prohibited/);
  await assert.rejects(links(), /unexpected XML/);
  assert.deepEqual((await links()).links, []);
  await assert.rejects(links(), error => /401/.test(error.message) && !error.message.includes("synthetic-fixture"));
});

test("accepts fractional seconds and timezone offsets, normalizing to canonical UTC Z", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.match(JSON.parse(options.body).query, /sincePostingDate: "2026-12-01T00:00:00Z"/);
    assert.match(JSON.parse(options.body).query, /beforePostingDate: "2026-12-01T23:00:00Z"/);
    return batch([]);
  });
  await commission({ sincePostingDate: "2026-12-01T00:00:00.000Z", beforePostingDate: "2026-12-02T00:00:00+01:00" });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(
    commissionsInput.parse({ sincePostingDate: "2026-12-01T12:00:00.500Z" }).sincePostingDate,
    "2026-12-01T12:00:00Z",
  );
});

test("surfaces sanitized CJ GraphQL details, XML errors and Retry-After without leaking the token", async t => {
  const responses = [
    Response.json({ errors: [{ message: "Not authorized for publisherId 999999" }] }),
    Response.json({ errors: [{ message: "bad token synthetic-fixture here" }] }),
    new Response("<cj-api><error-message>Invalid website-id 123</error-message></cj-api>"),
    new Response(null, { status: 429, headers: { "retry-after": "30" } }),
    new Response(null, { status: 401 }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  await assert.rejects(commission(), /Not authorized for publisherId 999999/);
  await assert.rejects(commission(), error => /\[REDACTED\]/.test(error.message) && !error.message.includes("synthetic-fixture"));
  await assert.rejects(links(), /Invalid website-id 123/);
  await assert.rejects(links(), error => /Retry after 30/.test(error.message) && error.kind === "rate_limit");
  await assert.rejects(links(), error => /Authentication failed/.test(error.message) && error.kind === "auth");
});

test("serializes validationStatuses as enum literals and actionTypes as strings", async t => {
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const { query } = JSON.parse(options.body);
    assert.match(query, /validationStatuses: \[PENDING, ACCEPTED\]/);
    assert.doesNotMatch(query, /"PENDING"/);
    assert.match(query, /actionTypes: \["item_sale","sim_sale"\]/);
    return batch([]);
  });
  await commission({ validationStatuses: ["PENDING", "ACCEPTED"], actionTypes: ["item_sale", "sim_sale"] });
});

test("locking windows and commissionIds lookups do not fall back to the trailing 24h posting window", async t => {
  const queries = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    queries.push(JSON.parse(options.body).query);
    return batch([]);
  });
  await commission({ sinceLockingDate: "2026-10-05T00:00:00Z", beforeLockingDate: "2026-10-20T00:00:00Z", lockingMethods: ["OPEN_ENDED"] });
  assert.match(queries[0], /sinceLockingDate: "2026-10-05T00:00:00Z"/);
  assert.match(queries[0], /lockingMethods: \[OPEN_ENDED\]/);
  assert.doesNotMatch(queries[0], /sincePostingDate/);
  await commission({ commissionIds: ["424242"] });
  assert.match(queries[1], /commissionIds: \["424242"\]/);
  assert.doesNotMatch(queries[1], /sincePostingDate/);
  await commission({ adIds: ["777"], sincePostingDate: "2026-10-01T00:00:00Z", beforePostingDate: "2026-10-02T00:00:00Z" });
  assert.match(queries[2], /adIds: \["777"\]/);
});

test("vertical presets and opt-in attribution fields are selected and null verticals are stripped", async t => {
  let query = "";
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    query = JSON.parse(options.body).query;
    return batch([{
      ...record("101", "1.50", "10.00"), clickReferringURL: "https://example.test/post",
      pubCommissionAmountPubCurrency: "1.20", saleAmountPubCurrency: "8.00", orderDiscountUsd: "0.50",
      verticalAttributes: { travelType: null, destCity: "Athens", class: "economy" },
    }]);
  });
  const travel = await commission({ verticalPreset: "travel", includeSituations: true, includeDeviceFunnel: true });
  assert.match(query, /verticalAttributes \{ travelType tripType bookingDate/);
  assert.match(query, /situationDetails \{ id name \}/);
  assert.match(query, /initiatingDeviceType concludingBrowser concludingDeviceName concludingDeviceType/);
  assert.match(query, /clickReferringURL/);
  assert.deepEqual(travel.records[0].verticalAttributes, { destCity: "Athens", class: "economy" });
  assert.equal(travel.batchTotalsPubCurrency.netPubCommissionPubCurrency, "1.20");
  assert.equal(travel.batchTotalsUsd.netOrderDiscountUsd, "0.50");
  await commission({ verticalPreset: "finance" });
  assert.match(query, /verticalAttributes \{ serviceType cardCategory/);
  assert.doesNotMatch(query, /travelType/);
  await commission({ verticalPreset: "retail" });
  assert.match(query, /verticalAttributes \{ brand brandId category/);
});

test("mixed-publisher batches null out publisher-currency totals instead of summing currencies", async t => {
  t.mock.method(globalThis, "fetch", async () => batch([
    { ...record("101", "1.00", "10.00"), publisherId: "101", pubCommissionAmountPubCurrency: "1.00" },
    { ...record("102", "2.00", "20.00"), publisherId: "202", pubCommissionAmountPubCurrency: "1.80" },
  ]));
  const result = await commission({ publisherIds: ["101", "202"] });
  assert.deepEqual(result.batchTotalsPubCurrency, {
    netPubCommissionPubCurrency: null, netSaleAmountPubCurrency: null, netOrderDiscountPubCurrency: null,
  });
  assert.equal(result.batchTotalsUsd.netPubCommissionUsd, "3.00");
});

test("fails on non-standard GraphQL errors entries and attributed XML error-messages", async t => {
  const responses = [
    Response.json({ data: { publisherCommissions: { count: 0, payloadComplete: true, maxCommissionId: null, records: [] } },
      errors: [{ message: null }, "bare string failure", { message: "real reason" }] }),
    new Response('<cj-api><error-message code="400">Invalid website-id</error-message></cj-api>'),
    new Response("<cj-api><error-message>first</error-message><error-message>second</error-message></cj-api>"),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  await assert.rejects(commission(), error => /GraphQL error/.test(error.message) && /real reason/.test(error.message));
  await assert.rejects(links(), error => error.message === "CJ API error: Invalid website-id");
  await assert.rejects(links(), error => error.message === "CJ API error: first");
});

test("classifies local validation and missing-token errors by kind", async t => {
  assert.throws(() => requiredId(undefined, "CJ_PUBLISHER_CID"),
    error => error.kind === "validation" && /CJ_PUBLISHER_CID/.test(error.message));
  await assert.rejects(commission({ sincePostingDate: "2026-10-01T00:00:00Z", beforePostingDate: "2026-10-01T00:00:00Z" }),
    error => error.kind === "validation");
  const token = process.env.CJ_PERSONAL_ACCESS_TOKEN;
  delete process.env.CJ_PERSONAL_ACCESS_TOKEN;
  try {
    await assert.rejects(commission(), error => error.kind === "auth");
  } finally {
    process.env.CJ_PERSONAL_ACCESS_TOKEN = token;
  }
});

test("sanitizeDetail strips C1 controls and enforces a strict length cap", () => {
  const cleaned = sanitizeDetail("bad\u009btoken\u0085name");
  assert.equal(cleaned, "bad token name");
  const capped = sanitizeDetail("x".repeat(400));
  assert.ok(capped.length <= 240 && capped.endsWith("..."));
});

test("formatRows counts oversized rows and keeps the byte budget exact", () => {
  const rows = [{ id: "big", blob: "x".repeat(8_000) }, { id: "small1" }, { id: "small2" }];
  const output = formatRows({}, "records", rows, 0, 3);
  assert.equal(output.oversizedRowsOmitted, 1);
  assert.deepEqual(output.records.map(row => row.id), ["small1", "small2"]);
  assert.ok(Buffer.byteLength(JSON.stringify(output)) <= 7_500);
  assert.equal(output.nextRowOffset, null);
  assert.throws(() => formatRows({}, "records", rows, 0, 1, Number.NaN), /maxBytes/);
  assert.throws(() => formatRows({}, "records", rows, 0, 1, -5), /maxBytes/);
});

test("passes Link Search event, promotion-date and mobile filters and maps the extra response fields", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(url.searchParams.get("event-name"), "Holiday Sale");
    assert.equal(url.searchParams.get("promotion-type"), "coupon");
    assert.equal(url.searchParams.get("promotion-start-date"), "01/01/2026");
    assert.equal(url.searchParams.get("promotion-end-date"), "12/31/2026");
    assert.equal(url.searchParams.get("last-updated"), "06/01/2026");
    assert.equal(url.searchParams.get("cross-device-only"), "true");
    assert.equal(url.searchParams.get("mobile-optimized"), "false");
    return new Response(xml('<link><link-id>0007</link-id><category>Electronics</category>' +
      '<click-commission>0.25</click-commission><creative-width>300</creative-width>' +
      '<link-code-javascript><form>track</form></link-code-javascript></link>'));
  });
  const result = await links({ eventName: "Holiday Sale", promotionType: "coupon",
    promotionStartDate: "01/01/2026", promotionEndDate: "12/31/2026", lastUpdated: "06/01/2026",
    crossDeviceOnly: true, mobileOptimized: false });
  assert.equal(result.links[0].category, "Electronics");
  assert.equal(result.links[0].clickCommission, "0.25");
  assert.equal(result.links[0].creativeWidth, "300");
  assert.equal(result.links[0].linkCodeJavascript, "<form>track</form>");
  assert.equal(fetch.mock.callCount(), 1);
  await assert.rejects(async () => links({ promotionStartDate: "01/01/2026" }), /required with promotion/);
  await assert.rejects(async () => links({ promotionType: "coupon", promotionStartDate: "2026-01-01" }));
  assert.equal(fetch.mock.callCount(), 1);
});

test("accepts ongoing promotion end and rejects impossible or inverted promotion dates", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.searchParams.get("promotion-end-date"), "ongoing");
    return new Response(xml("", 0));
  });
  await links({ promotionType: "coupon", promotionStartDate: "01/01/2026", promotionEndDate: "ongoing" });
  assert.equal(fetch.mock.callCount(), 1);
  await assert.rejects(async () => links({ promotionType: "coupon", promotionStartDate: "02/30/2026" }), /real MM\/DD\/YYYY/);
  await assert.rejects(async () => links({ promotionType: "coupon", promotionStartDate: "12/31/2026", promotionEndDate: "01/01/2026" }),
    /must not be before/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("unlimited maxBytes returns every requested row", async t => {
  const rows = Array.from({ length: 50 }, (_, index) => ({
    ...record(String(index + 100), "0.000001", null), advertiserName: "a".repeat(210),
  }));
  t.mock.method(globalThis, "fetch", async () => batch(rows));
  const output = await getCommissions(commissionsInput.parse({ recordLimit: 50 }), { maxBytes: Infinity });
  assert.equal(output.records.length, 50);
  assert.equal(output.nextRowOffset, null);
  assert.ok(Buffer.byteLength(JSON.stringify(output)) > 7_500);
});

test("fans out multi-PID link searches in parallel and merges attribution", async t => {
  let active = 0;
  let maxActive = 0;
  t.mock.method(globalThis, "fetch", async url => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 15));
    active--;
    const pid = url.searchParams.get("website-id");
    return new Response(xml('<link><link-id>' + pid + '</link-id></link>'));
  });
  const result = await links({ websiteIds: ["202", "303"] });
  assert.equal(maxActive, 2);
  assert.deepEqual(result.links.map(link => link.attributedWebsitePid), ["202", "303"]);
  assert.deepEqual(result.propertyPages.map(page => page.websiteId), ["202", "303"]);
});

test("returns replayable commission date bounds for cursor and row pagination", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => batch([record("101", "1.00", null)], false, "101"));
  const first = await commission();
  const { sincePostingDate, beforePostingDate } = first.dateBounds;
  assert.equal(Date.parse(beforePostingDate) - Date.parse(sincePostingDate), 86_400_000);
  await commission({ sincePostingDate, beforePostingDate, recordOffset: 1 });
  assert.equal(fetch.mock.calls[0].arguments[1].body, fetch.mock.calls[1].arguments[1].body);
});

test("appends a validated sid to link clickUrls and replaces an existing sid", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    new Response(xml('<link><link-id>0007</link-id><clickURL>https://example.test/click-202-7?sid=old</clickURL></link>')));
  const result = await links({ sid: "camp-1" });
  assert.equal(result.links[0].clickUrl, "https://example.test/click-202-7?sid=camp-1");
  assert.equal(withSid("https://example.test/click-202-7", "camp-1"), "https://example.test/click-202-7?sid=camp-1");
  assert.equal(withSid("not a url", "camp-1"), "not a url");
  assert.equal(withSid(null, "camp-1"), null);
});

test("rejects sid 0 and unsafe characters before any fetch", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(xml("", 0)));
  await assert.rejects(async () => links({ sid: "0" }), /must not be 0/);
  await assert.rejects(async () => links({ sid: "bad id!" }));
  await assert.rejects(async () => links({ sid: "x".repeat(65) }));
  assert.equal(sidInput.safeParse("camp_1.2").success, true);
  assert.equal(fetch.mock.callCount(), 0);
});
