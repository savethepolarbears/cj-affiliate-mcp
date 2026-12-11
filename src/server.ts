import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { commissionsInput, getCommissions, linksInput, publicError, searchLinks } from "./cj.js";
import { loadCjEnvironment, projectVersion } from "./config.js";
import {
  advertisersInput, feedsInput, listProductFeeds, lookupAdvertisers, productsInput, searchProducts,
  propertiesInput, listPromotionalProperties,
} from "./discovery.js";
import { getProgramTerms, termsInput } from "./terms.js";

const annotations = { readOnlyHint: true, openWorldHint: true };

async function toolResult(run: () => Promise<Record<string, unknown>>) {
  try {
    const output = await run();
    return { content: [{ type: "text" as const, text: JSON.stringify(output) }], structuredContent: output };
  } catch (error) {
    return { isError: true, content: [{ type: "text" as const, text: publicError(error) }] };
  }
}

function buildServer() {
  const server = new McpServer({ name: "cj-affiliate-mcp", version: projectVersion() });
  server.registerTool("cj_get_commissions", {
    description: "Read CJ publisher commissions and USD batch totals. Defaults to a 24-hour posting window. " +
      "Reuse the returned dateBounds for row previews and when advancing with nextCursorSinceCommissionId.",
    inputSchema: commissionsInput,
    annotations,
  }, input => toolResult(() => getCommissions(input)));

  server.registerTool("cj_search_links", {
    description: "Read existing CJ tracking links and coupons for a promotional property. " +
      "Use websiteIds for multiple PIDs. Page through CJ results with pageNumber.",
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
      "Adds attributed click URLs when a PID is available. Use offset for Shopping fields or paginationMode=cursor for the general Products query.",
    inputSchema: productsInput,
    annotations,
  }, input => toolResult(() => searchProducts(input)));

  server.registerTool("cj_lookup_advertisers", {
    description: "Look up advertiser programmes, EPC, categories, link types and default or item-list commissions.",
    inputSchema: advertisersInput,
    annotations,
  }, input => toolResult(() => lookupAdvertisers(input)));
  server.registerTool("cj_list_promotional_properties", {
    description: "Find the publisher promotional property ID (PID) to use for attributed tracking links. Defaults to active properties. Set all=true to fetch every matching PID across all statuses.",
    inputSchema: propertiesInput,
    annotations,
  }, input => toolResult(() => listPromotionalProperties(input)));
  server.registerTool("cj_get_program_terms", {
    description: "Read publisher contracts and commission rates with promotional properties, situations and item lists. " +
      "Use nextRowOffset for rate rows and nextOffset for another contract page.",
    inputSchema: termsInput,
    annotations,
  }, input => toolResult(() => getProgramTerms(input)));
  return server;
}

try {
  loadCjEnvironment();
  serveStdio(buildServer);
} catch {
  console.error("Could not start cj-affiliate-mcp. Check the Node version and local environment file.");
  process.exitCode = 1;
}
