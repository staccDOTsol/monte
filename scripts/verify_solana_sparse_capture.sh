#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --locked -p monte-market-data --bin feed_replay
cargo build --locked -p monte-market-data-recorder --bin solana_capture_import
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
fixture=tests/fixtures/market_data/solana-sparse/mainnet.jsonl
import() { MARKET_DATA_SEGMENT_SPOOL=none target/debug/solana_capture_import "$@"; }
replay() {
    target/debug/feed_replay --market-data-root "$1" --instrument "$2" \
        --date 2026-12-10 --start-time 01:41 --stop-time 01:50 --type all
}
expected="archived 10 unique finalized observations; excluded 1 unsupported observations"
[[ "$(import "$fixture" "$dir/archive")" == "$expected" ]]
python3 - "$fixture" "$dir" <<'PY'
import json
import sys
from pathlib import Path

rows = Path(sys.argv[1]).read_text().splitlines()
out = Path(sys.argv[2])
swap = next(row for row in rows if json.loads(row)["venue"] == "ORCA_WHIRLPOOL")
(out / "duplicate.jsonl").write_text("\n".join([swap, *reversed(rows)]) + "\n")
for name, edits in {
    "conflict": {"amountOutRaw": "1"},
    "unfinalized": {"commitment": "processed"},
    "badidentity": {"slot": 12},
    "badvenue": {"venue": "RAYDIUM_AMM_V4"},
    "badpath": {"instrumentId": "ORCA.../../outside"},
    "badamount": {"amountInRaw": "-1"},
}.items():
    row = json.loads(swap)
    row.update(edits)
    (out / f"{name}.jsonl").write_text(swap + "\n" + json.dumps(row) + "\n")
PY

[[ "$(import "$dir/duplicate.jsonl" "$dir/duplicate")" == "$expected" ]]
for case in conflict unfinalized badidentity badvenue badpath badamount; do
    if import "$dir/$case.jsonl" "$dir/$case" > "$dir/$case.log" 2>&1; then
        echo "Expected $case to be rejected" >&2
        exit 1
    fi
    [[ ! -e "$dir/$case" ]]
done

for entry in ORCA.SOL-USDC:1 JUPITER.SOL-USDC:2 METEORA.SOL-USDC:1 \
    RAYDIUM.SOL-USDC:1 RAYDIUM.FpECzw-WSOL:1 RAYDIUM.CiKu4e-USDC:1; do
    instrument="${entry%:*}"
    count="${entry##*:}"
    replay "$dir/archive" "$instrument" > "$dir/first"
    replay "$dir/archive" "$instrument" > "$dir/second"
    replay "$dir/duplicate" "$instrument" > "$dir/reordered"
    cmp "$dir/first" "$dir/second"
    cmp "$dir/first" "$dir/reordered"
    [[ $(grep -c 'update_type: *PublicTradeUpdate' "$dir/first") == "$count" ]]
    [[ $(grep -c 'update_type:' "$dir/first") == "$count" ]]
    printf '%s: %s trades; %s\n' "$instrument" "$count" "$(shasum -a 256 "$dir/first" | cut -d' ' -f1)"
done

# Sample the same captured legs through the standard VenueEventLoop, not a
# bespoke decoder. Run outside the checkout so the CLI cannot read any .env.
cargo build --locked -p monte-signal-sampling --bin signal_sampling
root="$PWD"
for entry in archive duplicate; do
    (cd "$dir"; "$root/target/debug/signal_sampling" \
        --spec "$root/tests/fixtures/market_data/solana-sparse/jupiter-trade-sampling.json" \
        --market-data-root "$dir/$entry" --output-path "$dir/$entry.csv")
    cmp "$root/tests/fixtures/market_data/solana-sparse/jupiter-trade-sampling.csv" "$dir/$entry.csv"
done

# Verify the offline Signal Viewer trace is the same market-data stream.
for entry in archive duplicate; do
    (cd "$dir"; "$root/target/debug/signal_sampling" \
        --spec "$root/tests/fixtures/market_data/solana-sparse/jupiter-trade-sampling.json" \
        --market-data-root "$dir/$entry" --trace-json --viewer-instrument JUPITER.SOL-USDC \
        --output-path "$dir/$entry.trace.json")
done
cmp "$dir/archive.trace.json" "$dir/duplicate.trace.json"
python3 - "$dir/archive.trace.json" "$dir/archive.csv" <<'PY'
import csv
import json
import math
import sys

with open(sys.argv[1], encoding="utf-8") as f:
    frames = json.load(f)["frames"]
with open(sys.argv[2], encoding="utf-8") as f:
    samples = list(csv.DictReader(f))
trades = [f for f in frames if f.get("update", {}).get("update_type") == "trade"]
assert len(trades) == len(samples) == 2
assert all(not f["book"]["bids"] and not f["book"]["asks"] for f in frames)
for frame, sample in zip(trades, samples, strict=True):
    assert frame["timestamp_ns"] == int(sample["timestamp"])
    assert frame["update"]["source_event_type"] == "Solana(Swap)"
    assert frame["update"]["instrument"] == "JUPITER.SOL-USDC"
    assert math.isclose(frame["update"]["trade_quantity"], float(sample["trade_quantity"]))
    assert math.isclose(frame["update"]["trade_price"], float(sample["trade_price"]))
PY
