import { z } from "zod";
import { canonicalize, sha256Hex } from "./canonical.js";

// Every side effect a covenant can cause. The policy gate denies anything a
// ruleset does not list.
export const ACTIONS = [
  "rln.sendrgb",
  "rln.sendbtc",
  "rln.sendpayment",
  "rln.keysend",
  "rln.openchannel",
  "rln.closechannel",
  "rln.issue",
  "rln.inflate",
  "rln.swap.maker",
  "rln.swap.taker",
  "base.call",
  "base.transfer",
] as const;
export type ActionKind = (typeof ACTIONS)[number];

const amount = z.string().regex(/^\d+$/, "amount must be a base-unit integer string");
const hex40 = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
// A contract a rule may call: a literal address, or a name the host resolves
// from its attested infra settings. Names exist because some addresses cannot
// be known when the ruleset is written: the factory is deployed after the
// covenant exists (its bridge key is a function of this very hash), and its
// tokens are deployed by the covenant itself.
//   "$factory"        the host's FACTORY_ADDRESS
//   "$factoryTokens"  any token the factory reports as its own (token.factory() == factory
//                     and factory.tokenOf(token.rgbAssetId()) == token)
//   "$usdc"           the host's USDC_ADDRESS
export const CONTRACT_REFS = ["$factory", "$factoryTokens", "$usdc"] as const;
export type ContractRef = (typeof CONTRACT_REFS)[number];
const contractAddress = z.union([hex40, z.enum(CONTRACT_REFS)]);

const destinations = z.union([
  z.object({ any: z.literal(true) }).strict(),
  z.object({ allow: z.array(z.string().min(1)).min(1) }).strict(),
  z.object({ prefix: z.array(z.string().min(1)).min(1) }).strict(),
]);

export const ruleSchema = z
  .object({
    action: z.enum(ACTIONS),
    // asset ids the rule covers; "btc" is plain bitcoin. Omitted means any.
    assets: z.array(z.string().min(1)).optional(),
    destinations: destinations.optional(),
    maxPerTx: amount.optional(),
    window: z.object({ seconds: z.number().int().positive(), max: amount }).strict().optional(),
    // base.call only: which contracts and function names may be invoked.
    contracts: z
      .array(z.object({ address: contractAddress, functions: z.array(z.string().min(1)).min(1) }).strict())
      .optional(),
    // only during lease wind-down (exit actions)
    windDownOnly: z.boolean().optional(),
  })
  .strict();
export type Rule = z.infer<typeof ruleSchema>;

export const rulesetSchema = z
  .object({
    kind: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
    version: z.literal(1),
    name: z.string().min(1).max(64),
    params: z.record(z.string(), z.unknown()),
    policy: z.object({ rules: z.array(ruleSchema) }).strict(),
    lease: z
      .object({
        graceSeconds: z.number().int().nonnegative(),
        // actions still allowed after grace, so holders can always exit.
        exitActions: z.array(z.enum(ACTIONS)),
      })
      .strict(),
    // The only way a covenant's assets may ever move to a different covenant.
    migration: z
      .object({
        targetHash: z.string().regex(/^[0-9a-f]{64}$/),
        notBefore: z.number().int().positive(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Ruleset = z.infer<typeof rulesetSchema>;

export function parseRuleset(input: unknown): Ruleset {
  return rulesetSchema.parse(input);
}

// covenantHash = sha256( utf8(JCS(ruleset)) || moduleCodeHash bytes ).
// Change one byte of the rules or of the module code and the hash, the derived
// keys and the attested identity all change.
export function covenantHash(ruleset: Ruleset, moduleCodeHash: string): string {
  if (!/^[0-9a-f]{64}$/.test(moduleCodeHash)) throw new Error("moduleCodeHash must be 32-byte hex");
  const body = Buffer.from(canonicalize(ruleset), "utf8");
  return sha256Hex(Buffer.concat([body, Buffer.from(moduleCodeHash, "hex")]));
}

