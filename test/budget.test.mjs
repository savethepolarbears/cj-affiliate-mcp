import assert from "node:assert/strict";
import test from "node:test";
import { getProgramTerms, termsInput } from "../dist/terms.js";

process.env.CJ_PERSONAL_ACCESS_TOKEN = "synthetic-budget";
process.env.CJ_PUBLISHER_CID = "100";

test("selects performance incentives always and specialTerms only on request", async t => {
  const queries = [];
  let returnNulls = false;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const query = JSON.parse(options.body).query;
    queries.push(query);
    return Response.json({ data: { publisher: { contracts: {
      totalCount: 1, count: 1, resultList: [{
        advertiserId: "101", startTime: null, endTime: null, status: "ACTIVE",
        programTerms: {
          id: "111", name: "Example terms", isDefault: returnNulls ? null : true,
          ...(query.includes("specialTerms {") ? { specialTerms: { name: "Paid search policy", body: "No bidding on brand terms." } } : {}),
          actionTerms: [{
            id: "1", actionTracker: { id: "2", name: "Online Sale", type: "SALE" },
            referralPeriod: 30, referralOccurrences: 1, lockingMethod: null,
            performanceIncentives: returnNulls ? null : [{ currency: "USD",
              reward: { commissionType: "PERCENT", type: "INCREASE_COMMISSION_TO", value: "15" },
              threshold: { type: "TOTAL_SALES_AMOUNT", value: "10000" } }],
            commissions: [{ rank: 1, rate: { type: "PERCENT", value: "12" } }],
          }],
        },
      }] },
    } } });
  });
  const plain = await getProgramTerms(termsInput.parse({}));
  assert.doesNotMatch(queries[0], /specialTerms \{/);
  assert.match(queries[0], /performanceIncentives \{/);
  assert.equal("specialTerms" in plain.terms[0], false);
  assert.equal(plain.terms[0].programTermsIsDefault, true);
  assert.equal(plain.terms[0].action.performanceIncentives[0].threshold.type, "TOTAL_SALES_AMOUNT");
  const detailed = await getProgramTerms(termsInput.parse({ includeSpecialTerms: true }));
  assert.match(queries[1], /specialTerms \{ name body \}/);
  assert.deepEqual(detailed.terms[0].specialTerms, { name: "Paid search policy", body: "No bidding on brand terms." });
  returnNulls = true;
  const nulled = await getProgramTerms(termsInput.parse({}));
  assert.equal(nulled.terms[0].programTermsIsDefault, null);
  assert.equal(nulled.terms[0].action.performanceIncentives, null);
});

test("caps Program Terms calls with a local budget before reaching CJ", async t => {
  let now = Date.now() + 61_000;
  t.mock.method(Date, "now", () => now);
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    data: { publisher: { contracts: { totalCount: 0, count: 0, resultList: [] } } },
  }));
  const terms = () => getProgramTerms(termsInput.parse({}));
  for (let call = 0; call < 30; call++) await terms();
  await assert.rejects(terms(), error => /budget exhausted/.test(error.message) && error.kind === "rate_limit");
  assert.equal(fetch.mock.callCount(), 30);
  now += 60_000;
  await terms();
  assert.equal(fetch.mock.callCount(), 31);
});
