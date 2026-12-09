import type { FacilitatorClient } from "@x402/core/server";
import type { Address, Hex } from "viem";
import { CheckpointManager, type FreshnessVerdict } from "./anchor/checkpoint.js";
import { LeaseManager } from "./anchor/lease.js";
import { attestationReportData, pickDstackInfo, type AttestationProvider } from "./attestation.js";
import { StateSync, type RlnBackupFiles } from "./backup/coordinator.js";
import type { BackupStore } from "./backup/store.js";
import type { RawTxSource } from "./btc/esplora.js";
import type { BridgeInfra, BridgeRules } from "./config.js";
import type { Store } from "./db/store.js";
import { factoryAbi, tokenAbi } from "./evm/abi.js";
import { checkContractsAbi } from "./evm/abiCheck.js";
import { caip2, type EvmPort } from "./evm/port.js";
import { EvmTxSender } from "./evm/txSender.js";
import { AssetRegistry } from "./flows/assets.js";
import type { FlowDeps } from "./flows/deps.js";
import { processReceivedDeposits, watchDeposits } from "./flows/deposits.js";
import { onPaymentSettled, reconcileFunding } from "./flows/funding.js";
import { processLateDeposits, processRefunds } from "./flows/refunds.js";
import { followRgbPayouts, processWithdrawals, priceOut, scanBridgeOut } from "./flows/withdrawals.js";
import { errMsg, type Logger } from "./log.js";
import { GatedRln } from "./rln/gate.js";
import { buildUnlockRequest, RlnLifecycle } from "./rln/lifecycle.js";
import type { BitcoinNetwork, RlnApi } from "./rln/types.js";
import { AssetRoutingFacilitator } from "./x402/routingFacilitator.js";
import { SelfFacilitator } from "./x402/selfFacilitator.js";
import { X402Gateway } from "./x402/gateway.js";

/**
 * Everything the bridge core needs, injected. Nothing in core/ reads env vars or derives keys:
 * the standalone entry point (src/index.ts) or the covenant host builds this context.
 */
export interface BridgeContext {
  rules: BridgeRules;
  infra: BridgeInfra;
  log: Logger;
  store: Store;
  /** RLN REST client (raw in standalone mode, policy-gated when mounted by the host). */
  rln: RlnApi;
  rlnBackupFiles: RlnBackupFiles;
  evm: EvmPort;
  backupStore: BackupStore;
  /** TEE-derived secrets: RLN unlock password and the 32-byte backup sealing key. */
  secrets: { rlnPassword: string; backupKey: Uint8Array };
  attestation: AttestationProvider;
  rawTxSource?: RawTxSource;
  /** External x402 facilitator for USDC; undefined means the bridge self-facilitates USDC too (local chains). */
  upstreamFacilitator?: FacilitatorClient;
  /** Path of /contracts, for the ABI drift check. */
  contractsDir?: string;
}

export interface HealthReport {
  ok: boolean;
  ready: boolean;
  refused: { reason: string; detail: string } | null;
  freshness: FreshnessVerdict | null;
  lease: { status: string; instance_id: string; expires_at: string; holder: string | null; error: string | null };
  rln: { status: string; error: string | null; pubkey: string | null; network: string | null };
  backup: { pending: boolean; in_progress: boolean; last_backup_at: number | null; last_checkpoint_at: number | null; error: string | null };
  x402: { error: string | null; upstream_facilitator: string | null };
  tee_mode: string;
}

export class Bridge {
  readonly gated: GatedRln;
  readonly rln: RlnApi;
  readonly sender: EvmTxSender;
  readonly lease: LeaseManager;
  readonly checkpoints: CheckpointManager | undefined;
  readonly sync: StateSync;
  readonly lifecycle: RlnLifecycle;
  readonly registry: AssetRegistry;
  readonly flows: FlowDeps;
  readonly gateway: X402Gateway;
  readonly routing: AssetRoutingFacilitator;
  private network: BitcoinNetwork | undefined;
  private refused: { reason: string; detail: string } | null = null;
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;
  private abiProblems: string[] = [];

