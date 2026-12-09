# rgb402 spec

Source of truth: @STACCoverflow, 2026-10-09 22:15, verbatim.

> gm @birk1907. I think statelessness brings an awful big problem to RGB, and I think the answer is probably simple:
> 1. use x402 on Base to rent compute w/ TEE
> 2. host apps that custody RGB stuff in different configurations and only transact internally/externally by preconfigured and verifiable rulesets: like a Covenant, to coin a term: mutable by definition, yet unfuckablewith cuz if it changes, the hash changes and it verifies no longer
> 3. the first app I'll deploy to this stateful RGB composite is a lightning/RGB bridge to/from Base
> 4. now assets on either side can pay for the x402 that pays for the TEE rental
> 5. done deal
> 6. wen demo?
> 7. sewn

Earlier lines from chat, same session: "x402-TEE-as-a-service-specifically-for-programattic-rgb"; "first up: a TEE-bridge-rgb-btc-and-base-x402-and-back"; "start building out literally everything on staccpad; local clmm/cpmm forks along w inventive shit I may have introduced ... for rgb on tee".

## Build mapping

| # | Spec line | Build |
|---|---|---|
| 1 | x402 on Base rents TEE compute | `host/`: `POST /covenants` and `POST /covenants/:id/extend` are x402-paid leases (USDC on Base by default). The lease balance funds the TEE rental. |
| 2 | Apps custody RGB under preconfigured, verifiable rulesets ("Covenants") | A covenant = canonical ruleset document, `covenantHash = sha256(canonical ruleset + module code hash)`. Its keys are derived inside the TEE from `rgb402/covenant/<covenantHash>`, so any change to the rules yields different keys and a different attested identity: the old state no longer verifies. Every action (internal or external transfer) passes the ruleset's policy check before RLN or Base is touched. `/attestation` commits all live covenant hashes into the TDX quote report_data. |
| 3 | First app: Lightning/RGB bridge to and from Base | `bridge/` packaged as covenant kind `bridge`: RGB assets and BTC (on-chain and Lightning) lock in the covenant, EIP-3009 wrapped tokens mint on Base, and back. |
| 4 | Assets on either side pay the x402 that pays the TEE rental | x402 acceptance list: USDC on Base, every rgb402 wrapped token on Base (EIP-3009, so x402 `exact` works unchanged), and RGB assets or BTC over Lightning (an `exact` scheme modelled on the merged `lnbtc` spec, with RLN invoices carrying asset_id/asset_amount). |
| 5-7 | done deal, wen demo, sewn | Demo: one script that rents a covenant with x402, runs the bridge round trip, and pays the rental again with a bridged asset. Local first (regtest, anvil, dstack simulator), then public (Phala TDX, Base Sepolia, Mutinynet). |

## Invariants

- No admin keys anywhere. Contracts: bridge-only mint, bridge rotates itself. Host: the DstackApp owner that approves new host images is a timelock.
- A covenant's keys are a function of its hash. No migration path exists except one the ruleset itself declares.
- RLN is never reachable from outside the CVM.
- State freshness is anchored on Base (`checkpoint(seq, root)`); a stale or cloned instance refuses to act (`renewLease`).
- Testnet only until the user says otherwise (RLN RGB is regtest/testnet only; rgb-lib refuses IFA on mainnet).

## Engine facts verified on regtest (2026-10-09)

Receipts: `spike/receipts.json`. NIA issue, on-chain RGB send (settled 1000), asset and BTC channels, maker/taker swap Succeeded. Every RGB Lightning payment must carry at least HTLC_MIN_MSAT = 3,000,000 msat, so a channel side holding only 3,000 sats cannot pay back: covenants that open asset channels must push sats to the counterparty.

