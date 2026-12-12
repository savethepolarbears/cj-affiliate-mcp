# Contract checks

- Call `cj_get_program_terms` filtered by the target `advertiserId` with `includeSpecialTerms: true`.
- Inspect every returned row across four payout gates:
  1. **Rate & Action Tracker:** Check `commission.rate` (`type`, `value`, `currency`) and `action.actionTracker` (`type`, `name`).
  2. **Locking & Referral Window:** Check `action.referralPeriod` and `action.lockingMethod` (`type`, `durationInDays`) to understand reversal exposure.
  3. **Conditional Modifiers:** Check `commission.situation`, `commission.itemList`, `commission.promotionalProperties`, and `commission.isViewThrough` to confirm whether higher or zero-rate tiers apply to specific SKUs, new-vs-existing customers, or specific PIDs. Also check `action.performanceIncentives` thresholds and rewards.
  4. **Special Terms Compliance:** Review `specialTerms` (a single object with `name` and `body`, or `null`) for paid-search trademark restrictions, coupon attribution rules, or incentivized/cashback prohibitions.
- If `nextRowOffset` is non-null, call `cj_get_program_terms` again with `recordOffset: nextRowOffset` and identical filters to inspect remaining rate tiers before concluding. Use `nextOffset` for the next contract page.
