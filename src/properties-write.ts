import * as z from "zod/v4";
import { cjId, fail, queryCj, requiredId } from "./cj.js";
import { writesEnabled } from "./config.js";
import { fetchPromotionalProperty } from "./discovery.js";

// CJ Promotional Properties write API (https://accounts.api.cj.com/graphql).
// Create supports the flat property types below; MOBILE_APP and BROWSER_EXTENSION carry nested
// download-information lists that the flat CLI/MCP schemas do not represent, but updates preserve
// them by echoing the fetched details back unchanged.

const promotionalModelTypes = [
  "CONTENT_BLOG_MEDIA",
  "COUPON_DEAL",
  "LOYALTY_CASH_BACK",
  "LOYALTY_NON_CASH_REWARDS",
  "LOYALTY_CLOSED_USER_GROUP",
  "TRADEMARK_BIDDING",
  "INFLUENCER",
  "PAY_PER_CALL",
  "PRODUCT_COMPARISON_REVIEWS_DISCOVERY",
  "OTHER",
] as const;

const creatablePropertyTypes = [
  "WEBSITE", "SOCIAL_MEDIA", "EMAIL", "SERVICES_AND_TOOLS", "PAID_SEARCH_ENGINE", "PAID_DISPLAY_ADS", "OTHER",
] as const;

const socialPlatforms = [
  "INSTAGRAM", "FACEBOOK", "YOUTUBE", "TWITTER", "PINTEREST", "TWITCH", "WHATSAPP", "SNAPCHAT", "OTHER",
] as const;

const tagString = z.string().trim().min(1).max(128);

