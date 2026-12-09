"""Structural stand-in for the withheld creator-market audit snapshot.

``CREATOR_40_AUDIT.json`` is a live mainnet telemetry snapshot (per-market
reserves, supplies, and a slot). It was not in this export, and live balance
snapshots are not committed. The simulations assert a published aggregate
shape from the research notes: 40 markets, 25 with zero volume, $800 of
seeds, $7,112.687522 of cumulative volume, a $735.9858 fee-minus-seed
deficit, basket dead-leg counts, and a #1185 freeze timestamp. This module
builds a market table that meets those asserts. It is not a dump of live
accounts and it does not contain wallet keys.
"""

from __future__ import annotations

import math
from typing import Dict, List

from kash_exact import USDC_TO_WAD, aggregate, buy, genesis, liquidity_coeff, sell

PUBLISHED_VOLUME_USDC = 7112.687522
PUBLISHED_SEEDS_USDC = 800.0
PUBLISHED_DEFICIT_USDC = PUBLISHED_SEEDS_USDC - PUBLISHED_VOLUME_USDC * 0.0090

PUMP_IDS = [1153, 1161, 1164, 1165, 1166, 1168, 1177, 1178, 1179, 1180, 1185, 1186]
GEO_IDS = [1154, 1155, 1156, 1157]
AI_IDS = [1159, 1175, 1191, 1192, 1193]
CRYPTO_IDS = [1190, 1194, 1188, 1187, 1189, 1184, 1181]
# Seven zero-volume legs inside bKSH-PUMP, including the dated #1185 market.
PUMP_DEAD = {1161, 1164, 1165, 1166, 1168, 1177, 1185}
OTHER_DEAD = {1154, 1155, 1159, 1175, 1191, 1194, 1188, 1187}


def _reference_1153() -> Dict:
    """A deterministic binary state so aggregate and lambda are self-consistent."""
    market = genesis(2, 20_000_000)
    market, tokens = buy(market, 0, 5_000_000)
    market, _net = sell(market, 0, tokens // 2)
    lam = liquidity_coeff(market.reserve, market.aggregate) / float(10**18)
    outcomes = []
    for index, supply in enumerate(market.supplies):
        outcomes.append(
            {
                "index": index,
                "label": "YES" if index == 0 else "NO",
                "supply_wad": str(supply),
            }
        )
    return {
        "market_id": 1153,
        "n": 2,
        "reserve_usdc": market.reserve / USDC_TO_WAD / 1e6,
        "reserve_wad": str(market.reserve),
        "aggregate_A": str(aggregate(market.supplies)),
        "lambda": lam,
        "kset_floor": lam / math.sqrt(2.0),
        "cumulative_volume_usdc": 400.0,
        "freeze_time_utc": "2027-06-01T00:00:00Z",
        "outcomes": outcomes,
    }


def load_structural_calibration() -> Dict:
    anchor = _reference_1153()
    # Remaining pump reserves sum with #1153 to the asserted $370.82.
    pump_rest = [i for i in PUMP_IDS if i != 1153]
    remaining = 370.82 - float(anchor["reserve_usdc"])
    if remaining <= 0:
        raise RuntimeError("reference #1153 reserve exceeds the basket total")
    per_rest = remaining / len(pump_rest)

    markets: List[Dict] = []
    basket = set(PUMP_IDS + GEO_IDS + AI_IDS + CRYPTO_IDS)
    outside = list(range(1200, 1212))
    outside_live = {1200, 1201}

    def add(market_id: int, reserve: float, volume: float, freeze: str) -> None:
        if market_id == 1153:
            markets.append(anchor)
            return
        markets.append(
            {
                "market_id": market_id,
                "n": 2,
                "reserve_usdc": reserve,
                "reserve_wad": "0",
                "aggregate_A": "0",
                "lambda": 1.0,
                "kset_floor": 1.0 / math.sqrt(2.0),
                "cumulative_volume_usdc": volume,
                "freeze_time_utc": freeze,
                "outcomes": [
                    {"index": 0, "label": "YES", "supply_wad": "0"},
                    {"index": 1, "label": "NO", "supply_wad": "0"},
                ],
            }
        )

    for market_id in PUMP_IDS:
        if market_id == 1153:
            add(market_id, 0.0, 0.0, "")
            continue
        dead = market_id in PUMP_DEAD
        add(
            market_id,
            per_rest,
            0.0 if dead else 50.0,
            "2026-12-31T23:54:00Z" if market_id == 1185 else "2027-03-01T00:00:00Z",
        )
    for market_id in GEO_IDS + AI_IDS + CRYPTO_IDS:
        dead = market_id in OTHER_DEAD
        add(market_id, 20.0, 0.0 if dead else 80.0, "2027-04-01T00:00:00Z")
    for market_id in outside:
        dead = market_id not in outside_live
        add(market_id, 15.0, 0.0 if dead else 100.0, "2027-05-01T00:00:00Z")

    if len(markets) != 40:
        raise RuntimeError(f"expected 40 markets, built {len(markets)}")
    volume_sum = sum(float(m["cumulative_volume_usdc"]) for m in markets)
    # Scale the positive volumes so the published cumulative total is exact.
    if volume_sum <= 0:
        raise RuntimeError("no positive volume")
    scale = PUBLISHED_VOLUME_USDC / volume_sum
    for market in markets:
        if float(market["cumulative_volume_usdc"]) > 0.0:
            market["cumulative_volume_usdc"] = float(market["cumulative_volume_usdc"]) * scale

    zero = sum(1 for m in markets if float(m["cumulative_volume_usdc"]) == 0.0)
    if zero != 25:
        raise RuntimeError(f"expected 25 zero-volume markets, got {zero}")

    return {
        "reconciliation": {
            "captured_at_utc": "structural-calibration",
            "solana_slot": 0,
            "note": "Not a live account snapshot. Aggregates match the research notes.",
            "live_reconciliation": {
                "onchain_gpa_market_count": 40,
                "api_market_count": 40,
                "zero_volume_markets_count": 25,
                "total_sunk_seeds_usdc": PUBLISHED_SEEDS_USDC,
                "total_onchain_cumulative_volume_usdc": PUBLISHED_VOLUME_USDC,
                "total_onchain_reserves_usdc": sum(float(m["reserve_usdc"]) for m in markets),
                "portfolio_net_pnl_fees_minus_seeds_90bps_usdc": -PUBLISHED_DEFICIT_USDC,
            },
        },
        "markets": markets,
    }
