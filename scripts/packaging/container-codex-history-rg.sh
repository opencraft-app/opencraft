#!/bin/sh
set -eu

# Pinned Native rollout lookup, not a general wrapper for agent commands.
rg_native=${0}.native
if [ "${OPENCRAFT_LIMIT_NATIVE_HISTORY_SEARCH:-}" = 1 ] && [ "$#" -eq 9 ] &&
    [ "$1" = -l ] && [ "$2" = --fixed-strings ] && [ "$3" = --ignore-case ] &&
    [ "$4" = --no-ignore ] && [ "$5" = --glob ] && [ "$6" = '*.jsonl' ] && [ "$7" = -- ]; then
    case ${CODEX_HOME:-} in
        /*) case $9 in
            "$CODEX_HOME/sessions"|"$CODEX_HOME/archived_sessions")
                exec /usr/bin/timeout --kill-after=2s 85s "$rg_native" "$@" ;;
        esac ;;
    esac
fi
exec "$rg_native" "$@"
