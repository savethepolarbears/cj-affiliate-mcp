---
name: cj-commission-audit
description: Reconcile CJ Affiliate publisher commissions, signed micro-dollar USD totals, transaction lifecycle statuses, shopper/Sub-ID performance, and negative restatement reversals across 31-day date windows and cursor batches. Use when reporting affiliate revenue, investigating reversed or locked commissions, or auditing earnings by property or advertiser.
license: MIT
compatibility: Requires Node.js >=26 and CJ_PERSONAL_ACCESS_TOKEN plus CJ_PUBLISHER_CID configured in the local .env or environment.
metadata:
  domain: revenue-reconciliation
  read-only: "true"
---

# CJ Commission & Restatement Reconciliation

Follow deterministic financial accounting rules when querying `cj_get_commissions`.

## 1. Anchor Explicit UTC Date Bounds (<= 31 Days)

- Initial calls without dates default to the trailing 24-hour UTC `postingDate` window. Reuse the returned `dateBounds` unchanged when paging rows or advancing the cursor batch.
- Choose the timestamp axis deliberately:
  - **Financial / Payout Reconciliation:** Filter with `sincePostingDate` and `beforePostingDate`.
  - **Conversion / Traffic Velocity Analysis:** Filter with `sinceEventDate` and `beforeEventDate`.
- Fractional seconds and timezone offsets are accepted and normalized to UTC `Z` form. Each window must be strictly positive and at most 31 days. For multi-month audits, partition into contiguous non-overlapping `<= 31`-day intervals (`[t0, t1)`, `[t1, t2)`) — or call `cj_analyze_earnings`, which performs that partitioning (up to 366 days), follows `sinceCommissionId` cursors, and rolls up by `referringUrl`, `shopperId`, advertiser, PID, status, day, or month. Its `dateAxis: "locking"` mode filters on locking dates for payout forecasting; check `truncatedByMaxBatches` before trusting totals.

## 2. Separate Batch Totals from Row Previews

- Set `recordLimit: 0` when only `batchTotalsUsd`, `count`, and `payloadComplete` are needed for a batch — this minimizes token usage while summing up to 10,000 records server-side using exact micro-dollar BigInt arithmetic.
- When `payloadComplete === false`:
  - Advance to the next upstream CJ batch by passing `sinceCommissionId: nextCursorSinceCommissionId` while keeping the date bounds and all entity filters **unchanged**.
  - Sum `batchTotalsUsd` across each distinct upstream cursor batch (`sinceCommissionId`), **never** across `recordOffset` preview slices of the same batch.

## 3. Account for Restatements & Lifecycle States

- Distinguish `batchTotalsUsd.grossOriginalCommissionUsd` (`original === true`), `batchTotalsUsd.adjustmentsCommissionUsd` (`original === false`), and `batchTotalsUsd.netPubCommissionUsd`.
- When investigating chargebacks, partial returns, or reversals (`original === false`), inspect `originalActionId`, `correctionReason`, `actionStatus` (`new`, `extended`, `locked`, `closed`), `lockingDate`, and `shopperId` (CJ's current field; the deprecated `sid` alias is not queried). Narrow investigations with `actionTypes` and `validationStatuses` filters.
- Never add `recordOffset` preview slices together — `batchTotalsUsd` already covers the entire returned batch of `batchRecordCount` records.