  constructor(readonly ctx: BridgeContext) {
    const { rules, infra, log, store, evm } = ctx;
    this.gated = new GatedRln(ctx.rln);
    this.rln = this.gated.api;
    const leaseGuard = () => this.lease.assertValid();
    this.sender = new EvmTxSender(store, evm, log.child("evm"), { leaseGuard, abis: [factoryAbi, tokenAbi] });
    this.lease = new LeaseManager(
      evm,
      this.sender,
      rules.chain.factory,
      { durationSec: rules.anchor.leaseDurationSec, renewSec: rules.anchor.leaseRenewSec, safetySec: rules.anchor.leaseSafetySec },
      log.child("lease"),
    );
    this.checkpoints = rules.anchor.checkpoints ? new CheckpointManager(store, evm, this.sender, rules.chain.factory, log.child("checkpoint")) : undefined;
    const unlockRequest = buildUnlockRequest(infra, ctx.secrets.rlnPassword);
    this.sync = new StateSync({
      gated: this.gated,
      files: ctx.rlnBackupFiles,
      backupDirInRln: infra.rln.backupDirInRln,
      password: ctx.secrets.rlnPassword,
      unlockRequest,
      backupKey: ctx.secrets.backupKey,
      backupStore: ctx.backupStore,
      store,
      checkpoints: this.checkpoints,
      leaseGuard,
      debounceMs: rules.backupDebounceMs,
      log: log.child("backup"),
    });
    this.lifecycle = new RlnLifecycle(this.rln, store, ctx.backupStore, ctx.secrets, unlockRequest, log.child("rln"), (r) => this.sync.request(r));
    this.registry = new AssetRegistry(store, evm, this.sender, this.rln, rules, log.child("assets"));
    this.flows = {
      store,
      rln: this.rln,
      rules,
      infra,
      log: log.child("flows"),
      port: evm,
      sender: this.sender,
      registry: this.registry,
      bitcoinSideChanged: (r) => this.sync.request(r),
      anchorNow: async () => {
        if (this.checkpoints) await this.checkpoints.checkpoint();
      },
      network: () => {
        if (!this.network) throw new Error("bitcoin network unknown (RLN not ready)");
        return this.network;
      },
      nowSec: () => Math.floor(Date.now() / 1000),
      leaseGuard,
      rawTx: ctx.rawTxSource,
    };
    const network = caip2(evm.chainId);
    const self = new SelfFacilitator({
      network,
      chainId: evm.chainId,
      bridge: evm.account,
      store,
      sender: this.sender,
      publicClient: evm.publicClient,
      resolveAsset: (a) => this.registry.resolvePayAsset(a, !ctx.upstreamFacilitator),
      minValiditySec: rules.x402.minValiditySec,
      leaseGuard,
      log: log.child("facilitator"),
    });
    this.routing = new AssetRoutingFacilitator(network, rules.chain.usdc, self, ctx.upstreamFacilitator, log.child("x402"));
    this.gateway = new X402Gateway({
      network,
      bridge: evm.account,
      rules,
      publicUrl: infra.publicUrl,
      facilitator: this.routing,
      usdc: () => {
        if (!this.registry.usdc) throw new Error("USDC not loaded");
        return this.registry.usdc;
      },
      tokens: () => this.registry.payAssets(),
      priceOut: (b) => priceOut(this.flows, b),
      onSettled: (p) => onPaymentSettled(this.flows, p),
      log: log.child("x402"),
    });
    this.registry.onTokensChanged(() => void this.gateway.rebuild());
  }

  get bridgeAddress(): Address {
    return this.ctx.evm.account;
  }

  get bitcoinNetwork(): BitcoinNetwork | undefined {
    return this.network;
  }

  /** Boot: ABI drift check, freshness anchor, lease, RLN init/unlock, registry, payment layer. */
  async init(): Promise<void> {
    const { log } = this.ctx;
    if (this.ctx.contractsDir) {
      const { checked, problems } = checkContractsAbi(this.ctx.contractsDir);
      this.abiProblems = problems;
      if (problems.length > 0) {
        this.refused = { reason: "abi_mismatch", detail: problems.join("; ") };
        log.error("contract ABI drift: refusing to act", { problems });
        return;
      }
      if (checked.length > 0) log.info("contract ABIs match exported artifacts", { checked });
    }
    const onchainBridge = await this.ctx.evm.publicClient.readContract({ address: this.ctx.rules.chain.factory, abi: factoryAbi, functionName: "bridge" });
    if (onchainBridge.toLowerCase() !== this.bridgeAddress.toLowerCase()) {
      this.refused = { reason: "not_bridge", detail: `factory bridge is ${onchainBridge}, this instance's key is ${this.bridgeAddress}` };
      log.error("this instance is not the factory's bridge key: refusing to act", { onchainBridge, ours: this.bridgeAddress });
      return;
    }
    if (this.checkpoints) {
      const verdict = await this.checkpoints.verifyFreshness();
      if (!verdict.ok) {
        this.refused = { reason: verdict.reason, detail: verdict.detail };
        log.error("state freshness check failed: refusing to start", { ...verdict });
        return;
      }
      log.info("state freshness verified", { ...verdict });
    }
    await this.registry.loadUsdc();
    await this.lease.tick(true);
    await this.lifecycle.ensureReady();
    if (this.lifecycle.status === "ready") this.network = (await this.rln.networkinfo()).network;
    await this.registry.scanFactory().catch((e) => log.warn("factory scan failed", { err: errMsg(e) }));
    await this.gateway.rebuild();
    if (this.checkpoints && this.ctx.store.journalHead().seq > (this.ctx.store.latestCheckpoint()?.journal_seq ?? 0)) this.sync.request("boot");
  }

