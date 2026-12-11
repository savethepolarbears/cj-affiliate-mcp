import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { commissionsInput, getCommissions, linksInput, publicError, searchLinks } from "./cj.js";

const annotations = { readOnlyHint: true, openWorldHint: true };

async function toolResult(run: () => Promise<string>) {
  try {
    return { content: [{ type: "text" as const, text: await run() }] };
  } catch (error) {
    return { isError: true, content: [{ type: "text" as const, text: publicError(error) }] };
  }
}

function buildServer() {
  const server = new McpServer({ name: "cj-affiliate-mcp", version: "1.0.0" });
  server.registerTool("cj_get_commissions", {
    description: "Read CJ publisher commissions and USD batch totals. Defaults to CJ's past 24 hours. " +
      "Advance an incomplete CJ batch with nextCursorSinceCommissionId. Use publisher CID defaults from the environment.",
    inputSchema: commissionsInput,
    annotations,
  }, input => toolResult(() => getCommissions(input)));

  server.registerTool("cj_search_links", {
    description: "Read existing CJ tracking links and coupons for a promotional property. " +
      "Use a website PID or the environment default. Page through CJ results with pageNumber.",
    inputSchema: linksInput,
    annotations,
  }, input => toolResult(() => searchLinks(input)));
  return server;
}

try {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const override = process.env.CJ_ENV_FILE;
  const envFile = resolve(root, override ?? ".env");
  if (override || existsSync(envFile)) process.loadEnvFile(envFile);
  serveStdio(buildServer);
} catch {
  console.error("Could not start cj-affiliate-mcp. Check the Node version and local environment file.");
  process.exitCode = 1;
}
