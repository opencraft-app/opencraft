#!/usr/bin/env bash
# Independently exercise the image's root Hands file owner and native sandbox.
# The ordinary Compose smoke covers the unchanged non-root Hands and all roles.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd -P)
security=(--security-opt "seccomp=$root/deploy/docker/seccomp/hands.json")
if [[ ${OPENCRAFT_CONTAINER_SMOKE_NO_HANDS_APPARMOR:-} == 1 ]]; then
  security+=(--security-opt apparmor=unconfined)
fi
docker run --rm --interactive --network none --user 0:0 --cap-drop ALL \
  --cap-add SYS_ADMIN --cap-add SETUID --cap-add SETGID --cap-add SYS_CHROOT \
  --cap-add DAC_OVERRIDE --cap-add CHOWN --cap-add FOWNER --cap-add KILL --cap-add SETFCAP \
  "${security[@]}" --mount "type=bind,src=$root/deploy/docker/seccomp/smoke.sh,dst=/sandbox-smoke.sh,readonly" \
  --entrypoint /bin/sh "${OPENCRAFT_IMAGE:-opencraft:local}" -eu -s <<'CONTAINER'
export OPENCRAFT_DATA_DIR=/state OPENCRAFT_WORKSPACE_DIR=/old-workspace OPENCRAFT_EXECUTION_DIR=/run/workspace-smoke
export OPENCRAFT_HANDS_NEW_SESSION_ROOT=/managed-codex-workspaces
mkdir -m 0700 "$OPENCRAFT_DATA_DIR" "$OPENCRAFT_WORKSPACE_DIR" "$OPENCRAFT_EXECUTION_DIR"
mkdir -m 0711 "$OPENCRAFT_HANDS_NEW_SESSION_ROOT"
mkdir -m 0700 "$OPENCRAFT_WORKSPACE_DIR/retained"
chown 1000:1000 "$OPENCRAFT_WORKSPACE_DIR" "$OPENCRAFT_WORKSPACE_DIR/retained"
before=$(stat -c '%u:%g:%a' "$OPENCRAFT_WORKSPACE_DIR" "$OPENCRAFT_WORKSPACE_DIR/retained")
bin=/opt/opencraft/bin/node
"$bin" /opt/opencraft/runtime/hands-files-owner.mjs &
owner=$!
trap 'kill "$owner" 2>/dev/null || true; wait "$owner" 2>/dev/null || true' EXIT
n=0
until [ -S "$OPENCRAFT_EXECUTION_DIR/files.sock" ]; do
  kill -0 "$owner"
  n=$((n + 1))
  [ "$n" -lt 100 ]
  sleep 0.1
done
cwd=$("$bin" --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { request } from 'node:http';
const root = process.env.OPENCRAFT_HANDS_NEW_SESSION_ROOT;
const directory = process.env.OPENCRAFT_EXECUTION_DIR;
const token = (await readFile(directory + '/files.token', 'utf8')).trim();
const call = (value, credential = token) => new Promise((accept, reject) => {
  const req = request({ socketPath: directory + '/files.sock', path: '/internal/codex-workspace',
    method: 'POST', headers: { authorization: 'Bearer ' + credential } }, async response => {
    try {
      let raw = '';
      for await (const chunk of response) raw += chunk;
      accept({ status: response.statusCode, value: raw && JSON.parse(raw) });
    } catch (error) { reject(error); }
  });
  req.once('error', reject);
  req.end(JSON.stringify(value));
});
const key = '1'.repeat(64);
assert.equal((await call({ key }, 'invalid')).status, 401);
assert.notEqual((await call({ key, path: '/old-workspace/retained' })).status, 200);
assert.deepEqual(await readdir(root), []);
const first = await call({ key });
assert.equal(first.status, 200);
const { cwd } = first.value;
assert.match(cwd, /^\/managed-codex-workspaces\/thread-[a-f0-9]{64}$/u);
const info = await stat(cwd);
assert.deepEqual([info.uid, info.gid, info.mode & 0o777], [0, 0, 0o700]);
assert.deepEqual(await call({ key }), first);
assert.notEqual((await call({ key: '2'.repeat(64) })).value.cwd, cwd);
assert.equal((await readdir(root)).length, 2);
console.log(cwd);
JS
)
proof=$(/bin/sh /sandbox-smoke.sh "$cwd")
[ "$proof" = "$(printf 'read-only-ok\nworkspace-write-ok')" ]
after=$(stat -c '%u:%g:%a' "$OPENCRAFT_WORKSPACE_DIR" "$OPENCRAFT_WORKSPACE_DIR/retained")
[ "$after" = "$before" ]
printf '%s\n' "$proof"
grep -E '^Cap(Eff|Bnd):' /proc/1/status
CONTAINER
