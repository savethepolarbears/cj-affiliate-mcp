import { XMLParser, XMLValidator } from "fast-xml-parser";
import * as z from "zod/v4";

const DAY = 86_400_000;
const MAX_RESULT_BYTES = 7_500;
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MICROS = 1_000_000n;
export const cjId = z.string().regex(/^\d{1,32}$/, "Expected a numeric CJ ID");
const timestamp = z.iso.datetime({ precision: 0 });
const pageOffset = z.number().int().min(0).max(10_000).default(0);
const money = z.string().regex(/^-?\d{1,36}(?:\.\d{1,6}0*)?$/);
const textFilter = z.string().trim().min(1).max(250).optional();

export const commissionsInput = z.object({
  publisherIds: z.array(cjId).min(1).max(50).optional(),
  sincePostingDate: timestamp.optional(),
  beforePostingDate: timestamp.optional(),
  sinceEventDate: timestamp.optional(),
  beforeEventDate: timestamp.optional(),
  advertiserIds: z.array(cjId).min(1).max(50).optional(),
  websiteIds: z.array(cjId).min(1).max(50).optional(),
  actionStatuses: z.array(z.enum(["new", "extended", "locked", "closed"])).min(1).max(4).optional(),
  sinceCommissionId: cjId.optional().describe("Use maxCommissionId from the previous CJ batch."),
  includeItems: z.boolean().default(false),
  recordOffset: pageOffset.describe("Inspect another slice of the same batch. Keep filters and cursor fixed."),
  recordLimit: z.number().int().min(0).max(50).default(10).describe("Rows to show. Set 0 for batch totals only."),
});

export const linksInput = z.object({
  websiteId: cjId.optional(),
  advertiserIds: z.string().max(350).regex(/^(joined|notjoined|\d+(,\d+)*)$/i).default("joined"),
  keywords: textFilter,
  linkType: textFilter,
  promotionType: textFilter,
  category: textFilter,
  allowDeepLinking: z.boolean().optional(),
  pageNumber: z.number().int().min(1).default(1),
  recordsPerPage: z.number().int().min(1).max(100).default(25),
  recordOffset: pageOffset.describe("Inspect another slice of the same link search page."),
});

