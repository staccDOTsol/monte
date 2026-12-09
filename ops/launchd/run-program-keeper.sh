#!/bin/sh
# Launch the public toro-keeper CLI. Broadcast and proceeds-split stay off
# unless the operator sets them in the env file this process already sourced.
set -eu
: "${TORO_PROTOCOL_ROOT:?TORO_PROTOCOL_ROOT is required}"
: "${NODE:?NODE is required}"
: "${SOLANA_RPC_URL:?SOLANA_RPC_URL is required}"
: "${SOLANA_KEYPAIR:?SOLANA_KEYPAIR is required}"

cli="$TORO_PROTOCOL_ROOT/packages/toro-keeper/dist/cli.js"
if [ ! -f "$cli" ]; then
  echo "toro-keeper cli is not built: $cli" >&2
  exit 1
fi

set -- "$NODE" "$cli" \
  --rpc "$SOLANA_RPC_URL" \
  --keypair "$SOLANA_KEYPAIR" \
  --floor-sol "${TORO_KEEPER_FLOOR_SOL:-0.25}" \
  --interval-ms "${TORO_KEEPER_INTERVAL_MS:-8000}" \
  --min-profit-lamports "${TORO_KEEPER_MIN_PROFIT_LAMPORTS:-3000}" \
  --compute-units "${TORO_KEEPER_COMPUTE_UNITS:-800000}"

if [ -n "${TORO_KEEPER_PROCEEDS_RECIPIENT:-}" ]; then
  set -- "$@" --proceeds-split-recipient "$TORO_KEEPER_PROCEEDS_RECIPIENT"
  if [ -n "${TORO_KEEPER_PROCEEDS_BPS:-}" ]; then
    set -- "$@" --proceeds-split-bps "$TORO_KEEPER_PROCEEDS_BPS"
  fi
  if [ -n "${TORO_KEEPER_PROCEEDS_MIN_USD:-}" ]; then
    set -- "$@" --proceeds-split-min-usd "$TORO_KEEPER_PROCEEDS_MIN_USD"
  fi
  if [ -n "${TORO_KEEPER_SPLIT_STATE:-}" ]; then
    set -- "$@" --proceeds-split-state "$TORO_KEEPER_SPLIT_STATE"
  fi
fi

if [ -n "${TORO_KEEPER_REBATE_ADDRESS:-}" ]; then
  set -- "$@" --helius-rebate-address "$TORO_KEEPER_REBATE_ADDRESS"
fi

if [ "${TORO_KEEPER_OPERATOR_MAINTENANCE:-}" = "1" ]; then
  set -- "$@" --operator-maintenance
fi

if [ "${TORO_KEEPER_EXECUTE:-}" = "1" ]; then
  set -- "$@" --execute
fi

exec "$@"
