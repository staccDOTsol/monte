"""Fetch only the pinned public inputs used by the independent KV audit."""

import argparse
import hashlib
import json
import os
import tempfile
import urllib.request
from pathlib import Path


HERE = Path(__file__).resolve().parent
DEFAULT_CACHE = Path(os.environ.get(
    "LECORE_KV_AUDIT_CACHE", str(Path(tempfile.gettempdir()) / "opencode-lecore-kv-audit-cache")
))


def matches(path, expected):
    return path.is_file() and path.stat().st_size == expected["bytes"] and (
        hashlib.sha256(path.read_bytes()).hexdigest() == expected["sha256"]
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--kind", choices=("all", "swap", "streaming"), default="all")
    args = parser.parse_args()
    manifest = json.loads((HERE / "sources.json").read_text())
    count = 0
    downloaded = 0
    for source in manifest["verification_sources"]:
        name = source["repo"].split("/")[-1]
        kind = "swap" if name == "holo-llm-hrr-attention" else "streaming"
        if args.kind != "all" and args.kind != kind:
            continue
        for expected in source["files"]:
            target = args.cache_dir / name / expected["path"]
            if not matches(target, expected):
                url = (f"https://huggingface.co/{source['repo']}/resolve/"
                       f"{source['revision']}/{expected['path']}")
                target.parent.mkdir(parents=True, exist_ok=True)
                temporary = target.with_name(target.name + ".download")
                with urllib.request.urlopen(url, timeout=60) as response:
                    temporary.write_bytes(response.read())
                if not matches(temporary, expected):
                    temporary.unlink(missing_ok=True)
                    raise ValueError(f"pinned source size/hash mismatch: {url}")
                temporary.replace(target)
                downloaded += expected["bytes"]
            count += 1
    print(json.dumps({"cache_dir": str(args.cache_dir.resolve()),
                      "verified_files": count, "downloaded_bytes": downloaded}))


if __name__ == "__main__":
    main()

