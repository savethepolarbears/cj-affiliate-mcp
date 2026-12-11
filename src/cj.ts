import { XMLParser, XMLValidator } from "fast-xml-parser";
import * as z from "zod/v4";

const DAY = 86_400_000;
export const MAX_RESULT_BYTES = 7_500;
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MICROS = 1_000_000n;
export const cjId = z.string().regex(/^\d{1,32}$/, "Expected a numeric CJ ID");
export const timestamp = z.iso.datetime({ offset: true })
  .transform(value => new Date(Date.parse(value)).toISOString().replace(/\.\d{3}Z$/, "Z"));
export const pageOffset = z.number().int().min(0).max(10_000).default(0);
const money = z.string().regex(/^-?\d{1,36}(?:\.\d{1,6}0*)?$/);
export const countryCode = z.string().regex(/^[A-Za-z]{2}$/).transform(value => value.toUpperCase());
export const textFilter = z.string().trim().min(1).max(250).optional();
/** Link Sub-ID appended to `clickUrl` as `?sid=`; Link Search has no server-side sid parameter. Products use `shopperId` instead. */
export const sidInput = z.string().trim().min(1).max(64)
  .regex(/^[A-Za-z0-9_.-]+$/, "Expected a CJ Sub-ID value")
  .refine(value => value !== "0", { message: "sid must not be 0." }).optional()
  .describe("Optional Sub-ID (1-64 URL-safe chars, never '0') appended to attributed link click URLs.");

/** Appends or replaces the `sid` query parameter on a CJ tracking URL; unparseable URLs are returned unchanged. */
export function withSid(clickUrl: string | null, sid?: string): string | null {
  if (!clickUrl || !sid) return clickUrl;
  try {
    const parsed = new URL(clickUrl);
    parsed.searchParams.set("sid", sid);
    return parsed.toString();
  } catch {
    return clickUrl;
  }
}

export const commissionsInput = z.object({
  publisherIds: z.array(cjId).min(1).max(50).optional(),
  sincePostingDate: timestamp.optional(),
  beforePostingDate: timestamp.optional(),
  sinceEventDate: timestamp.optional(),
  beforeEventDate: timestamp.optional(),
  sinceLockingDate: timestamp.optional()
    .describe("Filter by payout locking date (UTC ISO-8601). Use with beforeLockingDate to forecast an upcoming payout cycle."),
  beforeLockingDate: timestamp.optional(),
  advertiserIds: z.array(cjId).min(1).max(50).optional(),
  websiteIds: z.array(cjId).min(1).max(50).optional(),
  adIds: z.array(cjId).min(1).max(50).optional().describe("Restrict to commissions from specific CJ ad/link IDs."),
  commissionIds: z.array(cjId).min(1).max(50).optional()
    .describe("Look up specific commission IDs directly; no date window is required."),
  actionStatuses: z.array(z.enum(["new", "extended", "locked", "closed"])).min(1).max(4).optional(),
  actionTypes: z.array(z.enum(["bonus", "click", "imp", "item_lead", "item_sale", "perf_inc", "sim_lead", "sim_sale"])).min(1).max(8).optional(),
  lockingMethods: z.array(z.enum(["IMMEDIATE", "FIXED_DATE", "OPEN_ENDED", "FIXED_DURATION"])).min(1).max(4).optional(),
  validationStatuses: z.array(z.enum(["PENDING", "ACCEPTED", "DECLINED", "AUTOMATED"])).min(1).max(4).optional(),
  sinceCommissionId: cjId.optional().describe("Use maxCommissionId from the previous CJ batch."),
  includeItems: z.boolean().default(false),
  includeSituations: z.boolean().default(false)
    .describe("Include situationDetails (contract situations that applied, e.g. New vs Existing Customer). Slower for CJ to resolve."),
  includeDeviceFunnel: z.boolean().default(false)
    .describe("Include initiating/concluding browser and device fields for cross-device funnel analysis."),
  verticalPreset: z.enum(["none", "travel", "finance", "retail"]).default("none")
    .describe("Request a curated subset of advertiser verticalAttributes (travel bookings, finance applications, retail items)."),
  recordOffset: pageOffset.describe("Inspect another slice of the same batch. Keep filters and cursor fixed."),
  recordLimit: z.number().int().min(0).max(50).default(10).describe("Rows to show. Set 0 for batch totals only."),
});

