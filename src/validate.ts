// Intent validation shared by POST /check and the MCP agentguard_check tool (pure).
export const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface CheckRequest {
  mint: string;
  amountUsd: number;
  sizes: boolean;
  /** optional Decision Receipt (devnet memo); never part of the decision or its cache key */
  receipt?: boolean;
}

/** Validates the POST /check body; returns the parsed request or a list of problems. */
export function validateCheck(body: unknown): { ok: true; value: CheckRequest } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, errors: ["body must be a JSON object { mint, amountUsd, sizes? }"] };
  }
  const b = body as Record<string, unknown>;
  if (typeof b.mint !== "string" || !BASE58_MINT.test(b.mint)) errors.push("mint must be a base58 string of 32-44 characters");
  if (typeof b.amountUsd !== "number" || !Number.isFinite(b.amountUsd) || b.amountUsd < 1 || b.amountUsd > 100000) {
    errors.push("amountUsd must be a number between 1 and 100000");
  }
  if (b.sizes !== undefined && typeof b.sizes !== "boolean") errors.push("sizes must be a boolean if given");
  if (b.receipt !== undefined && typeof b.receipt !== "boolean") errors.push("receipt must be a boolean if given");
  if (errors.length) return { ok: false, errors };
  const value: CheckRequest = { mint: b.mint as string, amountUsd: b.amountUsd as number, sizes: b.sizes === true };
  if (b.receipt === true) value.receipt = true;
  return { ok: true, value };
}
