#!/usr/bin/env node
import { parseArgs, type ParseArgsConfig } from "node:util";
import * as z from "zod/v4";
import { CjError, commissionsInput, getCommissions, linksInput, publicError, searchLinks, type OutputOptions } from "./cj.js";
import { analyzeEarnings, buildDeepLink, deepLinkInput, earningsReportInput, getItemList, itemListInput } from "./analytics.js";
import { createPromotionalProperty, createPropertyInput, updatePromotionalProperty, updatePropertyInput } from "./properties-write.js";
import { inspectCjEnvironment, loadCjEnvironment, projectVersion } from "./config.js";
import {
  advertisersInput, feedsInput, listProductFeeds, lookupAdvertisers, productsInput, searchProducts,
  propertiesInput, listPromotionalProperties,
} from "./discovery.js";
import { getProgramTerms, termsInput } from "./terms.js";

type Field = {
  key: string;
  flag: string;
  type: unknown;
  choices: readonly unknown[] | undefined;
  description: string | undefined;
};

function command<S extends z.ZodObject>(
  description: string, schema: S, run: (input: z.output<S>, options?: OutputOptions) => Promise<Record<string, unknown>>,
) {
  const properties = z.toJSONSchema(schema, { io: "input" }).properties ?? {};
  const fields: Field[] = Object.entries(properties).map(([key, property]) => {
    if (typeof property === "boolean") throw new Error("Expected a typed CLI parameter.");
    return {
      key,
      flag: key.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase()),
      type: property.type,
      choices: property.enum,
      description: property.description,
    };
  });

  return {
    description,
    fields,
    parse: (options: Record<string, unknown>, maxBytes?: number, allowWrites = false) => {
      const input: Record<string, unknown> = {};
      for (const { key, flag, type } of fields) {
        const positive = options[flag];
        const negative = options["no-" + flag];
        if (type === "boolean" && negative === true) {
          if (positive !== undefined) return { error: "Use only one form of --" + flag + "." };
          input[key] = false;
        } else if (positive !== undefined) {
          input[key] = type === "number" || type === "integer" ? parseNumber(positive) : positive;
        }
      }
      const result = schema.safeParse(input);
      if (!result.success) {
        const issues = result.error.issues.map(issue => {
          const field = fields.find(({ key }) => key === issue.path[0]);
          return (field ? "--" + field.flag + " " : "") + issue.message;
        });
        return { error: issues.join("\n") };
      }
      return { run: () => run(result.data, { maxBytes: maxBytes ?? Infinity, allowWrites }) };
    },
  };
}

function parseNumber(value: unknown): number {
  return typeof value === "string" && /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)
    ? Number(value) : NaN;
}

const commands = {
  report: command("Aggregate up to 366 days of earnings by referringUrl, shopperId, advertiser, PID, or month.", earningsReportInput, analyzeEarnings),
  commissions: command("Read publisher commissions and signed USD batch totals.", commissionsInput, getCommissions),
  links: command("Search CJ tracking links and coupons.", linksInput, searchLinks),
  deeplink: command("Build a domain-verified CJ deep link with optional sid.", deepLinkInput, input => buildDeepLink(input)),
  feeds: command("List Shopping, Travel, and Finance product feeds.", feedsInput, listProductFeeds),
  products: command("Search CJ products across Shopping, Travel and Finance verticals and request attributed click URLs.", productsInput, searchProducts),
  properties: command("List promotional properties (URLs, models, tags) and find a tracking PID.", propertiesInput, listPromotionalProperties),
  "create-property": command("Create a CJ promotional property (needs CJ_ENABLE_WRITES=true, --enable-writes, or --dry-run).", createPropertyInput,
    (input, opts) => createPromotionalProperty(input, Boolean(opts?.allowWrites))),
  "update-property": command("Update a CJ promotional property via read-modify-write (needs CJ_ENABLE_WRITES=true, --enable-writes, or --dry-run).", updatePropertyInput,
    (input, opts) => updatePromotionalProperty(input, Boolean(opts?.allowWrites))),
  terms: command("Read contract commission rates and their property, situation and item-list conditions.", termsInput, getProgramTerms),
  "item-list": command("Inspect SKUs inside an advertiser itemListId from Program Terms.", itemListInput, getItemList),
  advertisers: command("Look up advertisers, EPC, and commission rates.", advertisersInput, lookupAdvertisers),
};

function help(name?: string, selected?: (typeof commands)[keyof typeof commands]): void {
  if (!selected) {
    const width = Math.max(...Object.keys(commands).map(key => key.length), "doctor".length) + 2;
    process.stdout.write([
      "Usage: cj <command> [options]",
      "",
      ...Object.entries(commands).map(([key, value]) => "  " + key.padEnd(width) + value.description),
      "  " + "doctor".padEnd(width) + "Verify local configuration and live CJ access. Use --offline for local checks only.",
      "",
      "Run cj <command> --help for filters. Use --version to display the version.",
    ].join("\n") + "\n");
    return;
  }

  const options = selected.fields.map(({ flag, type, choices, description }) => {
    let usage = "  --" + flag;
    if (type === "boolean") usage += " / --no-" + flag;
    else if (type === "array") usage += " <value> (repeatable)";
    else if (choices) usage += " <" + choices.join("|") + ">";
    else usage += type === "number" || type === "integer" ? " <number>" : " <value>";
    return description ? usage + "  " + description : usage;
  });
  process.stdout.write([
    "Usage: cj " + name + " [options]",
    selected.description,
    "",
    ...options,
    "  --max-bytes <number>  Maximum output bytes (default: unlimited).",
    ...(name === "create-property" || name === "update-property"
      ? ["  --enable-writes  Allow the live CJ write (otherwise only --dry-run is accepted)."] : []),
    "  --pretty  Indent the JSON response.",
    "  --help, -h  Show this help.",
  ].join("\n") + "\n");
}

