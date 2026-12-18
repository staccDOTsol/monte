"""The Composer check monte callers run.

``review_run`` is the package entry. It applies the pin, the receipt
coverage check, and the economic gate in that order. A receipt older than
the last deploy, or a learned shape that does not cover the receipt, cannot
come back as a finding: the interface was not confirmed for the live binary.

This is not a venue, a strategy, or an execution backend. Monte venues are
order-book adapters with recorders. ``WorkerVenue`` signs and sends orders.
The concentrated-liquidity naming rule in ``crates/venues`` knows Monad and
refuses every other chain. Nothing here records a book or submits a
transaction.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterable, Mapping

from monte.composer.gate import Accounting, Bar, RouteClass, classify
from monte.composer.idl import ComposerInputError, describe_type, normalize_value
from monte.composer.learned import (
    LearnedInstruction,
    ReceiptShape,
    covers,
    interface_kind_of,
    proves_current_binary,
)
from monte.composer.venues import Pool, discover_pools, venue_of_source


@dataclass(frozen=True)
class InterfaceCheck:
    proves_current: bool
    covered: bool | None
    kind: str


@dataclass(frozen=True)
class Review:
    interface: InterfaceCheck
    route_class: RouteClass
    normalized_value: Any = None
    input_error: str | None = None
    venue: str | None = None
    pools: tuple[Pool, ...] = ()


def review_run(
    *,
    receipt_slot: int,
    last_deploy_slot: int,
    bars: Iterable[Bar],
    accounting: Accounting | None,
    instruction: LearnedInstruction | None = None,
    receipt: ReceiptShape | None = None,
    idl_source: str | None = None,
    published_type: Any = None,
    published_value: Any = None,
    idl: Mapping[str, Any] | None = None,
    market_source: str | None = None,
    pool_query: Mapping[str, Any] | None = None,
) -> Review:
    """Classify one recorded run through the pin, the receipt match, and the gate.

    A published IDL type is normalized by ``monte.composer.idl``. A value that
    type rejects leaves the run incomplete. ``market_source`` is mapped by
    ``venue_of_source``; when ``pool_query`` is set, pools come from
    ``discover_pools`` and are kept only for that venue.
    """

    proves_current = proves_current_binary(receipt_slot, last_deploy_slot)
    covered = covers(instruction, receipt) if instruction is not None and receipt is not None else None
    kind = interface_kind_of(idl_source)
    present = set(bars)
    if not proves_current:
        present.discard(Bar.PINNED)
    route_class = classify(present, accounting)
    # A learned interface is confirmed only by a shape that covers the receipt;
    # with no shape or no receipt there is nothing to confirm it.
    unconfirmed = covered is False or (kind == "learned" and covered is not True)
    if route_class is RouteClass.FINDING and (not proves_current or unconfirmed):
        route_class = RouteClass.INCOMPLETE
    normalized: Any = None
    input_error: str | None = None
    if published_type is not None:
        try:
            normalized = normalize_value(describe_type(published_type, idl), published_value)
        except ComposerInputError as error:
            input_error = str(error)
            route_class = RouteClass.INCOMPLETE
    venue = venue_of_source(market_source) if market_source else None
    pools: tuple[Pool, ...] = ()
    if pool_query is not None:
        found = discover_pools(
            str(pool_query["input_mint"]),
            str(pool_query["output_mint"]),
            pool_query.get("fetcher"),
            api_key=pool_query.get("api_key"),
            venue=venue,
        )
        pools = tuple(found)
    return Review(
        interface=InterfaceCheck(
            proves_current=proves_current,
            covered=covered,
            kind=kind,
        ),
        route_class=route_class,
        normalized_value=normalized,
        input_error=input_error,
        venue=venue,
        pools=pools,
    )
