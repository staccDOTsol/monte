"""Context retention from x402-tokens, mac2 ~/oz/x402-tokens, 2026-09-22.

d97f5a0: contexts idle longer than the TTL are deleted. ouroboros/, auth/,
and the chunks directory itself are never swept as contexts.
83c8975: unbind all=true erases the context directory, not just its items.
"""

from __future__ import annotations

import os
import shutil
from pathlib import Path


def ctx_last_used(directory: Path) -> float:
    latest = 0.0
    for name in ("last_hit", "state.npz"):
        try:
            latest = max(latest, os.stat(directory / name).st_mtime)
        except OSError:
            pass
    if latest == 0.0:
        try:
            latest = os.stat(directory).st_mtime
        except OSError:
            pass
    return latest


def sweep_expired(root: Path, ttl_seconds: int, now: float) -> dict:
    if ttl_seconds <= 0:
        return {"contexts": 0, "chunks": 0, "skipped": True}
    removed_ctx = 0
    removed_chunks = 0
    try:
        names = os.listdir(root)
    except OSError:
        return {"contexts": 0, "chunks": 0}
    for name in names:
        if name in ("ouroboros", "auth", "chunks"):
            continue
        path = root / name
        try:
            if path.is_dir():
                if now - ctx_last_used(path) > ttl_seconds:
                    shutil.rmtree(path, ignore_errors=True)
                    removed_ctx += 1
            elif path.suffix == ".json" and now - os.stat(path).st_mtime > ttl_seconds:
                path.unlink()
                removed_ctx += 1
        except OSError:
            continue
    chunks = root / "chunks"
    if chunks.is_dir():
        for dirpath, _dirs, files in os.walk(chunks):
            for filename in files:
                fp = Path(dirpath) / filename
                try:
                    if now - os.stat(fp).st_mtime > ttl_seconds:
                        fp.unlink()
                        removed_chunks += 1
                except OSError:
                    pass
    return {"contexts": removed_ctx, "chunks": removed_chunks}


def erase_context(root: Path, context_id: str) -> None:
    """Owner asked to forget the whole context: remove the dir and the json sidecar."""
    shutil.rmtree(root / context_id, ignore_errors=True)
    try:
        (root / f"{context_id}.json").unlink()
    except OSError:
        pass