export const websiteIdsInput = z.array(cjId).min(1).max(5).optional()
  .describe("Run the same search for up to five promotional property IDs.");
export const exclusiveWebsiteIds = {
  path: ["websiteIds"], message: "Use websiteId or websiteIds, not both.",
};

function promotionDateOrdinal(value: string): number | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (daysInMonth === undefined || day < 1 || day > daysInMonth) return null;
  return year * 10_000 + month * 100 + day;
}

const promotionDate = z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, "Expected MM/DD/YYYY")
  .refine(value => promotionDateOrdinal(value) !== null, { message: "Expected a real MM/DD/YYYY calendar date." });
const promotionEndDate = z.union([promotionDate, z.literal("ongoing")]);

export const linksInput = z.object({
  websiteId: cjId.optional(),
  websiteIds: websiteIdsInput,
  advertiserIds: z.string().max(350).regex(/^(joined|notjoined|\d+(,\d+)*)$/i).default("joined"),
  keywords: textFilter,
  linkType: textFilter,
  linkId: cjId.optional().describe("Look up an active link by its CJ link ID."),
  targetedCountry: countryCode.optional().describe("Two-letter target country code."),
  language: textFilter,
  promotionType: textFilter,
  promotionStartDate: promotionDate.optional().describe("Promotion start date in MM/DD/YYYY format. Requires promotionType."),
  promotionEndDate: promotionEndDate.optional().describe("Promotion end date in MM/DD/YYYY format, \"ongoing\", or omit for any end date. Requires promotionType."),
  lastUpdated: promotionDate.optional().describe("Only links updated since this MM/DD/YYYY date (inclusive)."),
  eventName: textFilter.describe("Event or occurrence the link relates to, such as a holiday."),
  category: textFilter,
  allowDeepLinking: z.boolean().optional(),
  sid: sidInput,
  crossDeviceOnly: z.boolean().optional(),
  mobileAppDownload: z.boolean().optional(),
  mobileOptimized: z.boolean().optional(),
  pageNumber: z.number().int().min(1).default(1),
  recordsPerPage: z.number().int().min(1).max(100).default(25),
  recordOffset: pageOffset.describe("Inspect another slice of the same link search page."),
}).refine(input => !input.websiteId || !input.websiteIds, exclusiveWebsiteIds)
  .refine(input => (!input.promotionStartDate && !input.promotionEndDate) || input.promotionType !== undefined,
    { path: ["promotionType"], message: "Promotion-type is required with promotion start/end dates." })
  .refine(input => {
    if (!input.promotionStartDate || !input.promotionEndDate || input.promotionEndDate === "ongoing") return true;
    const start = promotionDateOrdinal(input.promotionStartDate);
    const end = promotionDateOrdinal(input.promotionEndDate);
    return start === null || end === null || start <= end;
  }, { path: ["promotionEndDate"], message: "promotionEndDate must not be before promotionStartDate." });

const commissionRecord = z.looseObject({
  commissionId: cjId,
  orderId: z.string().nullish(),
  original: z.boolean(),
  originalActionId: z.string().nullish(),
  correctionReason: z.string().nullish(),
  actionStatus: z.string().nullish(),
  actionType: z.string().nullish(),
  actionTrackerName: z.string().nullish(),
  aid: z.string().nullish(),
  advertiserId: z.string().nullish(),
  advertiserName: z.string().nullish(),
  websiteId: z.string().nullish(),
  websiteName: z.string().nullish(),
  publisherId: z.string().nullish(),
  clickDate: z.string().nullish(),
  clickReferringURL: z.string().nullish(),
  eventDate: z.string().nullish(),
  postingDate: z.string().nullish(),
  lockingDate: z.string().nullish(),
  lockingMethod: z.string().nullish(),
  pubCommissionAmountUsd: money,
  saleAmountUsd: money.nullable(),
  orderDiscountUsd: money.nullish(),
  pubCommissionAmountPubCurrency: money.nullish(),
  saleAmountPubCurrency: money.nullish(),
  orderDiscountPubCurrency: money.nullish(),
  shopperId: z.string().nullish(),
  coupon: z.string().nullish(),
  country: z.string().nullish(),
  isCrossDevice: z.boolean().nullish(),
  validationStatus: z.string().nullish(),
  verticalAttributes: z.record(z.string(), z.unknown()).nullish(),
});