const commissionRecord = z.looseObject({
  commissionId: cjId,
  original: z.boolean(),
  pubCommissionAmountUsd: money,
  saleAmountUsd: money.nullable(),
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

class CjError extends Error {}

function fail(message: string): never {
  throw new CjError(message);
}

export function publicError(error: unknown): string {
  return error instanceof CjError ? error.message : "CJ request failed unexpectedly.";
}

function requiredId(value: string | undefined, envName: string): string {
  const parsed = cjId.safeParse(value);
  if (!parsed.success) fail("Pass a numeric account/property ID or set " + envName + ".");
  return parsed.data;
}

function windowBounds(since?: string, before?: string) {
  if (!since && !before) return undefined;
  const start = since ? Date.parse(since) : Date.parse(before!) - DAY;
  const end = before ? Date.parse(before) : start + DAY;
  if (end <= start || end - start > 31 * DAY) {
    fail("Each date range must be positive and at most 31 days.");
  }
  return {
    since: new Date(start).toISOString().replace(".000Z", "Z"),
    before: new Date(end).toISOString().replace(".000Z", "Z"),
  };
}

function sumUsd(records: readonly (string | null)[]): string {
  let total = 0n;
  for (const value of records) {
    if (value === null) continue;
    const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
    const magnitude = BigInt(whole!) * MICROS + BigInt(fraction.padEnd(6, "0").slice(0, 6));
    total += value.startsWith("-") ? -magnitude : magnitude;
  }
  const magnitude = total < 0n ? -total : total;
  const fraction = String(magnitude % MICROS).padStart(6, "0").replace(/0+$/, "").padEnd(2, "0");
  return (total < 0n ? "-" : "") + String(magnitude / MICROS) + "." + fraction;
}

const callTimes = { commissions: [] as number[], links: [] as number[] };

async function request(endpoint: keyof typeof callTimes, url: URL, options?: RequestInit): Promise<string> {
  const token = process.env.CJ_PERSONAL_ACCESS_TOKEN?.trim();
  if (!token) fail("Set CJ_PERSONAL_ACCESS_TOKEN in the local .env or client environment.");

  const times = callTimes[endpoint];
  const now = Date.now();
  const window = endpoint === "commissions" ? 300_000 : 60_000;
  while (times[0] !== undefined && times[0] <= now - window) times.shift();
  if (times.length >= (endpoint === "commissions" ? 200 : 25)) {
    fail("Local CJ request budget exhausted. Retry after the rate-limit window.");
  }
  times.push(now);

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
    fail("CJ " + endpoint + " HTTP " + response.status + (response.status === 429
      ? ". Rate limited. Retry later."
      : ". Verify request parameters and account access."));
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

function formatRows<T>(
  metadata: Record<string, unknown>, key: "records" | "links",
  rows: T[], offset: number, limit: number,
): string {
  const output = {
    ...metadata,
    rowOffset: offset,
    nextRowOffset: null as number | null,
    oversizedRowsOmitted: 0,
    [key]: [] as T[],
  };
  const shown = output[key] as T[];
  let index = offset;
  for (; index < rows.length && index - offset < limit; index++) {
    const row = rows[index]!;
    output.nextRowOffset = index + 1 < rows.length ? index + 1 : null;
    shown.push(row);
    if (Buffer.byteLength(JSON.stringify(output)) <= MAX_RESULT_BYTES) continue;
    shown.pop();
    if (shown.length > 0) break;
    output.oversizedRowsOmitted++;
  }
  output.nextRowOffset = limit > 0 && index < rows.length ? index : null;
  return JSON.stringify(output);
}

export async function getCommissions(input: z.infer<typeof commissionsInput>): Promise<string> {
  const posting = windowBounds(input.sincePostingDate, input.beforePostingDate);
  const event = windowBounds(input.sinceEventDate, input.beforeEventDate);
  const forPublishers = input.publisherIds ?? [requiredId(process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID")];
  const args = {
    forPublishers,
    sincePostingDate: posting?.since,
    beforePostingDate: posting?.before,
    sinceEventDate: event?.since,
    beforeEventDate: event?.before,
    advertiserIds: input.advertiserIds,
    websiteIds: input.websiteIds,
    actionStatuses: input.actionStatuses,
    sinceCommissionId: input.sinceCommissionId,
  };
  const argsLiteral = Object.entries(args).filter(([, value]) => value !== undefined)
    .map(([key, value]) => key + ": " + JSON.stringify(value)).join(", ");
  const items = input.includeItems ? "items { sku quantity perItemSaleAmountUsd totalCommissionUsd }" : "";
  const query = "{ publisherCommissions(" + argsLiteral + ") { count payloadComplete maxCommissionId records { " +
    "commissionId orderId original actionStatus actionType actionTrackerId actionTrackerName aid advertiserId " +
    "advertiserName websiteId websiteName eventDate postingDate lockingDate pubCommissionAmountUsd saleAmountUsd " +
    items + " } } }";
  const raw = await request("commissions", new URL("https://commissions.api.cj.com/query"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query }),
  });
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return fail("CJ Commission Detail returned invalid JSON.");
  }
  if (z.object({ errors: z.array(z.unknown()).min(1) }).safeParse(payload).success) {
    fail("CJ returned GraphQL errors. Verify the request and publisher access.");
  }
  const parsed = commissionBatch.safeParse(payload);
  if (!parsed.success) fail("CJ returned invalid commission data, including unsupported decimal precision or missing fields.");
  const batch = parsed.data.data.publisherCommissions;
  if (!batch.payloadComplete && (!batch.maxCommissionId ||
      (input.sinceCommissionId && BigInt(batch.maxCommissionId) <= BigInt(input.sinceCommissionId)))) {
    fail("CJ returned an incomplete batch without an advancing commission cursor.");
  }
  return formatRows({
    count: batch.count,
    batchRecordCount: batch.records.length,
    payloadComplete: batch.payloadComplete,
    maxCommissionId: batch.maxCommissionId ?? null,
    nextCursorSinceCommissionId: batch.payloadComplete ? null : batch.maxCommissionId,
    batchTotalsUsd: {
      netPubCommissionUsd: sumUsd(batch.records.map(record => record.pubCommissionAmountUsd)),
      netSaleAmountUsd: sumUsd(batch.records.map(record => record.saleAmountUsd)),
    },
  }, "records", batch.records, input.recordOffset, input.recordLimit);
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
  processEntities: true,
  stopNodes: ["*.link-code-html", "*.link-code-javascript", "*.ad-content"],
  isArray: (_, path) => path === "cj-api.links.link",
});

const linkFields = {
  linkId: "link-id", linkName: "link-name", linkType: "link-type",
  advertiserId: "advertiser-id", advertiserName: "advertiser-name", relationshipStatus: "relationship-status",
  description: "description", destinationUrl: "destination", couponCode: "coupon-code",
  promotionType: "promotion-type", promotionStartDate: "promotion-start-date",
  promotionEndDate: "promotion-end-date", sevenDayEpc: "seven-day-epc", threeMonthEpc: "three-month-epc",
  saleCommission: "sale-commission", leadCommission: "lead-commission", allowDeepLinking: "allow-deep-linking",
} as const;

const linkResults = z.object({
  "cj-api": z.object({
    "error-message": z.unknown().optional(),
    links: z.object({
      "total-matched": z.coerce.number().int().nonnegative(),
      "records-returned": z.coerce.number().int().nonnegative().max(100),
      "page-number": z.coerce.number().int().positive(),
      link: z.array(z.record(z.string(), z.unknown())).max(100).default([]),
    }).optional(),
  }),
});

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

export async function searchLinks(input: z.infer<typeof linksInput>): Promise<string> {
  const websiteId = input.websiteId ?? requiredId(process.env.CJ_WEBSITE_PID?.trim(), "CJ_WEBSITE_PID");
  const url = new URL("https://link-search.api.cj.com/v2/link-search");
  const params = {
    "website-id": websiteId,
    "advertiser-ids": input.advertiserIds.toLowerCase(),
    "page-number": input.pageNumber,
    "records-per-page": input.recordsPerPage,
    keywords: input.keywords,
    "link-type": input.linkType,
    "promotion-type": input.promotionType,
    category: input.category,
    "allow-deep-linking": input.allowDeepLinking,
  };
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const xml = await request("links", url, { headers: { Accept: "application/xml" } });
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) fail("CJ XML contained a prohibited declaration.");
  if (XMLValidator.validate(xml) !== true) fail("CJ Link Search returned invalid XML.");
  const parsed = linkResults.safeParse(parser.parse(xml));
  if (!parsed.success) fail("CJ Link Search returned an unexpected XML response.");
  const root = parsed.data["cj-api"];
  if (root["error-message"] !== undefined) fail("CJ Link Search returned an API error. Verify account access and filters.");
  const page = root.links;
  if (!page || page.link.length !== page["records-returned"]) fail("CJ Link Search returned inconsistent pagination metadata.");
  const links = page.link.map(item => ({
    ...Object.fromEntries(Object.entries(linkFields).map(([key, field]) => [key, stringValue(item[field])])),
    clickUrl: stringValue(item.clickUrl ?? item.clickURL),
    linkCodeHtml: htmlValue(item["link-code-html"]),
    lastUpdated: stringValue(item["last-updated"] ?? item["link-updated"]),
  }));
  return formatRows({
    totalMatched: page["total-matched"],
    recordsReturned: page["records-returned"],
    pageNumber: page["page-number"],
  }, "links", links, input.recordOffset, links.length);
}
