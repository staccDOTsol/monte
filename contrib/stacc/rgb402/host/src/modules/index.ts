import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CovenantModule } from "../module.js";
import { vault } from "./vault.js";

const here = dirname(fileURLToPath(import.meta.url));

async function loadOptional(rel: string): Promise<Record<string, unknown> | null> {
  const abs = join(here, rel);
  if (!existsSync(abs)) return null;
  return import(pathToFileURL(abs).href) as Promise<Record<string, unknown>>;
}

export async function loadModules(): Promise<Map<string, CovenantModule>> {
  const list: CovenantModule[] = [vault];
  const bridge = await loadOptional("../../../bridge/src/hosted.ts");
  if (bridge && typeof bridge.bridgeHostModule === "function") {
    list.push((bridge.bridgeHostModule as () => CovenantModule)());
  }
  const amm = await loadOptional("../../../amm/src/covenant/module.ts");
  if (amm && typeof amm.ammModule === "function") {
    const ammModule = amm.ammModule as (kind: string, opts: { selfTick: boolean }) => CovenantModule;
    for (const kind of ["cpmm", "launch", "nav"] as const) list.push(ammModule(kind, { selfTick: false }));
  }
  return new Map(list.map((m) => [m.kind, m]));
}
