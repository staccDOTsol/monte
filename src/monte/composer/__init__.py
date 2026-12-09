"""Composer interface recovery and the audit decision gate.

Call :func:`monte.composer.review_run`. It pins the binary, checks whether a
learned shape covers the receipt, and classifies the accounting. The package
does not build, sign, or send transactions, and it is not a venue adapter.
"""

from monte.composer.harness import findings
from monte.composer.review import review_run
from monte.composer.rpc import support_v1
from monte.composer.verdict import summarize_simulation

__all__ = ["findings", "review_run", "summarize_simulation", "support_v1"]
