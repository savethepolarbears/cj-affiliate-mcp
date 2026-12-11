#!/usr/bin/env node
import { parseArgs, type ParseArgsConfig } from "node:util";
import * as z from "zod/v4";
import { commissionsInput, getCommissions, linksInput, publicError, searchLinks, type OutputOptions } from "./cj.js";
import { loadCjEnvironment, projectVersion } from "./config.js";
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
    parse: (options: Record<string, unknown>, maxBytes?: number) => {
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
      return { run: () => run(result.data, { maxBytes: maxBytes ?? Infinity }) };
    },
  };
}

function parseNumber(value: unknown): number {
  return typeof value === "string" && /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)
    ? Number(value) : NaN;
}

const commands = {
  commissions: command("Read publisher commissions and signed USD batch totals.", commissionsInput, getCommissions),
  links: command("Search CJ tracking links and coupons.", linksInput, searchLinks),
  feeds: command("List Shopping, Travel, and Finance product feeds.", feedsInput, listProductFeeds),
  products: command("Search CJ products across Shopping, Travel and Finance verticals and request attributed click URLs.", productsInput, searchProducts),
  properties: command("List promotional properties and find a tracking PID.", propertiesInput, listPromotionalProperties),
  terms: command("Read contract commission rates and their property, situation and item-list conditions.", termsInput, getProgramTerms),
  advertisers: command("Look up advertisers, EPC, and commission rates.", advertisersInput, lookupAdvertisers),
};

function help(name?: string, selected?: (typeof commands)[keyof typeof commands]): void {
  if (!selected) {
    process.stdout.write([
      "Usage: cj <command> [options]",
      "",
      ...Object.entries(commands).map(([key, value]) => "  " + key.padEnd(14) + value.description),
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
    "  --pretty  Indent the JSON response.",
    "  --help, -h  Show this help.",
  ].join("\n") + "\n");
}

function usageError(message: string): void {
  process.stderr.write(message + "\n");
  process.exitCode = 2;
}

async function main([name, ...args]: string[]): Promise<void> {
  if (!name || name === "--help" || name === "-h") return help();
  if (name === "--version" || name === "-v") {
    process.stdout.write(projectVersion() + "\n");
    return;
  }
  if (!Object.hasOwn(commands, name)) return usageError("Unknown command. Run cj --help.");
  const selected = commands[name as keyof typeof commands];
  const options: NonNullable<ParseArgsConfig["options"]> = {
    help: { type: "boolean", short: "h" },
    pretty: { type: "boolean" },
    "max-bytes": { type: "string" },
  };
  for (const { flag, type } of selected.fields) {
    options[flag] = type === "boolean" ? { type: "boolean" } : { type: "string", multiple: type === "array" };
    if (type === "boolean") options["no-" + flag] = { type: "boolean" };
  }

  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({ args, options }));
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Invalid options.";
    return usageError((reason.endsWith(".") ? reason : reason + ".") + " Run cj " + name + " --help.");
  }
  if (values.help) return help(name, selected);
  let maxBytes: number | undefined;
  if (values["max-bytes"] !== undefined) {
    maxBytes = parseNumber(values["max-bytes"]);
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
      return usageError("--max-bytes must be a positive integer. Run cj " + name + " --help.");
    }
  }
  const parsed = selected.parse(values, maxBytes);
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
  process.exitCode = 1;
});
