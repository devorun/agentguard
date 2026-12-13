// AgentGuard public proxy (Vercel Function, Node.js runtime, web-standard fetch handler).
// /api/<path> -> <AGENTGUARD_API_ORIGIN>/<path> (same path after /api, same query), /mcp -> <AGENTGUARD_API_ORIGIN>/mcp.
// Method, body and the headers the API needs are kept; responses (incl. MCP JSON-RPC) pass through unchanged.
// The caller's IP (set by Vercel, not by the client) goes in X-AgentGuard-Client-IP with the shared secret
// X-AgentGuard-Proxy-Key; the Worker trusts that IP only when the key matches. Both values come from
// Vercel environment variables; nothing secret is in this file.
// Read through globalThis so the file needs no Node type package (deployed from the repo root, web/ deps only).
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

const PATH_PARAM = "agpath";
const FORWARD_REQUEST_HEADERS = ["content-type", "accept", "origin", "user-agent", "mcp-protocol-version", "mcp-session-id", "last-event-id"];
const DROP_RESPONSE_HEADERS = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"]);
const MAX_BODY_BYTES = 65536;

function fail(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

/** Client IP as Vercel sets it (x-vercel-forwarded-for / x-real-ip / first x-forwarded-for entry). */
function callerIp(h: Headers): string | null {
  const v = h.get("x-vercel-forwarded-for") ?? h.get("x-real-ip") ?? h.get("x-forwarded-for");
  const ip = v?.split(",")[0]?.trim();
  return ip ? ip : null;
}

/** Target path on the API: the rewrite passes it as ?agpath=…; a direct /api/… or /mcp URL is used as is. */
function targetPath(url: URL): string | null {
  const p = url.searchParams.get(PATH_PARAM);
  if (p !== null) return `/${p.replace(/^\/+/, "")}`;
  if (url.pathname === "/mcp") return "/mcp";
  if (url.pathname.startsWith("/api/") && url.pathname !== "/api/proxy") return url.pathname.slice(4);
  return null;
}

export default {
  async fetch(request: Request): Promise<Response> {
    const origin = env.AGENTGUARD_API_ORIGIN?.replace(/\/+$/, "");
    const key = env.AGENTGUARD_PROXY_KEY;
    if (!origin || !key) return fail(500, "proxy not configured");
    const url = new URL(request.url);
    const path = targetPath(url);
    if (!path || path.includes("..")) return fail(404, "not found");
    const query = new URLSearchParams(url.searchParams);
    query.delete(PATH_PARAM);
    const qs = query.toString();
    const target = `${origin}${path}${qs ? `?${qs}` : ""}`;

    const headers = new Headers();
    for (const name of FORWARD_REQUEST_HEADERS) {
      const v = request.headers.get(name);
      if (v !== null) headers.set(name, v);
    }
    const ip = callerIp(request.headers);
    if (ip) headers.set("x-agentguard-client-ip", ip);
    headers.set("x-agentguard-proxy-key", key);

    let body: ArrayBuffer | undefined;
    if (request.method !== "GET" && request.method !== "HEAD") {
      body = await request.arrayBuffer();
      if (body.byteLength > MAX_BODY_BYTES) return fail(413, "body too large");
    }
    let res: Response;
    try {
      res = await fetch(target, { method: request.method, headers, body, redirect: "manual" });
    } catch {
      return fail(502, "AgentGuard API unreachable");
    }
    const out = new Headers();
    res.headers.forEach((v, k) => {
      if (!DROP_RESPONSE_HEADERS.has(k.toLowerCase())) out.set(k, v);
    });
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  },
};
