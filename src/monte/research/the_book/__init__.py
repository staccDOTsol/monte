"""Cold-record scoring folded from the local the-book repro package.

Research entrypoints:

- ``scripts/research/the_book/score_side_pools.py`` calls
  :func:`monte.research.the_book.detector.main`.
- ``scripts/research/the_book/check_record_schema.py`` calls
  :func:`monte.research.the_book.schema_check.main`.
- ``scripts/research/the_book/calibrate_pool_shapes.py`` calls
  :func:`monte.research.the_book.calibrate.main`.

The specification is ``docs/research/the-book-side-pool-detector.md``.
"""

from monte.research.the_book.detector import score_launchpad_new, score_snapshot_row
from monte.research.the_book.schema_check import validate_json_schema

__all__ = ["score_launchpad_new", "score_snapshot_row", "validate_json_schema"]