function usageError(message: string): void {
  process.stderr.write(message + "\n");
  process.exitCode = 2;
}

function optionError(name: string, error: unknown): void {
  // parseArgs echoes unexpected positional values and arbitrary option names into stderr.
  let reason = "Invalid options.";
  if (error instanceof Error && "code" in error) {
    if (error.code === "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL") {
      reason = "This command does not take positional arguments.";
    } else if (error.code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" ||
        /^Unknown option '--?[a-zA-Z][a-zA-Z0-9_-]*'$/.test(error.message)) {
      reason = error.message.endsWith(".") ? error.message : error.message + ".";
    }
  }
  usageError(reason + " Run cj " + name + " --help.");
}

/** Zero-secret diagnostic: `.env` resolution/permissions plus an optional live CJ probe (`--offline` skips the network). */
async function runDoctor(args: string[]): Promise<void> {
  let values: { pretty?: boolean; offline?: boolean; help?: boolean };
  try {
    ({ values } = parseArgs({
      args,
      allowPositionals: false,
      options: {
        pretty: { type: "boolean" },
        offline: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    return optionError("doctor", error);
  }
  if (values.help) {
    process.stdout.write([
      "Usage: cj doctor [--offline] [--pretty]",
      "Verify local .env configuration, file permissions, and live CJ publisher access without printing secrets.",
      "  --offline  Skip the CJ API probe and report local configuration only.",
      "  --pretty   Indent the JSON report.",
    ].join("\n") + "\n");
    return;
  }
  try {
    loadCjEnvironment();
  } catch {
    process.stderr.write("Could not load the CJ environment file. Check CJ_ENV_FILE and file permissions.\n");
    process.exitCode = 1;
    return;
  }
  const envReport = inspectCjEnvironment();
  let apiProbe: Record<string, unknown> = { skipped: Boolean(values.offline) };
  if (!values.offline) {
    try {
      const probe = await listPromotionalProperties({ all: false, status: "ACTIVE", limit: 1, offset: 0, recordOffset: 0 });
      apiProbe = { ok: true, activePropertyTotalCount: probe.totalCount ?? 0 };
    } catch (error) {
      apiProbe = { ok: false, error: publicError(error) };
      process.exitCode = error instanceof CjError
        ? error.kind === "validation" ? 2 : error.kind === "auth" ? 3 : error.kind === "rate_limit" ? 11 : 1
        : 1;
    }
  }
  process.stdout.write(JSON.stringify({ version: projectVersion(), ...envReport, apiProbe }, null, values.pretty ? 2 : undefined) + "\n");
}

async function main([name, ...args]: string[]): Promise<void> {
  if (!name || name === "--help" || name === "-h") return help();
  if (name === "--version" || name === "-v") {
    process.stdout.write(projectVersion() + "\n");
    return;
  }
  if (name === "doctor") return runDoctor(args);
  if (!Object.hasOwn(commands, name)) return usageError("Unknown command. Run cj --help.");
  const selected = commands[name as keyof typeof commands];
  const options: NonNullable<ParseArgsConfig["options"]> = {
    help: { type: "boolean", short: "h" },
    pretty: { type: "boolean" },
    "max-bytes": { type: "string" },
  };
  // --enable-writes only exists on the write commands; elsewhere it is an unknown option.
  if (name === "create-property" || name === "update-property") {
    options["enable-writes"] = { type: "boolean" };
  }
  for (const { flag, type } of selected.fields) {
    options[flag] = type === "boolean" ? { type: "boolean" } : { type: "string", multiple: type === "array" };
    if (type === "boolean") options["no-" + flag] = { type: "boolean" };
  }

  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({ args, options }));
  } catch (error) {
    return optionError(name, error);
  }
  if (values.help) return help(name, selected);
  let maxBytes: number | undefined;
  if (values["max-bytes"] !== undefined) {
    maxBytes = parseNumber(values["max-bytes"]);
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
      return usageError("--max-bytes must be a positive integer. Run cj " + name + " --help.");
    }
  }
  const parsed = selected.parse(values, maxBytes, Boolean(values["enable-writes"]));
  if ("error" in parsed && parsed.error !== undefined) return usageError(parsed.error);
  try {
    loadCjEnvironment();
  } catch {
    process.stderr.write("Could not load the CJ environment file. Check CJ_ENV_FILE and file permissions.\n");
    process.exitCode = 1;
    return;
  }
  const output = await parsed.run();
  process.stdout.write(JSON.stringify(output, null, values.pretty ? 2 : undefined) + "\n");
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(publicError(error) + "\n");
  // Map CjError.kind to deterministic exit codes (2 validation, 3 auth/write-gate,
  // 11 rate limit, 1 other) so autonomous loops can branch without scraping stderr.
  if (error instanceof CjError) {
    process.exitCode = error.kind === "validation" ? 2
      : error.kind === "auth" ? 3
        : error.kind === "rate_limit" ? 11 : 1;
    return;
  }
  process.exitCode = 1;
});
