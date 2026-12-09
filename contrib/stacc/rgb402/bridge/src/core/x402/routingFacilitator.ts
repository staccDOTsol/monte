import type { FacilitatorClient } from "@x402/core/server";
import type { Network, PaymentPayload, PaymentRequirements, SettleResponse, SupportedResponse, VerifyResponse } from "@x402/core/types";
import type { Address } from "viem";
import { errMsg, type Logger } from "../log.js";

/**
 * One x402 FacilitatorClient for the resource server that dispatches by asset: USDC goes to the
 * configured external facilitator (x402.org by default), every rgb402 wrapped token goes to the
 * bridge's own facilitator. x402ResourceServer maps facilitators by (network, scheme) only, so the
 * per-asset routing has to live here.
 */
export class AssetRoutingFacilitator implements FacilitatorClient {
  upstreamSupported: boolean | undefined;
  upstreamError: string | undefined;

  constructor(
    private readonly network: Network,
    private readonly usdc: Address,
    private readonly self: FacilitatorClient,
    private readonly upstream: FacilitatorClient | undefined,
    private readonly log: Logger,
  ) {}

  private pick(req: PaymentRequirements): FacilitatorClient {
    if (this.upstream && req.asset.toLowerCase() === this.usdc.toLowerCase()) return this.upstream;
    return this.self;
  }

  verify(payload: PaymentPayload, req: PaymentRequirements): Promise<VerifyResponse> {
    return this.pick(req).verify(payload, req);
  }

  settle(payload: PaymentPayload, req: PaymentRequirements): Promise<SettleResponse> {
    return this.pick(req).settle(payload, req);
  }

  async getSupported(): Promise<SupportedResponse> {
    const own = await this.self.getSupported();
    if (!this.upstream) return own;
    try {
      const up = await this.upstream.getSupported();
      this.upstreamSupported = up.kinds.some((k) => k.x402Version === 2 && k.scheme === "exact" && k.network === this.network);
      if (!this.upstreamSupported) this.upstreamError = `external facilitator does not support exact on ${this.network}; USDC payments will fail`;
      if (this.upstreamError) this.log.error(this.upstreamError);
      return { kinds: own.kinds, extensions: [...new Set([...own.extensions, ...up.extensions])], signers: { ...up.signers, ...own.signers } };
    } catch (e) {
      this.upstreamSupported = false;
      this.upstreamError = `external facilitator unreachable: ${errMsg(e)}`;
      this.log.error(this.upstreamError);
      return own;
    }
  }
}

