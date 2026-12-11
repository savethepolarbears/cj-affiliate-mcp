---
name: cj-revenue-intelligence
description: Run multi-month CJ Affiliate earnings analytics, top-article (clickReferringURL) and Sub-ID attribution audits, item-list commission rate arbitrage, EPC gap discovery, reversal forensics, and monthly payout forecasts. Use when scaling affiliate revenue, identifying top-converting pages, or diagnosing earnings drops.
license: MIT
compatibility: Requires Node.js >=26 and CJ_PERSONAL_ACCESS_TOKEN plus CJ_PUBLISHER_CID configured in the local .env or environment.
allowed-tools: mcp__cj-affiliate__cj_analyze_earnings mcp__cj-affiliate__cj_get_commissions mcp__cj-affiliate__cj_get_program_terms mcp__cj-affiliate__cj_get_item_list mcp__cj-affiliate__cj_lookup_advertisers mcp__cj-affiliate__cj_build_deep_link mcp__cj-affiliate__cj_search_products
metadata:
  domain: affiliate-revenue-scaling
  read-only: "true"
---

# CJ Affiliate Revenue Intelligence Playbook

Execute these data-driven workflows to compound affiliate earnings. `cj_analyze_earnings` chunks spans of up to 366 days into CJ's <=31-day Commission Detail windows and follows cursors automatically; respect its `maxBatches` cap and `truncatedByMaxBatches` flag.

## Play 1: Top-Earning Article & Placement Expansion (`referringUrl` + `shopperId`)

1. Call `cj_analyze_earnings` over the trailing 90 days with `dateAxis: "event"`, `groupBy: "referringUrl"`, and `stripReferringQuery: true`.
2. Identify the top 20% of URLs generating 80% of `netCommissionUsd` and inspect `medianClickToConversionHours` and `crossDeviceSharePct`.
3. Re-run with `groupBy: "shopperId"` to isolate which on-page placements (comparison tables, above-the-fold callouts, coupon boxes) convert highest.
4. Check `cj_get_commissions` with `verticalPreset: "travel"` (or `"finance"` / `"retail"`) on top advertisers to see booked destinations, card tiers, or new-customer share (`custStatus`) in `verticalAttributes`.

## Play 2: Contract Item-List Rate Arbitrage

1. Call `cj_get_program_terms` (`includeSpecialTerms: true`) for your top-traffic advertisers.
2. Locate `commission` entries with higher payouts tied to a non-null `itemList.id` or `situation`.
3. Pass `itemList.id` to `cj_get_item_list` to pull the exact qualifying SKUs, then query `cj_search_products` with `itemListIds` (or `cj_build_deep_link`) to replace low-rate generic links on high-traffic articles with high-margin item-list SKUs.

## Play 3: Cross-Property EPC Gap Discovery

1. Call `cj_lookup_advertisers` (`advertiserIds: "joined"`) and sort joined merchants by `threeMonthEpc` and `sevenDayEpc`.
2. Compare against `cj_analyze_earnings` (`groupBy: "advertiser"`, trailing 90 days). Joined merchants with high network EPC but zero or near-zero conversions on your active PIDs are immediate content/link-insertion targets. Raw non-converting click counts are not exposed by CJ's APIs; EPC benchmarks are the network-level proxy.

## Play 4: Reversal & Open-Ended Locking Hygiene

1. Inspect `reversalRatePct` and `correctionReasonsBreakdown` in `cj_analyze_earnings`.
2. Any advertiser with `reversalRatePct > 20%` (driven by `CANT_SHIP_OR_SOLD_OUT`, `RETURNED_MERCHANDISE`, or `UNQUALIFIED_LEAD`) or stale `OPEN_ENDED` `PENDING` transactions (`cj_get_commissions` with `lockingMethods: ["OPEN_ENDED"]`, `validationStatuses: ["PENDING"]`) is eroding real EPC — demote or swap them for higher-locking competitors.

## Play 5: Monthly Payout Forecasting

- Standard CJ FIXED_DATE transactions lock around the 11th of each month. Call `cj_analyze_earnings` with `dateAxis: "locking"` across the current lock cycle and read `summaryTotalsUsd.payoutPipelineUsd` (`lockedForPayoutUsd` + `closedPaidUsd` vs. `newUnconfirmedUsd` + `extendedReviewUsd`).
