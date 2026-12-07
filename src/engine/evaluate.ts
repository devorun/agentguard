// evaluate(intent, snapshot, policy, nowIso) -> Decision. Pure and deterministic (Web Crypto for the hash only).
import { policyHash } from "./canonical.js";
import { ALL_RULES, type RuleContext } from "./rules.js";
import { ENGINE_VERSION, type Decision, type EvidenceSnapshot, type Policy, type RuleResult, type TradeIntent, type Verdict } from "./types.js";

export function combine(rules: RuleResult[]): Verdict {
  if (rules.some((r) => r.result === "BLOCK")) return "BLOCK";
  if (rules.some((r) => r.result === "MANUAL_CONFIRM")) return "MANUAL_CONFIRM";
  return "ALLOW";
}

export async function evaluate(intent: TradeIntent, snapshot: EvidenceSnapshot, policy: Policy, nowIso: string): Promise<Decision> {
  const ctx: RuleContext = { intent, snap: snapshot, policy, nowMs: Date.parse(nowIso) };
  const rules: RuleResult[] = ALL_RULES.map((r) => {
    try {
      return r(ctx);
    } catch (e) {
      // A crashing rule is missing evidence, never ALLOW.
      return {
        id: r.name || "rule_error",
        result: "MANUAL_CONFIRM" as const,
        observed: null,
        limit: "rule must evaluate",
        sourceEndpoint: "engine",
        ageSeconds: null,
        reason: `rule error: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  });
  // An unparseable evaluation time makes every age unknown: fail closed.
  if (Number.isNaN(ctx.nowMs)) {
    rules.push({ id: "evaluation_time", result: "MANUAL_CONFIRM", observed: nowIso, limit: "ISO-8601 time", sourceEndpoint: "engine", ageSeconds: null, reason: "evaluation time unparseable" });
  }
  return {
    decision: combine(rules),
    rules,
    policy_version: policy.policy_version,
    policy_hash: await policyHash(policy),
    engine_version: ENGINE_VERSION,
    intent,
    evaluatedAt: nowIso,
    simulation: snapshot.simulation,
  };
}
