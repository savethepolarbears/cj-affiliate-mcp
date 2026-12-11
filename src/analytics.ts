import * as z from "zod/v4";
import {
  cjId, fail, fetchCommissionBatch, formatRows, linksInput, microsToMoney, moneyToMicros,
  pageOffset, queryCj, requiredId, searchLinks, sidInput, timestamp, withSid,
  type OutputOptions,
} from "./cj.js";

// ---------------------------------------------------------------------------
// Earnings analytics: multi-month rollups over the 31-day Commission Detail API
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const MAX_CHUNK_MS = 31 * DAY_MS;
const MAX_REPORT_SPAN_MS = 366 * DAY_MS;

export const groupDimensions = [
  "advertiser", "website", "referringUrl", "shopperId", "ad", "country", "actionStatus", "day", "month",
] as const;

export const earningsReportInput = z.object({
  publisherIds: z.array(cjId).min(1).max(50).optional(),
  dateAxis: z.enum(["posting", "event", "locking"]).default("posting")
    .describe("posting reconciles accounting statements; event measures conversion velocity; locking forecasts payouts."),
  sinceDate: timestamp.optional().describe("Start UTC timestamp (defaults to 30 days before beforeDate). Spans up to 366 days."),
  beforeDate: timestamp.optional().describe("End UTC timestamp (defaults to now)."),
  groupBy: z.enum(groupDimensions).default("advertiser")
    .describe("Primary rollup key. Use referringUrl to rank top-earning pages or shopperId for Sub-ID campaigns."),
  sortBy: z.enum(["netCommissionUsd", "grossCommissionUsd", "netSaleUsd", "conversions", "adjustmentsUsd"]).default("netCommissionUsd")
    .describe("adjustmentsUsd ranks the largest reversals first."),
  stripReferringQuery: z.boolean().default(true)
    .describe("Normalize clickReferringURL by stripping ?query and #hash so visits aggregate per article URL."),
  advertiserIds: z.array(cjId).min(1).max(50).optional(),
  websiteIds: z.array(cjId).min(1).max(50).optional(),
  adIds: z.array(cjId).min(1).max(50).optional(),
  actionStatuses: z.array(z.enum(["new", "extended", "locked", "closed"])).min(1).max(4).optional(),
  maxBatches: z.number().int().min(1).max(40).default(12)
    .describe("Safety cap on upstream CJ API calls consumed by date chunking and cursor paging."),
  topN: z.number().int().min(1).max(200).default(25).describe("Maximum ranked groups to return."),
  recordOffset: pageOffset,
});

/** Splits an arbitrary <=366-day [startMs, endMs) interval into contiguous <=31-day CJ API windows. */
function partitionDateWindows(startMs: number, endMs: number): Array<{ since: string; before: string }> {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs - startMs > MAX_REPORT_SPAN_MS) {
    fail("Report window must be positive and at most 366 days.", "validation");
  }
  const windows: Array<{ since: string; before: string }> = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const next = Math.min(cursor + MAX_CHUNK_MS, endMs);
    windows.push({
      since: new Date(cursor).toISOString().replace(/\.\d{3}Z$/, "Z"),
      before: new Date(next).toISOString().replace(/\.\d{3}Z$/, "Z"),
    });
    cursor = next;
  }
  return windows;
}

function normalizeReferringUrl(raw: string | null | undefined, stripQuery: boolean): string {
  if (!raw) return "(unattributed / no referrer)";
  if (!stripQuery) return raw;
  try {
    const parsed = new URL(raw);
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return raw;
  }
}

function ratioPct(numeratorMicros: bigint, denominatorMicros: bigint): string | null {
  if (denominatorMicros <= 0n) return null;
  const absNum = numeratorMicros < 0n ? -numeratorMicros : numeratorMicros;
  // Scale to basis points (100.00% = 10_000n) with half-up rounding.
  const bps = (absNum * 10_000n + denominatorMicros / 2n) / denominatorMicros;
  const sign = numeratorMicros < 0n ? "-" : "";
  return sign + String(bps / 100n) + "." + String(bps % 100n).padStart(2, "0");
}

function medianHours(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.round(raw * 100) / 100;
}

