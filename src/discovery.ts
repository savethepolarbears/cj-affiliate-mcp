import * as z from "zod/v4";
import {
  cjId, countryCode, exclusiveWebsiteIds, fail, formatRows, pageOffset, queryCj, readXmlPage, requiredId, textFilter, websiteIdsInput, xmlRow,
  type OutputOptions,
} from "./cj.js";

const MAX_OFFSET_WINDOW = 10_000;
const identifierList = z.array(cjId).min(1).max(50).optional();
const cataloguePage = {
  limit: z.number().int().min(1).max(500).default(25),
  offset: z.number().int().min(0).max(MAX_OFFSET_WINDOW - 1).default(0),
  recordOffset: pageOffset,
};
const validCatalogueWindow = ({ offset, limit }: { offset: number; limit: number }) =>
  offset + limit <= MAX_OFFSET_WINDOW;
const windowError = { path: ["offset"], message: "CJ requires offset + limit <= 10000." };
const price = z.number().nonnegative().finite().optional();
const shoppingFields = ["condition", "mpn", "color", "size"] as const;

export const feedsInput = z.object({
  companyId: cjId.optional(),
  partnerIds: identifierList,
  ...cataloguePage,
}).refine(validCatalogueWindow, windowError);

export const productsInput = z.object({
  companyId: cjId.optional(),
  websiteId: cjId.optional(),
  websiteIds: websiteIdsInput,
  vertical: z.enum(["shopping", "travel", "finance", "all"]).default("shopping")
    .describe("Product vertical. shopping uses shoppingProducts, travel uses travelExperienceProducts, finance uses financeProducts, all uses the generic products query."),
  paginationMode: z.enum(["offset", "cursor"]).default("offset"),
  pageToken: z.string().min(1).max(4096).optional().describe("Use nextPageToken from a previous cursor-mode call."),
  includeLinkCode: z.boolean().default(true),
  shopperId: z.string().max(64).regex(/^[A-Za-z0-9_.-]+$/, "Expected a CJ shopper (Sub-ID) value")
    .refine(value => value !== "0", { message: "shopperId must not be 0." }).optional()
    .describe("Shopper/Sub-ID passed to linkCode so conversions attribute to this campaign or page."),
  keywords: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
  partnerIds: identifierList,
  adIds: identifierList,
  itemListIds: z.array(z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_.:-]+$/, "Expected a valid CJ item list ID"))
    .min(1).max(50).optional()
    .describe("Restrict results to products in these advertiser item lists (from cj_get_program_terms commission.itemList.id)."),
  gtin: z.string().regex(/^\d{8,14}$/).optional(),
  advertiserCountries: z.array(countryCode).min(1).max(25).optional(),
  serviceableAreas: z.array(z.string().trim().min(1).max(80)).min(1).max(25).optional(),
  partnerStatus: z.enum(["JOINED", "NOT_JOINED"]).default("JOINED"),
  availability: z.enum(["IN_STOCK", "OUT_OF_STOCK", "PREORDER", "BACKORDER"]).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  lowPrice: price,
  highPrice: price,
  ...cataloguePage,
  extraFields: z.array(z.enum(shoppingFields)).max(shoppingFields.length).optional(),
}).refine(validCatalogueWindow, windowError).refine(
  ({ lowPrice, highPrice }) => lowPrice === undefined || highPrice === undefined || lowPrice <= highPrice,
  { path: ["highPrice"], message: "highPrice must be at least lowPrice." },
).refine(input => !input.websiteId || !input.websiteIds, exclusiveWebsiteIds).refine(
  input => !input.websiteIds || input.includeLinkCode,
  { path: ["websiteIds"], message: "websiteIds requires includeLinkCode." },
).refine(
  input => !(input.pageToken || input.paginationMode === "cursor") ||
    (!input.offset && !input.gtin && !input.websiteIds),
  { path: ["paginationMode"], message: "Cursor mode requires a single PID and excludes offset and GTIN." },
).refine(
  input => !(input.pageToken || input.paginationMode === "cursor") ||
    input.vertical === "shopping" || input.vertical === "all",
  { path: ["paginationMode"], message: "Cursor pagination requires vertical shopping or all. Use offset mode for travel or finance." },
).refine(
  input => !input.gtin || input.vertical === "shopping",
  { path: ["gtin"], message: "gtin is only available with vertical=shopping." },
).refine(
  input => !input.extraFields?.length || input.vertical === "shopping",
  { path: ["extraFields"], message: "Shopping extra fields require vertical=shopping." },
).refine(
  input => input.vertical !== "finance" ||
    (!input.currency && input.lowPrice === undefined && input.highPrice === undefined &&
      !input.advertiserCountries && !input.serviceableAreas && !input.availability),
  { path: ["vertical"], message: "Finance vertical does not support currency, price, advertiser-country, serviceable-area or availability filters." },
).refine(
  input => input.vertical !== "travel" || !input.availability,
  { path: ["availability"], message: "availability is not supported with vertical=travel." },
).refine(
  input => !input.shopperId || input.includeLinkCode,
  { path: ["shopperId"], message: "shopperId requires includeLinkCode." },
);

