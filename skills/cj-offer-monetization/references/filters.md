# Offer filters and pagination

- **Merchant Links, Banners, Text Links & Coupons (`cj_search_links`):**
  - Default `advertiserIds` to `"joined"`. Use either `websiteId` or `websiteIds` (up to five distinct PIDs; one CJ request per PID, run in parallel).
  - Filter by `targetedCountry` (2-letter ISO code), `promotionType` (such as `coupon` or `sale/discount`), `keywords`, `eventName`, or `allowDeepLinking: true`. Promotion dates are `MM/DD/YYYY` (end date may be `"ongoing"`) and require `promotionType`.
  - Exclude offers whose `promotionEndDate` is in the past; prefer `clickUrl` over raw `linkCodeHtml` unless an HTML embed pixel is explicitly needed.
- **Structured Catalog Items across Shopping, Travel & Finance (`cj_list_product_feeds` -> `cj_search_products`):**
  - Run `cj_list_product_feeds` first when discovering which joined partners publish Shopping, Travel, or Finance feeds (`adId`, `sourceFeedType`, `currency`, `productCount`).
  - Run `cj_search_products` with `partnerStatus: "JOINED"` and `includeLinkCode: true`. Choose the surface with `vertical`: `"shopping"` (default; supports `gtin` and `extraFields` such as `condition`, `mpn`, `color`, `size`), `"travel"`, `"finance"` (CreditCard fields such as `creditRating`; no currency/price/availability filters), or `"all"` (generic `products` query).
  - CJ allows only one PID per product request, so multi-PID `websiteIds` searches fan out to one CJ request per PID and return `propertyPages` plus `attributedWebsitePid` per row.
  - Use offset pagination within CJ's 10,000-row window, passing both `nextOffset` and the shrunken `nextLimit` near the window edge, or `paginationMode: "cursor"` with `vertical: "shopping"` or `"all"` (single PID, no `gtin`/`extraFields`) to page beyond 10,000 products via `nextPageToken`.
  - Pass `itemListIds` (from `cj_get_program_terms` `commission.itemList.id`; inspect them with `cj_get_item_list`) to restrict any vertical to SKUs earning elevated contract rates.
- **Deterministic Deep Links (`cj_build_deep_link`):** For a joined advertiser with `allowDeepLinking: true`, builds a tracked `?url=<destination>` link on a verified base `clickUrl`, checking that the destination registrable domain matches the advertiser's destination domain and stamping optional `sid`. Prefer server-generated product `linkCode.clickUrl` when the destination is a catalog product.
