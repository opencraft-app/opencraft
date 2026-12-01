import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const sha = 'a'.repeat(40), digest = `sha256:${'b'.repeat(64)}`;
const workflow = await readFile(new URL('../../.github/workflows/container.yml', import.meta.url), 'utf8');
test('build, distribution and promotion cover the same architectures', () => {
  const architectures = section => [...section.matchAll(/- architecture: (\w+)/g)].map(match => match[1]).sort();
  const [build, distribute, promote] = workflow.split(/\n  (?:distribute|promote):/);
  assert.ok(architectures(build).length > 0);
  assert.deepEqual(architectures(distribute), architectures(build));
  assert.deepEqual(promote.match(/ARCHITECTURES: (.+)/)?.[1].trim().split(/\s+/).sort(), architectures(build));
});
test('publication is limited to main and protected Join release pushes with isolated write permissions', () => {
  const [build, distribute, promote] = workflow.split(/\n  (?:distribute|promote):/);
  assert.doesNotMatch(build, /packages: write/);
  assert.match(build, /docker save opencraft:local/);
  assert.doesNotMatch(workflow, /paths:|pull_request_target/);
  assert.match(workflow, /branches: \[main, 'release\/join-\*'\]/);
  for (const section of [build, distribute, promote]) {
    assert.match(section, /github.repository == 'opencraft-app\/opencraft'/);
    assert.match(section, /github.ref == 'refs\/heads\/main'/);
    assert.match(section, /github.event_name != 'pull_request'/);
    assert.match(section, /github.event_name == 'push' && github.ref_protected && startsWith\(github.ref, 'refs\/heads\/release\/join-'\)/);
  }
  assert.match(distribute, /packages: write/);
  assert.match(promote, /packages: write/);
  assert.match(distribute, /needs: docker-compose/);
  assert.match(promote, /needs: distribute/);
  assert.match(distribute, /if: >-\s+!cancelled\(\) && needs\.docker-compose\.result == 'success'/);
  assert.match(promote, /if: >-\s+!cancelled\(\) && needs\.distribute\.result == 'success'/);
  assert.match(promote, /group: container-ghcr-promotion/);
});
async function simulate(t, env = {}, script = 'promote') {
  const dir = await mkdtemp(join(tmpdir(), 'container-publication-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const log = join(dir, 'commands');
  const fake = `#!/bin/sh
printf '%s\\n' "$*" >> "$COMMAND_LOG"
case "$*" in
  'login '*) cat >/dev/null;;
  'push '*) [ "\${FAIL_PUSH:-}" != 1 ];;
  'pull '*) [ "\${FAIL_PULL:-}" != 1 ];;
  *'--format {{.Id}}') echo 'sha256:tested';;
  *'--format {{.Architecture}}') echo amd64;;
  *'org.opencontainers.image.revision'*) echo "$GITHUB_SHA";;
  *'--format {{index .RepoDigests 0}}') echo 'ghcr.io/opencraft-app/opencraft@${digest}';;
  *'--raw') printf '{"manifests":[%s]}\n' "$(for a in \${INDEX_ARCHITECTURES:-$ARCHITECTURES}; do printf '{"platform":{"os":"linux","architecture":"%s"}},' "$a"; done | sed 's/,$//')";;
  *'imagetools inspect '*':sha-'*)
    case "\${EXISTING:-missing}" in
      missing) echo 'manifest unknown' >&2; exit 1;;
      error) echo 'unauthorized' >&2; exit 1;;
      conflict) echo 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';;
      *) echo '${digest}';;
    esac;;
  *'--format {{.Manifest.Digest}}') echo '${digest}';;
esac
`;
  await writeFile(join(dir, 'docker'), fake, { mode: 0o755 });
  await writeFile(join(dir, 'git'), '#!/bin/sh\nprintf "%s\\trefs/heads/main\\n" "$REMOTE_SHA"\n', { mode: 0o755 });
  const node = process.execPath;
  await writeFile(join(dir, 'node'), `#!/bin/sh\nif [ "$1" = scripts/smoke/server/smoke-container.mjs ]; then echo smoke >> "$COMMAND_LOG"; exit 0; fi\nexec "${node}" "$@"\n`, { mode: 0o755 });
  const result = spawnSync('bash', [resolve(`scripts/ci/${script}-container.sh`)], {
    encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`,
      COMMAND_LOG: log, GH_TOKEN: 'test-only', GITHUB_ACTOR: 'test', GITHUB_SHA: sha, GITHUB_REF: 'refs/heads/main',
      GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', GITHUB_STEP_SUMMARY: join(dir, 'summary'),
      REMOTE_SHA: sha, ARCH: 'amd64', ARCHITECTURES: 'amd64 arm64', ...env },
  });
  return { ...result, commands: await readFile(log, 'utf8') };
}
test('validated digests become SHA and edge references', async t => {
  const r = await simulate(t); assert.equal(r.status, 0, r.stderr);
  assert.match(r.commands, /create --tag .*:sha-/); assert.match(r.commands, /create --tag .*:edge/);
});
test('a single-architecture run publishes its SHA and edge', async t => {
  const r = await simulate(t, { ARCHITECTURES: 'amd64' }); assert.equal(r.status, 0, r.stderr);
  assert.match(r.commands, /create --tag .*:sha-/); assert.match(r.commands, /create --tag .*:edge/);
});
test('an index missing a built architecture fails closed', async t => {
  const r = await simulate(t, { INDEX_ARCHITECTURES: 'amd64' }); assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.commands, /create --tag .*:(sha-|edge)/);
});
test('old main run cannot move edge backwards', async t => {
  const r = await simulate(t, { REMOTE_SHA: 'c'.repeat(40) }); assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.commands, /create --tag .*:edge/);
});
test('a Join release run publishes its SHA without moving edge even at the same source SHA as main', async t => {
  const r = await simulate(t, { ARCHITECTURES: 'amd64', GITHUB_REF: 'refs/heads/release/join-20261202' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.commands, /create --tag .*:sha-/);
  assert.doesNotMatch(r.commands, /create --tag .*:edge/);
});
for (const existing of ['error', 'conflict']) test(`existing SHA ${existing} fails closed`, async t => {
  const r = await simulate(t, { EXISTING: existing }); assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.commands, /create --tag .*:(sha-|edge)/);
});
test('identical SHA rerun does not overwrite the SHA tag', async t => {
  const r = await simulate(t, { EXISTING: 'same' }); assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.commands, /create --tag .*:sha-/);
});
test('distribution verifies a fresh registry pull of the private package and runs digest-pinned smoke', async t => {
  const r = await simulate(t, {}, 'distribute'); assert.equal(r.status, 0, r.stderr);
  const removed = r.commands.indexOf('image rm '), pulled = r.commands.indexOf('pull ');
  assert.ok(r.commands.indexOf('push ') < removed && removed < pulled, 'local copies are removed between push and pull');
  assert.doesNotMatch(r.commands, /logout/, 'the private package is pulled with the CI credential');
  assert.match(r.commands, /smoke/);
});
test('a failed registry pull fails closed before smoke', async t => {
  const r = await simulate(t, { FAIL_PULL: '1' }, 'distribute'); assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.commands, /smoke/);
});