const commissionBatch = z.object({
  data: z.object({
    publisherCommissions: z.object({
      count: z.number().int().nonnegative(),
      payloadComplete: z.boolean(),
      maxCommissionId: cjId.nullish(),
      records: z.array(commissionRecord).max(10_000),
    }),
  }),
});

export type ErrorKind = "auth" | "rate_limit" | "validation" | "upstream";

export class CjError extends Error {
  constructor(message: string, public readonly kind: ErrorKind = "upstream") {
    super(message);
    this.name = "CjError";
  }
}

export function fail(message: string, kind: ErrorKind = "upstream"): never {
  throw new CjError(message, kind);
}

/** CJ error text can echo request values, so strip the bearer token, control characters, and length before surfacing it. */
export function sanitizeDetail(raw: unknown, maxLength = 240): string {
  const token = process.env.CJ_PERSONAL_ACCESS_TOKEN?.trim();
  let text = String(raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
  if (token && token.length > 4) {
    text = text.replaceAll(token, "[REDACTED]");
    const encoded = encodeURIComponent(token);
    if (encoded !== token) text = text.replaceAll(encoded, "[REDACTED]");
  }
  return text.length > maxLength ? text.slice(0, Math.max(0, maxLength - 3)) + "..." : text;
}

export function publicError(error: unknown): string {
  return error instanceof CjError ? error.message : "CJ request failed unexpectedly.";
}

export function requiredId(value: string | undefined, envName: string): string {
  const parsed = cjId.safeParse(value);
  if (!parsed.success) fail("Pass a numeric account/property ID or set " + envName + ".", "validation");
  return parsed.data;
}

function windowBounds(since?: string, before?: string) {
  if (!since && !before) return undefined;
  const start = since ? Date.parse(since) : Date.parse(before!) - DAY;
  const end = before ? Date.parse(before) : start + DAY;
  if (end <= start || end - start > 31 * DAY) {
    fail("Each date range must be positive and at most 31 days.", "validation");
  }
  return {
    since: new Date(start).toISOString().replace(/\.\d{3}Z$/, "Z"),
    before: new Date(end).toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

/** Exact fixed-point micro-dollar conversion; shared by commission totals and earnings rollups. */
export function moneyToMicros(value: string | null | undefined): bigint {
  if (!value) return 0n;
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const magnitude = BigInt(whole!) * MICROS + BigInt(fraction.padEnd(6, "0").slice(0, 6));
  return value.startsWith("-") ? -magnitude : magnitude;
}

export function microsToMoney(total: bigint): string {
  const magnitude = total < 0n ? -total : total;
  const fraction = String(magnitude % MICROS).padStart(6, "0").replace(/0+$/, "").padEnd(2, "0");
  return (total < 0n ? "-" : "") + String(magnitude / MICROS) + "." + fraction;
}

function sumUsd(records: readonly (string | null | undefined)[]): string {
  let total = 0n;
  for (const value of records) total += moneyToMicros(value);
  return microsToMoney(total);
}

const endpoints = {
  commissions: { url: "https://commissions.api.cj.com/query", window: 300_000, calls: 200, times: [] as number[] },
  // CJ publishes no call limit for terms or properties; these local budgets cap agent fan-out.
  terms: { url: "https://programs.api.cj.com/query", window: 60_000, calls: 30, times: [] as number[] },
  properties: { url: "https://accounts.api.cj.com/graphql", window: 60_000, calls: 120, times: [] as number[] },
  // CJ publishes no call limit for the Item List endpoint; this local budget caps agent fan-out.
  itemLists: { url: "https://graph.cj.com/publishers", window: 60_000, calls: 60, times: [] as number[] },
  products: { url: "https://ads.api.cj.com/query", window: 300_000, calls: 500, times: [] as number[] },
  links: { url: "https://link-search.api.cj.com/v2/link-search", window: 60_000, calls: 25, times: [] as number[] },
  advertisers: { url: "https://advertiser-lookup.api.cj.com/v2/advertiser-lookup", window: 60_000, calls: 25, times: [] as number[] },
};

function reserveCall(endpoint: (typeof endpoints)[keyof typeof endpoints]) {
  const now = Date.now();
  const { times, window, calls } = endpoint;
  while (times[0] !== undefined && times[0] <= now - window) times.shift();
  if (times.length >= calls) fail("Local CJ request budget exhausted. Retry after the rate-limit window.", "rate_limit");
  times.push(now);
}

async function request(
  endpoint: keyof typeof endpoints, options?: RequestInit, params?: Record<string, string | number | boolean | undefined>,
): Promise<string> {
  const token = process.env.CJ_PERSONAL_ACCESS_TOKEN?.trim();
  if (!token) fail("Set CJ_PERSONAL_ACCESS_TOKEN in the local .env or client environment.", "auth");
  const config = endpoints[endpoint];
  reserveCall(config);
  const url = new URL(config.url);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const headers = new Headers(options?.headers);
  headers.set("Authorization", "Bearer " + token);
  let response: Response;
  try {
    response = await fetch(url, {
      ...options, headers, redirect: "error", signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return fail("CJ request failed. Check network access or retry later.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 429) {
      const retryAfter = sanitizeDetail(response.headers.get("retry-after"), 64);
      fail("CJ " + endpoint + " HTTP 429. Rate limited." + (retryAfter ? " Retry after " + retryAfter + "." : " Retry later."), "rate_limit");
    }
    if (response.status === 401 || response.status === 403) {
      fail("CJ " + endpoint + " HTTP " + response.status + ". Authentication failed. Check CJ_PERSONAL_ACCESS_TOKEN and publisher access.", "auth");
    }
    fail("CJ " + endpoint + " HTTP " + response.status + ". Verify request parameters and account access.");
  }
  if (!response.body) fail("CJ returned an empty response body.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) fail("CJ response exceeded 32 MiB. Narrow the search or date range.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

export interface OutputOptions {
  maxBytes?: number;
  /** CLI --enable-writes override for the opt-in CJ write gate (src/config.ts). */
  allowWrites?: boolean;
}

export type RowKey =
  | "records" | "links" | "products" | "resultList" | "advertisers"
  | "properties" | "propertyIds" | "terms" | "groups" | "items";

export function formatRows<T>(
  metadata: Record<string, unknown>, key: RowKey,
  rows: T[], offset: number, limit: number, maxBytes: number = MAX_RESULT_BYTES,
): Record<string, unknown> {
  const output = {
    ...metadata,
    rowOffset: offset,
    nextRowOffset: null as number | null,
    oversizedRowsOmitted: 0,
    [key]: [] as T[],
  };
  const shown = output[key] as T[];
  let index = offset;
  if (maxBytes !== Infinity && !(maxBytes > 0)) fail("maxBytes must be positive or Infinity.", "validation");
  const bounded = maxBytes !== Infinity;
  // Measure the envelope once, then each row once; 16 bytes of headroom covers the
  // digits nextRowOffset/oversizedRowsOmitted gain as previews grow.
  let usedBytes = bounded ? Buffer.byteLength(JSON.stringify(output)) + 16 : 0;
  for (; index < rows.length && index - offset < limit; index++) {
    const row = rows[index]!;
    if (!bounded) {
      shown.push(row);
      continue;
    }
    const rowBytes = Buffer.byteLength(JSON.stringify(row) ?? "") + (shown.length > 0 ? 1 : 0);
    if (usedBytes + rowBytes <= maxBytes) {
      shown.push(row);
      usedBytes += rowBytes;
      continue;
    }
    if (shown.length > 0) break;
    output.oversizedRowsOmitted++;
  }
  output.nextRowOffset = limit > 0 && index < rows.length ? index : null;
  return output;
}


export async function queryCj(
  endpoint: "commissions" | "products" | "properties" | "terms" | "itemLists",
  query: string,
  variables?: Record<string, unknown>,
): Promise<unknown> {
  const raw = await request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(variables ? { query, variables } : { query }),
  });
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return fail("CJ GraphQL returned invalid JSON.");
  }
  // Keep the presence gate permissive: any errors entry fails the call even when its
  // shape is non-standard (message: null, a bare string, ...). Extract text defensively.
  const errorCheck = z.object({ errors: z.array(z.unknown()).min(1) }).safeParse(payload);
  if (errorCheck.success) {
    const messages = errorCheck.data.errors.map(error => {
      if (typeof error === "string") return error;
      if (error && typeof error === "object" && "message" in error &&
          typeof error.message === "string") return error.message;
      return "";
    }).filter(Boolean).join("; ");
    const detail = sanitizeDetail(messages);
    fail("CJ GraphQL error" + (detail ? ": " + detail : ". Verify the request and publisher access."));
  }
  return payload;
}

// Curated verticalAttributes subsets; requesting every PublisherVerticalAttributes field bloats each
// record with nulls. Field names verified against CJ's Commission Detail schema reference.
const verticalAttributeSelections = {
  none: "",
  travel: "verticalAttributes { travelType tripType bookingDate bookingStatus bookingValuePreTax " +
    "bookingValuePostTax startDateTime endDateTime duration orCity orCountry destCity destState " +
    "destCountry guests rooms roomType class rating cruiseType iata custStatus custType promotion couponDiscount }",
  finance: "verticalAttributes { serviceType cardCategory applicationStatus creditQuality creditLine " +
    "apr introductoryApr introductoryAprTime annualFee transferFee fundedAmount fundedCurrency " +
    "minDeposit prequalify custStatus lifestage upsell promotion }",
  retail: "verticalAttributes { brand brandId category itemId itemName itemType custStatus custSegment " +
    "paymentMethod delivery platformId preorder promotion promotionType couponDiscount couponType upsell }",
} as const;

/** One CJ publisherCommissions batch, shared by getCommissions and the earnings rollup engine. */
export async function fetchCommissionBatch(input: z.infer<typeof commissionsInput>) {
  let posting = windowBounds(input.sincePostingDate, input.beforePostingDate);
  const event = windowBounds(input.sinceEventDate, input.beforeEventDate);
  const locking = windowBounds(input.sinceLockingDate, input.beforeLockingDate);
  // Only fall back to CJ's trailing-24h posting window when no date axis, cursor, or explicit
  // commissionIds were supplied; otherwise an older locking window or a single-commission lookup
  // would silently return zero records.
  if (!posting && !event && !locking && !input.sinceCommissionId && !input.commissionIds) {
    const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    posting = windowBounds(undefined, now);
  }
  const forPublishers = input.publisherIds ?? [requiredId(process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID")];
  const args = {
    forPublishers,
    sincePostingDate: posting?.since,
    beforePostingDate: posting?.before,
    sinceEventDate: event?.since,
    beforeEventDate: event?.before,
    sinceLockingDate: locking?.since,
    beforeLockingDate: locking?.before,
    advertiserIds: input.advertiserIds,
    websiteIds: input.websiteIds,
    adIds: input.adIds,
    commissionIds: input.commissionIds,
    actionStatuses: input.actionStatuses,
    actionTypes: input.actionTypes,
    sinceCommissionId: input.sinceCommissionId,
  };
  const argsLiteral = Object.entries(args).filter(([, value]) => value !== undefined)
    .map(([key, value]) => key + ": " + JSON.stringify(value)).join(", ");
  // validationStatuses and lockingMethods are GraphQL enums, so they need unquoted literals;
  // values are Zod enum-validated, making the join injection-safe.
  const enumLiterals = [
    input.validationStatuses ? "validationStatuses: [" + input.validationStatuses.join(", ") + "]" : "",
    input.lockingMethods ? "lockingMethods: [" + input.lockingMethods.join(", ") + "]" : "",
  ].filter(Boolean);
  const allArgs = [argsLiteral, ...enumLiterals].filter(Boolean).join(", ");
  const situations = input.includeSituations ? "situationDetails { id name } " : "";
  const deviceFunnel = input.includeDeviceFunnel
    ? "initiatingBrowser initiatingDeviceName initiatingDeviceType concludingBrowser concludingDeviceName concludingDeviceType " : "";
  const items = input.includeItems
    ? "items { commissionItemId sku quantity itemListId perItemSaleAmountUsd totalCommissionUsd discountUsd " +
      "perItemSaleAmountPubCurrency totalCommissionPubCurrency " + situations + "} " : "";
  const vertical = verticalAttributeSelections[input.verticalPreset];
  const query = "{ publisherCommissions(" + allArgs + ") { count payloadComplete maxCommissionId records { " +
    "commissionId orderId original originalActionId correctionReason actionStatus actionType actionTrackerId actionTrackerName aid advertiserId " +
    "advertiserName websiteId websiteName publisherId clickDate eventDate postingDate lockingDate lockingMethod clickReferringURL " +
    "pubCommissionAmountUsd saleAmountUsd orderDiscountUsd pubCommissionAmountPubCurrency saleAmountPubCurrency orderDiscountPubCurrency " +
    "shopperId coupon siteToStoreOffer source country isCrossDevice validationStatus reviewedStatus " +
    situations + deviceFunnel + items + vertical + " } } }";
  const parsed = commissionBatch.safeParse(await queryCj("commissions", query));
  if (!parsed.success || parsed.data.data.publisherCommissions.count !== parsed.data.data.publisherCommissions.records.length) {
    fail("CJ returned invalid commission data, including unsupported decimal precision or inconsistent records.");
  }
  const batch = parsed.data.data.publisherCommissions;
  if (!batch.payloadComplete && (!batch.maxCommissionId ||
      (input.sinceCommissionId && BigInt(batch.maxCommissionId) <= BigInt(input.sinceCommissionId)))) {
    fail("CJ returned an incomplete batch without an advancing commission cursor.");
  }
  // CJ returns a verticalAttributes object of nulls for non-vertical records; strip them so previews stay compact.
  const records = batch.records.map(record => {
    if (!record.verticalAttributes) return record;
    const compact = Object.fromEntries(Object.entries(record.verticalAttributes).filter(([, value]) => value !== null && value !== ""));
    return { ...record, verticalAttributes: Object.keys(compact).length ? compact : null };
  });
  return { batch: { ...batch, records }, dateBounds: { posting, event, locking } };
}

export async function getCommissions(input: z.infer<typeof commissionsInput>, options?: OutputOptions): Promise<Record<string, unknown>> {
  const { batch, dateBounds } = await fetchCommissionBatch(input);
  return formatRows({
    dateBounds: {
      sincePostingDate: dateBounds.posting?.since ?? null, beforePostingDate: dateBounds.posting?.before ?? null,
      sinceEventDate: dateBounds.event?.since ?? null, beforeEventDate: dateBounds.event?.before ?? null,
      sinceLockingDate: dateBounds.locking?.since ?? null, beforeLockingDate: dateBounds.locking?.before ?? null,
    },
    count: batch.count,
    batchRecordCount: batch.records.length,
    payloadComplete: batch.payloadComplete,
    maxCommissionId: batch.maxCommissionId ?? null,
    nextCursorSinceCommissionId: batch.payloadComplete ? null : batch.maxCommissionId,
    batchTotalsUsd: {
      grossOriginalCommissionUsd: sumUsd(batch.records.filter(record => record.original).map(record => record.pubCommissionAmountUsd)),
      adjustmentsCommissionUsd: sumUsd(batch.records.filter(record => !record.original).map(record => record.pubCommissionAmountUsd)),
      netPubCommissionUsd: sumUsd(batch.records.map(record => record.pubCommissionAmountUsd)),
      netSaleAmountUsd: sumUsd(batch.records.map(record => record.saleAmountUsd)),
      netOrderDiscountUsd: sumUsd(batch.records.map(record => record.orderDiscountUsd)),
    },
    // Publisher-currency amounts are only summable within one publisher (one settlement
    // currency); a mixed-publisher batch reports nulls instead of a meaningless sum.
    batchTotalsPubCurrency: (() => {
      const publishers = new Set(batch.records.map(record => record.publisherId).filter(Boolean));
      const mixed = publishers.size > 1;
      return {
        netPubCommissionPubCurrency: mixed ? null : sumUsd(batch.records.map(record => record.pubCommissionAmountPubCurrency)),
        netSaleAmountPubCurrency: mixed ? null : sumUsd(batch.records.map(record => record.saleAmountPubCurrency)),
        netOrderDiscountPubCurrency: mixed ? null : sumUsd(batch.records.map(record => record.orderDiscountPubCurrency)),
      };
    })(),
  }, "records", batch.records, input.recordOffset, input.recordLimit, options?.maxBytes);
}

const linkFields = {
  linkId: "link-id", linkName: "link-name", linkType: "link-type",
  advertiserId: "advertiser-id", advertiserName: "advertiser-name", relationshipStatus: "relationship-status",
  description: "description", destinationUrl: "destination", couponCode: "coupon-code",
  promotionType: "promotion-type", promotionStartDate: "promotion-start-date",
  promotionEndDate: "promotion-end-date", sevenDayEpc: "seven-day-epc", threeMonthEpc: "three-month-epc",
  targetedCountries: "targeted-countries", eventName: "event-name",
  saleCommission: "sale-commission", leadCommission: "lead-commission", allowDeepLinking: "allow-deep-linking",
  category: "category", clickCommission: "click-commission",
  creativeWidth: "creative-width", creativeHeight: "creative-height",
  crossDeviceOnly: "cross-device-only", mobileOptimized: "mobile-optimized",
  mobileAppDownload: "mobile-app-download", performanceIncentive: "performance-incentive",
} as const;

const xmlRoot = z.object({ "cj-api": z.record(z.string(), z.unknown()) });

async function readXml(
  endpoint: "links" | "advertisers", params: Record<string, string | number | boolean | undefined>,
  repeatable: ReadonlySet<string>,
): Promise<Record<string, unknown>> {
  const xml = await request(endpoint, { headers: { Accept: "application/xml" } }, params);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) fail("CJ XML contained a prohibited declaration.");
  if (XMLValidator.validate(xml) !== true) fail("CJ returned invalid XML.");
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    parseTagValue: false,
    processEntities: true,
    stopNodes: ["*.link-code-html", "*.link-code-javascript", "*.ad-content"],
    isArray: (_, path) => typeof path === "string" && repeatable.has(path),
  });
  const parsed = xmlRoot.safeParse(parser.parse(xml));
  if (!parsed.success) fail("CJ returned an unexpected XML response.");
  const root = parsed.data["cj-api"];
  if (root["error-message"] !== undefined) {
    const detail = sanitizeDetail(xmlErrorText(root["error-message"]));
    fail("CJ API error" + (detail ? ": " + detail : ". Verify account access and filters."));
  }
  return root;
}

const xmlCount = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative());
export const xmlRow = z.record(z.string(), z.unknown());
export async function readXmlPage(
  endpoint: "links" | "advertisers", rowKey: "link" | "advertiser",
  params: Record<string, string | number | boolean | undefined>,
  recordsPerPage: number, nestedArrays: readonly string[] = [],
) {
  const rowPath = "cj-api." + endpoint + "." + rowKey;
  const repeatable = new Set([rowPath, ...nestedArrays.map(path => rowPath + "." + path)]);
  const root = await readXml(endpoint, params, repeatable);
  const schema = z.object({
    "total-matched": xmlCount,
    "records-returned": xmlCount,
    "page-number": xmlCount.pipe(z.number().positive()),
  });
  const block = xmlRow.safeParse(root[endpoint]);
  const parsed = schema.safeParse(block.data);
  const rows = z.array(xmlRow).max(100).default([]).safeParse(block.data?.[rowKey]);
  if (!parsed.success || !rows.success) fail("CJ " + endpoint + " returned inconsistent pagination metadata.");
  const { "records-returned": recordsReturned, "total-matched": totalMatched, "page-number": pageNumber } = parsed.data;
  if (rows.data.length !== recordsReturned || recordsReturned > totalMatched) {
    fail("CJ " + endpoint + " returned inconsistent pagination metadata.");
  }
  const nextPageNumber = recordsReturned > 0 && pageNumber * recordsPerPage < totalMatched ? pageNumber + 1 : null;
  return { rows: rows.data, metadata: { totalMatched, recordsReturned, pageNumber, nextPageNumber } };
}

/** With ignoreAttributes:false an attributed <error-message> parses to { "#text": ..., code: ... }. */
function xmlErrorText(value: unknown): string {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = xmlErrorText(entry);
      if (text) return text;
    }
    return "";
  }
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "#text" in value && typeof value["#text"] === "string") {
    return value["#text"];
  }
  return "";
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function htmlValue(value: unknown): string | null {
  const html = stringValue(value)?.trim();
  if (!html) return null;
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(html);
  if (cdata) return cdata[1] ?? null;
  if (html.includes("<")) return html;
  // Decode the XML envelope once. Keep HTML entities inside literal markup intact.
  const entities: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
  return html.replace(/&(lt|gt|quot|apos|amp);/g, (match, entity: string) => entities[entity] ?? match);
}

