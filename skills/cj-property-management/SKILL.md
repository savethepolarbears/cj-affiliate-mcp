---
name: cj-property-management
description: Use when previewing or verifying CJ property creation, updates or archival.
---

# Review a CJ promotional property

Look up the domain or handle with `cj_list_promotional_properties`, `status: "ALL"`. Check archived entries for duplicates. Confirm publisher, PID, property type, model, URL and tags.

Preview with `dryRun: true` on `cj_create_promotional_property` or `cj_update_promotional_property`. The server hides both unless `CJ_ENABLE_WRITES` is enabled. Leave that gate unchanged. The CLI supports `--dry-run` without enabling writes. Creation can be previewed offline with explicit inputs. Updates read the existing property first.

Show the exact `previous` versus `mutationInput` diff. Preserve unrelated fields and app details. Prefer reversible archival. Termination requires explicit intent and `allowTerminate: true`. Require approval for the exact live change. Read the PID back after a write or timeout before considering a retry.