const propertyStatuses = ["ACTIVE", "ARCHIVED", "TERMINATED"] as const;
const propertyStatus = z.enum(propertyStatuses);
const maxInventorySize = 10_000;
export const propertiesInput = z.object({
  publisherId: cjId.optional().describe("Publisher company ID, or CJ_PUBLISHER_CID."),
  all: z.boolean().default(false).describe("Fetch all matching PIDs across CJ pages. Defaults to all statuses. " +
    "Page through the returned IDs with recordOffset."),
  status: z.enum([...propertyStatuses, "ALL"]).optional()
    .describe("Defaults to ACTIVE for a page, or ALL with all=true, which queries each status separately."),
  search: textFilter.describe("Match a promotional property's name, description or PID."),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).max(2_147_483_647).default(0),
  recordOffset: pageOffset,
}).refine(
  input => !input.all || !input.offset,
  { path: ["all"], message: "An all-properties inventory must start at offset 0." },
);

// Email output fields are Strings in the Promotional Properties query schema
// (emailMailingListSize/emailOpenRate are Int/Float only in the mutation input), so the
// read validator expects strings and the write path converts them back to numbers.
const propertyRecord = z.object({
  id: cjId,
  publisherId: cjId,
  name: z.string(),
  description: z.string().nullish(),
  status: propertyStatus,
  isPrimary: z.boolean(),
  createdAt: z.string().nullish(),
  updatedAt: z.string().nullish(),
  tags: z.array(z.object({ name: z.string() })).default([]),
  promotionalModels: z.array(z.object({
    type: z.string(), description: z.string().nullish(), isPrimary: z.boolean(),
  })).default([]),
  propertyTypeDetails: z.looseObject({
    type: z.string(),
    websiteUrl: z.string().nullish(),
    socialMediaPlatform: z.string().nullish(),
    socialMediaHandle: z.string().nullish(),
    emailAddress: z.string().nullish(),
    emailMailingListSize: z.string().nullish(),
    emailOpenRate: z.string().nullish(),
    servicesAndToolsMarketingSiteUrl: z.string().nullish(),
    paidSearchEngineDescription: z.string().nullish(),
    paidDisplayAdsDescription: z.string().nullish(),
    otherDescription: z.string().nullish(),
    mobileAppName: z.string().nullish(),
    mobileAppDownloadInformation: z.array(z.looseObject({
      mobileAppPlatform: z.string(), mobileAppDownloadLink: z.string(),
    })).nullish(),
    browserExtensionName: z.string().nullish(),
    browserExtensionDescription: z.string().nullish(),
    browserExtensionDownloadInformation: z.array(z.looseObject({
      browserExtensionBrowser: z.string(), browserExtensionDownloadLink: z.string(),
    })).nullish(),
  }),
});

const propertiesResult = z.object({
  data: z.object({
    promotionalProperties: z.object({
      totalCount: z.number().int().nonnegative(),
      resultList: z.array(propertyRecord).max(100),
    }),
  }),
});

