// Client IP for the per-IP limits when requests arrive through the public Vercel proxy (Prompt 8).
// The proxy sends the caller's IP in X-AgentGuard-Client-IP together with a shared secret in X-AgentGuard-Proxy-Key.
// The forwarded IP is trusted ONLY when the key matches (constant-time comparison of SHA-256 digests);
// otherwise CF-Connecting-IP is used, so a spoofed X-AgentGuard-Client-IP without the key changes nothing.

export const CLIENT_IP_HEADER = "x-agentguard-client-ip";
export const PROXY_KEY_HEADER = "x-agentguard-proxy-key";

const IP_RE = /^[0-9A-Fa-f:.]{2,45}$/;

async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

/** Constant-time equality: both sides are hashed to 32 bytes, then every byte is compared. */
export async function keyMatches(given: string | null, expected: string | undefined): Promise<boolean> {
  if (!expected || given === null) return false;
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export interface ClientIp {
  ip: string;
  via: "proxy" | "cf-connecting-ip";
}

/** Caller IP: the proxy's X-AgentGuard-Client-IP if the proxy key matches and the value looks like an IP; else CF-Connecting-IP. */
export async function clientIp(request: Request, proxyKey: string | undefined): Promise<ClientIp> {
  const forwarded = request.headers.get(CLIENT_IP_HEADER)?.trim() ?? null;
  if (forwarded && IP_RE.test(forwarded) && (await keyMatches(request.headers.get(PROXY_KEY_HEADER), proxyKey))) {
    return { ip: forwarded, via: "proxy" };
  }
  return { ip: request.headers.get("cf-connecting-ip") ?? "unknown", via: "cf-connecting-ip" };
}

/** Public base for URLs in responses (e.g. receipt links): PUBLIC_API_BASE when configured, else the request origin. */
export function publicBase(request: Request, configured: string | undefined): string {
  const b = configured?.trim();
  return b ? b.replace(/\/+$/, "") : new URL(request.url).origin;
}
