import test from "node:test";
import assert from "node:assert/strict";
import { responsesBudget } from "./responses-budget.mjs";

test("reasoning effort is passed through and the cap is not 4096", () => {
  assert.equal(responsesBudget({}).max_tokens, 8192);
  assert.equal(responsesBudget({ max_output_tokens: 100 }).max_tokens, 100);
  const reasoned = responsesBudget({ reasoning: { effort: "high" } });
  assert.equal(reasoned.max_tokens, 32768);
  assert.equal(reasoned.reasoning_effort, "high");
  assert.deepEqual(reasoned.reasoning, { effort: "high" });
});
