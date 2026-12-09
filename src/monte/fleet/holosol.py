"""Holosol gemlog helpers that do not depend on a home directory.

``redact_secrets`` follows ``redactSecrets`` in staccDOTsol/holosol-iaas
``scripts/gemlog_stream.ts`` at d40f8b5. ``gemlog_paths`` replaces that
script's home-directory defaults with an explicit state directory, which is
also what the launchd template sets.

The stream hub in ``crates/holo-gw`` is a slot ring with a cold archive. It
is not a 15-minute Avro recorder, and it is not imported here.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
import re

_BEARER = re.compile(
    r"\b(Bearer)\s+(?:\[REDACTED\]|[A-Za-z0-9._~+/=-]{4,})",
    re.IGNORECASE,
)
_API_KEY = re.compile(
    r"\b(api[-_]?key)\s*=\s*(?:\[REDACTED\]|[^\s&\"'`,;)}\]]+)",
    re.IGNORECASE,
)
_HOLO_KEY = re.compile(r"\bhk_(?:\[REDACTED\]|[A-Za-z0-9_]+\b)")
_SENSITIVE_ENV = re.compile(
    r"\b(HOLO_ADMIN_SECRET|HOLO_FEE_PAYER_SEED_HEX|HOLOSOL_API_KEY|"
    r"CHERRY_AUTH_TOKEN|CLOUDFLARE_API_TOKEN|FLEET_INGEST_TOKEN)"
    r"\s*=\s*(?:\[REDACTED\]|[^\s\"'`,;)}\]]+)"
)
_HEX64 = re.compile(r"(?<![0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])")


def redact_secrets(text: str) -> str:
    """Mask bearer tokens, API keys, named secrets, and 64-hex seeds.

    A second pass is a no-op. The function does not decide whether a line
    is safe to publish beyond these patterns.
    """
    masked = _BEARER.sub(r"\1 [REDACTED]", text)
    masked = _API_KEY.sub(r"\1=[REDACTED]", masked)
    masked = _HOLO_KEY.sub("hk_[REDACTED]", masked)
    masked = _SENSITIVE_ENV.sub(r"\1=[REDACTED]", masked)
    return _HEX64.sub("[REDACTED_HEX64]", masked)


def gemlog_paths(env: Mapping[str, str], state_dir: Path) -> dict[str, Path]:
    """Resolve gemlog file, socket, and cursor.

    Unset variables land under ``state_dir``. A value that contains a
    ``/Users/`` prefix is refused so a rendered plist cannot grow a
    home-directory default back.
    """

    def pick(key: str, name: str) -> Path:
        raw = env.get(key, "").strip()
        if not raw:
            return state_dir / name
        if "/Users/" in raw:
            raise ValueError(f"{key} must not use a home-directory prefix")
        return Path(raw)

    return {
        "file": pick("GEMLOG_FILE", "gemlog.txt"),
        "sock": pick("GEMLOG_SOCK", "gemlog.sock"),
        "cursor": pick("GEMLOG_CURSOR_FILE", "gemlog-cursors.json"),
    }