async function fetchLinks(input: z.infer<typeof linksInput>, websiteId: string) {
  const params = {
    "website-id": websiteId,
    "advertiser-ids": input.advertiserIds.toLowerCase(),
    "page-number": input.pageNumber,
    "records-per-page": input.recordsPerPage,
    keywords: input.keywords,
    "link-type": input.linkType,
    "link-Id": input.linkId,
    "targeted-country": input.targetedCountry,
    language: input.language,
    "promotion-type": input.promotionType,
    "promotion-start-date": input.promotionStartDate,
    "promotion-end-date": input.promotionEndDate,
    "last-updated": input.lastUpdated,
    "event-name": input.eventName,
    category: input.category,
    "allow-deep-linking": input.allowDeepLinking,
    "cross-device-only": input.crossDeviceOnly,
    "mobile-app-download": input.mobileAppDownload,
    "mobile-optimized": input.mobileOptimized,
  };
  const { rows, metadata } = await readXmlPage("links", "link", params, input.recordsPerPage);
  const links = rows.map(item => ({
    ...Object.fromEntries(Object.entries(linkFields).map(([key, field]) => [key, stringValue(item[field])])),
    clickUrl: withSid(stringValue(item.clickUrl ?? item.clickURL), input.sid),
    linkCodeHtml: htmlValue(item["link-code-html"]),
    linkCodeJavascript: htmlValue(item["link-code-javascript"]),
    lastUpdated: stringValue(item["last-updated"] ?? item["link-updated"]),
  }));
  return { metadata, links };
}

export async function searchLinks(input: z.infer<typeof linksInput>, options?: OutputOptions): Promise<Record<string, unknown>> {
  const ids = input.websiteIds ?? [input.websiteId ?? requiredId(process.env.CJ_WEBSITE_PID?.trim(), "CJ_WEBSITE_PID")];
  // reserveCall runs synchronously before each fetch, so parallel fan-out stays race-free.
  const pages = await Promise.all([...new Set(ids)].map(async pid => ({ pid, ...await fetchLinks(input, pid) })));
  if (pages.length === 1 && !input.websiteIds) {
    const { links, metadata, pid } = pages[0]!;
    return formatRows({ ...metadata, attributedWebsitePid: pid }, "links", links, input.recordOffset, links.length, options?.maxBytes);
  }
  const links = pages.flatMap(({ pid, links }) => links.map(link => ({ ...link, attributedWebsitePid: pid })));
  return formatRows({ propertyPages: pages.map(({ pid, metadata }) => ({ websiteId: pid, ...metadata })) },
    "links", links, input.recordOffset, links.length, options?.maxBytes);
}
