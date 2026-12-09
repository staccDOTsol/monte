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
from typing import Iterable

from monte.composer.gate import Accounting, Bar, RouteClass, classify
from monte.composer.learned import (
    LearnedInstruction,
    ReceiptShape,
    covers,
    interface_kind_of,
    proves_current_binary,
)


@dataclass(frozen=True)
class InterfaceCheck:
    proves_current: bool
    covered: bool | None
    kind: str


@dataclass(frozen=True)
class Review:
    interface: InterfaceCheck
    route_class: RouteClass


def review_run(
    *,
    receipt_slot: int,
    last_deploy_slot: int,
    bars: Iterable[Bar],
    accounting: Accounting | None,
    instruction: LearnedInstruction | None = None,
    receipt: ReceiptShape | None = None,
    idl_source: str | None = None,
) -> Review:
    """Classify one recorded run through the pin, the receipt match, and the gate."""

    proves_current = proves_current_binary(receipt_slot, last_deploy_slot)
    covered = covers(instruction, receipt) if instruction is not None and receipt is not None else None
    present = set(bars)
    if not proves_current:
        present.discard(Bar.PINNED)
    route_class = classify(present, accounting)
    if route_class is RouteClass.FINDING and (not proves_current or covered is False):
        route_class = RouteClass.INCOMPLETE
    return Review(
        interface=InterfaceCheck(
            proves_current=proves_current,
            covered=covered,
            kind=interface_kind_of(idl_source),
        ),
        route_class=route_class,
    )
