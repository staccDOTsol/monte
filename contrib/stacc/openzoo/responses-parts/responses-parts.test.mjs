import test from "node:test";
import assert from "node:assert/strict";
import { flattenParts, functionCallOutputTurns } from "./responses-parts.mjs";

test("content parts become text instead of [object Object]", () => {
  const flat = flattenParts([
    { type: "input_text", text: "tool said " },
    { type: "output_text", text: "42" },
    { type: "input_image", image_url: "https://example.test/a.png" },
  ]);
  assert.equal(flat.text, "tool said 42");
  assert.deepEqual(flat.images, ["https://example.test/a.png"]);
});

test("a tool image rides in the following user turn", () => {
  const turns = functionCallOutputTurns({
    call_id: "c1",
    output: [{ type: "input_image", image_url: { url: "https://example.test/shot.png" } }],
  });
  assert.equal(turns[0].content, "[image output attached below]");
  assert.equal(turns[1].role, "user");
  assert.deepEqual(turns[1].content, [{ type: "image_url", image_url: { url: "https://example.test/shot.png" } }]);
});
