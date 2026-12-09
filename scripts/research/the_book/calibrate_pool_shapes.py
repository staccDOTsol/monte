#!/usr/bin/env python3
"""Calibrate a pool-shape snapshot through monte.research.the_book.calibrate."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "src"))

from monte.research.the_book.calibrate import main


if __name__ == "__main__":
    raise SystemExit(main())