type GroupAccumulator = {
  key: string;
  label: string;
  originalCount: number;
  adjustmentCount: number;
  crossDeviceCount: number;
  orderIds: Set<string>;
  grossOrigMicros: bigint;
  adjustmentsMicros: bigint;
  netCommMicros: bigint;
  netSaleMicros: bigint;
  netCommPubMicros: bigint;
  statusMicros: Record<"new" | "extended" | "locked" | "closed", bigint>;
  lagHours: number[];
};

function resolveGroupKey(
  rec: {
    advertiserId?: string | null; advertiserName?: string | null; websiteId?: string | null; websiteName?: string | null;
    clickReferringURL?: string | null; shopperId?: string | null; aid?: string | null;
    actionTrackerName?: string | null; country?: string | null; actionStatus?: string | null;
  },
  groupBy: (typeof groupDimensions)[number],
  axisTimestamp: string | null | undefined,
  stripQuery: boolean,
): { key: string; label: string } {
  switch (groupBy) {
    case "advertiser":
      return { key: rec.advertiserId ?? "(unknown)", label: rec.advertiserName ?? rec.advertiserId ?? "(unknown)" };
    case "website":
      return { key: rec.websiteId ?? "(unassigned)", label: rec.websiteName ?? "(unassigned PID)" };
    case "referringUrl": {
      const normalized = normalizeReferringUrl(rec.clickReferringURL, stripQuery);
      return { key: normalized, label: normalized };
    }
    case "shopperId": {
      const sid = rec.shopperId?.trim() || "(no shopperId/sid)";
      return { key: sid, label: sid };
    }
    case "ad":
      return { key: rec.aid ?? "(no aid)", label: rec.actionTrackerName ?? rec.aid ?? "(no ad)" };
    case "country": {
      const c = rec.country?.trim() || "(unknown)";
      return { key: c, label: c };
    }
    case "actionStatus":
      return { key: rec.actionStatus ?? "(unknown)", label: rec.actionStatus ?? "(unknown)" };
    case "day": {
      const day = axisTimestamp ? axisTimestamp.slice(0, 10) : "(unknown)";
      return { key: day, label: day };
    }
    case "month": {
      const month = axisTimestamp ? axisTimestamp.slice(0, 7) : "(unknown)";
      return { key: month, label: month };
    }
  }
}

