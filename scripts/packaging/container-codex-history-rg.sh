#!/bin/sh
set -eu

# Pinned Native rollout lookup, not a general wrapper for agent commands.
rg_native=${0}.native
seconds=${OPENCRAFT_NATIVE_HISTORY_RG_TIMEOUT_SECONDS:-}
if [ -n "$seconds" ] && [ "$#" -eq 9 ] &&
    [ "$1" = -l ] && [ "$2" = --fixed-strings ] && [ "$3" = --ignore-case ] &&
    [ "$4" = --no-ignore ] && [ "$5" = --glob ] && [ "$6" = '*.jsonl' ] && [ "$7" = -- ]; then
    case ${CODEX_HOME:-} in
        /*) case $9 in
            "$CODEX_HOME/sessions"|"$CODEX_HOME/archived_sessions")
                exec /usr/bin/timeout --kill-after=2s "${seconds}s" "$rg_native" "$@" ;;
        esac ;;
    esac
fi
exec "$rg_native" "$@"
