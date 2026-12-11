import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { commissionsInput, getCommissions, linksInput, publicError, searchLinks } from "./cj.js";
import { loadCjEnvironment, projectVersion } from "./config.js";
import {
  advertisersInput, feedsInput, listProductFeeds, lookupAdvertisers, productsInput, searchProducts,
} from "./discovery.js";

const annotations = { readOnlyHint: true, openWorldHint: true };

async function toolResult(run: () => Promise<string>) {
  try {
    return { content: [{ type: "text" as const, text: await run() }] };
  } catch (error) {
    return { isError: true, content: [{ type: "text" as const, text: publicError(error) }] };
  }
}

function buildServer() {
  const server = new McpServer({ name: "cj-affiliate-mcp", version: projectVersion() });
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
  server.registerTool("cj_list_product_feeds", {
    description: "Discover Shopping, Travel and Finance feed IDs and refresh times. Defaults to the configured publisher CID.",
    inputSchema: feedsInput,
    annotations,
  }, input => toolResult(() => listProductFeeds(input)));

  server.registerTool("cj_search_products", {
    description: "Search Shopping products by keywords, feeds, partners, price or availability. " +
      "Adds attributed click URLs when a PID is available. Use offset and limit within the first 10,000 records.",
    inputSchema: productsInput,
    annotations,
  }, input => toolResult(() => searchProducts(input)));

  server.registerTool("cj_lookup_advertisers", {
    description: "Look up advertiser programmes, EPC, categories, link types and default or item-list commissions.",
    inputSchema: advertisersInput,
    annotations,
  }, input => toolResult(() => lookupAdvertisers(input)));
  return server;
}

try {
  loadCjEnvironment();
  serveStdio(buildServer);
} catch {
  console.error("Could not start cj-affiliate-mcp. Check the Node version and local environment file.");
  process.exitCode = 1;
}
