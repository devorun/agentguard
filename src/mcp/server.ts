// Remote MCP endpoint (stateless Streamable HTTP, official SDK v2 `createMcpHandler`; TASARIM §11).
// A fresh McpServer per request; no sessions, no Durable Objects. I/O comes in through McpDeps,
// so the same engine, cache and per-IP rate limit as POST /check are used (wired in worker.ts).
import { createMcpHandler, fromJsonSchema, McpServer, originValidationResponse, type CallToolResult, type JsonSchemaType, type JsonSchemaValidatorResult, type jsonSchemaValidator } from "@modelcontextprotocol/server";
import { ENGINE_VERSION } from "../engine/types.js";
import { BASE58_MINT, validateCheck, type CheckRequest } from "../validate.js";
import { checkText, evidenceText, summarizeCheck, summarizeEvidence, type CheckLike, type RecentLike, type StatsLike } from "./format.js";

export const MCP_PATH = "/mcp";
export const MAX_MCP_BODY_BYTES = 8192;

export interface McpDeps {
  /** Per-IP rate limit shared with POST /check; one unit per tools/call. */
  allow(): Promise<boolean>;
  /** Cached /check path (same cache keys as POST /check). */
  check(req: CheckRequest): Promise<{ result: CheckLike; cache: string }>;
  /** Decision Receipt for a returned decision (receipt: true); never changes the decision. */
  receipt?(result: CheckLike): Promise<NonNullable<CheckLike["receipt"]>>;
  evidence(): Promise<{ stats: StatsLike; recent: RecentLike[] }>;
  attribution: CheckLike["attribution"];
  rateLimit: { limit: number; periodSeconds: number };
  log?: (msg: string, data: Record<string, unknown>) => void;
}

export const CHECK_DESCRIPTION =
  "Call this BEFORE any Solana token swap. Returns ALLOW, BLOCK or MANUAL_CONFIRM. On BLOCK you must not proceed. On MANUAL_CONFIRM ask the human. ALLOW means the intent does not violate the policy with current data; it is not a guarantee and AgentGuard executes no trade.";

export const EVIDENCE_DESCRIPTION =
  "AgentGuard's evidence log: per decision group (ALLOW / MANUAL_CONFIRM / BLOCK) the number of decisions, follow-up rate and how often the token collapsed 6/24/48 h later, plus the last 5 decisions of the Mallory test agent (no trades executed). Read-only.";

const SERVER_INSTRUCTIONS =
  "AgentGuard is a deterministic, fail-closed pre-trade gate for USDC -> token buys on Solana. Before any token swap call agentguard_check and obey the instruction line: BLOCK = do not proceed, MANUAL_CONFIRM = ask the human, ALLOW = may proceed (AgentGuard executes no trade). Errors and rate limits are never an ALLOW.";

export const CHECK_INPUT_SCHEMA = {
  type: "object",
  properties: {
    mint: {
      type: "string",
      description: "Mint address of the Solana token to buy with USDC (base58, 32-44 chars). SOL = So11111111111111111111111111111111111111112.",
      pattern: BASE58_MINT.source,
      minLength: 32,
      maxLength: 44,
    },
    amountUsd: { type: "number", minimum: 1, maximum: 100000, description: "Buy size in USD (USDC in), 1-100000." },
    sizes: {
      type: "boolean",
      default: false,
      description: "Optional. Also return informational round trips for 100 / 1,000 / 10,000 USD (slower, ~10-15 s). Never used for the decision.",
    },
    receipt: {
      type: "boolean",
      default: false,
      description: "Optional. Publish a Decision Receipt: the decision's SHA-256 in a Solana devnet memo (max 3 per IP per hour). Verifies report integrity, not the correctness of market data.",
    },
  },
  required: ["mint", "amountUsd"],
  additionalProperties: false,
} as const satisfies JsonSchemaType;

const CHECK_KEYS = new Set(["mint", "amountUsd", "sizes", "receipt"]);

/** Validates agentguard_check arguments with the same rules as POST /check (single source of truth). */
export function validateCheckArgs(input: unknown): { ok: true; value: CheckRequest } | { ok: false; errors: string[] } {
  const v = validateCheck(input);
  const extra = input && typeof input === "object" && !Array.isArray(input) ? Object.keys(input).filter((k) => !CHECK_KEYS.has(k)) : [];
  if (extra.length) return { ok: false, errors: [...(v.ok ? [] : v.errors), `unknown argument(s): ${extra.join(", ")}`] };
  return v;
}

// The advertised JSON Schema guides the model; the actual check runs inside the tool (validateCheckArgs),
// so a rejected input still gets a readable isError result with attribution.
const passThrough: jsonSchemaValidator = {
  getValidator<T>() {
    return (input: unknown) => ({ valid: true, data: input, errorMessage: undefined }) as JsonSchemaValidatorResult<T>;
  },
};

