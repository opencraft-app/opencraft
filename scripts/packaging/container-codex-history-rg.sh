#!/bin/sh
set -eu

# Installed only next to Native's bundled ripgrep in the container image. The
# ordinary rg available to Hands commands remains independent.
rg_native=${0}.native
if [ "${OPENCRAFT_CODEX_WORKSPACE_PERMISSIONS:-}" != 1 ]; then
    exec "$rg_native" "$@"
fi

case ${CODEX_HOME:-} in
    /*) ;;
    *) exit 2 ;;
esac
# A client deadline cannot terminate an independent Native child. Keep a real
# process deadline and lock; the site's Brain cgroup enforces read throughput.
exec /usr/bin/flock --nonblock --no-fork "$CODEX_HOME/.opencraft-history-rg.lock" \
    /usr/bin/timeout --kill-after=2s 15s /usr/bin/nice -n 10 /usr/bin/ionice -c 3 "$rg_native" "$@"
