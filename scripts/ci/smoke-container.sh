#!/usr/bin/env bash
set -euo pipefail

# For disposable CI runners only. Ubuntu can deny capabilities inside a child
# user namespace even when the Hands container itself is AppArmor-unconfined.
# Bubblewrap needs those capabilities to set up its own loopback.
key=kernel.apparmor_restrict_unprivileged_userns
if original=$(sysctl -n "$key" 2>/dev/null) && [[ "$original" != 0 ]]; then
  trap 'sudo sysctl -q -w "$key=$original"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  sudo sysctl -q -w "$key=0"
fi

# The smoke applies this overlay only to Hands, checks the shipped seccomp
# profile is still active, and removes its project before this wrapper exits.
OPENCRAFT_CONTAINER_SMOKE_NO_HANDS_APPARMOR=1 node scripts/smoke/server/smoke-container.mjs