const VERDICTS = ["ALLOW", "MANUAL_CONFIRM", "BLOCK"];
const CHECK_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    tool: { const: "agentguard_check" },
    decision: { enum: VERDICTS },
    instruction: { type: "string" },
    triggered_rules: { type: "array" },
    data_ages_seconds: { type: "object" },
    reference_price: { type: ["string", "null"] },
    receipt: { type: "object" },
    network: { type: "object" },
    attribution: { type: "object" },
  },
  required: ["tool", "decision", "instruction", "triggered_rules", "network", "attribution"],
} as const satisfies JsonSchemaType;

const EVIDENCE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    tool: { const: "agentguard_evidence" },
    groups: { type: "array" },
    recent: { type: "array" },
    attribution: { type: "object" },
  },
  required: ["tool", "groups", "recent", "attribution"],
} as const satisfies JsonSchemaType;

/** Tool-level error (MCP: isError result, readable by the model). Never a decision. */
export function toolError(text: string, structured: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent: structured, isError: true };
}

function rateLimited(d: McpDeps): CallToolResult {
  const s = d.rateLimit.periodSeconds;
  return toolError(
    `Rate limit reached: ${d.rateLimit.limit} AgentGuard calls per ${s} s per IP (shared with POST /check). Retry after ${s} seconds. No decision was made: do not proceed with the trade until a decision is returned. ${d.attribution.coingecko.text}`,
    { error: "rate_limited", httpStatus: 429, retryAfterSeconds: s, attribution: d.attribution },
  );
}

export function createAgentGuardServer(d: McpDeps): McpServer {
  const server = new McpServer({ name: "agentguard", version: ENGINE_VERSION }, { instructions: SERVER_INSTRUCTIONS });

  server.registerTool(
    "agentguard_check",
    {
      title: "AgentGuard pre-trade check",
      description: CHECK_DESCRIPTION,
      inputSchema: fromJsonSchema<unknown>(CHECK_INPUT_SCHEMA, passThrough),
      outputSchema: fromJsonSchema(CHECK_OUTPUT_SCHEMA),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args: unknown): Promise<CallToolResult> => {
      if (!(await d.allow())) return rateLimited(d);
      const v = validateCheckArgs(args);
      if (!v.ok) {
        return toolError(`Invalid arguments for agentguard_check: ${v.errors.join("; ")}. No decision was made: do not proceed. ${d.attribution.coingecko.text}`, {
          error: "invalid_arguments",
          details: v.errors,
          attribution: d.attribution,
        });
      }
      try {
        const { result, cache } = await d.check(v.value);
        if (v.value.receipt && d.receipt) result.receipt = await d.receipt(result);
        const s = summarizeCheck(result, cache);
        d.log?.("mcp_check", { decision: s.decision, cache });
        return { content: [{ type: "text", text: checkText(s) }], structuredContent: s };
      } catch (e) {
        return toolError(`Evidence gathering failed; treat as not allowed. Do not proceed. ${d.attribution.coingecko.text}`, {
          error: "evidence_failed",
          detail: e instanceof Error ? e.name : "Error",
          attribution: d.attribution,
        });
      }
    },
  );

  server.registerTool(
    "agentguard_evidence",
    {
      title: "AgentGuard evidence log",
      description: EVIDENCE_DESCRIPTION,
      outputSchema: fromJsonSchema(EVIDENCE_OUTPUT_SCHEMA),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (): Promise<CallToolResult> => {
      if (!(await d.allow())) return rateLimited(d);
      try {
        const { stats, recent } = await d.evidence();
        const s = summarizeEvidence(stats, recent, d.attribution);
        return { content: [{ type: "text", text: evidenceText(s) }], structuredContent: s };
      } catch (e) {
        return toolError(`Evidence store unavailable. ${d.attribution.coingecko.text}`, { error: "evidence_store_unavailable", detail: e instanceof Error ? e.name : "Error", attribution: d.attribution });
      }
    },
  );

  return server;
}

/** POST /mcp (and the methods the SDK answers itself, e.g. GET/DELETE → 405). */
export async function handleMcp(request: Request, deps: McpDeps, extraHosts: string[] = []): Promise<Response> {
  // Spec: servers MUST validate Origin; a present Origin other than our own host (or the public site's host) gets 403. No Origin (CLI clients) passes.
  const rejected = originValidationResponse(request, [new URL(request.url).hostname, ...extraHosts]);
  if (rejected) return rejected;
  const handler = createMcpHandler(() => createAgentGuardServer(deps), {
    maxRequestBodySize: MAX_MCP_BODY_BYTES,
    onerror: (e) => deps.log?.("mcp_error", { error: e.name }),
  });
  return handler.fetch(request);
}