// Inline fragments for every PromotionalPropertyTypeDetails implementation. Note:
// browserExtensionTrackingConsentType appears in CJ's docs but is not a live query field,
// so it is deliberately not selected.
const propertySelection = "id publisherId name description status isPrimary createdAt updatedAt " +
  "tags { name } promotionalModels { type description isPrimary } " +
  "propertyTypeDetails { type " +
  "... on PromotionalPropertyWebsiteDetails { websiteUrl } " +
  "... on PromotionalPropertySocialMediaDetails { socialMediaPlatform socialMediaHandle } " +
  "... on PromotionalPropertyEmailDetails { emailAddress emailMailingListSize emailOpenRate } " +
  "... on PromotionalPropertyServicesAndToolsDetails { servicesAndToolsMarketingSiteUrl } " +
  "... on PromotionalPropertyPaidSearchDetails { paidSearchEngineDescription } " +
  "... on PromotionalPropertyPaidDisplayAdsDetails { paidDisplayAdsDescription } " +
  "... on PromotionalPropertyOtherDetails { otherDescription } " +
  "... on PromotionalPropertyMobileAppDetails { mobileAppName mobileAppDownloadInformation { mobileAppPlatform mobileAppDownloadLink } } " +
  "... on PromotionalPropertyBrowserExtensionDetails { browserExtensionName browserExtensionDescription browserExtensionDownloadInformation { browserExtensionBrowser browserExtensionDownloadLink } } }";

function mapProperty(property: z.infer<typeof propertyRecord>) {
  const { propertyTypeDetails, tags, ...record } = property;
  return {
    ...record,
    propertyType: propertyTypeDetails.type,
    websiteUrl: propertyTypeDetails.websiteUrl ?? null,
    socialMediaPlatform: propertyTypeDetails.socialMediaPlatform ?? null,
    socialMediaHandle: propertyTypeDetails.socialMediaHandle ?? null,
    tags: tags.map(tag => tag.name),
    propertyTypeDetails,
  };
}

async function fetchPropertyPage(
  publisherId: string, status: NonNullable<z.infer<typeof propertiesInput>["status"]>,
  search: string | undefined, limit: number, offset: number,
) {
  const searchArg = search === undefined ? "" : ", search: " + JSON.stringify(search);
  const statusArg = status === "ALL" ? "" : ", status: " + status;
  const query = "{ promotionalProperties(publisherId: " + JSON.stringify(publisherId) + statusArg +
    ", limit: " + limit + ", offset: " + offset + searchArg +
    ") { totalCount resultList { " + propertySelection + " } } }";
  const parsed = propertiesResult.safeParse(await queryCj("properties", query));
  if (!parsed.success) fail("CJ returned invalid promotional properties.");
  const { totalCount, resultList } = parsed.data.data.promotionalProperties;
  const count = resultList.length;
  if (count > limit || (count > 0 && offset + count > totalCount) ||
      resultList.some(property => BigInt(property.publisherId) !== BigInt(publisherId) ||
        (status !== "ALL" && property.status !== status))) {
    fail("CJ returned inconsistent promotional properties for the selected publisher.");
  }
  const nextOffset = count > 0 && offset + count < totalCount ? offset + count : null;
  return { totalCount, count, nextOffset, properties: resultList.map(mapProperty) };
}

/** Single-property read via promotionalProperty(id); used for safe read-modify-write updates. */
export async function fetchPromotionalProperty(id: string) {
  const result = z.object({ data: z.object({ promotionalProperty: propertyRecord.nullable() }) });
  const query = "query OneProperty($id: ID!) { promotionalProperty(id: $id) { " + propertySelection + " } }";
  const parsed = result.safeParse(await queryCj("properties", query, { id }));
  if (!parsed.success) fail("CJ returned an invalid promotional property.");
  const property = parsed.data.data.promotionalProperty;
  if (!property || property.id !== id) fail("Promotional property " + id + " was not found in CJ.", "validation");
  return mapProperty(property);
}