  isReady(): boolean {
    return !this.refused && this.lease.isValid() && this.lifecycle.status === "ready" && !!this.network;
  }

  /** One worker pass. Steps are isolated: one failing step does not block the others. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.lease.tick();
      if (this.refused) return;
      if (!(await this.lifecycle.ensureReady())) return;
      if (!this.network) this.network = (await this.rln.networkinfo()).network;
      if (!this.lease.isValid()) return;
      const steps: Array<[string, () => Promise<void>]> = [
        ["registry", () => this.registry.scanFactory()],
        ["funding", () => reconcileFunding(this.flows)],
        ["deposits.watch", () => watchDeposits(this.flows)],
        ["deposits.late", () => processLateDeposits(this.flows)],
        ["deposits.mint", () => processReceivedDeposits(this.flows)],
        ["bridgeout.scan", () => scanBridgeOut(this.flows)],
        ["withdrawals", () => processWithdrawals(this.flows)],
        ["withdrawals.rgb_follow", () => followRgbPayouts(this.flows)],
        ["refunds", () => processRefunds(this.flows)],
        ["backup", () => this.sync.flush()],
      ];
      for (const [name, step] of steps) {
        try {
          await step();
        } catch (e) {
          this.ctx.log.error("worker step failed", { step: name, err: errMsg(e) });
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  start(): void {
    const loop = async () => {
      await this.tick().catch((e) => this.ctx.log.error("tick failed", { err: errMsg(e) }));
      this.timer = setTimeout(loop, this.ctx.infra.pollIntervalMs);
    };
    this.timer = setTimeout(loop, 0);
  }

  async stop(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    await this.sync.flush().catch(() => undefined);
    await this.lease.release();
  }

  health(): HealthReport {
    const lease = this.lease;
    return {
      ok: !this.refused,
      ready: this.isReady(),
      refused: this.refused,
      freshness: this.checkpoints?.lastVerdict ?? null,
      lease: {
        status: lease.status,
        instance_id: lease.instanceId,
        expires_at: lease.expiresAt.toString(),
        holder: lease.holder ? lease.holder.id : null,
        error: lease.lastError ?? null,
      },
      rln: { status: this.lifecycle.status, error: this.lifecycle.lastError ?? null, pubkey: this.lifecycle.nodeInfo?.pubkey ?? null, network: this.network ?? null },
      backup: {
        pending: this.sync.pending,
        in_progress: this.sync.busy,
        last_backup_at: this.sync.lastBackupAt ?? null,
        last_checkpoint_at: this.sync.lastCheckpointAt ?? null,
        error: this.sync.lastError ?? null,
      },
      x402: { error: this.gateway.lastError ?? null, upstream_facilitator: this.routing.upstreamError ?? null },
      tee_mode: this.ctx.attestation.mode,
    };
  }

  /** GET /attestation payload. */
  async attestation(): Promise<Record<string, unknown>> {
    const pubkey = this.lifecycle.nodeInfo?.pubkey ?? (await this.rln.nodeinfo()).pubkey;
    const fields = {
      evm_bridge_address: this.bridgeAddress,
      rln_node_pubkey: pubkey,
      factory: this.ctx.rules.chain.factory,
      chain_id: this.ctx.evm.chainId,
      code_version: this.ctx.infra.codeVersion,
    };
    const rd = attestationReportData(fields);
    const [quote, info, chainSeq] = await Promise.all([
      this.ctx.attestation.getQuote(rd.reportData),
      this.ctx.attestation.info().catch(() => null),
      this.checkpoints?.readChain().catch(() => undefined),
    ]);
    const local = this.ctx.store.latestCheckpoint();
    return {
      tee_mode: this.ctx.attestation.mode,
      fields,
      canonical_json: rd.canonical,
      report_data_sha256: rd.sha256,
      report_data: `0x${Buffer.from(rd.reportData).toString("hex")}`,
      quote: quote?.quote ?? null,
      event_log: quote?.event_log ?? null,
      dstack: pickDstackInfo(info),
      state: {
        on_chain_seq: chainSeq?.seq ?? null,
        on_chain_root: chainSeq?.root ?? null,
        local_seq: local?.seq ?? 0,
        local_root: local?.root ?? null,
        journal_head: this.ctx.store.journalHead(),
      },
      lease: { instance_id: this.lease.instanceId, expires_at: this.lease.expiresAt.toString(), status: this.lease.status },
      verify: "report_data = sha256(canonical_json) zero-padded to 64 bytes; canonical_json = keys sorted, no whitespace",
    };
  }

  abiDrift(): string[] {
    return this.abiProblems;
  }

  txHashOf(key: string): Hex | undefined {
    return (this.ctx.store.getEvmTx(key)?.hash ?? undefined) as Hex | undefined;
  }
}

