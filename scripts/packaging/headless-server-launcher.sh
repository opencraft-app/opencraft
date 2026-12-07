#!/bin/sh
set -eu

opencraft_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
if [ "${1:-}" = storage ]; then
    shift
    exec "$opencraft_root/bin/node" "$opencraft_root/runtime/storage.mjs" "$@"
fi
exec "$opencraft_root/bin/node" "$opencraft_root/runtime/server.mjs" "$@"