export async function listPromotionalProperties(input: z.infer<typeof propertiesInput>, options?: OutputOptions): Promise<Record<string, unknown>> {
  const publisherId = requiredId(input.publisherId ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const { all, search, offset, recordOffset } = input;
  const status = input.status ?? (all ? "ALL" : "ACTIVE");
  const limit = input.limit ?? (all ? 100 : 10);
  if (!all) {
    const { properties, ...metadata } = await fetchPropertyPage(publisherId, status, search, limit, offset);
    return formatRows({ publisherId, ...metadata, offset, limit }, "properties", properties, recordOffset, limit, options?.maxBytes);
  }
  // CJ does not document what an omitted status returns, so ALL queries each status explicitly.
  // Pages within a status stay sequential (nextOffset depends on the previous page);
  // statuses themselves are independent and fan out in parallel.
  const statuses = status === "ALL" ? propertyStatuses : [status];
  // Fetch every status's head page first (at most three calls) and enforce the
  // inventory cap before paginating anything.
  const heads = await Promise.all(statuses.map(current => fetchPropertyPage(publisherId, current, search, limit, 0)));
  const totalCount = heads.reduce((sum, head) => sum + head.totalCount, 0);
  if (totalCount > maxInventorySize) {
    fail("CJ matched more than 10,000 properties. Fetch pages with a single status or narrow the search.");
  }
  const perStatus = await Promise.all(statuses.map(async (current, statusIndex) => {
    const statusIds = new Set<string>();
    const head = heads[statusIndex]!;
    let page = head;
    for (;;) {
      if (page.totalCount !== head.totalCount) fail("CJ property counts changed during the inventory. Retry the request.");
      for (const property of page.properties) {
        if (statusIds.has(property.id)) fail("CJ repeated a property during the inventory. Retry the request.");
        statusIds.add(property.id);
      }
      if (page.nextOffset === null) break;
      page = await fetchPropertyPage(publisherId, current, search, limit, page.nextOffset);
    }
    return { ids: statusIds, totalCount: head.totalCount };
  }));
  const ids = new Set(perStatus.flatMap(({ ids: statusIds }) => [...statusIds]));
  if (ids.size !== totalCount) fail("CJ returned an incomplete property inventory. Retry the request.");
  const propertyIds = [...ids];
  return formatRows({ publisherId, status, count: ids.size, totalCount },
    "propertyIds", propertyIds, recordOffset, propertyIds.length, options?.maxBytes);
}

export const advertisersInput = z.object({
  requestorCid: cjId.optional(),
  advertiserIds: z.string().max(350).regex(/^(joined|notjoined|\d+(,\d+)*)$/i).optional(),
  advertiserName: textFilter,
  mobileTrackingCertified: z.boolean().optional(),
  keywords: textFilter,
  pageNumber: z.number().int().min(1).default(1),
  recordsPerPage: z.number().int().min(1).max(100).default(25),
  recordOffset: pageOffset,
});

const catalogResult = z.object({
  data: z.record(z.string(), z.object({
    totalCount: z.number().int().nonnegative(),
    count: z.number().int().min(0).max(500),
    nextPage: z.string().min(1).max(4096).nullish(),
    resultList: z.array(z.record(z.string(), z.unknown())).max(500),
  })),
});

async function catalogueQuery(
  name: "productFeeds" | "shoppingProducts" | "travelExperienceProducts" | "financeProducts" | "products",
  args: Record<string, string | number | string[] | undefined>,
  selection: string,
  enums: { partnerStatus?: string; availability?: string } = {},
) {
  const literals = Object.entries(args)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => key + ": " + JSON.stringify(value));
  for (const [key, value] of Object.entries(enums)) {
    if (value !== undefined) literals.push(key + ": " + value);
  }
  const payload = await queryCj("products", "{ " + name + "(" + literals.join(", ") +
    ") { totalCount count " + (name === "products" ? "nextPage " : "") + "resultList { " + selection + " } } }");
  const parsed = catalogResult.safeParse(payload);
  const page = parsed.success ? parsed.data.data[name] : undefined;
  if (!page || page.count !== page.resultList.length || page.count > page.totalCount) {
    fail("CJ returned missing or inconsistent " + name + " results.");
  }
  return page;
}

function pagination(totalCount: number, count: number, offset: number, limit: number) {
  const next = offset + count;
  const nextOffset = count > 0 && next < totalCount && next < MAX_OFFSET_WINDOW ? next : null;
  return {
    totalCount, count, offset, limit, nextOffset,
    // CJ rejects offset + limit > 10000, so shrink the next page near the window edge.
    nextLimit: nextOffset === null ? null : Math.min(limit, MAX_OFFSET_WINDOW - nextOffset),
    offsetWindowExhausted: next >= MAX_OFFSET_WINDOW && next < totalCount,
  };
}