export async function analyzeEarnings(
  input: z.infer<typeof earningsReportInput>,
  options?: OutputOptions,
): Promise<Record<string, unknown>> {
  const endMs = input.beforeDate ? Date.parse(input.beforeDate) : Date.now();
  const startMs = input.sinceDate ? Date.parse(input.sinceDate) : endMs - 30 * DAY_MS;
  const windows = partitionDateWindows(startMs, endMs);

  const groups = new Map<string, GroupAccumulator>();
  const correctionReasons: Record<string, { count: number; commissionMicros: bigint }> = {};
  const seenCommissions = new Set<string>();

  let apiCallsUsed = 0;
  let truncatedByMaxBatches = false;
  let totalRecordsAggregated = 0;
  let totalGrossOrigMicros = 0n;
  let totalAdjustmentsMicros = 0n;
  let totalNetCommMicros = 0n;
  let totalNetSaleMicros = 0n;
  let totalNetCommPubMicros = 0n;
  const pipelineMicros = { new: 0n, extended: 0n, locked: 0n, closed: 0n };

  outer: for (const win of windows) {
    let cursor: string | undefined;
    for (;;) {
      if (apiCallsUsed >= input.maxBatches) {
        truncatedByMaxBatches = true;
        break outer;
      }
      apiCallsUsed++;
      const axisArgs = input.dateAxis === "event"
        ? { sinceEventDate: win.since, beforeEventDate: win.before }
        : input.dateAxis === "locking"
          ? { sinceLockingDate: win.since, beforeLockingDate: win.before }
          : { sincePostingDate: win.since, beforePostingDate: win.before };

      const { batch } = await fetchCommissionBatch({
        publisherIds: input.publisherIds,
        ...axisArgs,
        advertiserIds: input.advertiserIds,
        websiteIds: input.websiteIds,
        adIds: input.adIds,
        actionStatuses: input.actionStatuses,
        sinceCommissionId: cursor,
        includeItems: false,
        includeSituations: false,
        includeDeviceFunnel: false,
        verticalPreset: "none",
        recordOffset: 0,
        recordLimit: 0,
      });

      for (const rec of batch.records) {
        if (seenCommissions.has(rec.commissionId)) continue;
        seenCommissions.add(rec.commissionId);
        totalRecordsAggregated++;

        const commMicros = moneyToMicros(rec.pubCommissionAmountUsd);
        const saleMicros = moneyToMicros(rec.saleAmountUsd);
        const pubCurMicros = moneyToMicros(rec.pubCommissionAmountPubCurrency);

        totalNetCommMicros += commMicros;
        totalNetSaleMicros += saleMicros;
        totalNetCommPubMicros += pubCurMicros;
        if (rec.original) totalGrossOrigMicros += commMicros;
        else {
          totalAdjustmentsMicros += commMicros;
          const reason = rec.correctionReason ?? "UNSPECIFIED";
          const entry = (correctionReasons[reason] ??= { count: 0, commissionMicros: 0n });
          entry.count++;
          entry.commissionMicros += commMicros;
        }

        const status = rec.actionStatus as keyof typeof pipelineMicros;
        if (status in pipelineMicros) pipelineMicros[status] += commMicros;

        const axisTimestamp = input.dateAxis === "event" ? rec.eventDate
          : input.dateAxis === "locking" ? rec.lockingDate : rec.postingDate;

        const { key, label } = resolveGroupKey(rec, input.groupBy, axisTimestamp, input.stripReferringQuery);
        let acc = groups.get(key);
        if (!acc) {
          acc = {
            key, label, originalCount: 0, adjustmentCount: 0, crossDeviceCount: 0,
            orderIds: new Set<string>(),
            grossOrigMicros: 0n, adjustmentsMicros: 0n, netCommMicros: 0n,
            netSaleMicros: 0n, netCommPubMicros: 0n,
            statusMicros: { new: 0n, extended: 0n, locked: 0n, closed: 0n },
            lagHours: [],
          };
          groups.set(key, acc);
        }

        if (rec.original) acc.originalCount++;
        else acc.adjustmentCount++;
        if (rec.isCrossDevice) acc.crossDeviceCount++;
        if (rec.orderId) acc.orderIds.add(String(rec.orderId));

        acc.netCommMicros += commMicros;
        acc.netSaleMicros += saleMicros;
        acc.netCommPubMicros += pubCurMicros;
        if (rec.original) acc.grossOrigMicros += commMicros;
        else acc.adjustmentsMicros += commMicros;
        if (status in acc.statusMicros) acc.statusMicros[status] += commMicros;

        // Click-to-conversion lag, only on original events with a valid clickDate.
        if (rec.original && rec.clickDate && rec.eventDate) {
          const lagMs = Date.parse(rec.eventDate) - Date.parse(rec.clickDate);
          if (Number.isFinite(lagMs) && lagMs >= 0) acc.lagHours.push(lagMs / 3_600_000);
        }
      }

      if (batch.payloadComplete || !batch.maxCommissionId) break;
      cursor = batch.maxCommissionId;
    }
  }

  const ranked = [...groups.values()].sort((a, b) => {
    if (input.sortBy === "conversions") return b.originalCount - a.originalCount;
    const metricA = input.sortBy === "grossCommissionUsd" ? a.grossOrigMicros
      : input.sortBy === "netSaleUsd" ? a.netSaleMicros
        : input.sortBy === "adjustmentsUsd" ? -a.adjustmentsMicros : a.netCommMicros;
    const metricB = input.sortBy === "grossCommissionUsd" ? b.grossOrigMicros
      : input.sortBy === "netSaleUsd" ? b.netSaleMicros
        : input.sortBy === "adjustmentsUsd" ? -b.adjustmentsMicros : b.netCommMicros;
    return metricB > metricA ? 1 : metricB < metricA ? -1 : 0;
  }).slice(0, input.topN).map(g => ({
    key: g.key,
    label: g.label,
    originalConversions: g.originalCount,
    adjustmentsCount: g.adjustmentCount,
    uniqueOrders: g.orderIds.size,
    grossOriginalCommissionUsd: microsToMoney(g.grossOrigMicros),
    adjustmentsCommissionUsd: microsToMoney(g.adjustmentsMicros),
    netCommissionUsd: microsToMoney(g.netCommMicros),
    netSaleAmountUsd: microsToMoney(g.netSaleMicros),
    netCommissionPubCurrency: microsToMoney(g.netCommPubMicros),
    averageOrderSaleUsd: g.originalCount > 0 ? microsToMoney(g.netSaleMicros / BigInt(g.originalCount)) : null,
    effectiveCommissionRatePct: ratioPct(g.netCommMicros, g.netSaleMicros),
    reversalRatePct: ratioPct(-g.adjustmentsMicros, g.grossOrigMicros),
    crossDeviceSharePct: g.originalCount > 0
      ? ratioPct(BigInt(g.crossDeviceCount) * 1_000_000n, BigInt(g.originalCount) * 1_000_000n) : null,
    medianClickToConversionHours: medianHours(g.lagHours),
    pipelineUsd: {
      new: microsToMoney(g.statusMicros.new),
      extended: microsToMoney(g.statusMicros.extended),
      locked: microsToMoney(g.statusMicros.locked),
      closed: microsToMoney(g.statusMicros.closed),
    },
  }));

  return formatRows({
    window: {
      dateAxis: input.dateAxis,
      sinceDate: windows[0]!.since,
      beforeDate: windows[windows.length - 1]!.before,
      chunksPlanned: windows.length,
      apiCallsUsed,
      complete: !truncatedByMaxBatches,
      truncatedByMaxBatches,
    },
    groupBy: input.groupBy,
    totalGroupsMatched: groups.size,
    totalRecordsAggregated,
    summaryTotalsUsd: {
      grossOriginalCommissionUsd: microsToMoney(totalGrossOrigMicros),
      adjustmentsCommissionUsd: microsToMoney(totalAdjustmentsMicros),
      netCommissionUsd: microsToMoney(totalNetCommMicros),
      netSaleAmountUsd: microsToMoney(totalNetSaleMicros),
      netCommissionPubCurrency: microsToMoney(totalNetCommPubMicros),
      effectiveCommissionRatePct: ratioPct(totalNetCommMicros, totalNetSaleMicros),
      reversalRatePct: ratioPct(-totalAdjustmentsMicros, totalGrossOrigMicros),
      payoutPipelineUsd: {
        newUnconfirmedUsd: microsToMoney(pipelineMicros.new),
        extendedReviewUsd: microsToMoney(pipelineMicros.extended),
        lockedForPayoutUsd: microsToMoney(pipelineMicros.locked),
        closedPaidUsd: microsToMoney(pipelineMicros.closed),
      },
    },
    correctionReasonsBreakdown: Object.fromEntries(
      Object.entries(correctionReasons).map(([reason, info]) => [
        reason, { count: info.count, adjustmentsCommissionUsd: microsToMoney(info.commissionMicros) },
      ]),
    ),
  }, "groups", ranked, input.recordOffset, ranked.length, options?.maxBytes);
}

