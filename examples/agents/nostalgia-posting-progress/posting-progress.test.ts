import test from "node:test";
import assert from "node:assert/strict";
import { confirmedPostingPercent, formatPostingElapsed } from "./posting-progress.ts";

test("posting progress counts confirmed whole parts, not intermediate preparation transactions", () => {
  const step = { stage: "Posting", packet: 2, packets: 90, completed: 8, total: 9 };
  assert.equal(confirmedPostingPercent(step), 1);
  assert.equal(confirmedPostingPercent({ ...step, completed: 9 }), 2);
  assert.equal(confirmedPostingPercent({ ...step, completed: 2, total: 90 }, 2), 2,
    "the subsequent packet summary cannot roll back confirmed progress");
  assert.equal(confirmedPostingPercent({ ...step, packet: 90, completed: 8 }), 98);
  assert.equal(confirmedPostingPercent({ ...step, packet: 90, completed: 9 }), 100);
});

test("setup events leave confirmed progress alone and elapsed time includes all execution time", () => {
  assert.equal(confirmedPostingPercent({ stage: "Funding", completed: 1, total: 1 }), 0);
  assert.equal(confirmedPostingPercent({ stage: "Setup", completed: 0, total: 0 }, 25), 25);
  assert.equal(formatPostingElapsed(999), "0s");
  assert.equal(formatPostingElapsed(61_999), "1m 1s");
  assert.equal(formatPostingElapsed(-1), "0s");
});