/** HTTP(S) property URLs only, without embedded credentials. */
const httpUrl = z.url().max(500).refine(u => {
  try {
    const parsed = new URL(u);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}, { message: "Expected an HTTP(S) URL without embedded credentials." });

export const createPropertyInput = z.object({
  publisherId: cjId.optional().describe("Publisher CID (defaults to CJ_PUBLISHER_CID)."),
  name: z.string().trim().min(1).max(500).describe("Advertiser-visible promotional property name."),
  description: z.string().trim().min(1).max(2000).optional().describe("Advertiser-facing property description."),
  propertyType: z.enum(creatablePropertyTypes).default("WEBSITE"),
  websiteUrl: httpUrl.optional().describe("Required when propertyType=WEBSITE or SERVICES_AND_TOOLS."),
  socialMediaPlatform: z.enum(socialPlatforms).optional().describe("Required when propertyType=SOCIAL_MEDIA."),
  socialMediaHandle: z.string().trim().min(1).max(500).optional().describe("Handle or profile URL when propertyType=SOCIAL_MEDIA."),
  emailAddress: z.email().max(200).optional().describe("Send-from address when propertyType=EMAIL."),
  emailMailingListSize: z.number().int().nonnegative().max(2_147_483_647).optional(),
  emailOpenRate: z.number().min(0).max(100).optional(),
  typeDescription: z.string().trim().min(1).max(1000).optional()
    .describe("Description for PAID_SEARCH_ENGINE, PAID_DISPLAY_ADS, or OTHER propertyType."),
  primaryModel: z.enum(promotionalModelTypes).default("CONTENT_BLOG_MEDIA")
    .describe("CJ requires exactly one primary promotional model per property."),
  primaryModelDescription: z.string().trim().min(1).max(1000).optional()
    .describe("Only used when primaryModel=OTHER."),
  secondaryModels: z.array(z.enum(promotionalModelTypes)).max(9).optional()
    .describe("Optional additional promotional models (isPrimary: false)."),
  tags: z.array(tagString).max(25).optional().describe("Advertiser-searchable category/niche tags."),
  status: z.enum(["ACTIVE", "ARCHIVED"]).default("ACTIVE"),
  isPrimary: z.boolean().default(false).describe("Whether this PID becomes the account-wide primary reporting property."),
  dryRun: z.boolean().default(false).describe("Validate and return the exact GraphQL mutation input without writing to CJ."),
});

export const updatePropertyInput = z.object({
  id: cjId.describe("Existing promotional property PID to update."),
  publisherId: cjId.optional().describe("Publisher CID (defaults to CJ_PUBLISHER_CID)."),
  name: z.string().trim().min(1).max(500).optional(),
  description: z.string().trim().max(2000).optional(),
  websiteUrl: httpUrl.optional().describe("WEBSITE and SERVICES_AND_TOOLS properties only."),
  socialMediaPlatform: z.enum(socialPlatforms).optional().describe("SOCIAL_MEDIA properties only."),
  socialMediaHandle: z.string().trim().min(1).max(500).optional().describe("SOCIAL_MEDIA properties only."),
  primaryModel: z.enum(promotionalModelTypes).optional(),
  primaryModelDescription: z.string().trim().min(1).max(1000).optional()
    .describe("Description when the resulting primary model is OTHER; preserved from the current property when omitted."),
  secondaryModels: z.array(z.enum(promotionalModelTypes)).max(9).optional(),
  tags: z.array(tagString).max(25).optional().describe("Replaces the property's tag list when supplied."),
  status: z.enum(["ACTIVE", "ARCHIVED", "TERMINATED"]).optional(),
  allowTerminate: z.boolean().default(false)
    .describe("Safety lock: must be true when setting status=TERMINATED. Prefer ARCHIVED for reversible retirement."),
  isPrimary: z.boolean().optional(),
  dryRun: z.boolean().default(false).describe("Fetch the current property, preview the merged mutation input, and skip the CJ write."),
}).refine(input => input.status !== "TERMINATED" || input.allowTerminate, {
  path: ["allowTerminate"],
  message: "TERMINATED requires allowTerminate=true. Prefer status=ARCHIVED unless termination is intended.",
});

type CreatablePropertyInput = z.infer<typeof createPropertyInput>;

function buildTypeDetails(input: CreatablePropertyInput): Record<string, unknown> {
  switch (input.propertyType) {
    case "WEBSITE":
      if (!input.websiteUrl) fail("websiteUrl is required when propertyType=WEBSITE.", "validation");
      return { type: "WEBSITE", websiteUrl: input.websiteUrl };
    case "SOCIAL_MEDIA":
      if (!input.socialMediaPlatform || !input.socialMediaHandle) {
        fail("socialMediaPlatform and socialMediaHandle are required when propertyType=SOCIAL_MEDIA.", "validation");
      }
      return { type: "SOCIAL_MEDIA", socialMediaPlatform: input.socialMediaPlatform, socialMediaHandle: input.socialMediaHandle };
    case "EMAIL":
      if (!input.emailAddress) fail("emailAddress is required when propertyType=EMAIL.", "validation");
      return {
        type: "EMAIL",
        emailAddress: input.emailAddress,
        ...(input.emailMailingListSize !== undefined ? { emailMailingListSize: input.emailMailingListSize } : {}),
        ...(input.emailOpenRate !== undefined ? { emailOpenRate: input.emailOpenRate } : {}),
      };
    case "SERVICES_AND_TOOLS":
      if (!input.websiteUrl) fail("websiteUrl is required when propertyType=SERVICES_AND_TOOLS.", "validation");
      return { type: "SERVICES_AND_TOOLS", servicesAndToolsMarketingSiteUrl: input.websiteUrl };
    case "PAID_SEARCH_ENGINE":
      if (!input.typeDescription) fail("typeDescription is required when propertyType=PAID_SEARCH_ENGINE.", "validation");
      return { type: "PAID_SEARCH_ENGINE", paidSearchEngineDescription: input.typeDescription };
    case "PAID_DISPLAY_ADS":
      if (!input.typeDescription) fail("typeDescription is required when propertyType=PAID_DISPLAY_ADS.", "validation");
      return { type: "PAID_DISPLAY_ADS", paidDisplayAdsDescription: input.typeDescription };
    case "OTHER":
      if (!input.typeDescription) fail("typeDescription is required when propertyType=OTHER.", "validation");
      return { type: "OTHER", otherDescription: input.typeDescription };
  }
}

function buildModelsList(
  primary: (typeof promotionalModelTypes)[number],
  secondary: readonly (typeof promotionalModelTypes)[number][] = [],
  primaryDescription?: string,
) {
  const others = [...new Set(secondary)].filter(model => model !== primary);
  return [
    { type: primary, isPrimary: true, ...(primary === "OTHER" && primaryDescription ? { description: primaryDescription } : {}) },
    ...others.map(type => ({ type, isPrimary: false })),
  ];
}

function assertWriteGate(dryRun: boolean, allowWritesOverride = false): void {
  if (dryRun) return;
  if (!writesEnabled(allowWritesOverride)) {
    fail("CJ write mutations are disabled by default. Set CJ_ENABLE_WRITES=true (or pass --enable-writes on the CLI), or use dryRun=true to preview.", "auth");
  }
}

const mutationProperty = z.object({
  id: cjId, name: z.string().nullish(), status: z.string().nullish(),
}).loose();

export async function createPromotionalProperty(
  input: CreatablePropertyInput,
  allowWritesOverride = false,
): Promise<Record<string, unknown>> {
  assertWriteGate(input.dryRun, allowWritesOverride);
  const publisherId = requiredId(input.publisherId ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const mutationInput = {
    publisherId,
    name: input.name,
    ...(input.description !== undefined ? { description: input.description } : {}),
    status: input.status,
    isPrimary: input.isPrimary,
    propertyTypeDetails: buildTypeDetails(input),
    promotionalModels: buildModelsList(input.primaryModel, input.secondaryModels, input.primaryModelDescription),
    tags: [...new Set(input.tags ?? [])].map(name => ({ name })),
  };
  if (input.dryRun) return { dryRun: true, operation: "createPromotionalProperty", mutationInput };

  const mutation = "mutation CreatePromotionalProperty($input: CreatePromotionalPropertyInput!) { " +
    "createPromotionalProperty(input: $input) { id name status } }";
  const result = z.object({ data: z.object({ createPromotionalProperty: mutationProperty }) });
  const parsed = result.safeParse(await queryCj("properties", mutation, { input: mutationInput }));
  if (!parsed.success) fail("CJ did not return the created promotional property.");
  return { dryRun: false, operation: "createPromotionalProperty", created: parsed.data.data.createPromotionalProperty };
}

/**
 * Converts fetched propertyTypeDetails (query output types) back into mutation input types:
 * email Int/Float fields are Strings on read, so numeric strings are parsed; download-information
 * lists and all other non-null fields are echoed unchanged so MOBILE_APP/BROWSER_EXTENSION
 * properties survive a read-modify-write cycle.
 */
function toInputDetails(details: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    if (value === null || value === undefined) continue;
    if (key === "emailMailingListSize" && typeof value === "string") {
      const trimmed = value.trim();
      // Empty strings must not become 0 (Number("") === 0); values above GraphQL Int32
      // max cannot round-trip through the mutation input, so they are dropped.
      if (/^\d+$/.test(trimmed) && Number(trimmed) <= 2_147_483_647) out[key] = Number(trimmed);
      continue;
    }
    if (key === "emailOpenRate" && typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) continue;
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) out[key] = parsed;
      continue;
    }
    out[key] = value;
  }
  return out;
}

