import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Abi } from "viem";
import { requiredFactoryAbi, requiredTokenAbi } from "./abi.js";

interface Param {
  type: string;
  indexed?: boolean;
}
interface Item {
  type: string;
  name?: string;
  inputs?: readonly Param[];
  outputs?: readonly Param[];
}

function signature(item: Item): string {
  const params = (item.inputs ?? [])
    .map((i: Param) => `${i.type}${item.type === "event" && i.indexed ? " indexed" : ""}`)
    .join(",");
  const outs = item.type === "function" ? `->${(item.outputs ?? []).map((o: Param) => o.type).join(",")}` : "";
  return `${item.type} ${item.name}(${params})${outs}`;
}

/** Returns the local ABI entries that are missing (or differ) in the external ABI. */
export function abiMismatches(local: readonly unknown[], external: readonly unknown[]): string[] {
  const ext = new Set((external as Item[]).filter((i) => ["function", "event", "error"].includes(i.type)).map(signature));
  return (local as Item[]).filter((i) => ["function", "event", "error"].includes(i.type)).map(signature).filter((s) => !ext.has(s));
}

/** Load an exported ABI: contracts/abi/<Name>.json (array or {abi}) or forge contracts/out/<Name>.sol/<Name>.json. */
export function loadExternalAbi(contractsDir: string, name: string): Abi | undefined {
  const candidates = [join(contractsDir, "abi", `${name}.json`), join(contractsDir, "out", `${name}.sol`, `${name}.json`)];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    const parsed = JSON.parse(readFileSync(p, "utf8")) as unknown;
    if (Array.isArray(parsed)) return parsed as Abi;
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as { abi?: unknown }).abi)) return (parsed as { abi: Abi }).abi;
  }
  return undefined;
}

/** Compare local ABIs with the exported ones if present. Returns problems (empty = compatible or not exported yet). */
export function checkContractsAbi(contractsDir: string): { checked: string[]; problems: string[] } {
  const checked: string[] = [];
  const problems: string[] = [];
  for (const [name, local] of [
    ["RGB402Factory", requiredFactoryAbi],
    ["RGB402Token", requiredTokenAbi],
  ] as const) {
    const ext = loadExternalAbi(contractsDir, name);
    if (!ext) continue;
    checked.push(name);
    for (const m of abiMismatches(local, ext)) problems.push(`${name}: ${m}`);
  }
  return { checked, problems };
}

