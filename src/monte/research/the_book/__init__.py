"""Cold-record scoring folded from the local the-book repro package.

The research entrypoint is ``scripts/research/the_book/score_side_pools.py``.
It calls :func:`monte.research.the_book.detector.main`. The specification is
``docs/research/the-book-side-pool-detector.md``.
"""

from monte.research.the_book.detector import score_launchpad_new, score_snapshot_row

__all__ = ["score_launchpad_new", "score_snapshot_row"]