export async function listProductFeeds(input: z.infer<typeof feedsInput>, options?: OutputOptions): Promise<Record<string, unknown>> {
  const { offset, limit, partnerIds, recordOffset } = input;
  const companyId = requiredId(input.companyId ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const result = await catalogueQuery("productFeeds", { companyId, partnerIds, limit, offset },
    "adId feedName advertiserId advertiserName advertiserCountry productCount currency language sourceFeedType lastUpdated");
  return formatRows(pagination(result.totalCount, result.count, offset, limit),
    "resultList", result.resultList, recordOffset, limit, options?.maxBytes);
}

export async function searchProducts(input: z.infer<typeof productsInput>, options?: OutputOptions): Promise<Record<string, unknown>> {
  const { offset, limit, lowPrice, highPrice, recordOffset } = input;
  const companyId = requiredId(input.companyId ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const configuredCid = process.env.CJ_PUBLISHER_CID?.trim();
  const useConfiguredPid = input.companyId === undefined || companyId === configuredCid;
  const fallbackPid = useConfiguredPid ? process.env.CJ_WEBSITE_PID?.trim() : undefined;
  const requestedPid = input.websiteId ?? fallbackPid;
  const pid = input.includeLinkCode && !input.websiteIds && requestedPid
    ? requiredId(requestedPid, "CJ_WEBSITE_PID")
    : null;
  if (input.shopperId && pid === null && !input.websiteIds) {
    fail("shopperId requires a promotional property ID. Pass websiteId or set CJ_WEBSITE_PID for the selected company.", "validation");
  }
  const useCursor = Boolean(input.pageToken) || input.paginationMode === "cursor";
  // CJ allows only one PID per publisher request, so multi-PID searches stay one call
  // per PID; those independent calls run in parallel (reserveCall is synchronous).
  const pages = await Promise.all([...new Set(input.websiteIds ?? [pid])].map(async propertyId => {
    const root = useCursor || input.vertical === "all" ? "products"
      : input.vertical === "travel" ? "travelExperienceProducts"
        : input.vertical === "finance" ? "financeProducts" : "shoppingProducts";
    const commonFields = "id catalogId title description advertiserId advertiserName advertiserCountry " +
      "brand imageLink price { amount currency } salePrice { amount currency } link lastUpdated adId";
    let fields: string[];
    if (root === "shoppingProducts") {
      fields = [
        "id catalogId title description advertiserId advertiserName advertiserCountry",
        "brand gtin imageLink availability",
        "price { amount currency } salePrice { amount currency }",
        ...new Set(input.extraFields),
      ];
    } else if (root === "financeProducts") {
      // FinanceProduct has no price/catalogId; card fields live on the CreditCard fragment.
      fields = [
        "id title description advertiserId advertiserName adId imageLink destinationUrl lastUpdated promotionType",
        "... on CreditCard { creditRating marketingCopy cardType }",
      ];
    } else if (useCursor && input.vertical === "shopping") {
      fields = [
        commonFields,
        "... on Shopping { gtin availability" + [...new Set(input.extraFields)].map(field => " " + field).join("") + " }",
      ];
    } else {
      fields = [commonFields];
    }
    if (propertyId !== null) {
      const shopperArg = input.shopperId ? ", shopperId: " + JSON.stringify(input.shopperId) : "";
      fields.push("linkCode(pid: " + JSON.stringify(propertyId) + shopperArg + ") { clickUrl }");
    }
    const result = await catalogueQuery(root, {
      companyId, offset: useCursor ? undefined : offset, page: input.pageToken,
      limit, lowPrice, highPrice, currency: input.currency,
      keywords: input.keywords, partnerIds: input.partnerIds, adIds: input.adIds, itemListIds: input.itemListIds,
      gtin: input.gtin, advertiserCountries: input.advertiserCountries, serviceableAreas: input.serviceableAreas,
    }, fields.filter(Boolean).join(" "), { partnerStatus: input.partnerStatus, availability: input.availability });
    if (useCursor && result.nextPage && result.nextPage === input.pageToken) {
      fail("CJ returned a non-advancing product page token.");
    }
    const metadata = useCursor
      ? { totalCount: result.totalCount, count: result.count, limit, nextPageToken: result.nextPage ?? null }
      : pagination(result.totalCount, result.count, offset, limit);
    return { pid: propertyId, metadata, products: result.resultList };
  }));
  if (!input.websiteIds) {
    const page = pages[0]!;
    return formatRows({ ...page.metadata, attributedWebsitePid: page.pid },
      "products", page.products, recordOffset, limit, options?.maxBytes);
  }
  const products = pages.flatMap(page => page.products.map(product => ({ ...product, attributedWebsitePid: page.pid })));
  return formatRows({ propertyPages: pages.map(page => ({ websiteId: page.pid, ...page.metadata })) },
    "products", products, recordOffset, products.length, options?.maxBytes);
}

function xmlObject(value: unknown) {
  const parsed = xmlRow.safeParse(value);
  return parsed.success ? parsed.data : {};
}

function xmlText(value: unknown): string | null {
  const text = typeof value === "string" ? value : xmlObject(value)["#text"];
  return typeof text === "string" && text !== "" ? text : null;
}

const xmlList = z.array(z.unknown());
function xmlItems(value: unknown) {
  const parsed = xmlList.safeParse(value ?? []);
  if (!parsed.success) fail("CJ returned an unexpected advertiser list.");
  return parsed.data;
}

function normaliseAction(value: unknown) {
  const action = xmlObject(value);
  const commission = xmlObject(action.commission);
  return {
    id: xmlText(action.id),
    name: xmlText(action.name),
    type: xmlText(action.type),
    defaultCommission: xmlText(commission.default),
    itemListCommissions: xmlItems(commission.itemlist).map(item => {
      const attributes = xmlObject(item);
      return { id: xmlText(attributes.id), name: xmlText(attributes.name), rate: xmlText(item) };
    }),
  };
}

const advertiserFields = {
  advertiserId: "advertiser-id", advertiserName: "advertiser-name", accountStatus: "account-status",
  relationshipStatus: "relationship-status", programUrl: "program-url", language: "language",
  networkRank: "network-rank", sevenDayEpc: "seven-day-epc", threeMonthEpc: "three-month-epc",
  performanceIncentives: "performance-incentives", mobileTrackingCertified: "mobile-tracking-certified",
  mobileSupported: "mobile-supported", cookielessTrackingEnabled: "cookieless-tracking-enabled",
} as const;

function normaliseAdvertiser(advertiser: Record<string, unknown>) {
  const category = xmlObject(advertiser["primary-category"]);
  const parent = xmlText(category.parent);
  const child = xmlText(category.child);
  return {
    ...Object.fromEntries(Object.entries(advertiserFields).map(([key, field]) => [key, xmlText(advertiser[field])])),
    primaryCategory: parent || child ? { parent, child } : null,
    actions: xmlItems(xmlObject(advertiser.actions).action).map(normaliseAction),
    linkTypes: xmlItems(xmlObject(advertiser["link-types"])["link-type"])
      .map(xmlText).filter((type): type is string => type !== null),
  };
}

export async function lookupAdvertisers(input: z.infer<typeof advertisersInput>, options?: OutputOptions): Promise<Record<string, unknown>> {
  const { advertiserName, keywords, pageNumber, recordsPerPage, recordOffset } = input;
  const requestorCid = requiredId(input.requestorCid ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  // mobile-tracking-certified alone is not a CJ selector: it needs advertiser-ids
  // (defaulted to "joined" below) or it silently matches nothing.
  const hasSearchFilter = Boolean(advertiserName || keywords);
  const ids = input.advertiserIds?.toLowerCase() ?? (hasSearchFilter ? undefined : "joined");
  const { rows, metadata } = await readXmlPage("advertisers", "advertiser", {
    "requestor-cid": requestorCid,
    "advertiser-ids": ids,
    "advertiser-name": advertiserName,
    "mobile-tracking-certified": input.mobileTrackingCertified,
    keywords,
    "page-number": pageNumber,
    "records-per-page": recordsPerPage,
  }, recordsPerPage, ["actions.action", "actions.action.commission.itemlist", "link-types.link-type"]);
  return formatRows(metadata, "advertisers", rows.map(normaliseAdvertiser), recordOffset, recordsPerPage, options?.maxBytes);
}
