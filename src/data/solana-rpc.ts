// Solana mainnet JSON-RPC, read-only. Raw fetch, getAccountInfo with jsonParsed.
// Shapes verified against live responses for SPL Token and Token-2022 mints (2026-12-07).

import type { AgentGuardConfig } from "../config.js";
import { httpJson } from "../lib/http.js";
import { num, nowIso, sourcedMissing, sourcedOk, type Sourced, type SourceRef } from "../lib/sourced.js";

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export interface MintExtension {
  /** jsonParsed name, e.g. "transferFeeConfig", "transferHook", "permanentDelegate" */
  extension: string;
  state: unknown;
}

export interface MintAccount {
  owner: string;
  /** jsonParsed program name: "spl-token" | "spl-token-2022" | other */
  program: string | null;
  tokenProgram: "token" | "token-2022" | "other";
  /** null in RPC means "no authority" — this is an observed value, not missing data. */
  mintAuthority: string | null;
  freezeAuthority: string | null;
  decimals: number | null;
  supply: string | null;
  isInitialized: boolean | null;
  /** [] for classic SPL Token; list for Token-2022 */
  extensions: MintExtension[];
  slot: number | null;
}

type Obj = Record<string, any>;

/** Parts of an RPC URL that may carry a provider key: query values and long path segments. */
export function urlSecrets(url: string): string[] {
  try {
    const u = new URL(url);
    const parts = [...u.searchParams.values(), ...u.pathname.split("/")];
    return [url, ...parts.filter((p) => p.length >= 16)];
  } catch {
    return [url];
  }
}

/** Removes any key-bearing part of the configured URLs from provider error text. */
function scrub(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("[redacted]");
  return out;
}

/** Primary failed in a way a second endpoint may fix: rate limit, server error, timeout / network. */
export function shouldFailover(httpStatus: number | null): boolean {
  return httpStatus === null || httpStatus === 429 || httpStatus >= 500;
}

export function createSolanaRpc(cfg: AgentGuardConfig) {
  const endpoints: { via: "primary" | "fallback"; url: string }[] = [{ via: "primary", url: cfg.solana.rpcUrl }];
  if (cfg.solana.fallbackRpcUrl && cfg.solana.fallbackRpcUrl !== cfg.solana.rpcUrl) endpoints.push({ via: "fallback", url: cfg.solana.fallbackRpcUrl });
  const secrets = endpoints.flatMap((e) => urlSecrets(e.url));

  async function callOne(url: string, via: "primary" | "fallback", method: string, params: unknown[], retry429 = true) {
    const r = await httpJson<Obj>({
      provider: "solana-rpc",
      url,
      retry429,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const meta = { ...r.meta, via };
    if (r.body?.error) meta.error = `rpc error ${r.body.error.code ?? ""}: ${String(r.body.error.message ?? "").slice(0, 200)}`;
    if (meta.error) meta.error = scrub(meta.error, secrets);
    return { ok: r.ok && !r.body?.error, result: r.body?.result as Obj | undefined, meta, fetchedAt: nowIso() };
  }

  /** Primary first; on 429 / 5xx / timeout the fallback (if configured). Other failures are final. */
  async function call(method: string, params: unknown[]) {
    const fb = endpoints[1];
    // With a fallback configured, a 429 on the primary fails over at once instead of waiting to retry.
    let res = await callOne(endpoints[0]!.url, "primary", method, params, !fb);
    if (!res.ok && fb && shouldFailover(res.meta.httpStatus)) res = await callOne(fb.url, "fallback", method, params);
    return res;
  }

  return {
    async getMintAccount(mint: string): Promise<Sourced<MintAccount>> {
      const ref: SourceRef = { provider: "solana-rpc", endpoint: "getAccountInfo(jsonParsed)", network: "mainnet" };
      const r = await call("getAccountInfo", [mint, { encoding: "jsonParsed", commitment: "confirmed" }]);
      if (!r.ok || !r.result) return sourcedMissing("unavailable", ref, r.fetchedAt, { http: r.meta });
      const v: Obj | null = r.result.value;
      if (v === null) {
        return sourcedMissing("unavailable", ref, r.fetchedAt, { http: { ...r.meta, error: "account not found" } });
      }
      const parsed: Obj | undefined = v.data?.parsed;
      if (!parsed || parsed.type !== "mint" || !parsed.info) {
        return sourcedMissing("unknown", ref, r.fetchedAt, { http: { ...r.meta, error: "not a parsed mint account" } });
      }
      const info: Obj = parsed.info;
      const owner = String(v.owner);
      const acct: MintAccount = {
        owner,
        program: typeof v.data?.program === "string" ? v.data.program : null,
        tokenProgram: owner === TOKEN_PROGRAM ? "token" : owner === TOKEN_2022_PROGRAM ? "token-2022" : "other",
        mintAuthority: typeof info.mintAuthority === "string" ? info.mintAuthority : null,
        freezeAuthority: typeof info.freezeAuthority === "string" ? info.freezeAuthority : null,
        decimals: num(info.decimals),
        supply: typeof info.supply === "string" ? info.supply : null,
        isInitialized: typeof info.isInitialized === "boolean" ? info.isInitialized : null,
        extensions: Array.isArray(info.extensions)
          ? info.extensions.map((e: Obj) => ({ extension: String(e.extension), state: e.state ?? null }))
          : [],
        slot: num(r.result.context?.slot),
      };
      return sourcedOk(acct, ref, r.fetchedAt, { http: r.meta });
    },
  };
}

export type SolanaRpcClient = ReturnType<typeof createSolanaRpc>;
