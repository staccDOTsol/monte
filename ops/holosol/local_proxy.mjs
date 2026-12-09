#!/usr/bin/env node
/**
 * Loopback Holosol RPC proxy.
 *
 * Recovered from the Mac launchd export. Session tokens are read from
 * HOLOSOL_SESSION_FILE, kept in memory, and never written to the log.
 * There is no home-directory default.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1";
const PORT = Number(process.env.HOLOSOL_PROXY_PORT || "18899");
const HOLOSOL_RPC = "https://rpc.holosol.xyz/";
const HOLOSOL_HEALTH = "https://rpc.holosol.xyz/health";
const SESSION_PATH = process.env.HOLOSOL_SESSION_FILE || "";
const FALLBACK_RPCS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
  "https://solana.drpc.org",
  "https://rpc.ankr.com/solana",
  "https://endpoints.omniatech.io/v1/sol/mainnet/public",
];

export function loadSessionTokens(raw) {
  const found = [];
  if (raw && typeof raw.sessionToken === "string" && raw.sessionToken.trim()) {
    found.push(raw.sessionToken.trim());
  }
  if (raw?.sessionsByFeePayer && typeof raw.sessionsByFeePayer === "object") {
    for (const entry of Object.values(raw.sessionsByFeePayer)) {
      const tok =
        typeof entry === "string"
          ? entry.trim()
          : entry && typeof entry.sessionToken === "string"
            ? entry.sessionToken.trim()
            : "";
      if (tok && !found.includes(tok)) found.push(tok);
    }
  }
  return found;
}

let cachedMtimeMs = 0;
let tokens = [];
let activeTokenIdx = 0;
let leafHealthy = true;
let lastHealthCheckMs = 0;
let holosolCooldownUntilMs = 0;

const stats = {
  startedAtUtc: new Date().toISOString(),
  holosolOk: 0,
  holosol402: 0,
  holosolErr: 0,
  fallbackOk: 0,
  fallbackErr: 0,
  lastPlane: null,
  lastCreditsRemaining: null,
  lastUpstream: null,
  lastHttpStatus: null,
  lastError: null,
};

export function reloadTokensIfNeeded() {
  if (!SESSION_PATH) return;
  try {
    const st = fs.statSync(SESSION_PATH);
    if (st.mtimeMs === cachedMtimeMs && tokens.length > 0) return;
    const raw = JSON.parse(fs.readFileSync(SESSION_PATH, "utf8"));
    const found = loadSessionTokens(raw);
    if (found.length > 0) {
      tokens = found;
      if (activeTokenIdx >= tokens.length) activeTokenIdx = 0;
      cachedMtimeMs = st.mtimeMs;
    }
  } catch {
    /* keep existing tokens or fall back cleanly */
  }
}

export function healthBody() {
  reloadTokensIfNeeded();
  return {
    ok: true,
    bind: `${HOST}:${PORT}`,
    upstreamPrimary: HOLOSOL_RPC,
    sessionConfigured: SESSION_PATH !== "",
    tokensLoaded: tokens.length,
    activeTokenIdx,
    leafHealthy,
    holosolCooldownActive: Date.now() < holosolCooldownUntilMs,
    ...stats,
  };
}

