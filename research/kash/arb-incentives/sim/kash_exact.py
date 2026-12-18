"""Integer Kash L2 curve oracle.

The original ``research/longtail/sim/kash_exact.py`` was not in this export.
This module is the ``Nat`` mirror in ``KashCore/Defs.lean`` (same batch):
``mulDiv``, ``weight``, ``term``, ``aggregate``, ``buyQuote``, ``sellQuote``,
``buyMarket``, ``sellMarket``, ``cancelMarket``, and ``cancelledPayout``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math


WAD = 10**18
BPS = 10_000
USDC_TO_WAD = 10**12
MAX_OUTCOMES = 100
MIN_SEED_USDC = 20_000_000
DEFAULT_PROTOCOL_FEE_BPS = 100
DEFAULT_SELL_FEE_BPS = 50


def isqrt(v: int) -> int:
    if v < 0:
        raise ValueError("isqrt of negative")
    return math.isqrt(v)


def mul_div(left: int, right: int, divisor: int) -> int:
    if divisor <= 0:
        raise ValueError("divisor")
    return (left * right) // divisor


def weight(n: int, outcome: int) -> int:
    if n < 2 or n > MAX_OUTCOMES or outcome < 0 or outcome >= n:
        raise ValueError("weight domain")
    base = WAD // n
    if outcome < n - 1:
        return base
    return WAD - base * (n - 1)


def term(coefficient: int, supply: int) -> int:
    return mul_div(coefficient, supply * supply, WAD)


def aggregate(supplies: tuple[int, ...] | list[int]) -> int:
    n = len(supplies)
    total = 0
    for i, supply in enumerate(supplies):
        total += term(weight(n, i), supply)
    return total


def replace_term(total: int, coefficient: int, before: int, after: int) -> int:
    return total - term(coefficient, before) + term(coefficient, after)


def liquidity_coeff(reserve_wad: int, total_a: int) -> int:
    norm = isqrt(total_a)
    if norm == 0:
        raise ValueError("zero norm")
    return mul_div(reserve_wad, WAD, norm)


def protocol_fee(amount_usdc: int, fee_bps: int = DEFAULT_PROTOCOL_FEE_BPS) -> int:
    return mul_div(amount_usdc, fee_bps, BPS)


def marginal_price(reserve: int, total: int, coefficient: int, supply: int) -> int:
    if total <= 0:
        raise ValueError("zero aggregate")
    return mul_div(reserve, coefficient * supply, total)


@dataclass
class CurveMarket:
    supplies: list[int]
    reserve: int
    aggregate: int
    genesis_leg_wad: int
    balance_usdc: int
    fees_usdc: int
    fee_bps: int = DEFAULT_PROTOCOL_FEE_BPS
    sell_fee_bps: int = DEFAULT_SELL_FEE_BPS
    snapshot: tuple[int, int, tuple[int, ...]] | None = None
    volume_wad: int = 0

    @property
    def n(self) -> int:
        return len(self.supplies)

    def lam(self) -> float:
        return liquidity_coeff(self.reserve, self.aggregate) / WAD

    def prices(self) -> list[float]:
        out: list[float] = []
        n = self.n
        for i, supply in enumerate(self.supplies):
            coeff = weight(n, i)
            out.append(float(marginal_price(self.reserve, self.aggregate, coeff, supply)))
        return out

    def copy(self) -> "CurveMarket":
        return CurveMarket(
            supplies=list(self.supplies),
            reserve=self.reserve,
            aggregate=self.aggregate,
            genesis_leg_wad=self.genesis_leg_wad,
            balance_usdc=self.balance_usdc,
            fees_usdc=self.fees_usdc,
            fee_bps=self.fee_bps,
            sell_fee_bps=self.sell_fee_bps,
            snapshot=None if self.snapshot is None else (
                self.snapshot[0],
                self.snapshot[1],
                tuple(self.snapshot[2]),
            ),
            volume_wad=self.volume_wad,
        )


def genesis(
    n: int,
    raw_seed: int,
    fee_bps: int = DEFAULT_PROTOCOL_FEE_BPS,
    sell_fee_bps: int = DEFAULT_SELL_FEE_BPS,
) -> CurveMarket:
    reserve = raw_seed * USDC_TO_WAD
    supplies = [reserve] * n
    return CurveMarket(
        supplies=supplies,
        reserve=reserve,
        aggregate=aggregate(supplies),
        genesis_leg_wad=reserve,
        balance_usdc=raw_seed,
        fees_usdc=0,
        fee_bps=fee_bps,
        sell_fee_bps=sell_fee_bps,
    )


def buy(market: CurveMarket, outcome: int, gross_usdc: int) -> tuple[CurveMarket, int]:
    if gross_usdc <= 0:
        raise ValueError("gross_usdc")
    m = market.copy()
    coeff = weight(m.n, outcome)
    fee = protocol_fee(gross_usdc, m.fee_bps)
    if fee >= gross_usdc:
        raise ValueError("fee consumes gross")
    incoming = (gross_usdc - fee) * USDC_TO_WAD
    old = m.supplies[outcome]
    enlarged = m.reserve + incoming
    first = mul_div(m.aggregate, enlarged, m.reserve)
    quoted = mul_div(first, enlarged, m.reserve)
    # mulDiv (quoted - total) WAD coefficient
    disc = old * old + ((quoted - m.aggregate) * WAD) // coeff
    tokens = isqrt(disc) - old
    new_sup = old + tokens
    m.supplies[outcome] = new_sup
    m.aggregate = replace_term(m.aggregate, coeff, old, new_sup)
    m.reserve = enlarged
    m.balance_usdc += gross_usdc
    m.fees_usdc += fee
    m.volume_wad += gross_usdc * USDC_TO_WAD
    return m, tokens


def sell(market: CurveMarket, outcome: int, tokens_wad: int) -> tuple[CurveMarket, int]:
    if tokens_wad <= 0:
        raise ValueError("tokens_wad")
    m = market.copy()
    coeff = weight(m.n, outcome)
    old = m.supplies[outcome]
    if tokens_wad > old:
        raise ValueError("sell exceeds supply")
    removed = mul_div(coeff, tokens_wad * (2 * old - tokens_wad), WAD)
    quoted = m.aggregate - removed
    norm = isqrt(m.aggregate)
    released = mul_div(m.reserve, norm - isqrt(quoted), norm)
    net_wad = released - mul_div(released, m.sell_fee_bps, BPS)
    gross = net_wad // USDC_TO_WAD
    fee = protocol_fee(gross, m.fee_bps)
    net = gross - fee
    new_sup = old - tokens_wad
    m.supplies[outcome] = new_sup
    m.aggregate = replace_term(m.aggregate, coeff, old, new_sup)
    m.reserve = m.reserve - gross * USDC_TO_WAD
    m.balance_usdc -= net
    m.fees_usdc += fee
    m.volume_wad += net * USDC_TO_WAD
    return m, net


def buy_input_for_target_tokens(market: CurveMarket, outcome: int, target_tokens: int) -> int:
    """Smallest gross atomic USDC whose buy mints at least ``target_tokens``."""
    if target_tokens <= 0:
        return 0
    lo = 1
    hi = max(target_tokens // USDC_TO_WAD, 1)
    # Grow until the quote clears the target. Curve impact is super-linear.
    while True:
        try:
            _, minted = buy(market, outcome, hi)
        except ValueError:
            minted = 0
        if minted >= target_tokens:
            break
        if hi > 10**18:
            raise ValueError("target tokens unreachable")
        hi *= 2
    best = hi
    while lo <= hi:
        mid = (lo + hi) // 2
        try:
            _, minted = buy(market, outcome, mid)
        except ValueError:
            minted = 0
        if minted >= target_tokens:
            best = mid
            hi = mid - 1
        else:
            lo = mid + 1
    return best


def cancel(market: CurveMarket) -> CurveMarket:
    m = market.copy()
    m.snapshot = (m.reserve, m.aggregate, tuple(m.supplies))
    return m


def claim(
    market: CurveMarket,
    outcome: int,
    amount: int,
    genesis_leg: bool = False,
) -> tuple[CurveMarket, int]:
    """Cancelled-market refund. ``genesis_leg`` selects the same payout formula."""
    del genesis_leg  # both legs pay the frozen marginal-price refund
    if market.snapshot is None:
        raise ValueError("claim before cancel")
    if amount < 0:
        raise ValueError("amount")
    snap_reserve, snap_agg, snap_supplies = market.snapshot
    n = len(snap_supplies)
    coeff = weight(n, outcome)
    price = marginal_price(snap_reserve, snap_agg, coeff, snap_supplies[outcome])
    refund_wad = mul_div(amount, price, WAD)
    usdc = refund_wad // USDC_TO_WAD
    m = market.copy()
    if m.supplies[outcome] < amount:
        raise ValueError("claim exceeds supply")
    old = m.supplies[outcome]
    new_sup = old - amount
    coeff_now = weight(m.n, outcome)
    m.supplies[outcome] = new_sup
    m.aggregate = replace_term(m.aggregate, coeff_now, old, new_sup)
    m.reserve -= usdc * USDC_TO_WAD
    m.balance_usdc -= usdc
    return m, usdc


def resolve_single(market: CurveMarket, outcome: int) -> CurveMarket:
    m = market.copy()
    m.snapshot = (m.reserve, m.aggregate, tuple(m.supplies))
    # winning supply is recorded only so callers can inspect it via snapshot supplies
    del outcome
    return m
