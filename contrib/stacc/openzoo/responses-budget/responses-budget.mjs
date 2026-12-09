/**
 * Pass Responses `reasoning.effort` through and do not cap a reasoning call at 4096.
 * x402-tokens commit f77c579, 2026-09-22, mac2 ~/oz/x402-tokens.
 */

export function responsesBudget(body) {
  const reasoning = body.reasoning && typeof body.reasoning === "object" ? body.reasoning : null;
  const effort = typeof reasoning?.effort === "string" ? reasoning.effort : null;
  const out = {
    max_tokens: body.max_output_tokens ?? body.max_tokens ?? (effort ? 32768 : 8192),
  };
  if (effort) {
    out.reasoning_effort = effort;
    out.reasoning = { effort };
  }
  return out;
}