async function refreshHealth() {
  lastHealthCheckMs = Date.now();
  try {
    const res = await fetch(HOLOSOL_HEALTH, {
      headers: { "user-agent": "holosol-local-proxy/1.0" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      leafHealthy = false;
      return;
    }
    const body = await res.json();
    const leaves = Array.isArray(body?.leaves) ? body.leaves : [];
    leafHealthy = leaves.length > 0 ? leaves.some((leaf) => leaf && leaf.healthy === true) : body?.status === "ok";
  } catch {
    leafHealthy = false;
  }
}

async function forwardToHolosol(bodyBuf, contentType) {
  reloadTokensIfNeeded();
  if (tokens.length === 0) return { ok: false, status: 401, reason: "no_session_token" };
  const count = tokens.length;
  for (let attempt = 0; attempt < count; attempt++) {
    const idx = (activeTokenIdx + attempt) % count;
    const tok = tokens[idx];
    try {
      const res = await fetch(HOLOSOL_RPC, {
        method: "POST",
        headers: {
          "content-type": contentType || "application/json",
          authorization: `Bearer ${tok}`,
          "user-agent": "holosol-local-proxy/1.0",
        },
        body: bodyBuf,
        signal: AbortSignal.timeout(25000),
      });
      const plane = res.headers.get("x-holosol-plane");
      const credits = res.headers.get("x-holosol-credits-remaining");
      if (plane) stats.lastPlane = plane;
      if (credits !== null && credits !== "") stats.lastCreditsRemaining = Number(credits);
      if (res.status === 402) {
        stats.holosol402++;
        continue;
      }
      if (res.status >= 200 && res.status < 300) {
        activeTokenIdx = idx;
        stats.holosolOk++;
        stats.lastUpstream = HOLOSOL_RPC;
        stats.lastHttpStatus = res.status;
        stats.lastError = null;
        return {
          ok: true,
          status: res.status,
          body: Buffer.from(await res.arrayBuffer()),
          contentType: res.headers.get("content-type") || "application/json",
        };
      }
      stats.holosolErr++;
      stats.lastError = `holosol HTTP ${res.status}`;
      return { ok: false, status: res.status, reason: `http_${res.status}` };
    } catch (err) {
      stats.holosolErr++;
      stats.lastError = `holosol fetch error: ${err instanceof Error ? err.message : String(err)}`;
      return { ok: false, status: 502, reason: "network_err" };
    }
  }
  holosolCooldownUntilMs = Date.now() + 30_000;
  stats.lastError = "all_tokens_402";
  return { ok: false, status: 402, reason: "all_402" };
}

async function forwardToFallbacks(bodyBuf, contentType) {
  let lastStatus = 502;
  const lastBody = Buffer.from(
    JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "All upstreams failed" } }),
  );
  for (const url of FALLBACK_RPCS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": contentType || "application/json",
          "user-agent": "holosol-local-proxy/1.0",
        },
        body: bodyBuf,
        signal: AbortSignal.timeout(20000),
      });
      if (res.status >= 200 && res.status < 300) {
        stats.fallbackOk++;
        stats.lastUpstream = url;
        stats.lastHttpStatus = res.status;
        return {
          ok: true,
          status: res.status,
          body: Buffer.from(await res.arrayBuffer()),
          contentType: res.headers.get("content-type") || "application/json",
        };
      }
      lastStatus = res.status;
      stats.fallbackErr++;
    } catch {
      stats.fallbackErr++;
    }
  }
  return { ok: false, status: lastStatus, body: lastBody, contentType: "application/json" };
}

export function createServer() {
  return http.createServer(async (req, res) => {
    if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(healthBody()));
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyBuf = Buffer.concat(chunks);
    const contentType = req.headers["content-type"] || "application/json";
    if (Date.now() - lastHealthCheckMs > 15_000) refreshHealth().catch(() => {});
    if (leafHealthy && Date.now() >= holosolCooldownUntilMs) {
      const primary = await forwardToHolosol(bodyBuf, contentType);
      if (primary.ok) {
        res.writeHead(primary.status, {
          "content-type": primary.contentType,
          "x-proxy-upstream": "holosol",
        });
        res.end(primary.body);
        return;
      }
    }
    const fallback = await forwardToFallbacks(bodyBuf, contentType);
    res.writeHead(fallback.status, {
      "content-type": fallback.contentType,
      "x-proxy-upstream": "fallback",
    });
    res.end(fallback.body);
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  reloadTokensIfNeeded();
  refreshHealth().catch(() => {});
  setInterval(() => refreshHealth().catch(() => {}), 15_000);
  createServer().listen(PORT, HOST, () => {
    console.log(`[holosol-local-proxy] listening on http://${HOST}:${PORT} tokens=${tokens.length}`);
  });
}
