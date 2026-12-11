import assert from "node:assert/strict";
import test from "node:test";
import { getProgramTerms, termsInput } from "../dist/terms.js";

process.env.CJ_PERSONAL_ACCESS_TOKEN = "synthetic-budget";
process.env.CJ_PUBLISHER_CID = "100";

test("caps Program Terms calls with a local budget before reaching CJ", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    data: { publisher: { contracts: { totalCount: 0, count: 0, resultList: [] } } },
  }));
  const terms = () => getProgramTerms(termsInput.parse({}));
  for (let call = 0; call < 30; call++) await terms();
  await assert.rejects(terms(), error => /budget exhausted/.test(error.message) && error.kind === "rate_limit");
  assert.equal(fetch.mock.callCount(), 30);
});
