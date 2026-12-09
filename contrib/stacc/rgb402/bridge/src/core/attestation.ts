import { createHash } from "node:crypto";
import { canonicalJson } from "./json.js";

/** TEE access the bridge needs at runtime (quotes and app identity). Keys are injected separately. */
export interface AttestationProvider {
  readonly mode: "tee" | "simulator" | "dev";
  /** TDX quote over 64 bytes of report data, or null when no TEE is available (dev mode). */
  getQuote(reportData: Uint8Array): Promise<{ quote: string; event_log?: string } | null>;
  /** dstack app identity (app_id, instance_id, compose_hash, ...), or null in dev mode. */
  info(): Promise<Record<string, unknown> | null>;
}

export interface AttestedFields {
  evm_bridge_address: string;
  rln_node_pubkey: string;
  factory: string;
  chain_id: number;
  code_version: string;
}

/**
 * report_data = sha256(canonical JSON of the attested fields), zero-padded to 64 bytes. Canonical
 * JSON: keys sorted, no whitespace (see core/json.ts), so verifiers can recompute it from the
 * fields returned next to the quote.
 */
export function attestationReportData(fields: AttestedFields): { canonical: string; sha256: string; reportData: Uint8Array } {
  const canonical = canonicalJson(fields);
  const digest = createHash("sha256").update(canonical).digest();
  const reportData = new Uint8Array(64);
  reportData.set(digest, 0);
  return { canonical, sha256: `0x${digest.toString("hex")}`, reportData };
}

/** Pick the identity fields worth publishing from dstack info(). */
export function pickDstackInfo(info: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!info) return null;
  const tcb = (info.tcb_info ?? {}) as Record<string, unknown>;
  return {
    app_id: info.app_id ?? null,
    instance_id: info.instance_id ?? null,
    app_name: info.app_name ?? null,
    compose_hash: info.compose_hash ?? tcb.compose_hash ?? null,
    os_image_hash: info.os_image_hash ?? tcb.os_image_hash ?? null,
    mr_aggregated: info.mr_aggregated ?? tcb.mr_aggregated ?? null,
    device_id: info.device_id ?? tcb.device_id ?? null,
    key_provider_info: info.key_provider_info ?? null,
    mrtd: tcb.mrtd ?? null,
    rtmr0: tcb.rtmr0 ?? null,
    rtmr1: tcb.rtmr1 ?? null,
    rtmr2: tcb.rtmr2 ?? null,
    rtmr3: tcb.rtmr3 ?? null,
  };
}

