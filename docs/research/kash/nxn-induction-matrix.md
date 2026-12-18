# N×N active induction matrix

> Provenance. Author: Jarett Dunn ([staccDOTsol](https://github.com/staccDOTsol), [@staccoverflow](https://x.com/staccoverflow)).
> Machine: MacBook Pro, user `stacc`, LocalHostName `Jaretts-MacBook-Pro` (inventory mac1, sweep 2026-12-09).
> Original path: `~/.gemini/antigravity/scratch/kash-longtail-stack/research/arb-incentives/NXN_INDUCTION_MATRIX.md`.
> Git: the stack was not a repository (0 commits, no remote).
> Reproduce with `python3 research/kash/arb-incentives/sim/sim_nxn_induction.py`.
> The live creator-market audit JSON was not committed. Sections that only need the published aggregate shape use `structural_calibration.py`. The K_16 block in that simulation matched this note's headline totals on 2026-12-09 (`$289,430` induced volume, exit 0).

Quantitative architecture, formal conservation bounds, complete `16 x 16` (`120`-edge) activation matrix, `V + H` whole-scope stacc ecosystem hub mesh, fee-lever control matrix, `2`-to-`100` Kash $L^2$ coupled-oscillator fan-out, and exact `$100` to `$100,000` POL deployment recipes for **actively inducing** strictly non-wash, `+EV` arbitrage across the unified 10-module monolith (`KshPro1111111111111111111111111111111111111`, prefixes `0x01..0x0A`) and external Solana/EVM liquidity.

Every numerical table below is reproducibly verified with strict mathematical assertions in `sim_nxn_induction.py`, importing the bit-exact Kash integer curve engine `kash_exact.py`, reading live mainnet telemetry `CREATOR_40_AUDIT.json` read-only, and checking exact theorem boundaries against `FullDynamics.lean`, `NetLedger.lean`, `CompoundingAndLimits.lean`, and `NonlinearCLMM.lean`.

## Executive Summary & Verified Mainnet Anchor State

- **Live Creator 40 Baseline (Slot `478758341`):** `40` active Kash markets (`$800.00` sunk seeds at `$20`/market), `25 / 40` markets (`$500.00` seeds) dormant at `$0.00` volume, `$7,112.69` live on-chain volume (`39.03%` concentrated in flagship `#1153`), `$64.01` estimated creator fees (`90 bps` headline; `$63.71` empirical at `89.574 bps`), leaving a **`-$735.99`** fee-only deficit (`$81,776.20` extra primary volume needed to recover sunk seeds). All `40 / 40` markets resolve in 2027 (`#1185` freezes first on `2026-12-31T23:54:00Z`).
- **Exact Kash Primary Corridor (`kash_exact.py`):** Buy upper bound `+101.0101 bps`, sell lower bound `-149.5000 bps`, multiplicative round-trip friction `248.0050 bps` external (`69.98 bps` single-shot / `21.69 bps` `W5 K=16` under `90%` creator rebate). Live `#1153` carries `lambda = 1.022260` (`+222.60 bps` realized sell-fee accretion) and unconditional `kSET` floor `$0.722847/share`.
- **Hard Epistemic Conservation Law (`no_strictly_positive_closed_system`):** Zero wash trading, zero unbacked minting of collateralized receipts, and zero claim of free SOL creation. Every induced arbitrage leg is driven strictly by (1) exogenous macro volatility (`SOL`, `wBTC`, `ETH`, `JitoSOL`), (2) nonlinear burn-ratchet NAV lifts (`r' = r / (1 - b)`), (3) deterministic protocol state transitions (`stacc-ladder`, `kash_carry`, `kash_perp`, `kash_basket`, `kash_tranche`, `kash_lending`), or (4) `1 -> (n - 1)` Kash $L^2$ coupled-oscillator displacement.
- **Headline `$100,000` `K_16` Sovereign Performance (`120 / 120` Active Pools):** `$289,430/day` induced volume, `$485.67/day` creator `90 bps` fee velocity (pays off the entire `$735.99` Creator 40 deficit in **`1.5 days`**), `$410.58/day` Token-2022 burn yield, `$724.77/day` CLMM LP fees, `$871.57/day` dynamic LVR, **`+$235.64/day`** net searcher profit after Solana/Jito gas, **`+$745.30/day`** consolidated Net PnL vs continuous LVR (`+$738.45/day` CLMM + `+$6.85/day` vault carry), and **`+$1,486.13/day`** consolidated Net PnL vs mean-reverting HODL.

## 1. Exogenous Volatility Coupling (Zero-News Market Activation) & Wash Proof

### 1A. Complete-Graph `K_N` Topology Scaling on a `50 bps` Exogenous Anchor Move

A dormant 2027 Kash outcome token (`dp_kash = 0` on zero-news days) paired only against `USDC` has relative displacement `|u_kash - u_USDC| = 0` and sits at `$0.00` volume indefinitely. Pairing dormant `toro-kSH`, `kSET`, and `bKSH` tokens directly against volatile exogenous anchors (`SOL`, `wBTC`, `ETH`, `JitoSOL`) and appreciating-floor wrappers (`toroSOL`, `toroUSDC`, `toro2USDC`) in complete-graph `K_N` CLMM pools turns every ambient `0.50%` (`50 bps`) `SOL`/`wBTC` ripple into a deterministic network-wide arbitrage event:

| Graph Size `N` | Pools `P = N(N-1)/2` | Direct Edges Displaced `(N-1)` | Indirect Triangles Displaced `(N-1)(N-2)/2` | Total Graph Triangles `C(N,3)` | Dormant Creator Legs Activated (Zero News) |
| -: | -: | -: | -: | -: | :- |
| `4` | `6` | `3` | `3` | `4` | `1` flagship core / `7` dormant legs via `bKSH-PUMP` |
| `8` | `28` | `7` | `21` | `56` | `7` dormant legs via `bKSH-PUMP` |
| `12` | `66` | `11` | `55` | `220` | `10` dormant legs across `bKSH-PUMP` + `bKSH-AI` |
| `16` | `120` | `15` | `105` | `560` | `15` dormant legs across all `4` thematic baskets |

When `SOL` jumps `+50 bps` on Binance/Phoenix while `#1153` has zero legal news, the `(toro-kSH(#1153), SOL)` pool still quotes the stale pre-shock ratio. External Jupiter, OKX, and Jito searchers atomically close the displaced triangle (`USDC -> SOL -> toro-kSH -> USDC/toroUSDC`), paying our CLMM LP fees, Token-2022 burn tax, and outer-band Kash `90 bps` creator fees 24/7.

### 1B. Exact CLMM Concentration Multiplier `kappa` & Micro-Capital Gas Clearing (`$50` to `$500`)

From `NonlinearCLMM.lean` (`clmm_symmetric_depth_multiplier`), a symmetric CLMM band `[1/R_band, R_band]` around mid (`s_0 = 1`, `R_band = 1 + h`) yields exact local depth `D = kappa * L_pool` with:

`kappa(h) = 1 / (4 * (1 - 1 / sqrt(1 + h)))`

- `+/-125 bps` (`R_band = 1.0125`): **`kappa = 40.3746x`** (`161.50x` deeper per dollar than full-range CPMM `kappa = 0.25x`)
- `+/-250 bps` (`R_band = 1.0250`): **`kappa = 20.3742x`** (`81.50x` deeper than full-range)
- `+/-500 bps` (`R_band = 1.0500`): **`kappa = 10.3735x`** (`41.49x` deeper than full-range)
- Full-Range CPMM (`R_band -> inf`): **`kappa = 0.2500x`**

An external searcher executes an edge with friction `c = f + phi` and fixed Solana tx + Jito tip `G` if and only if gross quadratic profit `(D / 2) * (eps - c)^2 > G`, i.e., `eps > c + sqrt(2 * G / D)` (`fixedCost_activation_threshold`, `NetLedger.lean:225`). Baseline evaluation at `c = 45 bps` (`f = 20 bps`, `phi = 25 bps`) on a `100 bps` (`1%`) ambient shock:

| Pool Capital `L` | CLMM Range | `kappa` | Local Depth `D` | `$0.02` Hurdle `eps*` | Optimal Trade `q*` (`100 bp`) | Arber Net (`G=$0.02`) | Arber Net (`G=$0.05`) | Pool+Burn Rev (`100 bp`) | Status |
| -: | :- | -: | -: | -: | -: | -: | -: | -: | :- |
| `$50` | Full-Range | `0.25x` | `$12.50` | `610.69 bps` | `$0.07` | `-$0.0198` | `-$0.0498` | `$0.0000` | **DEAD** |
| `$500` | Full-Range | `0.25x` | `$125.00` | `223.89 bps` | `$0.69` | `-$0.0181` | `-$0.0481` | `$0.0000` | **DEAD** |
| `$50` | `+/-125 bps` | `40.37x` | `$2,018.73` | `89.51 bps` | `$11.10` | **`+$0.0105`** | `-$0.0195` | `$0.0500` | **LIVE (`2c`)** |
| `$100` | `+/-125 bps` | `40.37x` | `$4,037.46` | `76.48 bps` | `$22.21` | **`+$0.0411`** | **`+$0.0111`** | `$0.0999` | **LIVE (`5c`)** |
| `$250` | `+/-125 bps` | `40.37x` | `$10,093.65` | `64.91 bps` | `$55.52` | **`+$0.1327`** | **`+$0.1027`** | `$0.2498` | **LIVE (`5c`)** |
| `$500` | `+/-125 bps` | `40.37x` | `$20,187.31` | `59.08 bps` | `$111.03` | **`+$0.2853`** | **`+$0.2553`** | `$0.4996` | **LIVE (`5c`)** |
| `$250` | `+/-250 bps` | `20.37x` | `$5,093.56` | `73.02 bps` | `$28.01` | **`+$0.0570`** | **`+$0.0270`** | `$0.1261` | **LIVE (`5c`)** |
| `$500` | `+/-250 bps` | `20.37x` | `$10,187.11` | `64.82 bps` | `$56.03` | **`+$0.1341`** | **`+$0.1041`** | `$0.2521` | **LIVE (`5c`)** |
| `$500` | `+/-500 bps` | `10.37x` | `$5,186.74` | `72.77 bps` | `$28.53` | **`+$0.0584`** | **`+$0.0284`** | `$0.1284` | **LIVE (`5c`)** |

**Micro-capital takeaway:** Full-range `$50` and `$500` pools stay 100% dead under Solana gas. Concentrating `$50` to `$100` into `+/-125 bps` (`40.37x`) clears `$0.02` gas at `$50` and `$0.05` Jito tips at `$100`. Under the `1 bps` Orca + `20 bps` T22 hub tier (Section 8, `c = 21 bps`), even `$50` drops its `$0.02` hurdle to **`65.51 bps`** and earns **`+$0.0130`** net after a `$0.05` Jito tip!

### 1C. Closed-System Wash Loop Bleed Proof vs Exogenous Volatility Coupling

By `CompoundingAndLimits.lean` (`closed_system_zero_sum`, `no_strictly_positive_closed_system`) and `FullDynamics.lean` (`nav_conservation_of_backing`: `(S_0 - B_sh) * NAV(B_sh) = R_0`), any closed zero-exogenous loop (`sum_i Delta R_i = 0`) strictly bleeds 100% of gas and external protocol cuts. By contrast, under exogenous shocks where effective shock `eps_eff = Q_M / S_M < breakEvenShock(f, phi, alpha, beta, n)` (`singleShockNetPnL_pos_iff`, `NetLedger.lean:73`; `breakEvenShock_casc = 334.44 bps` vs `breakEvenShock_dir = 103.33 bps` at `f = 20 bps, phi = 25 bps, n = 2`), consolidated Net PnL is strictly positive:

| Regime (`$10,000` Benchmark Notional / `M=4, n=2` Exogenous Shock) | Consolidated Underlying Net PnL | Structural Reason (`cascades-lean` Theorem) |
| :- | -: | :- |
| Closed Wash Mode 1: 100%-owned CLMM + `toro` (`200` swaps, `$0.02` gas, `13%` Orca cut) | **`-$7.25`** | `nav_conservation_of_backing`: self-burn creates `$0` reserve; `$4.00` gas + `$3.25` DAO leak lost |
| Closed Wash Mode 2: Kash primary self-wash (`0%` self-rebate / `under_review` rejected) | **`-$252.01`** | `248.005 bps` Kash RT + `$4.00` gas bled to protocol & curve |
| Closed Wash Mode 3: Kash primary self-wash (`90%` creator rebate, single-shot) | **`-$73.98`** | `69.98 bps` residual RT + `$4.00` gas strictly negative |
| **Exogenous Coupling (`eps_eff = 75.0 bps < 334.44 bps`, `L = $1k`, `+/-250 bps`)** | **`+$107.04/shock` (vs LVR)** / **`+$275.97` (RT vs HODL)** | `singleShockNetPnL_pos_iff` (`Burn $44.01 + LP $93.98 - LVR $30.94`) & `roundTrip_hodl_and_lvr` (`0` RT IL vs HODL) |

## 2. Burn-Ratchet Cascade Induction (`nav_feedback_geometric_hasSum`)

### 2A. Exact Nonlinear Floor Lift & Permissionless Batch Trigger Thresholds

Every permissionless `harvest_and_burn_fees` (`0x01 kash_wrap` tag `7`) or `ngu-crank` / `toro` burn destroying circulating wrapper fraction `b = B_sh / S_0` raises exact redemption floor `r_i' = r_i / (1 - b)`, producing strictly super-linear relative lift `b / (1 - b) = b + b^2 / (1 - b) > b` (`nav_appreciation_exact`, `nav_appreciation_gt_linear`, `nav_exact_remainder_bounds` verified to machine precision: `b = 20 bp -> 20.040 bp`, `100 bp -> 101.010 bp`, `500 bp -> 526.316 bp`).

Because Token-2022 `TransferFeeConfig` withholds fees in recipient accounts until harvested, a single permissionless batch harvest timed to cross `b / (1 - b) > c_edge + sqrt(2 * G / D)` instantaneously misprices ALL `(N - 1)` CLMM pools paired with node `i`:

| Local Depth `D` | Min Floor Lift `delta*` (`G=$0.02`, `c=45 bp`) | Min Batch Burn `b*` (`G=$0.02`) | Min Floor Lift `delta*` (`G=$0.05`) | Min Batch Burn `b*` (`G=$0.05`) |
| -: | -: | -: | -: | -: |
| `$2,000` | `89.72 bps` | `88.92 bps` | `115.71 bps` | `114.39 bps` |
| `$5,000` | `73.28 bps` | `72.75 bps` | `89.72 bps` | `88.92 bps` |
| `$10,000` | `65.00 bps` | `64.58 bps` | `76.62 bps` | `76.04 bps` |
| `$25,000` | `57.65 bps` | `57.32 bps` | `65.00 bps` | `64.58 bps` |
| `$50,000` | `53.94 bps` | `53.65 bps` | `59.14 bps` | `58.79 bps` |

### 2B. Multi-Wave Geometric Feedback Multiplier `1 / (1 - rho(N))` Across `N in {4, 8, 12, 16}`

Under strict supply conservation (fraction `u_pool = 0.80` of each wrapper's float deployed across its `(N - 1)` incident CLMM pools so `sum_{j != i} D_{ij} = 2 * u_pool * kappa * M_i`, with `f = 20 bps` and cascade routing `alpha_wave = 2`), the Perron-Frobenius spectral radius of the `w x w` cross-wrapper burn Jacobian `J` for `w(N)` burn-enabled wrappers in `K_N` is:

`rho(N) = f * alpha_wave * 2 * u_pool * kappa * (1 + (w(N) - 1) / (N - 1)) < 1`

By `nav_feedback_geometric_hasSum` (`FullDynamics.lean:115`), all-orders cumulative burn converges to `b_0 / (1 - rho(N))`:

| Graph `N` | Burn Wrappers `w(N)` | Incident Pools `(N-1)` | `rho(N)` (`+/-250 bp`) | Multiplier `1/(1-rho)` (`+/-250 bp`) | `rho(N)` (`+/-125 bp`) | Multiplier `1/(1-rho)` (`+/-125 bp`) | Cumulative Burn (`b_0 = 80 bp`, `+/-125 bp`) |
| -: | -: | -: | -: | -: | -: | -: | -: |
| `4` | `1` | `3` | `0.1304` | `1.1499x` | `0.2584` | `1.3484x` | `80.0 bp -> 107.87 bp` |
| `8` | `4` | `7` | `0.1863` | `1.2289x` | `0.3691` | `1.5851x` | `80.0 bp -> 126.81 bp` |
| `12` | `7` | `11` | `0.2015` | `1.2524x` | `0.3993` | `1.6648x` | `80.0 bp -> 133.19 bp` |
| `16` | `10` | `15` | `0.2086` | `1.2636x` | `0.4134` | **`1.7048x`** | `80.0 bp -> 136.39 bp` |

**Explicit Wave Trace (`N = 16`, `+/-125 bps`, `rho = 0.4134`, `b_0 = 80.00 bps`):**
- **Wave 0 (`IMMEDIATE_FIRE`):** `80.00 bps` burn -> `80.65 bps` exact NAV lift -> detunes all `15` incident pools past the `65 bps` hurdle immediately.
- **Wave 1 (`WITHHOLD_TO_NEXT_BATCH`):** `33.07 bps` secondary burn (`33.18 bps` lift, cumulative `113.07 bps`); held in Token-2022 withheld accounts, cutting time-to-next-batch fire nearly in half.
- **Waves 2..5 (`WITHHOLD_TO_NEXT_BATCH`):** `13.67 bp -> 5.65 bp -> 2.34 bp -> 0.97 bp`, converging cleanly to **`136.39 bps`** (`1.7048x` total burn per unit exogenous trigger).

## 3. The 16-Node Universe, 6 Clockwork Inducers & Complete `16 x 16` Activation Matrix

### 3A. Canonical 16-Node Universe (`K_16 = 120` Pools, `560` Triangles)

| Idx | Short | Symbol | Class | Daily Vol `sigma` | T22 Burn `f` | Touches Kash Primary | Ref Ext Depth `W_ext` |
| -: | :- | :- | :- | -: | -: | :- | -: |
| `0` | `SOL` | `SOL` | `E` (External) | `3.50%` | `0 bp` | No | `$250,000,000` |
| `1` | `wBTC` | `wBTC` | `E` (External) | `2.50%` | `0 bp` | No | `$500,000,000` |
| `2` | `ETH` | `ETH` | `E` (External) | `3.00%` | `0 bp` | No | `$350,000,000` |
| `3` | `JitoS` | `JitoSOL` | `E` (External) | `3.50%` | `0 bp` | No | `$120,000,000` |
| `4` | `USDC` | `USDC` | `E` (External) | `0.02%` | `0 bp` | No | `$1,000,000,000` |
| `5` | `tSOL` | `toroSOL` | `T` (Toro) | `3.52%` | `20 bp` | No | `$25,000,000` |
| `6` | `tUSDC` | `toroUSDC` | `T` (Toro) | `0.10%` | `20 bp` | No | `$20,000,000` |
| `7` | `t2USD` | `toro2USDC` | `T` (Toro) | `0.14%` | `20 bp` | No | `$10,000,000` |
| `8` | `tk153` | `toro-kSH(#1153)` | `K` (Kash) | `2.00%` | `20 bp` | Yes | `$50,000` |
| `9` | `tk190` | `toro-kSH(#1190)` | `K` (Kash) | `1.50%` | `20 bp` | Yes | `$35,000` |
| `10` | `kSET` | `kSET(#1153)` | `K` (Kash) | `0.60%` | `15 bp` | Yes | `$45,000` |
| `11` | `sj153` | `sKSH/jKSH(#1153)` | `K` (Kash) | `2.80%` | `20 bp` | Yes | `$40,000` |
| `12` | `bPUMP` | `bKSH-PUMP(12-leg)` | `K` (Kash) | `1.20%` | `20 bp` | Yes | `$120,000` |
| `13` | `bLNG3` | `bLONG-3x` | `P` (Perp/Blnd) | `6.00%` | `15 bp` | Yes | `$150,000` |
| `14` | `bSHT3` | `bSHORT-3x` | `P` (Perp/Blnd) | `6.00%` | `15 bp` | Yes | `$150,000` |
| `15` | `pmAMM` | `pm-AMM(PASS/FAIL)` | `P` (Perp/Blnd) | `2.20%` | `0 bp` | Yes | `$200,000` |

### 3B. All 6 Clockwork Non-Wash Protocol Inducers (Live-Calibrated)

1. **`LADD` (`stacc-ladder` Capped-Edge Tick Re-Centering):** Fires strictly after genuine exogenous price movement crosses CLMM range bounds, injecting a bounded taker bait `delta_edge in [3, 10] bps` (`5 bps` default, strictly below captured cycle fee+burn revenue) so searchers atomically re-center inventory through our fee surfaces instead of leaving ticks stale.
2. **`CARY` (`kash_carry` Per-Slot Linear Dutch-Auction Post-Freeze, `0x06` ix `0x13`):** Once `now >= freeze_time`, `discount_bps` decays linearly per Solana slot (`400 ms`), raising `max_bid` toward frozen par `par_usdc` every slot and unlocking Gate B atomic late-wrap (`transfer_position` works in `FROZEN`). Live targets from `CREATOR_40_AUDIT.json`: **`#1185`** (CFTC vs Pump.fun, freezes **`2026-12-31`**, `24h` lead, `0.00093 bps/slot`, **`728.2%` unlevered / `3,601.0%` levered APR** at `80% LTV`, `2%` discount) and the **March 2027 wave** (`#1184` Mar 5, `#1168` Mar 7, `#1180` Mar 31, and **`#1181`** Mar 31 Template 12 `12.08h` lead -> **`1,415.5%` unlevered / `7,037.4%` levered APR**).
3. **`PERP` (`kash_perp` `CrankRebalancePool` + Funding Resets, `0x04` ix `11`, `14`):** `bLONG-3x` (`+3x`) and `bSHORT-3x` (`-3x`, `corr = -0.98`) exhibit **`11.94%` daily relative volatility (`6x` underlying `#1153` move)**. Every leverage band breach triggers permissionless `CrankRebalancePool` and `CrankHedgeDelta`, shifting receipt NAV and hedging net skew on Kash primary.
4. **`BSKT` (`kash_basket` `PreFreezeOnly` Bounded Rebalance Cycles, `0x06` ix `0x35`):** Connects high-velocity flagship markets to dormant `$0`-volume siblings so every basket mint/redeem and `PreFreezeOnly` rebalance routes fee-bearing flow into dead legs (`15` dead markets revived across 4 live baskets):
   - **`bKSH-PUMP` (`12` legs: `#1153, #1161, #1164, #1165, #1166, #1168, #1177, #1178, #1179, #1180, #1185, #1186`):** `$370.82` live reserve, `$4,241.16` live volume, **revives `7` dead `$0`-volume legs**.
   - **`bKSH-GEO` (`4` legs: `#1154..#1157`):** `$128.41` reserve, `$1,324.69` volume.
   - **`bKSH-AI` (`5` legs: `#1159, #1175, #1191, #1192, #1193`):** `$159.45` reserve, `$393.64` volume, **revives `3` dead legs**.
   - **`bKSH-CRYPTO` (`7` legs: `#1190, #1194, #1188, #1187, #1189, #1184, #1181`):** `$202.95` reserve, `$431.62` volume, **revives `5` dead legs**.
5. **`TRNC` (`kash_tranche` `sKSH + jKSH = kSH` Parity & `kSET` Floor Parity, `0x02`):** Every Kash sell permanently raises `lambda` (`+222.60 bps` live on `#1153`), deterministically lifting `kSET` unconditional floor `lambda * q / sqrt(n) = $0.722847` and shifting senior/junior split parity across `(tk153, kSET, sj153)`.
6. **`FLSH` (`kash_lending` `0 bps` Sysvar-Introspected Flash-Arb Liquidity, `0x03` ix `11`/`12`):** `verify_matching_flash_end` introspects the Solana `Instructions` sysvar to waive flash borrow fees (`0 bps` instead of `8 bps` external flash drag) **strictly conditional on crossing `>= 2` monolith fee surfaces**, unlocking zero-capital external searchers across all `120` edges.

### 3C. Visual `16 x 16` Pair Classification & Primary Inducer Matrix

Legend: `EX` = Exogenous Vol (`EXOG`), `BR` = Burn Ratchet (`BRAT`), `LD` = `stacc-ladder`, `CR` = `kash_carry`, `PR` = `kash_perp`, `BK` = `kash_basket`, `TR` = `kash_tranche`, `PM` = `pm-AMM` basis, `FL` = `0 bps` Flash-Arb. Diagonal `=` denotes self-identity; upper/lower triangles are symmetric (`120` unique pools).

| Node | `SOL` | `wBTC` | `ETH` | `JitoS` | `USDC` | `tSOL` | `tUSDC` | `t2USD` | `tk153` | `tk190` | `kSET` | `sj153` | `bPUMP` | `bLNG3` | `bSHT3` | `pmAMM` |
| :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- |
| **`SOL`** | `=` | `E-E:EX` | `E-E:EX` | `E-E:EX` | `E-E:EX` | `E-T:BR` | `E-T:EX+BR` | `E-T:EX+BR` | `E-K:EX+BR` | `E-K:EX+BR` | `E-K:EX+TR` | `E-K:EX+TR` | `E-K:EX+BK` | `E-P:EX+PR` | `E-P:EX+PR` | `E-P:EX+PM` |
| **`wBTC`** | `E-E` | `=` | `E-E:EX` | `E-E:EX` | `E-E:EX` | `E-T:EX+BR` | `E-T:EX+BR` | `E-T:EX+BR` | `E-K:EX+BR` | `E-K:EX+BR` | `E-K:EX+TR` | `E-K:EX+TR` | `E-K:EX+BK` | `E-P:EX+PR` | `E-P:EX+PR` | `E-P:EX+PM` |
| **`ETH`** | `E-E` | `E-E` | `=` | `E-E:EX` | `E-E:EX` | `E-T:EX+BR` | `E-T:EX+BR` | `E-T:EX+BR` | `E-K:EX+BR` | `E-K:EX+BR` | `E-K:EX+TR` | `E-K:EX+TR` | `E-K:EX+BK` | `E-P:EX+PR` | `E-P:EX+PR` | `E-P:EX+PM` |
| **`JitoS`** | `E-E` | `E-E` | `E-E` | `=` | `E-E:EX` | `E-T:BR` | `E-T:EX+BR` | `E-T:EX+BR` | `E-K:EX+BR` | `E-K:EX+BR` | `E-K:EX+TR` | `E-K:EX+TR` | `E-K:EX+BK` | `E-P:EX+PR` | `E-P:EX+PR` | `E-P:EX+PM` |
| **`USDC`** | `E-E` | `E-E` | `E-E` | `E-E` | `=` | `E-T:EX+BR` | `E-T:BR+FL` | `E-T:BR+FL` | `E-K:CR+BR` | `E-K:CR+BR` | `E-K:CR+TR` | `E-K:CR+TR` | `E-K:CR+BK` | `E-P:EX+PR` | `E-P:EX+PR` | `E-P:EX+PM` |
| **`tSOL`** | `E-T` | `E-T` | `E-T` | `E-T` | `E-T` | `=` | `T-T:BR+FL` | `T-T:BR+FL` | `T-K:BR+FL` | `T-K:BR+FL` | `T-K:BR+TR` | `T-K:BR+TR` | `T-K:BR+BK` | `T-P:BR+PR` | `T-P:BR+PR` | `T-P:BR+PM` |
| **`tUSDC`** | `E-T` | `E-T` | `E-T` | `E-T` | `E-T` | `T-T` | `=` | `T-T:BR+FL` | `T-K:CR+BR` | `T-K:CR+BR` | `T-K:CR+TR` | `T-K:CR+TR` | `T-K:CR+BK` | `T-P:BR+PR` | `T-P:BR+PR` | `T-P:BR+PM` |
| **`t2USD`** | `E-T` | `E-T` | `E-T` | `E-T` | `E-T` | `T-T` | `T-T` | `=` | `T-K:CR+BR` | `T-K:CR+BR` | `T-K:CR+TR` | `T-K:CR+TR` | `T-K:CR+BK` | `T-P:BR+PR` | `T-P:BR+PR` | `T-P:BR+PM` |
| **`tk153`** | `E-K` | `E-K` | `E-K` | `E-K` | `E-K` | `T-K` | `T-K` | `T-K` | `=` | `K-K:BR+FL` | `K-K:TR+BR` | `K-K:TR+BR` | `K-K:BK+CR` | `K-P:PR+BR` | `K-P:PR+BR` | `K-P:PM+BR` |
| **`tk190`** | `E-K` | `E-K` | `E-K` | `E-K` | `E-K` | `T-K` | `T-K` | `T-K` | `K-K` | `=` | `K-K:TR+BR` | `K-K:TR+BR` | `K-K:BK+CR` | `K-P:PR+BR` | `K-P:PR+BR` | `K-P:PM+BR` |
| **`kSET`** | `E-K` | `E-K` | `E-K` | `E-K` | `E-K` | `T-K` | `T-K` | `T-K` | `K-K` | `K-K` | `=` | `K-K:TR+BR` | `K-K:BK+TR` | `K-P:PR+TR` | `K-P:PR+TR` | `K-P:PM+TR` |
| **`sj153`** | `E-K` | `E-K` | `E-K` | `E-K` | `E-K` | `T-K` | `T-K` | `T-K` | `K-K` | `K-K` | `K-K` | `=` | `K-K:BK+TR` | `K-P:PR+TR` | `K-P:PR+TR` | `K-P:PM+TR` |
| **`bPUMP`** | `E-K` | `E-K` | `E-K` | `E-K` | `E-K` | `T-K` | `T-K` | `T-K` | `K-K` | `K-K` | `K-K` | `K-K` | `=` | `K-P:BK+PR` | `K-P:BK+PR` | `K-P:BK+PM` |
| **`bLNG3`** | `E-P` | `E-P` | `E-P` | `E-P` | `E-P` | `T-P` | `T-P` | `T-P` | `K-P` | `K-P` | `K-P` | `K-P` | `K-P` | `=` | `P-P:PR6x` | `P-P:PR+PM` |
| **`bSHT3`** | `E-P` | `E-P` | `E-P` | `E-P` | `E-P` | `T-P` | `T-P` | `T-P` | `K-P` | `K-P` | `K-P` | `K-P` | `K-P` | `P-P` | `=` | `P-P:PR+PM` |
| **`pmAMM`** | `E-P` | `E-P` | `E-P` | `E-P` | `E-P` | `T-P` | `T-P` | `T-P` | `K-P` | `K-P` | `K-P` | `K-P` | `K-P` | `P-P` | `P-P` | `=` |

### 3D. 10-Block Pair-Class Activation Summary (`$100,000` Sovereign `K_16`: `$90k` CLMM + `$10k` Vault)

| Pair Block | Edges | CLMM POL | Induced Vol (`/day`) | Burn Yield (`/day`) | LP Swap Fees (`/day`) | Creator `90 bps` (`/day`) | Dynamic LVR (`/day`) | Arber Net Profit (`/day`) | Consolidated Net vs LVR | Consolidated Net vs HODL (MR) |
| :- | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: |
| **`E-K`** | `25` | `$24,924` | `$74,391` | `$95.73` | `$185.98` | `$139.05` | `$225.73` | `$63.54` | **`+$191.90`** | **`+$383.77`** |
| **`T-K`** | `15` | `$13,923` | `$23,214` | `$52.49` | `$58.04` | `$42.73` | `$59.27` | `$7.06` | **`+$92.38`** | **`+$142.75`** |
| **`K-P`** | `15` | `$11,345` | `$40,053` | `$75.13` | `$100.13` | `$118.50` | `$100.80` | `$15.09` | **`+$191.48`** | **`+$277.16`** |
| **`E-T`** | `15` | `$11,860` | `$39,936` | `$53.60` | `$99.07` | `$0.00` | `$121.58` | `$34.53` | **`+$29.93`** | **`+$133.27`** |
| **`K-K`** | `10` | `$6,532` | `$7,169` | `$15.75` | `$17.92` | `$21.68` | `$18.31` | `$2.24` | **`+$36.21`** | **`+$51.77`** |
| **`E-P`** | `15` | `$9,282` | `$51,676` | `$40.35` | `$129.19` | `$83.71` | `$181.48` | `$68.21` | **`+$70.54`** | **`+$224.80`** |
| **`T-P`** | `9` | `$5,260` | `$29,291` | `$54.33` | `$73.23` | `$47.45` | `$77.05` | `$12.91` | **`+$97.25`** | **`+$162.74`** |
| **`P-P`** | `3` | `$2,063` | `$12,056` | `$15.11` | `$32.21` | `$32.55` | `$33.50` | `$8.39` | **`+$46.09`** | **`+$74.57`** |
| **`E-E`** | `10` | `$3,782` | `$8,129` | `$0.00` | `$20.28` | `$0.00` | `$44.62` | `$22.56` | `-$24.82` | `+$13.11` |
| **`T-T`** | `3` | `$1,031` | `$3,516` | `$8.09` | `$8.73` | `$0.00` | `$9.23` | `$1.11` | **`+$7.50`** | **`+$15.34`** |
| **CLMM TOTAL** | **`120`** | **`$90,000`** | **`$289,430`** | **`$410.58`** | **`$724.77`** | **`$485.67`** | **`$871.57`** | **`$235.64`** | **`+$738.45`** | **`+$1,479.28`** |
| **+ `$10k` Vault Carry** | `n/a` | `$10,000` | `n/a` | `n/a` | `n/a` | `n/a` | `n/a` | `n/a` | **`+$745.30`** | **`+$1,486.13`** |

Notice the honest physics of **`E-E`** (`-$24.82/day` vs continuous LVR): unwrapped external anchor pools carry zero burn and zero creator fee share, serving purely as low-cost cascade pivots (`4.2%` of CLMM capital; in production, replaced at `$0` marginal SOL capex by stacc's existing sunk-cost canonical `SOL/USDC` and `SOL/USDT` LPs per Section 7C!). Every single wrapped/protocol block (`9/10` blocks) is strictly `+EV` against BOTH continuous dynamic LVR and mean-reverting HODL while searchers capture `+$235.64/day` net after gas.

## 4. Active Push Distribution (`0x81` `TransactionV1` `<= 4,096 B` & SSE Arb-Beacon)

Bit-exact SIMD-0385 `0x81` `TransactionV1` wire calculation matching `tx-v1.ts` (`42 B` header + `32 * num_addresses` + `16 B` folded ComputeBudget config `0x03|0x04|0x08` + `4 * num_ixs` + bodies + `64 B` signature). Because all 10 modules share ONE unified monolith program ID (`KshPro1111111111111111111111111111111111111`), static address deduplication eliminates 9 redundant 32-byte program IDs on every bundle:

| Route Archetype | Ixs | Unique Accts | Legacy `v0` (no ALT) | Fits `1,232 B` `v0`? | `0x81` `TransactionV1` | `%` of `4,096 B` | Fits `v1`? |
| :- | -: | -: | -: | :- | -: | -: | :- |
| `R1`: 2-Hop Direct + Exempt Wrap + `0 bps` Flash + Tip | `5` | `22` | `1,043 B` | YES | **`1,014 B`** | `24.8%` | **YES** |
| `R2`: 3-Hop `K_N` Triangle + `0 bps` Flash + Tip | `6` | `34` | `1,493 B` | **NO** | **`1,465 B`** | `35.8%` | **YES** |
| `R3`: 4-Stage Cascade (Anchor + 3 Triangles + Restores) | `11` | `68` | `2,861 B` | **NO** | **`2,838 B`** | `69.3%` | **YES** |
| `R4`: Burn-Ratchet (`harvest_and_burn`) + 4-Spoke Sweep | `9` | `54` | `2,257 B` | **NO** | **`2,232 B`** | `54.5%` | **YES** |
| `R5`: 12-Leg `bKSH-PUMP` Basket Arb + `0 bps` Flash + Tip | `15` | `94` | `3,797 B` | **NO** | **`3,778 B`** | `92.2%` | **YES** |

**Free Zero-Auth SSE Arb-Beacon (`text/event-stream`):** Emits pre-packed unsigned `0x81` `TransactionV1` base64 payloads plus exact net-profit JSON (`~3,580 B/event` x `20 events/s` = **`69.9 KB/s`** per connected searcher). Searchers verify `post_balance - pre_balance > tip`, sign locally, and submit to Jito/SWQoS with **`< 20 ms`** discovery latency (replacing `800..2,000 ms` blind 120-pool polling), driving marginal execution hurdle down to pure Solana/Jito gas (`$0.02`).

## 5. `sovereign_share_max_at_half` & Exact `N x N` POL Budget Scaling

### 5A. Harmonic Saturation Law (`CompoundingAndLimits.lean:213-257`)

Splitting global market reference depth `W = $1,000,000` into internal sovereign depth `D = s * W` and external depth `D_ext = (1 - s) * W` yields exact harmonic effective depth `D_eff = s * (1 - s) * W` and yield retention `D_eff / D = 1 - s`:

| Sovereign Share `s` | Internal `D = s*W` | External `D_ext` | Effective Depth `D_eff` | `D_eff / W` | Yield Retention `(1 - s)` | Relative to Peak `s = 0.50` |
| -: | -: | -: | -: | -: | -: | -: |
| `0.01` | `$10,000` | `$990,000` | `$9,900` | `0.0099` | `99.0%` | `3.96%` |
| `0.10` | `$100,000` | `$900,000` | `$90,000` | `0.0900` | `90.0%` | `36.00%` |
| `0.25` | `$250,000` | `$750,000` | `$187,500` | `0.1875` | `75.0%` | `75.00%` |
| **`0.50`** | **`$500,000`** | **`$500,000`** | **`$250,000`** | **`0.2500`** | **`50.0%`** | **`100.00%` (`W/4`, `25/9 = 2.78x` of `0.10`)** |
| `0.75` | `$750,000` | `$250,000` | `$187,500` | `0.1875` | `25.0%` | `75.00%` (**`-25.0%` smaller at `3x` capital!**) |

**Hard Operational Rule:** Never push internal pool depth past `s = 0.50` of external reference depth on thin Kash markets. Against deep `SOL`/`wBTC`/`ETH` anchors (`$120M..$500M`), `$100k` POL sits at `s < 0.01` (`99%+` retention); against thin Kash outcomes (`#1153` `$110.57` reserve), route depth through `bKSH` baskets and volatile cross-pairs so harmonic saturation caps out gracefully.

### 5B. Exact 5-Tier POL Deployment Scaling (`$100` to `$100,000`)

Every pool across all 5 tiers passes exact gas-clearing (`ArbNet > 0`) and harmonic external-depth capping (`sim_nxn_induction.py` Section 5B). Break-even days (`BE`) measure days for Creator `90 bps` fee velocity alone to recover the `$735.99` Creator 40 portfolio deficit:

| POL Tier | Active Topology & Concrete Deployment Recipe | Pools | Vol (`/day`) | Creator `90 bps` (`/day`) | Burn (`/day`) | LP Fee (`/day`) | LVR (`/day`) | Arber Net (`/day`) | Net vs LVR (`/day`) | Net vs HODL (`/day`) | Deficit `BE` |
| :- | :- | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: |
| **`$100` Micro** | `2` tight `+/-125 bp` pools (`$50` `SOL/tk153`, `$50` `tSOL/bPUMP` reviving 7 dead legs) + free SSE beacon + `0 bps` flash + `#1185` carry crank | `2` | `$451` | `$0.95` | `$0.97` | `$1.13` | `$2.20` | `$0.21` | **`+$0.82`** | **`+$2.69`** | `776.5 d` |
| **`$500` `K_4`** | Full `K_4` (`6` pools, `+/-125 bp`, avg `$83.33`) on `{SOL, tSOL, tk153, bPUMP}` + burn ratchet + SSE beacon | `6` | `$1,664` | `$3.61` | `$3.60` | `$4.14` | `$7.71` | `$1.05` | **`+$3.56`** | **`+$10.11`** | `203.8 d` |
| **`$2.5k` `K_8`** | Full `K_8` (`28` pools, `$2,250` CLMM `+/-125 bp`, `$55+` floor) on `{SOL, wBTC, ETH, USDC, tSOL, tUSDC, tk153, bPUMP}` + `$250` `#1185` carry/flash vault | `28` | `$7,141` | `$9.19` | `$10.70` | `$17.81` | `$27.05` | `$4.44` | **`+$10.44`** | **`+$33.43`** | `80.1 d` |
| **`$10k` `K_12`** | Full `K_12` (`66` pools, `$8,500` CLMM) spanning all `5` anchors + `3` Toro + `tk153/tk190/kSET/bPUMP` + `$1,500` `0 bps` flash-lending & carry vault | `66` | `$27,404` | `$37.30` | `$40.20` | `$68.36` | `$88.59` | `$15.76` | **`+$57.07`** | **`+$132.37`** | `19.7 d` |
| **`$100k` `K_16`** | Full `K_16` (`120` pools, `$90k` CLMM + `$10k` lending/carry/perp vault) activating all `16` nodes, `10` modules, `6` clockwork engines, `4` baskets (`15` dead legs) | `120` | `$289,430` | **`$485.67`** | `$410.58` | `$724.77` | `$871.57` | `$235.64` | **`+$745.30`** | **`+$1,486.13`** | **`1.5 d`** |

## 6. Transitive Zero-SOL Companion Hub Mesh (`H = {C_1..C_M}`) & Hard Math Ceilings

### 6A. Strict Solvency Split & Rent-Only Hub Expansion (`~0.005 SOL` / Pool)

- **Backed Value-Loaded Node Set `V` (Strictly 1:1 Solvent):** Every collateralized receipt (`kSH`, `toro-kSH`, `kSET`, `sKSH`/`jKSH`, `bKSH`, `toroSOL`, `toroUSDC`, `toro2USDC`, `bLONG`/`bSHORT`, `ngu-crank`, `stacSOL`, `kvault`, `delta-LP`) retains its vault PDA mint authority and **100% 1:1 backing** (NEVER unbacked-minted or mint-renounced).
- **Fixed-Supply Companion Hub Mesh `H = {C_1, ..., C_M}`:** PDA-vault-minted fixed supply with **`mint_authority = None`**, **`freeze_authority = None`**, Token-2022 transfer burn `f = 15..25 bps`, paired into **1-sided CLMM ranges** against `v in V` for pool-account rent only (`~0.002 to 0.01 SOL`, `0.005 SOL` benchmark, `$0` extra USD/SOL quote capital!).

| Hubs `M` (on `|V| = 16`) | Total Nodes | Bipartite `(V, H)` | Inter-Hub `(H, H)` | New Hub Pools | Total Rent (`SOL`) | Total Rent (`@ $180/SOL`) |
| -: | -: | -: | -: | -: | -: | -: |
| `1` | `17` | `16` | `0` | `16` | `0.080 SOL` | `$14.40` |
| `2` | `18` | `32` | `1` | `33` | `0.165 SOL` | `$29.70` |
| `4` | `20` | `64` | `6` | `70` | `0.350 SOL` | `$63.00` |
| `8` | `24` | `128` | `28` | `156` | `0.780 SOL` | `$140.40` |

### 6B. Both Hard Math Ceilings Documented Honestly

1. **Ceiling #1: Boundary-SOL Conservation (`effectiveDepth_saturates_at_ext` & `no_strictly_positive_closed_system`):** Hubs `C, D, ...` expand transitive Jupiter/OKX routing and capture swap fees in value-loaded legs `V` plus T22 burn on `H`, but **create `$0.00` of free SOL**. If real boundary pools `A <-> SOL` and `B <-> SOL` hold `D_boundary = $10,000`, total extractable harmonic exit depth across arbitrary virtual hub depth `D_hub` saturates strictly below `$10,000`:
   - `M=1` (`D_hub=$2.5k`) -> `D_eff = $2,000.00` (`20.00%`); `M=2` (`$10k`) -> `$5,000.00` (`50.00%`); `M=4` (`$40k`) -> `$8,000.00` (`80.00%`); `M=8` (`$200k`) -> `$9,523.81` (`95.24%`); `M=16` (`$1M`) -> `$9,900.99` (`99.01%`), with exact `$0.00` free SOL created.
2. **Ceiling #2: Hop-Choke Rule (`k * (f + phi) < shock_gap`):** Multi-hop `A -> C -> B` routes over direct `A <-> B` ONLY when `A <-> B` is absent/shallower/staler/higher-fee OR `C, D` bridge distinct value-loaded assets (`kSH_1 <-> C <-> SOL <-> D <-> kSH_2`) AND total hop cost stays below the shock gap plus gas:
   - 2-hop `A -> C -> B` (`1 bp` Orca + `20 bp` T22, shared `C`): **`22.00 bps`** (beats `100 bp` Orca by **`-78.00 bps`**)
   - 2-hop `A -> C -> B` (`1 bp` Orca + `20 bp` T22, unshared `C`): **`42.00 bps`** (beats `100 bp` Orca by **`-58.00 bps`**)
   - 4-hop `kSH_1 -> C -> SOL -> D -> kSH_2` (shared `C, D`): **`44.00 bps`** (beats `248.01 bp` Kash RT by **`-204.01 bps`**)
   - Direct `100 bp` Orca: `100.00 bps`; Direct Kash Primary Buy / Full RT: `101.01 / 248.01 bps`.

## 7. Whole-Scope Cross-Project Stacc Ecosystem `V + H` Mesh & Sunk-Cost Double-Fee Capture

### 7A. Whole-Scope Backed Node Inventory (`|V| = 28` Across 4 Domains + `|H| = 4` Hubs)

| Ecosystem Domain | Nodes | Backed Value-Loaded Assets (`100%` Solvent, Never Unbacked-Minted) |
| :- | -: | :- |
| **Solana 10-Module Monolith (`0x01..0x0A`)** | `11` | `toro-kSH` (40 creator markets), `kSET`, `sKSH`/`jKSH`, `bKSH-{PUMP,GEO,AI,CRYPTO}`, `bLONG-Lx`/`bSHORT-Lx`, `toroSOL`, `toroUSDC`, `toro2USDC`, `blender_binary` `pm-AMM`, `delta-LP` |
| **Prior Solana Stacc Projects** | `7` | `ngu-crank` risk-capped LSTs, `stacSOL`/Sanctum LSTs, `safufun`, `secretsfun`, `real-world-gacha`, `kvault-anywhere` Kamino receipts, `qwencoin`/`hashfun` compute-backed coins |
| **Cross-Chain EVM (RH `4663` & xGas L4 `466302`)** | `5` | `$xMoney`, `XGAS.DEV`, `JUSTTESTIN` (`stacc-ladder`), `USDG`, `delta-LP/evm` (bridged via `XSwap` bonded solvers) |
| **Volatile Exogenous Anchors** | `5` | `SOL`, `wBTC`, `ETH`, `JitoSOL`, `USDC` |

Wiring all `28` backed nodes to `4` renounced-mint hubs `H = {C_SOL, C_KASH, C_STACC, C_EVM}` creates `112` bipartite `(v, C_j)` + `6` inter-hub = **`118` hub pools** for **`0.590 SOL` (`$106.20` rent at `$180/SOL`, `$0` extra quote capex)**.

### 7B. Real Non-Wash Gap Injection Propagation Across `V + H`

Every single non-wash injection below clears single-tx atomic `0x81` `TransactionV1` gas (`$0.02`) and induces real fee-bearing volume strictly bounded by harmonic boundary depth `D_eff`:

| Non-Wash Injection Trigger | Target Node | Gap (`bps`) | Incident Edges | Boundary `D_eff` | Single-Event Vol | Hub Burn+LP (`99.38%`) | Atomic `0x81` Arber Net |
| :- | :- | -: | -: | -: | -: | -: | -: |
| Creator `90 bps` Fee Recycle | `toro-kSH(#1153)` | `50.0 bp` | `15` | `$18,000` | `$93.2` | `$0.20` | **`+$0.05`** |
| `harvest_and_burn_fees` | `toro-kSH` / `toroSOL` | `80.0 bp` | `15` | `$25,000` | `$272.9` | `$0.57` | **`+$0.42`** |
| `ngu-crank` LST Burn | `ngu-crank` / `stacSOL` | `65.0 bp` | `10` | `$40,000` | `$325.6` | `$0.68` | **`+$0.37`** |
| `stacc-ladder` `burnToll` | `JUSTTESTIN` (RH `4663`) | `95.0 bp` | `8` | `$15,000` | `$107.3` | `$0.45` | **`+$0.19`** |
| `toroSOL` Epoch Yield | `toroSOL` / `JitoSOL` | `55.0 bp` | `15` | `$60,000` | `$377.4` | `$0.79` | **`+$0.33`** |
| `kash_carry` Dutch Tick | `#1185` / Mar 2027 Wave | `200.0 bp` | `6` | `$10,000` | `$236.3` | `$0.59` | **`+$1.51`** |
| `kash_basket` Rebalance | `bKSH-PUMP` (12-leg) | `110.0 bp` | `12` | `$20,000` | `$314.5` | `$0.78` | **`+$0.70`** |
| Ambient `SOL`/`wBTC` Move | `SOL` / `wBTC` / `ETH` | `75.0 bp` | `27` | `$80,000` | `$784.4` | `$1.71` | **`+$1.10`** |
| **8-Trigger Single-Event Sum** | **Cross-Ecosystem `V+H`** | `n/a` | `108` | `n/a` | **`$2,511.6`** | **`$5.77`** | **`+$4.67`** |

Note: Without atomic `0x81` `TransactionV1` packing, the `50 bps` Creator Fee Recycle (`$0.0706` gross across `4` spokes) fails 4-tx legacy `v0` gas (`4 x $0.02 = $0.08`); inside ONE `0x81` `TransactionV1` (`$0.02`), it clears at `+$0.05` net.

### 7C. Double-Fee Capture Anchored to Existing Sunk-Cost `SOL/USDC` & `SOL/USDT` LPs (`0` New SOL)

Anchoring `C`/`D`/`toro-kSH` triangle closes directly onto stacc's **already-deployed canonical `SOL/USDC` and `SOL/USDT` LP positions** (plus existing locked Orca/Sanctum/`toro`/`ngu-crank` POL) eliminates fresh SOL capex for boundary pools and earns double fees on every closing triangle (`$100,000/day` closing volume benchmark):

| Existing Sunk-Cost Canonical Pool | Stacc LP Share | Hub Surface (`20.87 bp`) | Canonical LP Closing Leg (`0.87 * tier`) | Combined Daily Fee | Pure Uplift (`0` New SOL) |
| :- | -: | -: | -: | -: | -: |
| `SOL/USDC` `5 bps` Tier | `100%` | `$208.70` | `$43.50` | **`$252.20`** | **`+20.8%`** |
| `SOL/USDC` `5 bps` Tier | `25%` | `$208.70` | `$10.88` | **`$219.58`** | **`+5.2%`** |
| `SOL/USDT` `30 bps` Tier | `100%` | `$208.70` | `$261.00` | **`$469.70`** | **`+125.1%`** |
| `SOL/USDT` `30 bps` Tier | `25%` | `$208.70` | `$65.25` | **`$273.95`** | **`+31.3%`** |

## 8. Fee-Lever Control Matrix (Grandfathered `WhirlpoolsConfig` Moat + Canonical `1-bps` Steering)

### 8A. What We Actually Control on Solana Mainnet

1. **Grandfathered Custom Orca `WhirlpoolsConfig` Moat (`300+` Pre-Existing Configs under `12Nqk2jyA3XNe3rPxAaLFixytmohnMrBfCsdwrCfWNm2`):**
   - **Grounding note (Orca Mainnet Gate):** Orca gated `initialize_config` on mainnet so new external deployers can no longer spin up custom `WhirlpoolsConfig`s permissionlessly, while pre-existing configs were grandfathered. Stacc's `300+` live grandfathered `WhirlpoolsConfig`s are therefore a **non-replicable mainnet moat**:
   - **`set_fee_rate`:** **100% real-time 1-slot per-pool ratchet (zero 2-epoch delay!)** via `fee_authority` (can be transferred to a monolith PDA executing `FeeLever` + `SlotReferenceFee`).
   - **`set_protocol_fee_rate` (up to `25%` of LP fees) + `collect_protocol_fees`:** **`0%` Orca DAO cut, `100.00%` fee retention!** All protocol fees route straight to `collect_protocol_fees_authority` / burn vault.
   - **`initialize_fee_tier` / `set_default_fee_rate` / `set_default_protocol_fee_rate`:** Full control across any custom `tick_spacing`.
   - **Routing Caveat (explicit):** If Jupiter's built-in canonical Orca filter skips non-canonical `WhirlpoolsConfig`s, our open Jupiter/OKX `Amm` adapter (`jupiter_okx_monolith_adapter.rs`) + `0x81` `TransactionV1` SSE beacon routes searchers straight across all grandfathered custom-config Whirlpools directly.
2. **Canonical Orca `WhirlpoolsConfig` (Default Path for External Builders & Zero-Integration Jupiter/OKX Discovery):**
   - `fee_rate` chosen at pool creation via `FeeTier` (`1, 5, 30, 100, 200 bps`); Orca DAO takes `~13%` of LP fees.
   - **`99.38%` (`~99.4%`) Fee-Retention Auto-Routing Trick:** Opening hub pools `(A <-> C)` and `(C <-> B)` at **`1 bps` Orca tier + `20 bps` T22 burn** pays Orca DAO only **`0.13 bps`** while keeping **`20.87 / 21.00 = 99.38%`** inside our burn/LP loop, AND makes 2-hop `A -> C -> B` (`22..42 bps`) strictly beat direct `100 bps` Orca or `248 bps` Kash Primary, forcing Jupiter/OKX auto-routing through `C`.
3. **Token-2022 `TransferFeeConfig`:** Controllable when `transfer_fee_config_authority` is a hard-capped monolith PDA (`<= 50 bps`), strictly subject to Solana's **2-epoch activation delay (`~4 days`, macro ratchet only, NOT per-slot)** and vault allowlisting.
4. **Permissionless 10-Module Monolith Native Venues (`0x07 toro`, `0x09 blender_venue`, `0x0A blender_binary`, `0x04 kash_perp`):** Open to both stacc and external builders with **`100.00%` fee retention (`0%` external DAO cut)** and native per-slot `FeeLever` + `SlotReferenceFee` (`min(min(base, 500) + slot_ref, 5000)`).

### 8B. Quantitative Fee-Retention & `NetLedger.lean` LVR Break-Even Comparison

| Venue / Fee Configuration | Control Cadence | LP `phi` | T22 `f` | Total | External DAO Cut | Net Retained | Retention `%` | Cascade LVR BE (`n=2`) | Optimal CLMM Range |
| :- | :- | -: | -: | -: | -: | -: | -: | -: | :- |
| **Grandfathered `WhirlpoolsConfig` `1 bp` + `20 bp` T22** | **1-slot (`fee_auth`)** | `1.00 bp` | `20.00 bp` | `21.00 bp` | **`0.00 bp`** | **`21.00 bp`** | **`100.00%`** | `115.78 bp` | `+/-100..125 bps` |
| **Grandfathered `WhirlpoolsConfig` `25 bp` + `20 bp` T22** | **1-slot (`fee_auth`)** | `25.00 bp` | `20.00 bp` | `45.00 bp` | **`0.00 bp`** | **`45.00 bp`** | **`100.00%`** | **`334.44 bp`** | `+/-125..250 bps` |
| **Canonical Orca `1 bp` + `20 bp` T22 (Auto-Steer)** | Pool-init tier + 2-ep T22 | `1.00 bp` | `20.00 bp` | `21.00 bp` | `0.13 bp` | **`20.87 bp`** | **`99.38%`** | `115.78 bp` | `+/-100..125 bps` |
| Canonical Orca `5 bp` + `20 bp` T22 | Pool-init tier + 2-ep T22 | `5.00 bp` | `20.00 bp` | `25.00 bp` | `0.65 bp` | `24.35 bp` | `97.40%` | `152.22 bp` | `+/-125..150 bps` |
| Canonical Orca `25 bp` + `20 bp` T22 | Pool-init tier + 2-ep T22 | `25.00 bp` | `20.00 bp` | `45.00 bp` | `3.25 bp` | `41.75 bp` | `92.78%` | `334.44 bp` | `+/-250 bps` |
| Canonical Orca `30 bp` + `0 bp` T22 | Pool-init tier | `30.00 bp` | `0.00 bp` | `30.00 bp` | `3.90 bp` | `26.10 bp` | `87.00%` | `273.33 bp` | Standard LP |
| Canonical Orca `100 bp` + `0 bp` T22 (Direct Bait) | Pool-init tier | `100.00 bp` | `0.00 bp` | `100.00 bp` | `13.00 bp` | `87.00 bp` | `87.00%` | `911.11 bp` | Deterrent direct edge |
| **Monolith AMM `25 bp` + `20 bp` T22** | **1-slot (`FeeLever`)** | `25.00 bp` | `20.00 bp` | `45.00 bp` | **`0.00 bp`** | **`45.00 bp`** | **`100.00%`** | **`334.44 bp`** | `+/-125..250 bps` |

**Exact Band-Clamping Tradeoff (`clmm_outOfRange_caps_lvr`):** Because `1 bp + 20 bp` T22 has cascade LVR break-even `115.78 bps`, deploy `1 bp` hub pools strictly inside `+/-100..125 bps` tight ranges (clamping LVR below `115.78 bps` while dropping the `$50` gas hurdle from `89.51 bps` to **`65.51 bps`** and clearing a `$0.05` Jito tip at **`+$0.0130`** net even on `$50` capital!). Use `0%`-cut Custom `WhirlpoolsConfig` or Monolith AMM (`25 bp + 20 bp`, `334.44 bps` LVR BE, `100.00%` retained) for wider `+/-250 bps` volatile pools.

## 9. Permissionless `2`-to-`100` Outcome Kash $L^2$ Coupled-Oscillator Node

`kash_market::create_market` is 100% permissionless on mainnet for any `n in 2..=100` (`min_seed_usdc = $20`, Templates `4..13` support `n = 100`, requiring a `300k CU` budget since `n = 100` creation takes `226,683 CU`). Wrapping all `n` outcomes into `toro-kSH_0..n-1` (`0x01 kash_wrap`) and wiring them onto our `N x N` hub + canonical `SOL/USDC`/`SOL/USDT` graph turns ONE `$20` market into a **`1 -> (n - 1)` coupled oscillator**:

- **Exact Uniform Buy Fan-Out (Bit-Exact Verified in `kash_exact.py`):** Buying `Delta_R` (net of `100 bps` protocol fee) on outcome `0` leaves `s_j` unchanged for all `j != 0` while scaling `sqrt(A)` by `(R + Delta_R) / R`, so EVERY OTHER outcome `j in {1, ..., n - 1}` shifts uniformly by exact factor `p_j' / p_j = R / (R + Delta_R)` (relative displacement `Delta_R / (R + Delta_R)` across ALL `n - 1` secondary pools simultaneously!).
- **Exact Sell Lift & Global `lambda` Accretion:** Selling outcome `0` simultaneously lifts `p_j'` AND permanently raises `lambda` across all `n` outcomes.
- **Guaranteed Permissionless Exit Even If Unendorsed:** Trading stays 100% open until `freeze_time`; after `resolve_time + cancel_grace_seconds`, anyone invokes permissionless `kash_market::cancel` (`6,693 CU`) + `redeem_cancelled` at exact live snapshot prices `p_i` (verified solvent to exact atomic USDC across `n = 2..100`, with unconditional `kSET` floor `>= lambda * q / sqrt(n)`).

Bit-exact `kash_exact.py` verification (`$2.00` buy on outcome `0` of a `$20` genesis pool, followed by `50%` sell-back; secondary hub depth `D_sec = $10,093.65` per edge at `$250` `+/-125 bps`, `21 bps` hub fee):

| Outcomes `n` | Secondary Edges Detuned `(n-1)` | Primary Buy | Theory Shift `Delta_R/(R+Delta_R)` | Exact `kash_exact` Shift | Max Error Across All `n-1` | Sell `p_j` Lift (All `n-1`) | Sell `lambda` Gain | Secondary Fan-Out Vol | Hub Burn+LP Rev |
| -: | -: | -: | -: | -: | -: | -: | -: | -: | -: |
| `2` | `1` | `$2.00` | `900.82 bps` | `900.82 bps` | `0.00000 bp` | `+483.95 bps` | `+2.407 bp` | `$105` | `$0.22` |
| `5` | `4` | `$2.00` | `900.82 bps` | `900.82 bps` | `0.00000 bp` | `+506.32 bps` | `+2.518 bp` | `$420` | `$0.88` |
| `10` | `9` | `$2.00` | `900.82 bps` | `900.82 bps` | `0.00000 bp` | `+530.88 bps` | `+2.641 bp` | `$945` | `$1.98` |
| `25` | `24` | `$2.00` | `900.82 bps` | `900.82 bps` | `0.00000 bp` | `+569.67 bps` | `+2.834 bp` | `$2,519` | `$5.29` |
| `50` | `49` | `$2.00` | `900.82 bps` | `900.82 bps` | `0.00000 bp` | `+599.41 bps` | `+2.981 bp` | `$5,144` | `$10.80` |
| **`100`** | **`99`** | **`$2.00`** | **`900.82 bps`** | **`900.82 bps`** | **`0.00000 bp`** | **`+626.33 bps`** | **`+3.115 bp`** | **`$10,392`** | **`$21.82`** |

**Honest Caveats (explicit):**
1. An unendorsed direct on-chain market almost certainly does NOT receive ZeroID's off-chain `90%` creator fee rebate (`100 bps` primary fee flows to `Config.revenue_token_account`), and its `$20` genesis seed returns to Kash treasury via `harvest_genesis` (`$20` is the flat rent for a 100-outcome coupled on-chain $L^2$ engine; endorsed Studio markets keep the `90 bps` creator rebate too).
2. The outer Kash primary corridor stays `248.005 bps` (`+101.01 bps` buy / `-149.50 bps` sell), so coupled-oscillator fan-out fires when secondary shocks breach `101 / 150 bps` OR when any directional trade/catalyst hits one outcome on Kash primary and fans out `1 -> (n - 1)` across all secondary hub and canonical `SOL/USDC`/`SOL/USDT` edges.

## Appendix: Complete 120-Edge `K_16` Quantitative Activation Ledger (`$100,000` Sovereign POL)

Exact per-pair `(i, j)` daily outputs from `sim_nxn_induction.py` (`$90,000` CLMM POL across all `120` pairs, sum matches Section 3D to `$0.01`):

| `#` | Pair `(i, j)` | Blk | Cap (`$`) | Band | Vol (`$/d`) | Burn (`$/d`) | LP (`$/d`) | Cr90 (`$/d`) | LVR (`$/d`) | ArbNet (`$/d`) | Net vs LVR (`$/d`) | Active Inducers |
| -: | :- | :- | -: | -: | -: | -: | -: | -: | -: | -: | -: | :- |
| `1` | `SOL/wBTC` | `E-E` | `$378` | `125b` | `$748.0` | `$0.000` | `$1.870` | `$0.000` | `$4.114` | `$2.081` | `-$2.296` | `EXOG+LADD` |
| `2` | `SOL/ETH` | `E-E` | `$378` | `125b` | `$617.4` | `$0.000` | `$1.544` | `$0.000` | `$3.396` | `$1.717` | `-$1.905` | `EXOG+LADD` |
| `3` | `SOL/JitoS` | `E-E` | `$378` | `125b` | `$28.9` | `$0.000` | `$0.029` | `$0.000` | `$0.070` | `$0.027` | `-$0.044` | `EXOG+LADD` |
| `4` | `SOL/USDC` | `E-E` | `$378` | `125b` | `$1,551.4` | `$0.000` | `$3.878` | `$0.000` | `$8.533` | `$4.315` | `-$4.706` | `EXOG+LADD` |
| `5` | `SOL/tSOL` | `E-T` | `$791` | `125b` | `$166.4` | `$0.223` | `$0.166` | `$0.000` | `$0.371` | `$0.123` | `+$0.008` | `EXOG+BRAT+LADD+FLSH` |
| `6` | `SOL/tUSDC` | `E-T` | `$791` | `125b` | `$4,671.8` | `$6.270` | `$11.680` | `$0.000` | `$14.272` | `$4.047` | `+$3.574` | `EXOG+BRAT+LADD+FLSH` |
| `7` | `SOL/t2USD` | `E-T` | `$791` | `125b` | `$4,657.5` | `$6.251` | `$11.644` | `$0.000` | `$14.228` | `$4.034` | `+$3.563` | `EXOG+BRAT+LADD+FLSH` |
| `8` | `SOL/tk153` | `E-K` | `$997` | `125b` | `$4,151.3` | `$5.571` | `$10.378` | `$6.725` | `$12.681` | `$3.465` | `+$9.863` | `EXOG+BRAT+LADD+FLSH` |
| `9` | `SOL/tk190` | `E-K` | `$997` | `125b` | `$3,137.8` | `$4.211` | `$7.844` | `$5.083` | `$9.585` | `$2.555` | `+$7.424` | `EXOG+BRAT+LADD+FLSH` |
| `10` | `SOL/kSET` | `E-K` | `$997` | `125b` | `$3,654.3` | `$3.678` | `$9.136` | `$5.920` | `$10.734` | `$3.505` | `+$7.870` | `EXOG+BRAT+LADD+TRNC+FLSH` |
| `11` | `SOL/sj153` | `E-K` | `$997` | `125b` | `$4,653.0` | `$6.245` | `$11.633` | `$7.538` | `$14.214` | `$3.829` | `+$11.071` | `EXOG+BRAT+LADD+TRNC+FLSH` |
| `12` | `SOL/bPUMP` | `E-K` | `$997` | `125b` | `$4,916.9` | `$6.599` | `$12.292` | `$13.276` | `$15.020` | `$4.238` | `+$17.017` | `EXOG+BRAT+LADD+CARY+BSKT+FLSH` |
| `13` | `SOL/bLNG3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `14` | `SOL/bSHT3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `15` | `SOL/pmAMM` | `E-P` | `$619` | `125b` | `$3,070.0` | `$0.000` | `$7.675` | `$4.973` | `$16.885` | `$8.749` | `-$4.319` | `EXOG+LADD+PMAM+FLSH` |
| `16` | `wBTC/ETH` | `E-E` | `$378` | `125b` | `$336.0` | `$0.000` | `$0.840` | `$0.000` | `$1.848` | `$0.935` | `-$1.060` | `EXOG+LADD` |
| `17` | `wBTC/JitoS` | `E-E` | `$378` | `125b` | `$748.0` | `$0.000` | `$1.870` | `$0.000` | `$4.114` | `$2.081` | `-$2.296` | `EXOG+LADD` |
| `18` | `wBTC/USDC` | `E-E` | `$378` | `125b` | `$791.2` | `$0.000` | `$1.978` | `$0.000` | `$4.352` | `$2.201` | `-$2.426` | `EXOG+LADD` |
| `19` | `wBTC/tSOL` | `E-T` | `$791` | `125b` | `$2,336.6` | `$3.136` | `$5.841` | `$0.000` | `$7.138` | `$2.024` | `+$1.736` | `EXOG+BRAT+LADD+FLSH` |
| `20` | `wBTC/tUSDC` | `E-T` | `$791` | `125b` | `$2,426.6` | `$3.257` | `$6.066` | `$0.000` | `$7.413` | `$2.102` | `+$1.806` | `EXOG+BRAT+LADD+FLSH` |
| `21` | `wBTC/t2USD` | `E-T` | `$791` | `125b` | `$2,418.8` | `$3.246` | `$6.047` | `$0.000` | `$7.389` | `$2.095` | `+$1.800` | `EXOG+BRAT+LADD+FLSH` |
| `22` | `wBTC/tk153` | `E-K` | `$997` | `125b` | `$2,627.7` | `$3.526` | `$6.569` | `$4.257` | `$8.027` | `$2.193` | `+$6.196` | `EXOG+BRAT+LADD+FLSH` |
| `23` | `wBTC/tk190` | `E-K` | `$997` | `125b` | `$1,847.6` | `$2.480` | `$4.619` | `$2.993` | `$5.644` | `$1.505` | `+$4.318` | `EXOG+BRAT+LADD+FLSH` |
| `24` | `wBTC/kSET` | `E-K` | `$997` | `125b` | `$1,981.7` | `$1.995` | `$4.954` | `$3.210` | `$5.821` | `$1.901` | `+$4.209` | `EXOG+BRAT+LADD+TRNC+FLSH` |
| `25` | `wBTC/sj153` | `E-K` | `$997` | `125b` | `$3,301.2` | `$4.430` | `$8.253` | `$5.348` | `$10.085` | `$2.716` | `+$7.817` | `EXOG+BRAT+LADD+TRNC+FLSH` |
| `26` | `wBTC/bPUMP` | `E-K` | `$997` | `125b` | `$2,829.2` | `$3.797` | `$7.073` | `$7.639` | `$8.643` | `$2.439` | `+$9.736` | `EXOG+BRAT+LADD+CARY+BSKT+FLSH` |
| `27` | `wBTC/bLNG3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `28` | `wBTC/bSHT3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `29` | `wBTC/pmAMM` | `E-P` | `$619` | `125b` | `$2,003.9` | `$0.000` | `$5.010` | `$3.246` | `$11.022` | `$5.711` | `-$2.848` | `EXOG+LADD+PMAM+FLSH` |
| `30` | `ETH/JitoS` | `E-E` | `$378` | `125b` | `$617.4` | `$0.000` | `$1.543` | `$0.000` | `$3.396` | `$1.717` | `-$1.904` | `EXOG+LADD` |
| `31` | `ETH/USDC` | `E-E` | `$378` | `125b` | `$1,139.6` | `$0.000` | `$2.849` | `$0.000` | `$6.268` | `$3.170` | `-$3.471` | `EXOG+LADD` |
| `32` | `ETH/tSOL` | `E-T` | `$791` | `125b` | `$1,941.6` | `$2.606` | `$4.854` | `$0.000` | `$5.931` | `$1.682` | `+$1.425` | `EXOG+BRAT+LADD+FLSH` |
| `33` | `ETH/tUSDC` | `E-T` | `$791` | `125b` | `$3,455.3` | `$4.637` | `$8.638` | `$0.000` | `$10.555` | `$2.993` | `+$2.616` | `EXOG+BRAT+LADD+FLSH` |
| `34` | `ETH/t2USD` | `E-T` | `$791` | `125b` | `$3,444.4` | `$4.623` | `$8.611` | `$0.000` | `$10.522` | `$2.983` | `+$2.608` | `EXOG+BRAT+LADD+FLSH` |
| `35` | `ETH/tk153` | `E-K` | `$997` | `125b` | `$3,323.8` | `$4.461` | `$8.309` | `$5.385` | `$10.154` | `$2.774` | `+$7.871` | `EXOG+BRAT+LADD+FLSH` |
| `36` | `ETH/tk190` | `E-K` | `$997` | `125b` | `$2,437.6` | `$3.271` | `$6.094` | `$3.949` | `$7.446` | `$1.985` | `+$5.738` | `EXOG+BRAT+LADD+FLSH` |
| `37` | `ETH/kSET` | `E-K` | `$997` | `125b` | `$2,747.6` | `$2.766` | `$6.869` | `$4.451` | `$8.071` | `$2.635` | `+$5.885` | `EXOG+BRAT+LADD+TRNC+FLSH` |
| `38` | `ETH/sj153` | `E-K` | `$997` | `125b` | `$3,918.0` | `$5.258` | `$9.795` | `$6.347` | `$11.969` | `$3.224` | `+$9.302` | `EXOG+BRAT+LADD+TRNC+FLSH` |
| `39` | `ETH/bPUMP` | `E-K` | `$997` | `125b` | `$3,784.3` | `$5.079` | `$9.461` | `$10.218` | `$11.560` | `$3.262` | `+$13.067` | `EXOG+BRAT+LADD+CARY+BSKT+FLSH` |
| `40` | `ETH/bLNG3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `41` | `ETH/bSHT3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `42` | `ETH/pmAMM` | `E-P` | `$619` | `125b` | `$2,490.8` | `$0.000` | `$6.227` | `$4.035` | `$13.700` | `$7.099` | `-$3.520` | `EXOG+LADD+PMAM+FLSH` |
| `43` | `JitoS/USDC` | `E-E` | `$378` | `125b` | `$1,551.3` | `$0.000` | `$3.878` | `$0.000` | `$8.532` | `$4.315` | `-$4.706` | `EXOG+LADD` |
| `44` | `JitoS/tSOL` | `E-T` | `$791` | `125b` | `$166.4` | `$0.223` | `$0.166` | `$0.000` | `$0.371` | `$0.123` | `+$0.008` | `EXOG+BRAT+LADD+FLSH` |
| `45` | `JitoS/tUSDC` | `E-T` | `$791` | `125b` | `$4,671.8` | `$6.270` | `$11.680` | `$0.000` | `$14.272` | `$4.047` | `+$3.574` | `EXOG+BRAT+LADD+FLSH` |
| `46` | `JitoS/t2USD` | `E-T` | `$791` | `125b` | `$4,657.5` | `$6.251` | `$11.644` | `$0.000` | `$14.228` | `$4.034` | `+$3.563` | `EXOG+BRAT+LADD+FLSH` |
| `47` | `JitoS/tk153` | `E-K` | `$997` | `125b` | `$4,151.3` | `$5.571` | `$10.378` | `$6.725` | `$12.681` | `$3.465` | `+$9.863` | `EXOG+BRAT+LADD+FLSH` |
| `48` | `JitoS/tk190` | `E-K` | `$997` | `125b` | `$3,137.8` | `$4.211` | `$7.844` | `$5.083` | `$9.585` | `$2.555` | `+$7.424` | `EXOG+BRAT+LADD+FLSH` |
| `49` | `JitoS/kSET` | `E-K` | `$997` | `125b` | `$3,654.3` | `$3.678` | `$9.136` | `$5.920` | `$10.734` | `$3.505` | `+$7.870` | `EXOG+BRAT+LADD+TRNC+FLSH` |
| `50` | `JitoS/sj153` | `E-K` | `$997` | `125b` | `$4,653.0` | `$6.245` | `$11.633` | `$7.538` | `$14.214` | `$3.829` | `+$11.071` | `EXOG+BRAT+LADD+TRNC+FLSH` |
| `51` | `JitoS/bPUMP` | `E-K` | `$997` | `125b` | `$4,916.9` | `$6.599` | `$12.292` | `$13.276` | `$15.020` | `$4.238` | `+$17.017` | `EXOG+BRAT+LADD+CARY+BSKT+FLSH` |
| `52` | `JitoS/bLNG3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `53` | `JitoS/bSHT3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `54` | `JitoS/pmAMM` | `E-P` | `$619` | `125b` | `$3,070.0` | `$0.000` | `$7.675` | `$4.973` | `$16.885` | `$8.749` | `-$4.319` | `EXOG+LADD+PMAM+FLSH` |
| `55` | `USDC/tSOL` | `E-T` | `$791` | `125b` | `$4,743.4` | `$6.366` | `$11.859` | `$0.000` | `$14.490` | `$4.109` | `+$3.630` | `EXOG+BRAT+LADD+FLSH` |
| `56` | `USDC/tUSDC` | `E-T` | `$791` | `125b` | `$86.7` | `$0.116` | `$0.087` | `$0.000` | `$0.194` | `$0.064` | `+$0.009` | `BRAT+LADD+FLSH` |
| `57` | `USDC/t2USD` | `E-T` | `$791` | `125b` | `$91.1` | `$0.122` | `$0.091` | `$0.000` | `$0.203` | `$0.067` | `+$0.009` | `BRAT+LADD+FLSH` |
| `58` | `USDC/tk153` | `E-K` | `$997` | `125b` | `$1,117.3` | `$1.499` | `$2.793` | `$1.810` | `$3.413` | `$0.932` | `+$2.560` | `EXOG+BRAT+LADD+CARY+FLSH` |
| `59` | `USDC/tk190` | `E-K` | `$997` | `125b` | `$552.1` | `$0.741` | `$1.380` | `$0.894` | `$1.686` | `$0.450` | `+$1.199` | `EXOG+BRAT+LADD+CARY+FLSH` |
| `60` | `USDC/kSET` | `E-K` | `$997` | `125b` | `$190.0` | `$0.191` | `$0.475` | `$0.308` | `$0.472` | `$0.082` | `+$0.472` | `EXOG+BRAT+LADD+CARY+TRNC+FLSH` |
| `61` | `USDC/sj153` | `E-K` | `$997` | `125b` | `$1,989.6` | `$2.670` | `$4.974` | `$3.223` | `$6.078` | `$1.637` | `+$4.660` | `EXOG+BRAT+LADD+CARY+TRNC+FLSH` |
| `62` | `USDC/bPUMP` | `E-K` | `$997` | `125b` | `$716.7` | `$0.962` | `$1.792` | `$1.935` | `$2.189` | `$0.618` | `+$2.380` | `EXOG+BRAT+LADD+CARY+BSKT+FLSH` |
| `63` | `USDC/bLNG3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `64` | `USDC/bSHT3` | `E-P` | `$619` | `250b` | `$4,008.8` | `$4.035` | `$10.022` | `$6.494` | `$11.775` | `$3.519` | `+$8.694` | `EXOG+BRAT+LADD+PERP+FLSH` |
| `65` | `USDC/pmAMM` | `E-P` | `$619` | `125b` | `$952.7` | `$0.000` | `$2.382` | `$1.543` | `$5.240` | `$2.715` | `-$1.397` | `EXOG+LADD+PMAM+FLSH` |
| `66` | `tSOL/tUSDC` | `T-T` | `$344` | `125b` | `$1,738.5` | `$4.001` | `$4.346` | `$0.000` | `$4.573` | `$0.547` | `+$3.727` | `BRAT+LADD+FLSH` |
| `67` | `tSOL/t2USD` | `T-T` | `$344` | `125b` | `$1,734.8` | `$3.993` | `$4.337` | `$0.000` | `$4.563` | `$0.546` | `+$3.719` | `BRAT+LADD+FLSH` |
| `68` | `tSOL/tk153` | `T-K` | `$928` | `125b` | `$3,228.8` | `$7.431` | `$8.072` | `$5.231` | `$8.315` | `$0.982` | `+$12.297` | `BRAT+LADD+FLSH` |
| `69` | `tSOL/tk190` | `T-K` | `$928` | `125b` | `$2,508.7` | `$5.774` | `$6.272` | `$4.064` | `$6.511` | `$0.774` | `+$9.478` | `BRAT+LADD+FLSH` |
| `70` | `tSOL/kSET` | `T-K` | `$928` | `125b` | `$2,851.9` | `$5.743` | `$7.130` | `$4.620` | `$6.888` | `$0.871` | `+$10.484` | `BRAT+LADD+TRNC+FLSH` |
| `71` | `tSOL/sj153` | `T-K` | `$928` | `125b` | `$3,678.4` | `$8.466` | `$9.196` | `$5.959` | `$9.517` | `$1.128` | `+$13.983` | `BRAT+LADD+TRNC+FLSH` |
| `72` | `tSOL/bPUMP` | `T-K` | `$928` | `125b` | `$3,659.6` | `$8.422` | `$9.149` | `$9.881` | `$9.314` | `$1.087` | `+$18.017` | `BRAT+LADD+CARY+BSKT+FLSH` |
| `73` | `tSOL/bLNG3` | `T-P` | `$584` | `250b` | `$3,725.7` | `$7.503` | `$9.314` | `$6.036` | `$9.310` | `$1.193` | `+$13.465` | `BRAT+LADD+PERP+FLSH` |
| `74` | `tSOL/bSHT3` | `T-P` | `$584` | `250b` | `$3,725.7` | `$7.503` | `$9.314` | `$6.036` | `$9.310` | `$1.193` | `+$13.465` | `BRAT+LADD+PERP+FLSH` |
| `75` | `tSOL/pmAMM` | `T-P` | `$584` | `125b` | `$4,235.1` | `$5.684` | `$10.588` | `$6.861` | `$12.937` | `$3.509` | `+$10.117` | `BRAT+LADD+PMAM+FLSH` |
| `76` | `tUSDC/t2USD` | `T-T` | `$344` | `125b` | `$42.9` | `$0.099` | `$0.043` | `$0.000` | `$0.092` | `$0.014` | `+$0.050` | `BRAT+LADD+FLSH` |
| `77` | `tUSDC/tk153` | `T-K` | `$928` | `125b` | `$868.7` | `$1.999` | `$2.172` | `$1.407` | `$2.237` | `$0.264` | `+$3.220` | `BRAT+LADD+CARY+FLSH` |
| `78` | `tUSDC/tk190` | `T-K` | `$928` | `125b` | `$444.9` | `$1.024` | `$1.112` | `$0.721` | `$1.155` | `$0.137` | `+$1.581` | `BRAT+LADD+CARY+FLSH` |
| `79` | `tUSDC/kSET` | `T-K` | `$928` | `125b` | `$208.8` | `$0.421` | `$0.522` | `$0.338` | `$0.504` | `$0.064` | `+$0.748` | `BRAT+LADD+CARY+TRNC+FLSH` |
| `80` | `tUSDC/sj153` | `T-K` | `$928` | `125b` | `$1,573.5` | `$3.621` | `$3.934` | `$2.549` | `$4.071` | `$0.483` | `+$5.912` | `BRAT+LADD+CARY+TRNC+FLSH` |
| `81` | `tUSDC/bPUMP` | `T-K` | `$928` | `125b` | `$542.5` | `$1.249` | `$1.356` | `$1.465` | `$1.381` | `$0.161` | `+$2.577` | `BRAT+LADD+CARY+BSKT+FLSH` |
| `82` | `tUSDC/bLNG3` | `T-P` | `$584` | `250b` | `$3,725.7` | `$7.503` | `$9.314` | `$6.036` | `$9.310` | `$1.193` | `+$13.465` | `BRAT+LADD+PERP+FLSH` |
| `83` | `tUSDC/bSHT3` | `T-P` | `$584` | `250b` | `$3,725.7` | `$7.503` | `$9.314` | `$6.036` | `$9.310` | `$1.193` | `+$13.465` | `BRAT+LADD+PERP+FLSH` |
| `84` | `tUSDC/pmAMM` | `T-P` | `$584` | `125b` | `$1,349.5` | `$1.811` | `$3.374` | `$2.186` | `$4.123` | `$1.118` | `+$3.171` | `BRAT+LADD+PMAM+FLSH` |
| `85` | `t2USD/tk153` | `T-K` | `$928` | `125b` | `$870.6` | `$2.004` | `$2.177` | `$1.410` | `$2.242` | `$0.265` | `+$3.227` | `BRAT+LADD+CARY+FLSH` |
| `86` | `t2USD/tk190` | `T-K` | `$928` | `125b` | `$446.6` | `$1.028` | `$1.117` | `$0.724` | `$1.159` | `$0.138` | `+$1.588` | `BRAT+LADD+CARY+FLSH` |
| `87` | `t2USD/kSET` | `T-K` | `$928` | `125b` | `$210.9` | `$0.425` | `$0.527` | `$0.342` | `$0.509` | `$0.064` | `+$0.755` | `BRAT+LADD+CARY+TRNC+FLSH` |
| `88` | `t2USD/sj153` | `T-K` | `$928` | `125b` | `$1,575.3` | `$3.625` | `$3.938` | `$2.552` | `$4.075` | `$0.483` | `+$5.919` | `BRAT+LADD+CARY+TRNC+FLSH` |
| `89` | `t2USD/bPUMP` | `T-K` | `$928` | `125b` | `$545.0` | `$1.254` | `$1.363` | `$1.472` | `$1.387` | `$0.162` | `+$2.588` | `BRAT+LADD+CARY+BSKT+FLSH` |
| `90` | `t2USD/bLNG3` | `T-P` | `$584` | `250b` | `$3,725.7` | `$7.503` | `$9.314` | `$6.036` | `$9.310` | `$1.193` | `+$13.465` | `BRAT+LADD+PERP+FLSH` |
| `91` | `t2USD/bSHT3` | `T-P` | `$584` | `250b` | `$3,725.7` | `$7.503` | `$9.314` | `$6.036` | `$9.310` | `$1.193` | `+$13.465` | `BRAT+LADD+PERP+FLSH` |
| `92` | `t2USD/pmAMM` | `T-P` | `$584` | `125b` | `$1,351.9` | `$1.814` | `$3.380` | `$2.190` | `$4.130` | `$1.120` | `+$3.176` | `BRAT+LADD+PMAM+FLSH` |
| `93` | `tk153/tk190` | `K-K` | `$653` | `125b` | `$835.7` | `$1.923` | `$2.089` | `$2.256` | `$2.189` | `$0.261` | `+$3.994` | `BRAT+LADD+FLSH` |
| `94` | `tk153/kSET` | `K-K` | `$653` | `125b` | `$616.1` | `$1.241` | `$1.540` | `$1.663` | `$1.503` | `$0.191` | `+$2.854` | `BRAT+LADD+TRNC+FLSH` |
| `95` | `tk153/sj153` | `K-K` | `$653` | `125b` | `$415.0` | `$0.955` | `$1.037` | `$1.120` | `$1.084` | `$0.129` | `+$1.943` | `BRAT+LADD+TRNC+FLSH` |
| `96` | `tk153/bPUMP` | `K-K` | `$653` | `125b` | `$445.0` | `$1.024` | `$1.112` | `$1.682` | `$1.157` | `$0.138` | `+$2.575` | `BRAT+LADD+CARY+BSKT+FLSH` |
| `97` | `tk153/bLNG3` | `K-P` | `$756` | `250b` | `$2,446.3` | `$4.926` | `$6.116` | `$6.605` | `$6.088` | `$0.780` | `+$11.459` | `BRAT+LADD+PERP+FLSH` |
| `98` | `tk153/bSHT3` | `K-P` | `$756` | `250b` | `$3,899.5` | `$7.853` | `$9.749` | `$10.529` | `$9.705` | `$1.243` | `+$18.326` | `BRAT+LADD+PERP+FLSH` |
| `99` | `tk153/pmAMM` | `K-P` | `$756` | `125b` | `$432.8` | `$0.581` | `$1.082` | `$1.169` | `$1.322` | `$0.353` | `+$1.423` | `BRAT+LADD+PMAM+FLSH` |
| `100` | `tk190/kSET` | `K-K` | `$653` | `125b` | `$503.9` | `$1.015` | `$1.260` | `$1.360` | `$1.236` | `$0.158` | `+$2.312` | `BRAT+LADD+TRNC+FLSH` |
| `101` | `tk190/sj153` | `K-K` | `$653` | `125b` | `$1,470.0` | `$3.383` | `$3.675` | `$3.969` | `$3.850` | `$0.460` | `+$7.090` | `BRAT+LADD+TRNC+FLSH` |
| `102` | `tk190/bPUMP` | `K-K` | `$653` | `125b` | `$541.9` | `$1.247` | `$1.355` | `$2.048` | `$1.419` | `$0.170` | `+$3.144` | `BRAT+LADD+CARY+BSKT+FLSH` |
| `103` | `tk190/bLNG3` | `K-P` | `$756` | `250b` | `$3,647.6` | `$7.345` | `$9.119` | `$9.848` | `$9.133` | `$1.171` | `+$17.081` | `BRAT+LADD+PERP+FLSH` |
| `104` | `tk190/bSHT3` | `K-P` | `$756` | `250b` | `$3,647.6` | `$7.345` | `$9.119` | `$9.848` | `$9.133` | `$1.171` | `+$17.081` | `BRAT+LADD+PERP+FLSH` |
| `105` | `tk190/pmAMM` | `K-P` | `$756` | `125b` | `$1,346.3` | `$1.807` | `$3.366` | `$3.635` | `$4.113` | `$1.071` | `+$4.595` | `BRAT+LADD+PMAM+FLSH` |
| `106` | `kSET/sj153` | `K-K` | `$653` | `125b` | `$1,179.2` | `$2.375` | `$2.948` | `$3.184` | `$2.885` | `$0.367` | `+$5.535` | `BRAT+LADD+TRNC+FLSH` |
| `107` | `kSET/bPUMP` | `K-K` | `$653` | `125b` | `$292.6` | `$0.589` | `$0.731` | `$1.106` | `$0.714` | `$0.091` | `+$1.657` | `BRAT+LADD+CARY+BSKT+TRNC+FLSH` |
| `108` | `kSET/bLNG3` | `K-P` | `$756` | `250b` | `$3,830.0` | `$6.611` | `$9.575` | `$10.341` | `$8.913` | `$1.223` | `+$17.514` | `BRAT+LADD+PERP+TRNC+FLSH` |
| `109` | `kSET/bSHT3` | `K-P` | `$756` | `250b` | `$3,830.0` | `$6.611` | `$9.575` | `$10.341` | `$8.913` | `$1.223` | `+$17.514` | `BRAT+LADD+PERP+TRNC+FLSH` |
| `110` | `kSET/pmAMM` | `K-P` | `$756` | `125b` | `$1,023.8` | `$1.031` | `$2.560` | `$2.764` | `$3.007` | `$0.965` | `+$3.248` | `BRAT+LADD+TRNC+PMAM+FLSH` |
| `111` | `sj153/bPUMP` | `K-K` | `$653` | `125b` | `$869.4` | `$2.001` | `$2.174` | `$3.286` | `$2.271` | `$0.271` | `+$5.104` | `BRAT+LADD+CARY+BSKT+TRNC+FLSH` |
| `112` | `sj153/bLNG3` | `K-P` | `$756` | `250b` | `$1,919.1` | `$3.865` | `$4.798` | `$5.182` | `$4.793` | `$0.614` | `+$8.952` | `BRAT+LADD+PERP+TRNC+FLSH` |
| `113` | `sj153/bSHT3` | `K-P` | `$756` | `250b` | `$3,747.4` | `$7.546` | `$9.368` | `$10.118` | `$9.359` | `$1.200` | `+$17.574` | `BRAT+LADD+PERP+TRNC+FLSH` |
| `114` | `sj153/pmAMM` | `K-P` | `$756` | `125b` | `$694.0` | `$0.931` | `$1.735` | `$1.874` | `$2.120` | `$0.558` | `+$2.320` | `BRAT+LADD+TRNC+PMAM+FLSH` |
| `115` | `bPUMP/bLNG3` | `K-P` | `$756` | `250b` | `$4,325.7` | `$8.711` | `$10.814` | `$16.351` | `$10.671` | `$1.364` | `+$25.105` | `BRAT+LADD+CARY+PERP+BSKT+FLSH` |
| `116` | `bPUMP/bSHT3` | `K-P` | `$756` | `250b` | `$4,325.7` | `$8.711` | `$10.814` | `$16.351` | `$10.671` | `$1.364` | `+$25.105` | `BRAT+LADD+CARY+PERP+BSKT+FLSH` |
| `117` | `bPUMP/pmAMM` | `K-P` | `$756` | `125b` | `$937.0` | `$1.257` | `$2.342` | `$3.542` | `$2.862` | `$0.790` | `+$4.180` | `BRAT+LADD+CARY+BSKT+PMAM+FLSH` |
| `118` | `bLNG3/bSHT3` | `P-P` | `$688` | `250b` | `$4,135.7` | `$7.139` | `$12.407` | `$11.166` | `$10.241` | `$1.310` | `+$20.381` | `BRAT+LADD+PERP+FLSH` |
| `119` | `bLNG3/pmAMM` | `P-P` | `$688` | `250b` | `$3,503.9` | `$3.527` | `$8.760` | `$9.461` | `$10.292` | `$3.134` | `+$11.364` | `BRAT+LADD+PERP+PMAM+FLSH` |
| `120` | `bSHT3/pmAMM` | `P-P` | `$688` | `250b` | `$4,416.2` | `$4.445` | `$11.041` | `$11.924` | `$12.972` | `$3.950` | `+$14.347` | `BRAT+LADD+PERP+PMAM+FLSH` |

