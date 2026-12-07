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

export function createSolanaRpc(cfg: AgentGuardConfig) {
  const url = cfg.solana.rpcUrl;

  async function call(method: string, params: unknown[]) {
    const r = await httpJson<Obj>({
      provider: "solana-rpc",
      url,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const meta = { ...r.meta };
    if (r.body?.error) meta.error = `rpc error ${r.body.error.code ?? ""}: ${String(r.body.error.message ?? "").slice(0, 200)}`;
    return { ok: r.ok && !r.body?.error, result: r.body?.result as Obj | undefined, meta, fetchedAt: nowIso() };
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