// ---------------------------------------------------------------------------
// Item List API (https://graph.cj.com/publishers)
// ---------------------------------------------------------------------------

export const itemListInput = z.object({
  itemListId: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_.:-]+$/, "Expected a valid CJ itemListId.")
    .describe("Item List ID from cj_get_program_terms (commission.itemList.id)."),
  pageSize: z.number().int().min(1).max(200).default(50),
  pageToken: z.string().min(1).max(4096).optional().describe("Pass nextPageToken from the previous response unchanged."),
  recordOffset: pageOffset,
});

const itemListResponse = z.object({
  data: z.object({
    itemList: z.object({
      id: z.string(),
      name: z.string().nullish(),
      items: z.object({
        nextPage: z.string().nullish(),
        records: z.array(z.object({ sku: z.string(), name: z.string().nullish() })).max(200),
      }),
    }).nullable(),
  }),
});

export async function getItemList(
  input: z.infer<typeof itemListInput>,
  options?: OutputOptions,
): Promise<Record<string, unknown>> {
  // CJ's live schema types these variables as PositiveInt! and the custom PageToken scalar;
  // Int!/String! are rejected by the server (verified by introspection).
  const query = "query ItemList($itemListId: ID!, $pageSize: PositiveInt!, $page: PageToken) { " +
    "itemList(itemListId: $itemListId) { id name items(pageSize: $pageSize, page: $page) { " +
    "nextPage records { sku name } } } }";
  const payload = await queryCj("itemLists", query, {
    itemListId: input.itemListId,
    pageSize: input.pageSize,
    page: input.pageToken ?? null,
  });
  const parsed = itemListResponse.safeParse(payload);
  if (!parsed.success) fail("CJ returned an invalid Item List payload.");
  const list = parsed.data.data.itemList;
  if (!list) fail("CJ Item List not found or not accessible for this publisher.", "validation");
  if (list.items.nextPage && list.items.nextPage === input.pageToken) {
    fail("CJ returned a non-advancing Item List page token.");
  }
  return formatRows({
    itemListId: list.id,
    itemListName: list.name ?? null,
    count: list.items.records.length,
    nextPageToken: list.items.nextPage ?? null,
  }, "items", list.items.records, input.recordOffset, list.items.records.length, options?.maxBytes);
}

