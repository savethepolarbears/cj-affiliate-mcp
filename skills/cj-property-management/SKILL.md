---
name: cj-property-management
description: Audit, create, and update CJ Affiliate publisher promotional properties (PIDs) across websites, social media channels, and newsletters using dry-run previews and read-modify-write safeguards. Use when onboarding a new website or social account to CJ, standardizing property tags/models, or archiving retired sites.
license: MIT
compatibility: Requires Node.js >=26, CJ_PERSONAL_ACCESS_TOKEN, CJ_PUBLISHER_CID, and CJ_ENABLE_WRITES=true (or CLI --enable-writes) for live mutations; dry-run previews work without it.
allowed-tools: mcp__cj-affiliate__cj_list_promotional_properties mcp__cj-affiliate__cj_create_promotional_property mcp__cj-affiliate__cj_update_promotional_property
metadata:
  domain: affiliate-portfolio-ops
  read-only: "false"
---

# CJ Promotional Property (PID) Management

## Mandatory Safety Protocol for All Mutations

1. **Inspect First:** Always call `cj_list_promotional_properties` (`search: "<domain or handle>"`, `status: "ALL"`) to confirm no duplicate PID already exists (including `ARCHIVED` properties that should be reactivated instead of recreated). Enriched rows carry `websiteUrl`, `socialMediaHandle`, `tags`, and `promotionalModels`.
2. **Dry-Run Before Every Live Write:** Call `cj_create_promotional_property` or `cj_update_promotional_property` with `dryRun: true` first. Present the `previous` vs. `mutationInput` diff to the user and obtain explicit confirmation before calling with `dryRun: false`. The MCP write tools are only listed when `CJ_ENABLE_WRITES=true` is set in the server environment; the CLI also accepts `--enable-writes`.
3. **Prefer ARCHIVED Over TERMINATED:** Use `status: "ARCHIVED"` when retiring a site. `TERMINATED` requires `allowTerminate: true` and should only be used when termination is definitely intended.
4. **Model & Tag Standards:** Ensure `primaryModel` accurately reflects the property (`CONTENT_BLOG_MEDIA` for editorial sites, `PRODUCT_COMPARISON_REVIEWS_DISCOVERY` for comparison hubs, `INFLUENCER` for social profiles) and populate concise niche/geo `tags` so advertiser program managers approve applications faster.

Note: create covers WEBSITE, SOCIAL_MEDIA, EMAIL, SERVICES_AND_TOOLS, PAID_SEARCH_ENGINE, PAID_DISPLAY_ADS, and OTHER properties. Updates preserve MOBILE_APP and BROWSER_EXTENSION details by echoing the fetched record, but flat `websiteUrl`/social overrides only apply to matching property types.
