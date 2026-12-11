import * as z from "zod/v4";
import { cjId, fail, formatRows, pageOffset, queryCj, requiredId, timestamp, type OutputOptions } from "./cj.js";

export const termsInput = z.object({
  publisherId: cjId.optional(),
  advertiserId: cjId.optional(),
  activeAfter: timestamp.optional(),
  activeBefore: timestamp.optional(),
  includeSpecialTerms: z.boolean().default(false).describe("Include advertiser special terms (paid-search, coupon and bidding policies)."),
  limit: z.number().int().min(1).max(25).default(5).describe("Number of contracts to fetch."),
  offset: z.number().int().min(0).max(2_147_483_647).default(0),
  recordOffset: pageOffset.describe("Inspect more commission rates within the same contract page."),
}).refine(
  input => !input.activeAfter || !input.activeBefore || input.activeAfter < input.activeBefore,
  { path: ["activeBefore"], message: "activeBefore must be later than activeAfter." },
);

const commission = z.looseObject({ rank: z.number().nullable().optional() });
const action = z.object({
  id: z.string(),
  actionTracker: z.unknown(),
  referralPeriod: z.unknown(),
  referralOccurrences: z.unknown(),
  lockingMethod: z.unknown(),
  performanceIncentives: z.array(z.unknown()).optional(),
  commissions: z.array(commission),
});
const contract = z.object({
  advertiserId: cjId,
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  status: z.string(),
  programTerms: z.object({
    id: z.string(), name: z.string(), isDefault: z.boolean().optional(),
    specialTerms: z.object({ name: z.string().nullish(), body: z.string().nullish() }).nullish(),
    actionTerms: z.array(action),
  }),
});
const termsResult = z.object({
  data: z.object({
    publisher: z.object({
      contracts: z.object({
        totalCount: z.number().int().nonnegative(),
        count: z.number().int().nonnegative(),
        resultList: z.array(contract).max(25),
      }),
    }),
  }),
});

export async function getProgramTerms(input: z.infer<typeof termsInput>, options?: OutputOptions): Promise<Record<string, unknown>> {
  const { advertiserId, activeAfter, activeBefore, includeSpecialTerms, limit, offset, recordOffset } = input;
  const publisherId = requiredId(input.publisherId ?? process.env.CJ_PUBLISHER_CID?.trim(), "CJ_PUBLISHER_CID");
  const filters = Object.entries({ advertiserId, activeAfter, activeBefore })
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => key + ": " + JSON.stringify(value));
  const query = "{ publisher { contracts(publisherId: " + JSON.stringify(publisherId) +
    ", limit: " + limit + ", offset: " + offset +
    (filters.length ? ", filters: {" + filters.join(", ") + "}" : "") +
    ") { totalCount count resultList { advertiserId startTime endTime status " +
    "programTerms { id name isDefault " + (includeSpecialTerms ? "specialTerms { name body } " : "") +
    "actionTerms { id actionTracker { id name type } referralPeriod referralOccurrences " +
    "lockingMethod { type durationInDays } " +
    "performanceIncentives { currency reward { commissionType type value } threshold { type value currency } } " +
    "commissions { rank situation { id name } itemList { id name } " +
    "promotionalProperties { id name } isViewThrough rate { type value currency } } } } } } } }";
  const parsed = termsResult.safeParse(await queryCj("terms", query));
  if (!parsed.success) fail("CJ returned invalid program terms.");
  const { totalCount, count, resultList } = parsed.data.data.publisher.contracts;
  if (count !== resultList.length || count > limit || count > totalCount) {
    fail("CJ returned inconsistent program term pagination.");
  }
  const terms = resultList.flatMap<Record<string, unknown>>(({ programTerms, ...contract }) => {
    const base = {
      ...contract, programTermsId: programTerms.id, programTermsName: programTerms.name,
      programTermsIsDefault: programTerms.isDefault ?? null,
      ...(includeSpecialTerms ? { specialTerms: programTerms.specialTerms ?? null } : {}),
    };
    if (!programTerms.actionTerms.length) return [{ ...base, action: null, commission: null }];
    return programTerms.actionTerms.flatMap(({ commissions, ...action }) =>
      (commissions.length ? commissions : [null]).map(commission => ({ ...base, action, commission })));
  });
  const nextOffset = count > 0 && offset + count < totalCount ? offset + count : null;
  return formatRows({ publisherId, totalCount, count, offset, limit, nextOffset, termRowCount: terms.length },
    "terms", terms, recordOffset, terms.length, options?.maxBytes);
}
