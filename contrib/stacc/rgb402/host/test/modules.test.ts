import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadModules } from "../src/modules/index.js";

describe("loadModules", () => {
  it("registers vault, and bridge or amm kinds only when those packages sit beside the host", async () => {
    const mods = await loadModules();
    expect([...mods.keys()]).toContain("vault");
    const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
    expect(mods.has("bridge")).toBe(existsSync(join(root, "bridge/src/hosted.ts")));
    const amm = existsSync(join(root, "amm/src/covenant/module.ts"));
    for (const kind of ["cpmm", "launch", "nav"]) expect(mods.has(kind)).toBe(amm);
  });
});