export async function updatePromotionalProperty(
  input: z.infer<typeof updatePropertyInput>,
  allowWritesOverride = false,
): Promise<Record<string, unknown>> {
  assertWriteGate(input.dryRun, allowWritesOverride);
  const publisherId = requiredId(input.publisherId ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const current = await fetchPromotionalProperty(input.id);
  if (current.publisherId !== publisherId) {
    fail("Promotional property " + input.id + " belongs to publisher " + current.publisherId + ", not " + publisherId + ".", "validation");
  }

  const details = toInputDetails(current.propertyTypeDetails as Record<string, unknown>);
  const currentType = String(details.type);
  if (input.websiteUrl !== undefined) {
    if (currentType === "WEBSITE") details.websiteUrl = input.websiteUrl;
    else if (currentType === "SERVICES_AND_TOOLS") details.servicesAndToolsMarketingSiteUrl = input.websiteUrl;
    else fail("websiteUrl only applies to WEBSITE or SERVICES_AND_TOOLS properties; this PID is " + currentType + ".", "validation");
  }
  if (input.socialMediaPlatform !== undefined || input.socialMediaHandle !== undefined) {
    if (currentType !== "SOCIAL_MEDIA") {
      fail("socialMediaPlatform/socialMediaHandle only apply to SOCIAL_MEDIA properties; this PID is " + currentType + ".", "validation");
    }
    if (input.socialMediaPlatform !== undefined) details.socialMediaPlatform = input.socialMediaPlatform;
    if (input.socialMediaHandle !== undefined) details.socialMediaHandle = input.socialMediaHandle;
  }

  // Merge primary and secondary models independently: omitting primaryModel preserves the
  // current primary, omitting secondaryModels preserves the current secondaries (with any
  // OTHER descriptions), and the OTHER primary description is preserved unless overridden.
  const currentPrimary = current.promotionalModels.find(model => model.isPrimary) ?? current.promotionalModels[0];
  const primaryType = input.primaryModel ?? currentPrimary?.type ?? "CONTENT_BLOG_MEDIA";
  const primaryDescription = primaryType === "OTHER"
    ? input.primaryModelDescription ?? (currentPrimary?.type === "OTHER" ? currentPrimary.description ?? undefined : undefined)
    : input.primaryModelDescription;
  const secondaryEntries = input.secondaryModels
    ? [...new Set(input.secondaryModels)].filter(type => type !== primaryType)
        .map(type => ({ type, isPrimary: false }))
    : current.promotionalModels
        .filter(model => !model.isPrimary && model.type !== primaryType)
        .map(model => ({
          type: model.type, isPrimary: false,
          ...(model.description ? { description: model.description } : {}),
        }));
  const mergedModels = [
    { type: primaryType, isPrimary: true, ...(primaryType === "OTHER" && primaryDescription ? { description: primaryDescription } : {}) },
    ...secondaryEntries,
  ];
  if (mergedModels.filter(model => model.isPrimary).length !== 1) {
    fail("CJ requires exactly one promotionalModel with isPrimary=true.", "validation");
  }

  const mutationInput = {
    id: input.id,
    publisherId,
    name: input.name ?? current.name,
    ...(input.description !== undefined
      ? { description: input.description }
      : current.description ? { description: current.description } : {}),
    status: input.status ?? current.status,
    isPrimary: input.isPrimary ?? current.isPrimary,
    propertyTypeDetails: details,
    promotionalModels: mergedModels,
    tags: (input.tags ? [...new Set(input.tags)] : current.tags).map(name => ({ name })),
  };

  if (input.dryRun) {
    return {
      dryRun: true,
      operation: "updatePromotionalProperty",
      previous: {
        id: current.id, name: current.name, status: current.status,
        isPrimary: current.isPrimary, websiteUrl: current.websiteUrl, tags: current.tags,
      },
      mutationInput,
    };
  }

  const mutation = "mutation UpdatePromotionalProperty($input: UpdatePromotionalPropertyInput!) { " +
    "updatePromotionalProperty(input: $input) { id name status } }";
  const result = z.object({ data: z.object({ updatePromotionalProperty: mutationProperty }) });
  const parsed = result.safeParse(await queryCj("properties", mutation, { input: mutationInput }));
  if (!parsed.success) fail("CJ did not return the updated promotional property.");
  return { dryRun: false, operation: "updatePromotionalProperty", updated: parsed.data.data.updatePromotionalProperty };
}