// ---------------------------------------------------------------------------
// Deterministic deep-link builder (verified base clickUrl + ?url= destination)
// ---------------------------------------------------------------------------

export const deepLinkInput = z.object({
  advertiserId: cjId.describe("Joined CJ advertiser CID."),
  destinationUrl: z.url().max(2048).refine(u => u.startsWith("https://") || u.startsWith("http://"), {
    message: "destinationUrl must be an HTTP(S) URL.",
  }).describe("Target product, category, or landing page URL on the advertiser's website."),
  websiteId: cjId.optional().describe("Promotional property PID (defaults to CJ_WEBSITE_PID)."),
  sid: sidInput,
});

/**
 * Registrable domain tail with a small multi-part public-suffix heuristic:
 * example.co.uk -> example.co.uk (not co.uk, which would match any .co.uk host).
 */
function registrableTail(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const multiPart = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);
  if (parts[parts.length - 1]!.length === 2 && multiPart.has(parts[parts.length - 2]!)) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}

export async function buildDeepLink(input: z.infer<typeof deepLinkInput>): Promise<Record<string, unknown>> {
  const pid = requiredId(input.websiteId ?? process.env.CJ_WEBSITE_PID?.trim(), "CJ_WEBSITE_PID");
  const linkPage = await searchLinks(linksInput.parse({
    websiteId: pid,
    advertiserIds: input.advertiserId,
    allowDeepLinking: true,
    pageNumber: 1,
    recordsPerPage: 25,
    recordOffset: 0,
    sid: input.sid,
  }), { maxBytes: Infinity });

  const candidates = Array.isArray(linkPage.links) ? (linkPage.links as Array<Record<string, unknown>>) : [];
  const base = candidates.find(item =>
    typeof item.clickUrl === "string" && typeof item.destinationUrl === "string" &&
    String(item.allowDeepLinking).toLowerCase() === "true");
  if (!base || typeof base.clickUrl !== "string" || typeof base.destinationUrl !== "string") {
    fail("No active deep-link-enabled tracking link found for advertiser " + input.advertiserId + " on PID " + pid + ".", "validation");
  }

  let merchantHost: string;
  let targetHost: string;
  try {
    merchantHost = new URL(base.destinationUrl).hostname;
    targetHost = new URL(input.destinationUrl).hostname;
  } catch {
    fail("CJ returned an unparseable advertiser destination URL.", "validation");
  }
  if (registrableTail(merchantHost) !== registrableTail(targetHost)) {
    fail("Target host (" + targetHost + ") does not match the advertiser's registered domain (" + merchantHost + ").", "validation");
  }

  // The corroborated CJ deep-link form appends ?url=<destination> to a verified advertiser
  // clickUrl. (The /links/<pid>/type/dlg/ generator format is not documented in CJ's official
  // API references, so it is intentionally not generated here.)
  const built = new URL(withSid(base.clickUrl, input.sid)!);
  built.searchParams.set("url", input.destinationUrl);

  return {
    attributedWebsitePid: pid,
    advertiserId: input.advertiserId,
    advertiserName: typeof base.advertiserName === "string" ? base.advertiserName : null,
    baseLinkId: typeof base.linkId === "string" ? base.linkId : null,
    destinationUrl: input.destinationUrl,
    sid: input.sid ?? null,
    deepLinkUrl: built.toString(),
    sevenDayEpc: typeof base.sevenDayEpc === "string" ? base.sevenDayEpc : null,
    threeMonthEpc: typeof base.threeMonthEpc === "string" ? base.threeMonthEpc : null,
  };
}
