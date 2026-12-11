import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

export function projectVersion(): string {
  return JSON.parse(readFileSync(resolve(projectRoot, "package.json"), "utf8")).version as string;
}

export function loadCjEnvironment(): void {
  const { path, explicit } = resolveCjEnvPath();
  if (explicit || existsSync(path)) process.loadEnvFile(path);
}

/** Resolves CJ_ENV_FILE against the caller's working directory; the default `.env` stays anchored to the project checkout. */
export function resolveCjEnvPath(): { path: string; explicit: boolean } {
  const override = process.env.CJ_ENV_FILE?.trim() || undefined;
  return override
    ? { path: resolve(process.cwd(), override), explicit: true }
    : { path: resolve(projectRoot, ".env"), explicit: false };
}

/**
 * Write mutations (Promotional Property create/update) are strictly opt-in.
 * Default false: the MCP server hides mutation tools and the CLI refuses live writes
 * (dry-run previews stay available). Enable with CJ_ENABLE_WRITES=true in the server
 * process environment, or --enable-writes on the CLI.
 */
export function writesEnabled(cliOverride = false): boolean {
  if (cliOverride) return true;
  return /^(?:1|true|yes)$/i.test(process.env.CJ_ENABLE_WRITES?.trim() ?? "");
}

/** Zero-secret diagnostic snapshot for `cj doctor`: configuration presence and POSIX `.env` permissions, never credential values. */
export function inspectCjEnvironment(): Record<string, unknown> {
  const { path, explicit } = resolveCjEnvPath();
  const fileExists = existsSync(path);
  let modeOctal: string | null = null;
  let worldReadableWarning = false;
  if (fileExists && process.platform !== "win32") {
    const mode = statSync(path).mode & 0o777;
    modeOctal = mode.toString(8).padStart(3, "0");
    // Group/other read bits on a file holding a CJ personal access token are worth flagging.
    worldReadableWarning = (mode & 0o044) !== 0;
  }
  return {
    nodeVersion: process.version,
    envFile: { path, explicit, exists: fileExists, modeOctal, worldReadableWarning },
    configured: {
      hasPersonalAccessToken: Boolean(process.env.CJ_PERSONAL_ACCESS_TOKEN?.trim()),
      hasPublisherCid: Boolean(process.env.CJ_PUBLISHER_CID?.trim()),
      hasDefaultWebsitePid: Boolean(process.env.CJ_WEBSITE_PID?.trim()),
      writesEnabled: writesEnabled(),
    },
  };
}
