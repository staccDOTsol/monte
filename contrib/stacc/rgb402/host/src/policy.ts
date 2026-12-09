import type { ActionKind, Rule, Ruleset } from "./ruleset.js";

export interface Action {
  kind: ActionKind;
  asset?: string; // RGB asset id, or "btc"
  amount?: bigint; // base units; omitted for actions without a value
  destination?: string; // invoice, address, peer pubkey, or contract address for base.call
  fn?: string; // base.call function name
  // base.call only: names the host resolved for `destination` ("$factory", "$factoryTokens", "$usdc").
  tags?: string[];
}

export interface SpendLedger {
  // total amount authorized for (covenant, ruleIndex) since `sinceMs`
  spentSince(covenantId: string, ruleIndex: number, sinceMs: number): bigint;
  record(covenantId: string, ruleIndex: number, atMs: number, amount: bigint): void;
}

export type Decision = { ok: true; ruleIndex: number } | { ok: false; reason: string };

export type LeasePhase = "active" | "grace" | "wind-down";

function destinationOk(rule: Rule, dest: string | undefined): boolean {
  const d = rule.destinations;
  if (!d) return true;
  if (dest === undefined) return false;
  if ("any" in d) return true;
  if ("allow" in d) return d.allow.includes(dest);
  return d.prefix.some((p) => dest.startsWith(p));
}

function matches(rule: Rule, a: Action): string | null {
  if (rule.action !== a.kind) return "action";
  if (rule.assets && (a.asset === undefined || !rule.assets.includes(a.asset))) return "asset";
  if (!destinationOk(rule, a.destination)) return "destination";
  if (rule.contracts) {
    const c = rule.contracts.find((c) =>
      c.address.startsWith("$") ? (a.tags ?? []).includes(c.address) : c.address.toLowerCase() === a.destination?.toLowerCase(),
    );
    if (!c || a.fn === undefined || !c.functions.includes(a.fn)) return "contract";
  }
  if (rule.maxPerTx !== undefined && (a.amount ?? 0n) > BigInt(rule.maxPerTx)) return "maxPerTx";
  return null;
}

// The single choke point. Deny by default; the first rule that fully matches
// (including its rolling window) authorizes and is charged.
export function authorize(
  covenantId: string,
  ruleset: Ruleset,
  action: Action,
  ledger: SpendLedger,
  phase: LeasePhase,
  nowMs = Date.now(),
): Decision {
  if (phase === "wind-down" && !ruleset.lease.exitActions.includes(action.kind)) {
    return { ok: false, reason: `lease wound down: ${action.kind} is not an exit action` };
  }
  let last = "no rule allows this action";
  for (const [i, rule] of ruleset.policy.rules.entries()) {
    if (rule.windDownOnly && phase !== "wind-down") continue;
    const miss = matches(rule, action);
    if (miss) {
      if (miss !== "action") last = `rule ${i} rejects: ${miss}`;
      continue;
    }
    if (rule.window) {
      const spent = ledger.spentSince(covenantId, i, nowMs - rule.window.seconds * 1000);
      if (spent + (action.amount ?? 0n) > BigInt(rule.window.max)) {
        last = `rule ${i} rejects: window limit`;
        continue;
      }
    }
    if (action.amount !== undefined) ledger.record(covenantId, i, nowMs, action.amount);
    return { ok: true, ruleIndex: i };
  }
  return { ok: false, reason: last };
}

export class MemoryLedger implements SpendLedger {
  private rows: { id: string; i: number; at: number; amt: bigint }[] = [];
  spentSince(id: string, i: number, since: number): bigint {
    return this.rows.filter((r) => r.id === id && r.i === i && r.at >= since).reduce((s, r) => s + r.amt, 0n);
  }
  record(id: string, i: number, at: number, amt: bigint): void {
    this.rows.push({ id, i, at, amt });
  }
}

