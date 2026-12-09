"""Render parameterized launchd plists for the fleet jobs.

Templates live in ``ops/launchd/templates``. Tokens are ``@NAME@``. Values
come from the operator's environment at install time. A rendered plist is
refused if a token is empty, a value contains a home-directory prefix, or
the output still contains a placeholder.
"""

from __future__ import annotations

import argparse
from collections.abc import Mapping
import os
from pathlib import Path
import re
import sys

TOKEN_RE = re.compile(r"@[A-Z][A-Z0-9_]*@")
REPO_ROOT = Path(__file__).resolve().parents[3]
TEMPLATES_DIR = REPO_ROOT / "ops" / "launchd" / "templates"

# Substrings that must not survive into a plist an operator would load.
FORBIDDEN_RENDERED = ("/Users/", "<REDACTED>", "REDACTED")


def template_paths() -> list[Path]:
    return sorted(TEMPLATES_DIR.glob("*.plist"))


def tokens_in(text: str) -> set[str]:
    return {match.group(0)[1:-1] for match in TOKEN_RE.finditer(text)}


def required_tokens() -> list[str]:
    found: set[str] = set()
    for path in template_paths():
        found.update(tokens_in(path.read_text(encoding="utf-8")))
    found.discard("PATH_PREFIX")
    return sorted(found)


def prepare_values(env: Mapping[str, str]) -> dict[str, str]:
    values = {key: value for key, value in env.items() if isinstance(value, str)}
    bun = values.get("BUN", "")
    if bun:
        values["PATH_PREFIX"] = str(Path(bun).parent)
    return values


def render_text(template: str, values: Mapping[str, str]) -> str:
    missing: list[str] = []

    def replace(match: re.Match[str]) -> str:
        key = match.group(0)[1:-1]
        if key not in values:
            missing.append(key)
            return match.group(0)
        value = values[key]
        if value.strip() == "":
            raise ValueError(f"{key} is empty")
        if "/Users/" in value or "\n" in value or "\x00" in value:
            raise ValueError(f"{key} is not a safe install value")
        return value

    rendered = TOKEN_RE.sub(replace, template)
    if missing:
        names = ", ".join(sorted(set(missing)))
        raise KeyError(names)
    leftover = TOKEN_RE.search(rendered)
    if leftover:
        raise ValueError(f"unresolved placeholder {leftover.group(0)}")
    for banned in FORBIDDEN_RENDERED:
        if banned in rendered:
            raise ValueError(f"rendered plist contains {banned}")
    return rendered


def render_all(env: Mapping[str, str]) -> dict[str, str]:
    values = prepare_values(env)
    if values.get("FLEET_DRY_RUN") not in {"0", "1"}:
        raise ValueError("FLEET_DRY_RUN must be 0 or 1")
    rendered: dict[str, str] = {}
    for path in template_paths():
        rendered[path.name] = render_text(path.read_text(encoding="utf-8"), values)
    return rendered


def install(dest: Path, env: Mapping[str, str], *, allow_live: bool = False) -> list[Path]:
    """Write rendered plists to ``dest``. Does not call launchctl."""
    if env.get("FLEET_DRY_RUN") == "0" and not allow_live:
        raise ValueError("FLEET_DRY_RUN=0 requires --allow-live")
    dest.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    for name, text in render_all(env).items():
        target = dest / name
        target.write_text(text, encoding="utf-8")
        written.append(target)
    return written


def _env_from_os() -> dict[str, str]:
    return {key: os.environ[key] for key in required_tokens() if key in os.environ}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render fleet launchd plists")
    parser.add_argument("command", choices=("install", "tokens"))
    parser.add_argument("--dest", type=Path)
    parser.add_argument(
        "--allow-live",
        action="store_true",
        help="permit FLEET_DRY_RUN=0 (jobs may broadcast when their scripts do)",
    )
    args = parser.parse_args(argv)
    if args.command == "tokens":
        for name in required_tokens():
            print(name)
        print("PATH_PREFIX", file=sys.stderr)
        return 0
    if args.dest is None:
        print("install requires --dest", file=sys.stderr)
        return 2
    try:
        written = install(args.dest, _env_from_os(), allow_live=args.allow_live)
    except (KeyError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    for path in written:
        print(path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
