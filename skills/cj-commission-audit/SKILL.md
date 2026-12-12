---
name: cj-commission-audit
description: Use when reconciling CJ commissions, restatements or reversals across batches.
---

# Reconcile CJ commissions

Use `cj_get_commissions` with a confirmed publisher and contiguous UTC windows of at most 31 days. Choose `sincePostingDate` and `beforePostingDate` for reconciliation, or `sinceEventDate` and `beforeEventDate` for conversions. Reuse returned `dateBounds` exactly while paging.

For totals set `recordLimit: 0`. Count each upstream `batchTotalsUsd` once, even across multiple `recordOffset` previews. When `payloadComplete` is false, advance `sinceCommissionId` to `nextCursorSinceCommissionId` with filters fixed. A missing or repeated cursor means incomplete coverage.

Separate gross original commission, adjustments and net publisher commission. Trace corrections through `originalActionId`, `correctionReason`, `actionStatus`, `lockingDate` and `shopperId`. Distinguish locked from paid. Report axis, coverage, currency, unmatched corrections and limits. For longer rollups use `cj_analyze_earnings` and check `truncatedByMaxBatches`.
