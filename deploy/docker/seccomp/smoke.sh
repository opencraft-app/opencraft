#!/bin/sh
# Run inside Hands, using a disposable directory on the real workspace mount.
set -eu
workspace=${1:?workspace directory}
codex=${OPENCRAFT_CODEX_EXECUTABLE:-/opt/opencraft/runtime/codex/bin/codex}
fixture=$(mktemp -d "${workspace%/}/.hands-sandbox-smoke-XXXXXXXX")
outside=
trap 'rm -rf -- "$fixture"; if [ -n "$outside" ]; then rm -rf -- "$outside"; fi' EXIT
# :workspace also permits /tmp, so put the writable control outside that
# tree even when the full Docker smoke mounts its workspace under /tmp.
outside=$(mktemp -d /var/tmp/hands-sandbox-smoke-XXXXXXXX)
mkdir -p "$fixture/cwd/.git"
printf '%s\n' 'hands-sandbox-smoke' > "$fixture/cwd/input"
export HOME="$outside" CODEX_HOME="$outside/.codex" LC_ALL=C
mkdir "$CODEX_HOME"
cd "$fixture/cwd"

# Both sandbox invocations must execute the payload to completion. A bwrap
# startup failure must never count as evidence that a write was denied.
# Expansions belong to the shell running in the sandbox.
# shellcheck disable=SC2016
"$codex" sandbox -C "$PWD" -P :read-only -- /bin/sh -eu -c '
  test "$(pwd -P)" = "$1"
  test "$(cat input)" = hands-sandbox-smoke
  if message=$(touch read-only-write 2>&1); then exit 1; fi
  case $message in *"Read-only file system"*) ;; *) printf "%s\n" "$message" >&2; exit 1;; esac
  test ! -e read-only-write
  echo read-only-ok
' sandbox "$PWD"
# Expansions belong to the shell running in the sandbox.
# shellcheck disable=SC2016
"$codex" sandbox -C "$PWD" -P :workspace -- /bin/sh -eu -c '
  test "$(pwd -P)" = "$1"
  test "$(cat input)" = hands-sandbox-smoke
  printf "%s\n" probe > workspace-write
  test "$(cat workspace-write)" = probe
  rm workspace-write
  for protected in .git/git-write "$HOME/outside-write"; do
    if message=$(touch "$protected" 2>&1); then exit 1; fi
    case $message in *"Read-only file system"*) ;; *) printf "%s\n" "$message" >&2; exit 1;; esac
    test ! -e "$protected"
  done
  echo workspace-write-ok
' sandbox "$PWD"
