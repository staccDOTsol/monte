# Dual-+EV arbitrage incentive blueprint

> Provenance. Author: Jarett Dunn ([staccDOTsol](https://github.com/staccDOTsol), [@staccoverflow](https://x.com/staccoverflow)).
> Machine: MacBook Pro, user `stacc`, LocalHostName `Jaretts-MacBook-Pro` (inventory mac1, sweep 2026-12-09).
> Original path: `~/.gemini/antigravity/scratch/kash-longtail-stack/research/arb-incentives/ARB_INCENTIVE_BLUEPRINT.md`.
> Git: the stack was not a repository (0 commits, no remote).
> The runnable simulations are `research/kash/arb-incentives/sim/sim_dual_ev.py` and `sim_nxn_induction.py`.
> `CREATOR_40_AUDIT.json` is a live telemetry snapshot and was not committed. Suite 5 in the simulation therefore uses a structural calibration; its dollar path differs from the historical table below. Suites 1 through 4 matched this note on the 2026-12-09 run.
> Absolute machine paths in the source were rewritten to file names.

> **Core Open-Alpha Thesis:** In the ultimate sacrifice, every reproducible edge across this stack is discovered, extended, machine-checked in Lean 4 (0 `sorry`), and open-sourced on purpose. Instead of hoarding private alpha on bounded personal capital, we publish the exact math, Lean proofs, Jupiter/OKX router adapters, live arb-beacon feeds, and `0x81` `TransactionV1` 4KB execution kits for free so external searchers, aggregators, and bots race across every single one of our fee surfaces. Searchers keep the arbitrage edge; our open fee surfaces capture the volume, creator fees, and permanent supply burn.

All quantitative numbers in this blueprint are verified to bit-exact integer precision by `sim_dual_ev.py` (importing `kash_exact.py` and live slot `478758341` mainnet state from `CREATOR_40_AUDIT.json`), paired with the complete `N x N` Active Induction analysis in `NXN_INDUCTION_MATRIX.md` and `sim_nxn_induction.py`, the unified Rust aggregator adapter in `jupiter_okx_monolith_adapter.rs`, and the dry-run TypeScript searcher kit + SSE beacon in `arb_beacon_and_bot.ts`.

Reproduce every table and assertion offline (strictly read-only, zero keys, zero mainnet writes):

```bash
python3 research/arb-incentives/sim/sim_dual_ev.py
python3 research/arb-incentives/sim/sim_nxn_induction.py
```

## 1. Fundamental Economics: The Dual-+EV Equilibrium Condition

Attracting sustained external searcher capital (Jupiter Metis V8, OKX Web3 DEX Router, DFlow, Titan, Jito/Triton MEV searchers, and independent market-making bots) requires satisfying **two strict inequalities simultaneously** on every fee surface:

1. **Searcher Participation Constraint (Arber Net Profit > 0):**
   $$\Pi_{\text{arb}}^*(q^*) = \text{GrossEdge}(q^*) - \text{ProtocolFees}(q^*) - \text{PriceImpact}(q^*) - G_{\text{tx+tip}} > 0$$
   For a linear-impact pool or 3-pool cascade triangle of depth $D$, shock $r$, per-unit friction $c_{\text{eff}}$, optional capped-edge incentive $\delta_{\text{edge}}$, and fixed gas + Jito tip $G$:
   $$q^*_{\text{tri}} = \frac{D(r + \delta_{\text{edge}} - c_{\text{eff}})}{3}, \qquad \Pi_{\text{arb}}^* = \frac{D(r + \delta_{\text{edge}} - c_{\text{eff}})^2}{6} - G > 0 \iff r + \delta_{\text{edge}} > c_{\text{eff}} + \sqrt{\frac{6 G}{D}}.$$
2. **Protocol / Creator / LP Solvency & Yield Constraint (Consolidated Net PnL > 0):**
   $$\text{NetPnL}_{\text{proto}} = \text{Creator/SwapFees} + \text{TransferBurn} - \text{LVR} - \text{Rebates/Bounties} > 0$$
   For complete-graph `toro-kSH` cascades (`M` families, `n` wrappers per family, `m = n + 1`, `alpha = 4`, `beta = 5 m^2 - 4`, per `Cascades/NetLedger.lean:73`):
   $$\text{NetPnL}_{\text{proto}} > 0 \iff \varepsilon_{\text{eff}} = \frac{Q_M}{S_M} < 2\left(\frac{4 n}{n + 1} f + \left(5 - \frac{4}{(n + 1)^2}\right)\phi - \delta_{\text{norm}}\right).$$
3. **Closed-System Conservation Honesty (`Cascades/CompoundingAndLimits.lean:277`):**
   In any closed finite-resource system with zero exogenous flow ($\sum_i \Delta R_i = 0$), it is mathematically impossible for all participants to earn positive underlying reserves simultaneously (`no_strictly_positive_closed_system`). Therefore **zero wash-trading self-bleed** is permitted. Every Dual-+EV flow below is powered strictly by genuine exogenous sources: real-world event/price shocks, L1-vs-L2 curve geometry differences, external crypto volatility (`SOL`, `wBTC`, `ETH`), post-freeze time preference, or permissionless protocol state transitions.

## 2. Master Dual-+EV Surface-by-Surface Matrix (All 10 Fee Surfaces)

All ten fee surfaces in the unified 10-module monolith (`KshPro1111111111111111111111111111111111111`, 1-byte module prefixes `0x01..0x0A`) plus Kash Primary (`Jr8Bd8efPfNYHW65vZrVzeLbYkzy1oo3QB3i8cYdDcy`) are verified simultaneously Dual-+EV in `sim_dual_ev.py` Suite 1 (`G = $0.05` atomic bundle cost, `$0.10` cross-chain):

| # | Fee Surface (Module) | Exact Arber / Keeper Profit Formula | Exact Protocol / Creator / LP Net PnL Formula | Calibrated Sweet Spot | Verified Arber Net (ROI) | Verified Proto Net | Choke / Failure Mode |
| -: | :- | :- | :- | :- | -: | -: | :- |
| 1 | **Kash Primary Creator Markets** (`40` live markets, `90 bps` creator) | $N - C_{\text{Kash}}(q_u) - C_{\text{ext}}(N) - G$ locked at $t_f - 2\text{ slots}$; `W5` split-sell gains $1 - \alpha^{1-\phi_s} - (1-\phi_s)(1-\alpha)$ | $0.0090 \cdot V_{\text{ext}} + 0.0010 \cdot V_{\text{ext}}$ (0 protocol LVR on L2 parimutuel reserve; `50 bps` sell fee raises $\lambda$) | `n = 5..10`, Template `5/12/13`, `$20` seed + creator `kSET` depth, `W5` `K=8..16` | `+$325.57` (`1,497.3 bp`, `$22.4k` pool `r=1/3`) | `+$2.96` (`$2.66` creator on entry leg) | Early entry dilution (`2.38%` same-side inflow wipes static basis); Template 3 `30d` grace lockup |
| 2 | **`0x01 kash_wrap`** (`toro-kSH` PR #694 burn loops) | $\frac{D(r - 2f - 3\phi)^2}{6} - G$ (triangle) or $D(r - f - \phi)^2/2 - G$ (direct); exempt wrap/unwrap $\tau_m = 0$ | $(4 f n m + \phi(5m^2 - 4)) D S_M - \frac{D}{2} m^2 Q_M$ | `f = 20 bp`, CLMM `phi = 25 bp`, `tau_m = 0`, `max_fee = u64::MAX` (`3(f+phi)=135 < 248 bp`) | `+$0.36` (`15.4 bp` on `$233` tri leg @ `150 bp`) | `+$249.00` (`$451.50` rev less `$202.50` LVR) | Non-exempt `tau_m = 100 bp` chokes (`360 > 248 bp`); `phi = 0` loses to LVR; low T22 `max_fee` cap saturates burn |
| 3 | **`0x02 kash_tranche`** (`sKSH`+`jKSH` & `kSET` parity) | $\frac{D(\Delta_{\text{parity}} - f - \phi)^2}{2} - G$ with `0 bp` mint/merge inside `kash_tranche` | $(f + \phi) \cdot q^*$ (0 vault LVR; parity restoration reduces secondary pool IL) | `0 bp` split/merge fee, `f = 20 bp` `toro-kSH` + `phi = 25 bp` CLMM; `kSET` `95%` LTV floor | `+$1.05` (`50.1 bp` on `150 bp` parity gap) | `+$0.94` (`0.00` vault LVR) | Charging non-zero tranche mint/merge fees double-taxes parity arbs and breaks `sKSH+jKSH = kSH` peg |
| 4 | **`0x03 kash_lending`** (`0 bp` flash-arb + freeze-cliff liq) | Flash: $\frac{D(r - f_s - \gamma)^2}{2} - G$ at $\gamma = 0$; Liq: $R_{\text{debt}}(1 + b_{\text{liq}})(1 - c_{\text{W5}}) - R_{\text{debt}} - G$ | Flash: $f_s q^*(0) > (f_s + \gamma) q^*(\gamma)$ iff $r < 2 f_s + \gamma$; Liq: `100 bp` sell fee + `0` bad debt | `gamma = 0 bp` (sysvar-gated on `>= 2` fee surfaces); `liq_bonus = 500 bp` (`>= t22_fee + 100 bp`) | `+$36.83` (`368.3 bp` on `$1k` liq via `W5` `K=8`) | `+$13.12` (`0` bad debt + $\lambda$ lift) | Charging `9 bp` flash fee cuts volume `-21%..-29%`; `liq_bonus <= t22_fee` stalls liquidations into bad debt |
| 5 | **`0x04 kash_perp`** (Funding arb, `FeeLever`, `SlotRef`, `stacc-ladder`) | $Q_{\text{not}}(\text{basis} + \delta_{\text{edge}} - \phi_{\text{calm}} - \phi_{\text{hedge}}) - G$ at `SlotRef = 0 bp` (`n = 1`) | $Q_{\text{not}}(\phi_{\text{calm}} + \phi_{\text{hedge}} - \delta_{\text{edge}})$ + skew LVR elimination | `Balanced` `FeeLever` (`10 bp` calm -> `250 bp` storm), `SlotRef = 0 bp` on first slot trade, `delta_edge = 5 bp` skew-reducing bait | `+$49.95` (`50.0 bp` on `$10k` basis trade) | `+$30.00` (`$35` fee less `$5` bait) | Setting `SlotRef > 0` on first trade penalizes honest arbers; un-capped bait without skew check enables wash-harvest |
| 6 | **`0x05 kash_blender_bridge`** (`delta-LP`, `toro2USDC` JIT, `handle_graph`) | Direct `D(eps - f - phi)^2/2 - G` + `+780..+1,398 bp` `toro2USDC` idle yield boost | 4-stage `K_N` net PnL (`eps_be = 334.4 bp > 248 bp`) + Orca CLMM recenter fees | `M >= 4` families, `kappa = 20.37x` (`+/-250 bp`), `toro2USDC` JIT unwrap (`84.8%` idle stays wrapped), `s in [0.1, 0.5]` POL | `+$1.55` (`19.4 bp` on `85 bp` pair shock) | `+$190.83` (`$255.85` rev less `$65.03` LVR) | Over-concentrating past `s > 0.50` shrinks `D_eff = s(1-s)W`; holding CLMM through binary freeze triggers jump LVR |
| 7 | **`0x06 kash_longtail`** (`carry`, `cancel_opt`, `bKSH`, `pigeonhole`) | `bKSH`: $Q(\text{NAV}_{\text{prem}} - 100\text{bp} - \phi_{\text{sec}}) - G$; `carry`: Dutch tick `d(t)` APR; `cancel`: `100%` isolated escrow | `bKSH`: `90 bp` creator fee across all `12..16` constituent Kash markets; `cancel`: `0` principal dilution | `12`-leg `bKSH-PUMP` in `1` `0x81` tx (`2,890 B`); `carry` linear auction `100..500 bp` (`#1185` Dec 31); `cancel` `100%` isolated bounty | `+$10.95` (`54.7 bp` on `$2k` `bKSH-PUMP` arb) | `+$25.00` (`$18` creator across 12 legs + `$5` LP) | Multi-tx legacy splits kill `12`-leg `bKSH` profitability via cross-slot drift; fractional dispute insurance defaults on cluster correlation |
| 8 | **`0x07 toro_protocol`** (PR #694 floor, `60/40` POL, PR #4 router, `ngu-crank`) | Cranker: `tip_bps * H_withheld - G`; DEX arber captures wave-2 floor jump `b/(1-b) - c_edge` | `(1 - tip_bps) * H_withheld` permanent burn (`60%` burn / `40%` PDA POL depth) + PR #4 router flow | `tip_bps = 50..100 bp` of withheld harvest (`$5` tip on `$500` harvest); `0 bp` PR #4 base fee + `SlotRef` spam guard | `+$4.95` (`99x` return on `$0.05` tx cost) | `+$495.00` permanent burn + wave-2 DEX volume | Zero cranker tip leaves withheld fees unharvested and stalls floor appreciation; excessive PR #4 base fee loses aggregator routing |
| 9 | **`0x08..0x0A blender_*`** (Funding vaults, `VenueBank`, Gaussian `pm-AMM`) | $N - C_{\text{Kash}}(q_u) - C_{\text{pmAMM}}(N) - G$ locked at $t_f - 2\text{ slots}$; `crank_rebalance` keeper bounty | Kash `100 bp` buy fee + Gaussian `pm-AMM` `50 bp` fee + convexity spread above terminal fair value | `pm-AMM` `fee_bps = 50`, dynamic $L(t) = L_0\sqrt{(T-t)/T_0}$, `$5` keeper rebalance bounty | `+$300.17` (`1,364.5 bp` locked ROI @ `r=1/3`) | `+$32.11` (`$2.96` Kash + `$29.15` pm-AMM) | Unhedged `pm-AMM` near expiry without $L(t)$ time decay leaks LVR; mis-worded oracle predicates break cross-venue lock |
| 10 | **Off-Chain Rails** (`x402`, free SSE beacon, `xgas` 4663 / XSwap V2, `0x81`) | Solver: $Q(\Delta_{\text{RH}} - 61\text{bp}_{\text{XSwap}} - \phi_{\text{Sol}}) - G_{\text{2chain}}$; `0x81` saves `(K-1)*G` + slot drift | XSwap V2 (`1 bp` burn + `10 bp` site + `50 bp` proto = `61 bp`) + Solana `kSET` / CLMM volume | Free zero-auth SSE arb-beacon (monetize volume, not signals!); `x402` only for custom heavy compute; `0x81` `4,096 B` default | `+$46.90` (`93.8 bp` on `$5k` Robinhood 4663 arb) | `+$43.00` (`$30.50` XSwap + `$12.50` Sol CLMM) | Paywalling basic arb quotes behind `x402` blocks bot discovery and destroys `90 bp` creator fee velocity (`56.6x` worse!) |

## 3. Verified Quantitative Proof Tables (`sim_dual_ev.py`)

### 3A. Fee Calibration & Exact Tax-Choke Cliffs (`Suite 2`, `D = $200,000`, `r = 150 bps`, `n_wrap = 2`)

From `Cascades/FullDynamics.lean:184` (`tax_choke_threshold`) and `Cascades/NetLedger.lean:73,104` (`singleShockNetPnL_pos_iff`, `burnOnly_permanent_shock_neg`), secondary fees sit inside a narrow **Dual-+EV corridor**: too low on `phi` loses to LVR; too high on `f + phi` or any non-exempt `tau_m` chokes execution below Kash's `248.005 bps` outer band:

| `f` (bps) | `phi` (bps) | `tau_m` (bps) | `3 * c_sup` (bps) | `3 * (f + phi)` (bps) | Inside `248 bp` Band? | Arber Opt `q*` | Arber Net | Cascade `eps_be` | Protocol Net | Dual-+EV? | Diagnosis |
| -: | -: | -: | -: | -: | :-: | -: | -: | -: | -: | :-: | :- |
| `5.0` | `0.0` | `0.0` | `15.0` | `15.0` | YES | `$933.3` | `+$6.48` | `26.7 bp` | `-$166.50` | NO | Burn-only fails (`burnOnly_permanent_shock_neg`) |
| `15.0` | `0.0` | `0.0` | `45.0` | `45.0` | YES | `$800.0` | `+$4.75` | `80.0 bp` | `-$94.50` | NO | Burn-only loses whenever shock `> 8f` |
| `10.0` | `15.0` | `0.0` | `30.0` | `75.0` | YES | `$566.7` | `+$2.36` | `190.0 bp` | `+$54.00` | **YES** | High arber ROI, moderate LVR shield |
| `15.0` | `20.0` | `0.0` | `45.0` | `105.0` | YES | `$400.0` | `+$1.15` | `262.2 bp` | `+$151.50` | **YES** | Strong balance; `eps_be` clears full Kash band |
| **`20.0`** | **`25.0`** | **`0.0`** | **`60.0`** | **`135.0`** | **YES** | **`$233.3`** | **`+$0.36`** | **`334.4 bp`** | **`+$249.00`** | **YES** | **Global sweet spot (`eps_be > 248 bp` + positive arber clear)** |
| `25.0` | `30.0` | `0.0` | `75.0` | `165.0` | YES | `$0.0` | `$0.00` | `406.7 bp` | `$0.00` | NO | Triangle `c_eff = 140 bp` fails gas hurdle at `150 bp` shock |
| `45.0` | `40.0` | `0.0` | `135.0` | `255.0` | **CHOKE** | `$0.0` | `$0.00` | `604.4 bp` | `$0.00` | NO | Exceeds Kash's entire `248.005 bp` outer band |
| `20.0` | `25.0` | `100.0` | `360.0` | `435.0` | **CHOKE** | `$0.0` | `$0.00` | `334.4 bp` | `$0.00` | NO | Non-exempt Kash wrap chokes support restoration (`360 > 248 bp`) |

### 3B. Sovereign Share POL Sizing (`Suite 2`, `W = $1,000,000`, `r = 100 bps`, `f = 20 bps`, `phi = 25 bps`)

By `Cascades/CompoundingAndLimits.lean:213,227` (`sovereign_share_effectiveDepth`, `sovereign_share_max_at_half`), allocating sovereign share $s \in (0, 1)$ of total market depth $W$ yields effective harmonic depth $D_{\text{eff}}(s) = s(1 - s)W$ and small-pool yield retention $1 - s$:

| Sovereign Share `s` | Internal `D_int` | External `D_ext` | Effective `D_eff` | Yield Retention `1 - s` | Arber Opt `q*` | Arber Net | Burn Rev / Shock | Relative Volume vs `s = 10%` |
| -: | -: | -: | -: | -: | -: | -: | -: | -: |
| `5%` | `$50.0k` | `$950.0k` | `$47.5k` | `95.0%` | `$261.25` | `+$0.668` | `$0.522` | `0.53x` |
| **`10%`** | **`$100.0k`** | **`$900.0k`** | **`$90.0k`** | **`90.0%`** | **`$495.00`** | **`+$1.311`** | **`$0.990`** | **`1.00x` (Max Capital Efficiency)** |
| `25%` | `$250.0k` | `$750.0k` | `$187.5k` | `75.0%` | `$1,031.25` | `+$2.786` | `$2.062` | `2.08x` |
| **`50%`** | **`$500.0k`** | **`$500.0k`** | **`$250.0k`** | **`50.0%`** | **`$1,375.00`** | **`+$3.731`** | **`$2.750`** | **`2.78x` (`25/9x`, Unique Global Max)** |
| `75%` | `$750.0k` | `$250.0k` | `$187.5k` | `25.0%` | `$1,031.25` | `+$2.786` | `$2.062` | `2.08x` (Over-concentrated!) |
| `90%` | `$900.0k` | `$100.0k` | `$90.0k` | `10.0%` | `$495.00` | `+$1.311` | `$0.990` | `1.00x` (Wastes `9x` capital for `s=10%` vol) |

**Operational Rule:** Target `s = 10%..25%` when capital-constrained (retaining `75%..90%` of idealized APR per dollar of POL), and **never exceed `s = 50%`** on any pair. Beyond `s = 50%`, adding more internal POL strictly destroys BOTH yield per dollar AND absolute arber executable volume!

### 3C. Zero-Bps Fee-Surface Flash-Arb Subsidy vs 9-Bps Flash Fee (`Suite 3`, `D = $100,000`, `G = $0.05`)

**Exact Flash-Laffer Theorem:** For an atomic arb routed across a fee surface $f_s > 0$ using an internal flash loan from `0x03 kash_lending` with flash fee $\gamma \ge 0$, optimal arber size is $q^*(\gamma) = D(r - f_s - \gamma)$ and total consolidated protocol revenue is $R_{\text{tot}}(\gamma) = (f_s + \gamma) q^*(\gamma)$. Comparing $\gamma = 0$ against $\gamma_1 > 0$:
$$R_{\text{tot}}(0) - R_{\text{tot}}(\gamma_1) = D \gamma_1 (2 f_s + \gamma_1 - r) > 0 \iff r < 2 f_s + \gamma_1.$$
Thus dropping the flash loan fee from `9 bps` (standard Kamino/Aave rate) to **`0 bps` strictly gated via Solana Instructions Sysvar on touching `>= 1` protocol fee surface** increases fee-surface revenue unconditionally AND increases **total consolidated protocol revenue (even counting the foregone `9 bps` flash fee!)** on every realistic shock below `209 bps` on Kash Primary (`f_s = 100 bps`) or `99 bps` on secondary `toro-kSH` CLMMs (`f_s = 45 bps`):

| Shock `r` (Kash `100 bp`) | `q*(0 bp)` | `q*(9 bp)` | Volume Lift | Arber Net (`0 bp`) | Arber Net (`9 bp`) | Total Proto Rev (`0 bp`) | Total Proto Rev (`9 bp`) | Total Revenue Lift |
| -: | -: | -: | -: | -: | -: | -: | -: | -: |
| `112.0 bp` | `$120.0` | `$0.0` | **INF (Activated)** | `+$0.02` | `$0.00` | `$1.200` | `$0.000` | **INF (Activated)** |
| `125.0 bp` | `$250.0` | `$160.0` | `+56.2%` | `+$0.26` | `+$0.08` | `$2.500` | `$1.744` | **`+43.3%`** |
| `150.0 bp` | `$500.0` | `$410.0` | `+22.0%` | `+$1.20` | `+$0.79` | `$5.000` | `$4.469` | **`+11.9%`** |
| `180.0 bp` | `$800.0` | `$710.0` | `+12.7%` | `+$3.15` | `+$2.47` | `$8.000` | `$7.739` | **`+3.4%`** |
| `205.0 bp` | `$1,050.0` | `$960.0` | `+9.4%` | `+$5.46` | `+$4.56` | `$10.500` | `$10.464` | **`+0.3%`** |
| `230.0 bp` | `$1,300.0` | `$1,210.0` | `+7.4%` | `+$8.40` | `+$7.27` | `$13.000` | `$13.189` | `-1.4%` (Above `209 bp` bound) |

**10,000-Shock Monte Carlo Lift (`Suite 3`):**
- **Kash Primary (`f_s = 100 bp`, `r ~ N(135 bp, 30 bp)`):** Clears rise from `7,050` to `7,979 / 10k`, Volume Lift = **`+26.95%`**, Total Consolidated Revenue Lift = **`+16.47%`**.
- **Secondary `toro-kSH` CLMM (`f_s = 45 bp`, `r ~ N(70 bp, 22 bp)`):** Clears rise from `6,155` to `7,546 / 10k`, Volume Lift = **`+40.87%`**, Total Consolidated Revenue Lift = **`+17.39%`**.

### 3D. `0x81` `TransactionV1` 4KB Atomic Bundle vs Legacy Multi-Tx Overhead (`Suite 4`)

Packing `K` interdependent arb legs into ONE unsigned SIMD-0385 `0x81` `TransactionV1` (`<= 4,096 B`, native folded ComputeBudget config flags `0x03 | 0x04 | 0x08 | 0x10`, deduplicated static accounts, zero Address Lookup Table setup friction) eliminates `(K - 1)` extra tx tips AND eliminates cross-slot adverse price drift (`12 bps/slot` standard deviation):

| Multi-Leg Atomic Arb Strategy | `0x81` V1 Wire Size | Legacy `v0` Size (No ALT) | Txs Needed | Fixed Gas/Tip Saved | Min Profitable Shock Drop | Cross-Slot Adverse Drift Eliminated | Extra Verified Edge |
| :- | -: | -: | :-: | -: | -: | -: | :- |
| **4-Stage `toro-kSH` Cascade** (`K = 4` swaps + `harvest_and_burn`) | **`1,242 B`** (`<= 4096`) | `1,285 B` (`> 1232`) | `2 -> 1` | `$0.05` | `-2.93 bp` | **`$12.00`** (`$10k` size) | Zero unhedged intermediate inventory |
| **16-Chunk `W5` Split-Sell** (`K = 16` Kash `sell` CPIs) | **`1,354 B`** (`<= 4096`) | `1,386 B` (`> 1232`) | `2 -> 1` | `$0.05` | `-4.14 bp` | **`$108.00`** (`$90k` size) | **`+35.76 bp` (`+$314.73`) exact `W5` self-rebate** |
| **12-Leg `bKSH-PUMP` NAV Arb** (`K = 12` Kash buys + `BASKET_MINT`) | **`2,890 B`** (`<= 4096`) | `2,925 B` (`> 1232`) | `3 -> 1` | `$0.10` | `-14.64 bp` | **`$3.39`** (`$2k` size) | **Atomically revives 7 dormant `$0`-vol markets** |

### 3E. Open Arb-Beacon Searcher-Competition Effect on the 40 Live Creator Markets (`Suite 5`)

Anchored on live Solana mainnet slot `478758341` (`CREATOR_40_AUDIT.json`: `40` live markets, `15` active / `25` dormant at `$0` volume, `$1,104.86` total reserves, `$7,112.69` cumulative volume, `$64.01` estimated creator fees at `90 bps`, `$735.99` deficit / `$81,776.20` break-even volume remaining):

| External Searcher Adoption Regime | Active Markets | Discovery Friction `c_disc` | Daily External Volume | Creator `90 bps` / Day | Creator `90 bps` / Month | Days to Recover `$800` Seeds |
| :- | :-: | -: | -: | -: | -: | -: |
| `0`: Baseline (No Beacon, No Aggregator Adapter) | `15 / 40` | `80.0 bp` | `$211.7` | `$1.91` | `$57.16` | `386.3 d` |
| `1`: Private Solo Bot (`$500` self capital) | `18 / 40` | `44.0 bp` | `$498.6` | `$4.49` | `$134.63` | `164.0 d` |
| `2`: 5 External Bots + Jupiter/OKX Adapter | `28 / 40` | `16.0 bp` | `$1,902.7` | `$17.12` | `$513.73` | `43.0 d` |
| `3`: 15 Bots + Free SSE Arb-Beacon + `bKSH` Baskets | `36 / 40` | `6.2 bp` | `$4,919.3` | `$44.27` | `$1,328.22` | `16.6 d` |
| **`4`: 50 Searchers + Jup/OKX + `0 bp` Flash + `N x N`** | **`40 / 40`** | **`2.0 bp`** | **`$10,496.2`** | **`$94.47`** | **`$2,833.97`** | **`7.8 d`** |

**Open-Beacon Dominance Proof:** Running a free SSE arb-beacon (`~$2/mo` static edge worker) attracting 50 competing searchers nets **`$2,831.97/mo`** in zero-inventory-risk `90 bps` creator fees, beating private solo alpha trading on bounded `$500` capital (`$50/mo` at `10%/mo` alpha) by **`56.6x`** while cutting portfolio break-even from **`386.3 days` to `7.8 days`**.

### 3F. Self-Funding Keeper / Cranker Bounty Solvency (`Suite 6`)

Every permissionless crank across the monolith satisfies $G_{\text{gas}} < T_{\text{tip}} \le S_{\text{surplus}}$ so keepers earn immediate risk-free profit while vault backing remains `>= 100.00%` of liabilities:

| Permissionless Crank | Available Surplus | Keeper Tip | Gas + Jito | Keeper Net | Post-Tip Vault Solvency |
| :- | -: | -: | -: | -: | -: |
| `0x01 kash_wrap::HARVEST_AND_BURN_FEES` (`1%` tip) | `$500.00` | `$5.00` | `$0.05` | **`+$4.95`** | **`100.50%`** |
| `0x03 kash_lending::CRANK_LIQUIDATE` (`500 bp` bonus) | `$50.00` | `$36.85` | `$0.05` | **`+$36.80`** | **`101.31%`** |
| `0x04 kash_perp::CRANK_REBALANCE_POOL` (`10 bp` tip) | `$250.00` | `$5.00` | `$0.05` | **`+$4.95`** | **`100.49%`** |
| `0x06 kash_longtail::CANCEL_OPT_TRIGGER` (`100%` isolated escrow) | `$10.00` | `$10.00` | `$0.01` | **`+$9.99`** | **`100.00%`** |
| `0x06 kash_longtail::CARRY_FILL_RFQ` (`250 bp` Dutch tick) | `$250.00` | `$25.00` | `$0.05` | **`+$24.95`** | **`102.31%`** |

## 4. Cardinal Rule & Mandatory Solvency Split: Renounced-Mint Companion POL Hubs (`CompanionPolMint`)

To maximize routable `N x N` liquidity across Jupiter/OKX at **zero initial USD/SOL quote capital** while strictly preserving Lean 4 `VaultSolvency`, every SPL / Token-2022 mint in the stack obeys a **hard binary solvency split** (`Suite 7`):

1. **Class A (1:1 Backed Redeemable Receipt Mints: `kSH`, `toro-kSH`, `sKSH`, `jKSH`, `kSET`, `bKSH`, `pKSH`, `bLONG-Lx`, `bSHORT-Lx`, `toroUSDC`, `toroSOL`):**
   - **NEVER mint unbacked free supply** and **NEVER renounce `mint_authority`**. Minting `25,000` unbacked `kSH` into a `$100,000` vault cuts real depositor NAV from `1.0000` to `0.8000` (`-20%` insolvency) and renouncing `mint_authority` permanently bricks new deposits.
   - Boost routable liquidity strictly via **JIT mint/burn routing** inside `jupiter_okx_monolith_adapter.rs` + concentrated PDA POL (`kappa = 20x..40x`).
2. **Class B (Fixed-Supply Companion / Router / Hub Token-2022 Coins, `CompanionPolMint`, modeled on `JUSTTESTIN` in `stacc-ladder` & `toro` POL):**
   - Mint the entire fixed supply (e.g., `1,000,000,000` units) once straight into a zero-custody PDA POL vault and **atomically invoke `SetAuthority(MintTokens, None)` + `FreezeAccount = None` in the SAME init instruction**, with immutable Token-2022 `TransferFeeConfig` (`f = 20 bps`, `transfer_fee_config_authority = None`, `max_fee = u64::MAX`).
   - Deploy **1-sided ask / tight-ladder CLMM positions** above initial tick across ALL `N` value-loaded quotes (`USDC`, `SOL`, `toroSOL`, `toro2USDC`, `toro-kSH(#1153)`, `kSET(#1153)`, `bKSH-PUMP`) for **$0.00 initial quote capital** (only ~`0.002..0.01 SOL` rent per pool!).
   - **Verified Output (`Suite 7`, `N = 7` value-loaded quotes):** Adds **`+7` direct 0-USD edges** and **`+21` 2-hop cross-quote triangles** (`$15,000/d` routed volume -> **`$37.50/d` = `$1,125/mo` collected strictly in value-loaded quotes** + **`$30.00/d` permanent companion coin burn**, with `0` backing dilution on any Class A vault!).
   - **Transitive Zero-SOL Hub Honesty (`A <-> SOL`, `B <-> SOL`, `A <-> B` -> add `C, D, ...`):** Adding renounced-mint hubs `C, D, ...` implies real transitive SOL-routable prices on Jupiter/OKX at rent-only cost, but obeys two hard mathematical ceilings from `cascades-lean`: (a) total extractable SOL across `{A, B, C, D, ...}` stays strictly bounded by real SOL inside boundary pools `A <-> SOL` and `B <-> SOL` (zero free SOL created; hubs route existing depth), and (b) 3-hop `A -> C -> B` only wins routing over direct `A -> B` if `A <-> B` is absent/shallower/staler or `C` bridges distinct value-loaded assets (`kSH_1 <-> C <-> SOL <-> D <-> kSH_2`) with total hop cost `< shock_r`. See full quantitative modeling in `NXN_INDUCTION_MATRIX.md`.

### 4B. Fee-Lever Control Matrix: Grandfathered Custom `WhirlpoolsConfig` Moat (100% Real-Time Control) & Canonical `1-bps` Steering (`Suite 8`)

Exact Solana mainnet control boundaries (Orca upgraded `whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc::initialize_config` so new config creation is **no longer permissionless**, while **grandfathering** pre-existing custom configs, turning stacc's existing 300+ grandfathered `WhirlpoolsConfig` accounts under `12Nqk2jyA3XNe3rPxAaLFixytmohnMrBfCsdwrCfWNm2` into a **non-replicable mainnet moat**):

| Fee Surface / Parameter | Controlled by Us? | Activation Cadence | External DEX Cut | Operational Role |
| :- | :-: | :- | -: | :- |
| **Grandfathered Custom Orca `WhirlpoolsConfig`** (`300+` existing mainnet configs under `12Nqk2jy...`; new `initialize_config` is gated!) | **YES (`100%`: `set_fee_rate`, `set_protocol_fee_rate` up to `25%`, `collect_protocol_fees`, custom `tick_spacing`)** | **Real-time 1-slot ratchet** (`fee_authority` delegatable to monolith PDA running `FeeLever` + `SlotReferenceFee`) | **`0.00%`** (`100%` of protocol + LP fees flow to our burn vault!) | Non-replicable moat for dynamic `N x N` CLMMs; routes Jupiter/OKX/bots via our open `jupiter_okx_monolith_adapter.rs` + `0x81` beacon! |
| **Canonical Orca `WhirlpoolsConfig`** (`2Lecsh...`, available to any external builder) | **Chosen at pool creation via `FeeTier`** (`1, 5, 30, 100, 200 bp`) | Immutable per pool after creation | `~13%` of Orca LP fee goes to Orca DAO | **Built-in Jupiter discovery & steering**: open hub pools at `1 bp` tier + `20 bp` T22 (`0.13 bp` DAO cut, `99.38%` retained!) |
| **Token-2022 `TransferFeeConfig`** | YES (if hard-capped monolith PDA `<= 50 bp`) | **2-epoch delay (~4 days)**, macro ratchet only (NOT per-slot) | **`0.00%`** (`100%` stays in burn/LP loop) | Macro transfer-burn floor engine (`f = 20 bp`, `max_fee = u64::MAX`); allowlist when PDA-capped |
| **Monolith Native Venues** (`0x07 toro`, `0x09 blender_venue`, `0x0A blender_binary`, `0x04 kash_perp`) | **YES (`100%` LP + protocol fee; 100% permissionless for any builder)** | **Real-time per-slot** (`FeeLever` + `SlotReferenceFee`) | **`0.00%`** | Permissionless 1-slot volatility ratchet & quadratic same-slot spam shield even without a grandfathered Orca config |

**Fee-Retention & Steering Verification (`sim_dual_ev.py` Suite 8):**

| Venue / Fee Configuration | Total Swap Friction | External DAO Cut | Retained by Our Loop | Fee Retention % |
| :- | -: | -: | -: | -: |
| Canonical Orca Direct (`100 bp` tier, `0 bp` T22) | `100.00 bp` | `13.00 bp` | `87.00 bp` | `87.00%` |
| Canonical Orca Direct (`30 bp` tier, `0 bp` T22) | `30.00 bp` | `3.90 bp` | `26.10 bp` | `87.00%` |
| Canonical Orca Hybrid (`25 bp` tier + `20 bp` T22) | `45.00 bp` | `3.25 bp` | `41.75 bp` | `92.78%` |
| **Canonical Orca Steered Hub (`1 bp` tier + `20 bp` T22)** | **`21.00 bp`** | **`0.13 bp`** | **`20.87 bp`** | **`99.38%`** |
| **Custom `WhirlpoolsConfig` (`25 bp` dynamic + `20 bp` T22)** | **`45.00 bp`** | **`0.00 bp`** | **`45.00 bp`** | **`100.00%` (1-Slot Ratchet!)** |
| **Monolith Native Venue (`toro`/`blender`/`perp`)** | **`20.00 bp`** | **`0.00 bp`** | **`20.00 bp`** | **`100.00%` (1-Slot Ratchet!)** |

**Dual-Rail Routing Strategy:** Use **custom `WhirlpoolsConfig`s** (0% Orca DAO cut, real-time 1-slot `set_fee_rate` + `collect_protocol_fees` straight into our burn sink) surfaced directly through our open `jupiter_okx_monolith_adapter.rs` and free `0x81` SSE arb-beacon, AND pair **canonical Orca `1 bp` hub pools + `20 bp` T22** (`99.38%` retained, `22..42 bp` 2-hop beating `100 bp` direct Orca and `248 bp` Kash Primary) so Jupiter's built-in canonical Orca scanner also auto-routes external retail flow through our hubs!

### 4C. Whole-Scope Stacc Ecosystem `V + H` Active Induction Mesh & Sunk-Cost Boundary Anchoring (`Suite 8`)

Extend the `N x N` mesh outwards across the entire stacc ecosystem by linking **Backed Value-Loaded Nodes `V`** (100% solvent, never unbacked-minted) through the **Zero-Extra-SOL Companion Hub Mesh `H = {C_1, ..., C_M}`** (`mint_authority = None`, `freeze_authority = None`, `f = 15..25 bps`, `1 bp` Orca tier, `~0.005 SOL` pool rent):

1. **Backed Value-Loaded Node Set `V`:**
   - **10-Module Monolith (`0x01..0x0A`):** `toro-kSH` (40 creator markets), `kSET`, `sKSH`/`jKSH`, `bKSH-{PUMP,GEO,AI,CRYPTO}`, `bLONG-Lx`/`bSHORT-Lx`, `toroSOL`, `toroUSDC`, `toro2USDC`, `blender_binary` `pm-AMM`, `delta-LP` receipts.
   - **Prior Solana Stacc Projects:** `ngu-crank` risk-capped LSTs, `stacSOL` / Sanctum LSTs, `safufun`, `secretsfun`, `real-world-gacha`, `kvault-anywhere` Kamino receipts, `qwencoin` / `hashfun` compute-backed coins.
   - **Cross-Chain EVM Stacc Projects (via XSwap V2 Bonded Solvers):** Robinhood Chain `4663` & xGas Orbit L4 `466302` (`$xMoney`, `XGAS.DEV`, `JUSTTESTIN` from `stacc-ladder`, `USDG`, `delta-LP/evm`).
   - **Exogenous Volatile Anchors & Existing Sunk-Cost Boundary LPs:** `SOL`, `wBTC`, `ETH`, `JitoSOL`, `USDC`, `USDT`, anchored directly onto stacc's **existing sunk-cost locked liquidity graph & canonical fee-earning pools** (`SOL/USDC`, `SOL/USDT`, plus existing locked Orca/Sanctum/`toro`/`ngu-crank` POL pools) requiring **$0 new SOL** to re-seed canonical boundary liquidity!
2. **Real Non-Wash Gap Injection Wave (`Suite 8`):** Any real revenue/burn injection along ANY node or hub (Kash `90 bps` creator-fee recycling, `harvest_and_burn_fees`, `ngu-crank` burn, `stacc-ladder` `burnToll`, `toroSOL` epoch stake yield, `kash_carry` Dutch tick, `kash_basket` rebalance, or ambient SOL/BTC price ticks) creates an exact floor gap $g_0 = b/(1 - b)$ across all incident hub edges. In `Suite 8`, a `$500` real burn on a `$25,000` hub (`+204.08 bps` gap) across `7` cross-project stacc nodes induces **`$1,373.73` Wave-1 volume**, **`+$11.97` external arber net profit**, and **`$3.41` immediate fees + burn** that fire Wave-2 -> Wave-$k$ (`1/(1-\rho)`).
3. **Sunk-Cost Double Fee Capture:** Every triangle (`C -> SOL -> USDC -> C` or `toro-kSH -> SOL -> USDT -> toro-kSH`) that closes back through stacc's existing canonical `SOL/USDC`, `SOL/USDT`, or 100%-owned locked POL pools earns **double fee capture** at `$0` new boundary SOL: **`$20.87` per `$10,000`** retained on the `1 bp Orca + 20 bp T22` hub legs **PLUS** canonical `SOL/USDC` LP fees (`+$0.22` at 5% active-tick share in 5 bp pool) OR **`+$21.75` (`$42.62` combined per `$10,000`!)** when closing through 100%-owned 25 bp locked POL pools!

### 4D. Permissionless `2..=100`-Outcome Kash $L^2$ Coupled-Oscillator Node (`1 -> n - 1` Fan-Out, `Suite 8`)

Verified empirically against live mainnet bytecode in `probe/KASH_FORK_TRUTH.json` (Gate C) and bit-exact in `sim_dual_ev.py` Suite 8:

1. **Exact Coupled-Oscillator Mechanism:** `kash_market::create_market` is 100% permissionless on mainnet for any $n \in [2, 100]$ (`min_seed_usdc = $20`, Templates `4..13` support `n = 100`; pass `300,000 CU` because `n = 100` uses `226,683 CU`). Wrapping all $n$ outcomes into `toro-kSH_0..n-1` (`0x01 kash_wrap`) wires a single `$20` on-chain Pythagorean $L^2$ invariant $R = \lambda\sqrt{\frac{1}{n}\sum_i s_i^2}$ directly into the `N x N` graph:
   - **Buy Fan-Out (`1 -> n - 1`):** Buying outcome $i$ with net inflow $\Delta R$ immediately rescales EVERY other outcome's marginal price $p_j' = p_j \cdot \frac{R}{R + \Delta R}$ uniformly (exact relative shift $-\frac{\Delta R}{R + \Delta R}$). In `Suite 8` (`n = 100, $20` seed), a single `$5.00` buy on leg `0` shifts **ALL `99` sibling legs uniformly by `-1,983.97 bps`** (`max error < 0.01 bp`), detuning all `99` secondary pools `(toro-kSH_j, C / SOL / USDC)` simultaneously!
   - **Sell Fan-Out:** Selling outcome $i$ immediately raises $p_j'$ AND permanently increases $\lambda$ across ALL `n - 1` other outcomes.
2. **Guaranteed Permissionless Exit Even If Unendorsed:** Unendorsed direct on-chain markets do NOT depend on ZeroID resolution to settle: trading stays open until `freeze_time`, and after `resolve_time + cancel_grace_seconds`, anyone calls permissionless `kash_market::cancel` + `redeem_cancelled` at exact live snapshot prices $p_i$ (preserving the unconditional `kSET` floor $\ge \lambda q / \sqrt{n}$).
3. **Honest Caveats (Explicitly Documented):**
   - Unendorsed direct on-chain markets almost certainly do NOT receive ZeroID's off-chain `90%` creator fee rebate (the `100 bps` protocol fee flows to `Config.revenue_token_account`), AND the `$20` genesis seed returns to Kash treasury via `harvest_genesis` (so `$20` acts as flat rent for a `100`-outcome coupled on-chain $L^2$ oscillator; Studio-endorsed markets keep the `90 bps` creator rebate too).
   - Outer Kash primary round-trip remains `248.005 bps`, so primary-triggered oscillator waves fire whenever secondary shocks exceed `+101.01 bp` buy / `-149.50 bp` sell boundaries OR a whale/catalyst trades one outcome on Kash primary and detunes all `n - 1` secondary edges.

## 5. Day-1 Playbook: How to Get 50 Searchers Hammering All 10 Surfaces

1. **Ship Aggregator Adapters First (`jupiter_okx_monolith_adapter.rs`):** Submit the zero-dependency Rust `Amm` / OKX PR #4 adapter exposing `0x01 kash_wrap`, `0x02 kash_tranche`, `0x03 kash_lending` (`0 bp` flash-arb hook), `0x07 toro_protocol`, and `0x0A blender_binary` `pm-AMM` under unified monolith `KshPro1111111111111111111111111111111111111`. One Jupiter Metis V8 + OKX integration immediately routes 100% of Solana aggregator arbitrage traffic through our surfaces without bespoke bot onboarding.
2. **Turn On the Free Zero-Auth SSE Arb-Beacon (`arb_beacon_and_bot.ts`):** Host SSE mode publicly on a `$2/mo` edge worker streaming live JSON opportunities + pre-serialized unsigned `0x81` `TransactionV1` (`<= 4,096 B`) payloads across all 40 live creator markets, all `N*(N-1)/2` `N x N` triangles, and all 5 keeper cranks. Never paywall discovery behind `x402`; reserve `x402` strictly for custom heavy historical/backtest compute.
3. **Activate `0 bps` Fee-Surface-Gated Flash Loans in `0x03 kash_lending`:** Set `flash_fee_bps = 0` on pools whose Instructions Sysvar verification confirms the atomic transaction crosses `>= 1` fee-bearing surface (`kash_market`, `kash_wrap`, `toro_protocol`, or `blender_binary`). Searchers need `$0` upfront working capital, unlocking `+27%..+41%` volume lift and `+16%..+17%` total consolidated revenue lift.
4. **Calibrate Fee Surfaces Strictly Inside the Dual-+EV Corridor:** Lock `toro-kSH` at `f = 20 bps`, `tau_m = 0` (exempt wrap/unwrap), `max_fee = u64::MAX`, paired in Orca/Raydium CLMMs at `phi = 25 bps` (`+/-125` to `+/-250 bps` tight bands, `kappa = 20.37x..40.37x`). Lock `kash_perp` to `Balanced` `FeeLever` (`10 bps` calm) with `SlotReferenceFee = 0 bps` on ordinal `1` (first arber in slot pays zero penalty; same-slot spam pays quadratic ratchet) and `5 bps` `stacc-ladder` skew-reducing bait.
5. **Pair Dormant 2027 Kash Markets Against Volatile Quotes (`N x N` Induction) + `CompanionPolMint` Hubs:** Bundle the 25 dormant creator markets into `bKSH-PUMP` (revives 7 dead legs), `bKSH-AI` (3 dead legs), and `bKSH-CRYPTO` (5 dead legs), pair `toro-kSH`/`kSET`/`bKSH` directly against `SOL`/`toroSOL`/`wBTC`/`toro2USDC` in tight concentrated ticks (so every `0.5%` ambient crypto tick triggers arbs on zero-news days!), and seed renounced-mint `CompanionPolMint` 1-sided ask ladders at `$0` quote cost.
6. **Publish Open-Source Ready-to-Run Starter Bot + Cranker Bounties:** Release `arb_beacon_and_bot.ts` on GitHub, npm (`kash-longtail-cli arb-beacon`), and Solana MEV/Jito searcher Discords with `1%` `ngu-crank` burn-harvest tips (`$4.95` net per `$500` harvest), `500 bp` freeze-cliff liquidation bonuses (`+$36.80` per `$1k` unwind via `W5` `K=8`), and `100%` isolated `cancel_opt` bounties.
7. **Scale Sovereign POL Along `s in [0.10, 0.50]`:** Start micro-capital (`$100` to `$500`) in tight `+/-125 bps` ticks (`kappa = 40.37x`) where `$100` acts like `$4,037` depth, compound 60/40 POL + 90 bps creator fees toward `s = 0.25..0.50` of target market depth, and hard-cap `s <= 0.50` per `sovereign_share_max_at_half`.

## 6. Lean 4.36.0 Formal Proof Handoff Map (`formal/KashArbEq/`)

Handed off to `@lean-arb-eq` (board `#143`, synced with `#141`, `#155`, `#159`) with 100% matching algebraic definitions and non-vacuous numeric witnesses:

| Target Lean Module | Theorem Spec | Exact Algebraic Statement & Concrete Witness |
| :- | :- | :- |
| `DualEvEquilibrium.lean` | `capped_edge_cascade_dual_ev` | Arber `Pi_arb* = D*(r + delta_edge - c_eff)^2/6 - G > 0` AND Protocol `eps_eff < 2*(4n/(n+1)*f + (5 - 4/(n+1)^2)*phi - delta_norm)` AND `3*(f+phi) < 248.005 bp`. Witness: `f=20bp, phi=25bp, tau_m=0, delta=5bp, D=200k, G=0.05, r=150bp` -> Arber `+$0.4833 > 0`, `eps_be = 324.44 bp > 150 bp`. |
| `DualEvEquilibrium.lean` | `sovereign_share_pol_opt` | `D_eff(s) = s*(1-s)*W <= W/4` with unique max at `s = 1/2` (`25/9x` volume of `s = 1/10`, `50%` vs `90%` yield retention). |
| `FlashAndBeacon.lean` | `zero_fee_flash_arb_dominance` | Dropping `gamma_1 > 0 -> 0` strictly lowers `r_min`, raises `q*`, `Pi_arb*`, and `f_s*q*` unconditionally, AND raises total revenue `(f_s+gamma)*q*` iff `r < 2*f_s + gamma_1` (witness `f_s=100bp, gamma_1=9bp, r=150bp`: `$5.00 > $4.469`). |
| `FlashAndBeacon.lean` | `tx_v1_4kb_atomic_bundling_dominance` | Packing `K >= 2` legs in 1 `0x81` tx saves `(K-1)*G`, lowers `r_min` by `(sqrt(K)-1)*sqrt(2G/D)`, eliminates `(K-1)` slot drift (`K = 4, 12, 16`). |
| `FlashAndBeacon.lean` | `creator_open_beacon_dominance` | `0.90*phi*V_ext - C_beacon > alpha*K_self` (`$2,831.97/mo > $50/mo` = `56.6x` at 50 searchers vs bounded `$500` solo trading). |
| `FlashAndBeacon.lean` | `self_funding_keeper_bounty_solvency` | `G_gas < T < S = B - L` simultaneously guarantees keeper profit `T - G_gas > 0` and strict vault solvency `B - T > L`. |
| `NxNInduction.lean` | `exogenous_shock_nxn_amplification` | Zero-sum closed loop `sum dR_i = 0` has no universal gain, while 1 exogenous shock on `K_N` displaces `N-1` direct edges and `(N-1)(N-2)/2` triangles (`N=12 -> 11 + 55 = 66` edges). |
| `NxNInduction.lean` | `burn_ratchet_induces_strict_arb_wave` | Burn `b in (0,1)` raises floor `b/(1-b) > b`, triggering wave-2 profit `> 0` and convergent `HasSum (b * rho^t) = b/(1-rho)` (`b=0.02, rho=0.25 -> 1.333x`). |
| `NxNInduction.lean` | `clmm_tight_range_micro_capital_induction` | Tight CLMM concentration `kappa = 1/(4*(1 - 1/r_sq))` lowers `C_min = 2*G/(kappa*net_edge^2)` by `kappa/kappa_base` (`50.5x` at `r_sq = 1.01`). |
| `DualEvEquilibrium.lean` | `orca_custom_and_1bp_fee_steering` | Custom `WhirlpoolsConfig` gives `100.00%` fee retention (`0%` DAO cut) + real-time 1-slot `set_fee_rate`; canonical Orca `1 bp` tier + `20 bp` T22 retains `20.87 / 21.00 = 99.38%` while 2-hop `22..42 bp` strictly beats direct `100 bp` Orca and `248.005 bp` Kash Primary. |
| `NxNInduction.lean` | `coupled_oscillator_fanout` | Buying `Delta R` on outcome `i` of an `n`-outcome Kash $L^2$ market (`n in 2..=100`) uniformly scales all `n - 1` sibling marginal prices by exact `R / (R + Delta R)`, displacing `n - 1` secondary pools simultaneously (`n = 100, $20` seed, `$5` buy -> `-1,983.97 bp` on all `99` legs). |
| `NxNInduction.lean` | `companion_pol_hub_solvency_split` | Unbacked mint breaks 1:1 receipt vault solvency (`R/(S+M) < R/S`), while separate fixed-supply `mint_authority = None` `V + H` hub mesh adds `+N` edges at `$0` quote seed with strictly non-negative quote fees, boundary-SOL conservation, and zero backing dilution. |

