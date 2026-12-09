import { describe, expect, it } from "vitest";
import { OnchainAdapter } from "../src/settlement/onchain.js";
import { RlnError, type RlnApi } from "../src/settlement/rln/types.js";

const opts = { minConfirmations: 1, feeRate: 2, transportEndpoints: ["rpc://127.0.0.1:3000/json-rpc"], minDestinationValiditySec: 0 };

describe("colorable UTXOs for a fresh covenant wallet", () => {
  it("creates UTXOs once on NoAvailableUtxos, then retries the issuance", async () => {
    const calls: string[] = [];
    let utxos = false;
    const rln = {
      createutxos: async (req: { up_to: boolean; fee_rate: number }) => {
        calls.push(`createutxos:${req.up_to}:${req.fee_rate}`);
        utxos = true;
        return {};
      },
      issueassetifa: async () => {
        calls.push("issueassetifa");
        if (!utxos) throw new RlnError("issueassetifa", 403, '{"error":"No uncolored UTXOs are available (hint: call createutxos)","name":"NoAvailableUtxos"}', false);
        return { asset: { asset_id: "rgb:lp" } };
      },
    } as unknown as RlnApi;
    const a = new OnchainAdapter(rln, opts);
    expect(await a.issueIfa("LP", "lp", 0, 1000n, 1000n)).toBe("rgb:lp");
    expect(calls).toEqual(["issueassetifa", "createutxos:true:2", "issueassetifa"]);
  });

  it("does not retry ambiguous failures or other errors", async () => {
    let created = 0;
    const rln = {
      createutxos: async () => {
        created++;
        return {};
      },
      issueassetnia: async () => {
        throw new RlnError("issueassetnia", null, "socket hang up", true);
      },
    } as unknown as RlnApi;
    await expect(new OnchainAdapter(rln, opts).issueNia("T", "t", 0, 1n)).rejects.toThrow(/hang up/);
    expect(created).toBe(0);
  });
});

