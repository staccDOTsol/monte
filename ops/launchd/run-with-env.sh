#!/bin/sh
# Source the operator env file, then exec the job. The file stays outside
# this repo. It may hold RPC URLs and keypair paths. This script prints
# neither.
set -eu
if [ "${FLEET_ENV_FILE:-}" != "" ]; then
  if [ ! -f "$FLEET_ENV_FILE" ]; then
    echo "FLEET_ENV_FILE does not exist" >&2
    exit 1
  fi
  set -a
  # shellcheck disable=SC1090
  . "$FLEET_ENV_FILE"
  set +a
fi
if [ "$#" -eq 0 ]; then
  echo "missing command" >&2
  exit 1
fi
exec "$@"
