// Node-only: loads .env programmatically. Values are never printed.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";

export const ROOT = resolve(import.meta.dirname, "..", "..");
export const ENV_PATH = resolve(ROOT, ".env");

export function readEnvFile(): Record<string, string> {
  if (!existsSync(ENV_PATH)) return {};
  return parse(readFileSync(ENV_PATH));
}

/** Safe description of a secret: never the value itself. */
export function describeSecret(v: string | undefined): string {
  const t = v?.trim();
  return t ? `set (len=${t.length})` : "MISSING";
}
