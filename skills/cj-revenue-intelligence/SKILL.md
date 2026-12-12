---
name: cj-revenue-intelligence
description: Use when analyzing CJ earnings by placement or merchant and investigating payout changes.
---

# Explain CJ earnings changes

Run `cj_analyze_earnings` for a confirmed publisher and comparable windows up to 366 days. Check `truncatedByMaxBatches` before reporting totals. Show the axis and coverage.

- Compare event earnings by `referringUrl` with `stripReferringQuery: true` and then by `shopperId` to locate changes in placements. Omit sensitive URL data.
- Compare joined network EPC from `cj_lookup_advertisers` with the site's advertiser results. Missing commissions alone say nothing about clicks. Check `cj_get_program_terms` and `cj_get_item_list` before suggesting qualifying SKUs.
- Investigate reversal rates with `correctionReasonsBreakdown` and `cj_get_commissions`. Check sample sizes and open-ended locking terms.
- For forecasts use `dateAxis: "locking"` and `summaryTotalsUsd.payoutPipelineUsd`. Separate new, extended, locked and closed amounts. Verify actual deposits independently.

Rank opportunities by attributable evidence and uncertainty. Leave link changes and publication for approval.
