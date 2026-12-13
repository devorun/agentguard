// Solana devnet JSON-RPC for Decision Receipts only (TASARIM §6.1). Workers + Node (fetch only).
// Refuses to send anything unless the endpoint is devnet: the host must name devnet and
// getGenesisHash must equal the devnet genesis. The receipt key is never used on mainnet.
import { urlSecrets } from "../data/solana-rpc.js";
import { httpJson } from "../lib/http.js";

export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
/** keyless; blocked (403) from Cloudflare Workers, fine from local scripts */
export const PUBLIC_DEVNET_RPC = "https://api.devnet.solana.com";
export const LAMPORTS_PER_SOL = 1_000_000_000;

export class NotDevnetError extends Error {
  override name = "NotDevnetError";
}

/** Throws unless the URL's host names devnet (and not mainnet). */
export function assertDevnetUrl(url: string): void {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw new NotDevnetError("receipt RPC URL is not a valid URL");
  }
  if (host.includes("mainnet")) throw new NotDevnetError("refusing to send: receipt RPC host is a mainnet host");
  if (!host.includes("devnet")) throw new NotDevnetError("refusing to send: receipt RPC host does not name devnet");
}

export function assertDevnetGenesis(hash: string | null): void {
  if (hash !== DEVNET_GENESIS) {
    throw new NotDevnetError(hash === MAINNET_GENESIS ? "refusing to send: RPC genesis is mainnet" : "refusing to send: RPC genesis is not devnet");
  }
}

type Obj = Record<string, any>;

export interface SignatureStatus {
  slot: number;
  confirmationStatus: "processed" | "confirmed" | "finalized" | null;
  err: unknown;
}

// Genesis hash per URL, per isolate (it never changes for a cluster).
const genesisCache = new Map<string, string>();

export function createDevnetRpc(url: string) {
  const secrets = urlSecrets(url);
  const scrub = (t: string) => secrets.reduce((acc, s) => (s ? acc.split(s).join("[redacted]") : acc), t);

  async function call<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    const r = await httpJson<Obj>({
      provider: "solana-devnet",
      url,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (r.body?.error) throw new Error(scrub(`devnet rpc ${method} error ${r.body.error.code ?? ""}: ${String(r.body.error.message ?? "").slice(0, 200)}`));
    if (!r.ok || !r.body || !("result" in r.body)) throw new Error(scrub(`devnet rpc ${method}: ${r.meta.error ?? "no result"}`));
    return r.body.result as T;
  }

  /** Host check + genesis check (cached). Must pass before anything is sent. */
  async function ensureDevnet(): Promise<void> {
    assertDevnetUrl(url);
    let g = genesisCache.get(url) ?? null;
    if (g === null) {
      g = await call<string>("getGenesisHash");
      assertDevnetGenesis(g);
      genesisCache.set(url, g);
    }
    assertDevnetGenesis(g);
  }

  return {
    ensureDevnet,

    async latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: bigint }> {
      const r = await call<Obj>("getLatestBlockhash", [{ commitment: "confirmed" }]);
      return { blockhash: String(r.value.blockhash), lastValidBlockHeight: BigInt(r.value.lastValidBlockHeight) };
    },

    /** base64 wire transaction → signature. Devnet only. */
    async sendTransaction(wireBase64: string): Promise<string> {
      await ensureDevnet();
      return call<string>("sendTransaction", [wireBase64, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 }]);
    },

    async signatureStatuses(signatures: string[]): Promise<(SignatureStatus | null)[]> {
      if (signatures.length === 0) return [];
      const r = await call<Obj>("getSignatureStatuses", [signatures, { searchTransactionHistory: true }]);
      return (r.value as (Obj | null)[]).map((s) => (s ? { slot: Number(s.slot), confirmationStatus: s.confirmationStatus ?? null, err: s.err ?? null } : null));
    },

    async blockHeight(): Promise<bigint> {
      return BigInt(await call<number>("getBlockHeight", [{ commitment: "confirmed" }]));
    },

    async balanceLamports(address: string): Promise<number> {
      const r = await call<Obj>("getBalance", [address, { commitment: "confirmed" }]);
      return Number(r.value);
    },

    /** Devnet only. */
    async requestAirdrop(address: string, lamports: number): Promise<string> {
      await ensureDevnet();
      return call<string>("requestAirdrop", [address, lamports, { commitment: "confirmed" }]);
    },

    async transaction(signature: string): Promise<Obj | null> {
      return call<Obj | null>("getTransaction", [signature, { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]);
    },
  };
}

export type DevnetRpc = ReturnType<typeof createDevnetRpc>;
