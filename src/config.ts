import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

export function projectVersion(): string {
  return JSON.parse(readFileSync(resolve(projectRoot, "package.json"), "utf8")).version as string;
}

export function loadCjEnvironment(): void {
  const override = process.env.CJ_ENV_FILE?.trim() || undefined;
  // An explicit relative CJ_ENV_FILE belongs to the caller's working directory;
  // the default .env stays anchored to the project checkout.
  const envFile = override ? resolve(process.cwd(), override) : resolve(projectRoot, ".env");
  if (override || existsSync(envFile)) process.loadEnvFile(envFile);
}
