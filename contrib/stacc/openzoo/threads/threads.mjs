/**
 * Per-tenant leCore thread store and the turn record appended after a
 * successful answer. From x402-tokens commits edf2687, 1f84dea, and 22cbcac
 * (2026-09-19, mac2 ~/oz/x402-tokens).
 */
import { readFileSync, writeFileSync } from "node:fs";

export function createThreadStore(path) {
  let mem = null;
  function load() {
    if (mem) return mem;
    try {
      mem = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      mem = {};
    }
    return mem;
  }
  return {
    threadOf(tenant) {
      return load()[tenant];
    },
    remember(tenant, contextId) {
      const m = load();
      m[tenant] = contextId;
      try {
        writeFileSync(path, JSON.stringify(m));
      } catch {
        /* read-only disk: memory still serves this process */
      }
    },
    forget(tenant) {
      const m = load();
      delete m[tenant];
      try {
        writeFileSync(path, JSON.stringify(m));
      } catch {
        /* ignore */
      }
    },
  };
}

/** The text bound onto the standing context after a completed turn. */
export function tenantTurnRecord(messages, answered, now = new Date()) {
  if (typeof answered !== "string" || !answered.trim()) return null;
  const msgs = Array.isArray(messages) ? messages : [];
  const lastUser = [...msgs].reverse().find((m) => m?.role === "user");
  const uc = lastUser?.content;
  const qText = typeof uc === "string" ? uc : Array.isArray(uc) ? uc.map((p) => p?.text ?? "").join(" ") : "";
  return `[${now.toISOString()}] user: ${qText.slice(0, 4000)}\nassistant: ${answered.slice(0, 4000)}`;
}
