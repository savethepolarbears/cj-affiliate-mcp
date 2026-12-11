import * as z from "zod/v4";
import {
  advertiserPage, cjId, fail, formatRows, pageOffset, queryCj, readXml, requiredId, textFilter, xmlRow,
} from "./cj.js";

const MAX_OFFSET_WINDOW = 10_000;
const identifierList = z.array(cjId).min(1).max(50).optional();
const cataloguePage = {
  limit: z.number().int().min(1).max(500).default(25),
  offset: z.number().int().min(0).max(MAX_OFFSET_WINDOW - 1).default(0),
  recordOffset: pageOffset,
};
const price = z.number().nonnegative().finite().optional();
const shoppingFields = ["condition", "mpn", "color", "size"] as const;

export const feedsInput = z.object({
  companyId: cjId.optional(),
  partnerIds: identifierList,
  ...cataloguePage,
});

export const productsInput = z.object({
  companyId: cjId.optional(),
  websiteId: cjId.optional(),
  includeLinkCode: z.boolean().default(true),
  keywords: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
  partnerIds: identifierList,
  adIds: identifierList,
  partnerStatus: z.enum(["JOINED", "NOT_JOINED"]).default("JOINED"),
  availability: z.enum(["IN_STOCK", "OUT_OF_STOCK", "PREORDER", "BACKORDER"]).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  lowPrice: price,
  highPrice: price,
  ...cataloguePage,
  extraFields: z.array(z.enum(shoppingFields)).max(shoppingFields.length).optional(),
});

export const advertisersInput = z.object({
  requestorCid: cjId.optional(),
  advertiserIds: z.string().max(350).regex(/^(joined|notjoined|\d+(,\d+)*)$/i).optional(),
  advertiserName: textFilter,
  keywords: textFilter,
  pageNumber: z.number().int().min(1).default(1),
  recordsPerPage: z.number().int().min(1).max(100).default(25),
  recordOffset: pageOffset,
});

const catalogResult = z.object({
  data: z.record(z.string(), z.object({
    totalCount: z.number().int().nonnegative(),
    count: z.number().int().min(0).max(500),
    resultList: z.array(z.record(z.string(), z.unknown())).max(500),
  })),
});

function checkWindow(offset: number, limit: number): void {
  if (offset + limit > MAX_OFFSET_WINDOW) fail("CJ requires offset + limit <= 10000.");
}

async function catalogueQuery(
  name: "productFeeds" | "shoppingProducts",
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
    ") { totalCount count resultList { " + selection + " } } }");
  const parsed = catalogResult.safeParse(payload);
  const page = parsed.success ? parsed.data.data[name] : undefined;
  if (!page || page.count !== page.resultList.length || page.count > page.totalCount) {
    fail("CJ returned missing or inconsistent " + name + " results.");
  }
  return page;
}

function pagination(totalCount: number, count: number, offset: number, limit: number) {
  const next = offset + count;
  return {
    totalCount, count, offset, limit,
    nextOffset: count > 0 && next < totalCount && next < MAX_OFFSET_WINDOW ? next : null,
  };
}

export async function listProductFeeds(input: z.infer<typeof feedsInput>): Promise<string> {
  const { offset, limit, partnerIds, recordOffset } = input;
  checkWindow(offset, limit);
  const companyId = requiredId(input.companyId ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const result = await catalogueQuery("productFeeds", { companyId, partnerIds, limit, offset },
    "adId feedName advertiserId advertiserName advertiserCountry productCount currency language sourceFeedType lastUpdated");
  return formatRows(pagination(result.totalCount, result.count, offset, limit),
    "resultList", result.resultList, recordOffset, limit);
}

export async function searchProducts(input: z.infer<typeof productsInput>): Promise<string> {
  const { offset, limit, lowPrice, highPrice, recordOffset } = input;
  checkWindow(offset, limit);
  if (lowPrice !== undefined && highPrice !== undefined && highPrice < lowPrice) {
    fail("highPrice must be at least lowPrice.");
  }
  const companyId = requiredId(input.companyId ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const fallbackPid = cjId.safeParse(process.env.CJ_WEBSITE_PID?.trim());
  const pid = input.includeLinkCode ? input.websiteId ?? (fallbackPid.success ? fallbackPid.data : null) : null;
  const fields = [
    "id catalogId title description advertiserId advertiserName advertiserCountry brand gtin imageLink availability",
    "price { amount currency } salePrice { amount currency }",
    ...new Set(input.extraFields),
  ];
  if (pid !== null) fields.push("linkCode(pid: " + JSON.stringify(pid) + ") { clickUrl }");
  const result = await catalogueQuery("shoppingProducts", {
    companyId, offset, limit, lowPrice, highPrice, currency: input.currency,
    keywords: input.keywords, partnerIds: input.partnerIds, adIds: input.adIds,
  }, fields.join(" "), { partnerStatus: input.partnerStatus, availability: input.availability });
  return formatRows({
    ...pagination(result.totalCount, result.count, offset, limit),
    attributedWebsitePid: pid,
  }, "products", result.resultList, recordOffset, limit);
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

export async function lookupAdvertisers(input: z.infer<typeof advertisersInput>): Promise<string> {
  const { advertiserName, keywords, pageNumber, recordsPerPage, recordOffset } = input;
  const requestorCid = requiredId(input.requestorCid ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const ids = input.advertiserIds?.toLowerCase() ?? (advertiserName || keywords ? undefined : "joined");
  const root = await readXml("advertisers", {
    "requestor-cid": requestorCid,
    "advertiser-ids": ids,
    "advertiser-name": advertiserName,
    keywords,
    "page-number": pageNumber,
    "records-per-page": recordsPerPage,
  });
  const parsed = advertiserPage.safeParse(root.advertisers);
  if (!parsed.success || parsed.data["records-returned"] !== parsed.data.advertiser.length) {
    fail("CJ Advertiser Lookup returned inconsistent pagination metadata.");
  }
  const page = parsed.data;
  return formatRows({
    totalMatched: page["total-matched"],
    recordsReturned: page["records-returned"],
    pageNumber: page["page-number"],
  }, "advertisers", page.advertiser.map(normaliseAdvertiser), recordOffset, recordsPerPage);
}
