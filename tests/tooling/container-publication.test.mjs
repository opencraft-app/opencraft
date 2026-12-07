import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const sha = 'a'.repeat(40), digest = `sha256:${'b'.repeat(64)}`;
const workflow = await readFile(new URL('../../.github/workflows/container.yml', import.meta.url), 'utf8');
const release = await readFile(new URL('../../.github/workflows/server-release.yml', import.meta.url), 'utf8');
test('build, distribution and promotion cover the same architectures', () => {
  const architectures = section => [...section.matchAll(/- architecture: (\w+)/g)].map(match => match[1]).sort();
  const [build, distribute, promote] = workflow.split(/\n  (?:distribute|promote):/);
  assert.ok(architectures(build).length > 0);
  assert.deepEqual(architectures(distribute), architectures(build));
  assert.deepEqual(promote.match(/ARCHITECTURES: (.+)/)?.[1].trim().split(/\s+/).sort(), architectures(build));
});
test('only official main runs and protected Join branch updates can export or publish', () => {
  const [build, distribute, promote] = workflow.split(/\n  (?:distribute|promote):/);
  const policy = [
    "github.repository == 'opencraft-app/opencraft' && github.ref_protected && !github.event.deleted",
    "&& ((github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch'))",
    "|| (github.event_name == 'push' && !github.event.created && startsWith(github.ref, 'refs/heads/release/join-')))",
  ].join(' ');
  const conditions = (section, indentation) => [...section.matchAll(
    new RegExp(`^ {${indentation}}if: >-\\n((?: {${indentation + 2}}[^\\n]+\\n)+)`, 'gm'),
  )].map(([, lines]) => lines.trim().replace(/\s+/g, ' '));
  assert.match(workflow, /branches: \[main, 'release\/join-\*'\]/);
  assert.doesNotMatch(workflow, /paths:|pull_request_target/);
  assert.doesNotMatch(build, /packages: write/);
  const exportAndUpload = build.slice(build.indexOf('- name: Export the tested image'));
  assert.match(exportAndUpload, /docker save opencraft:local/);
  assert.match(exportAndUpload, /actions\/upload-artifact@/);
  assert.deepEqual(conditions(exportAndUpload, 8), [policy, policy]);
  for (const [section, prerequisite] of [[distribute, 'docker-compose'], [promote, 'distribute']]) {
    assert.match(section, /packages: write/);
    assert.ok(section.includes(`needs: ${prerequisite}\n`));
    assert.deepEqual(conditions(section, 4), [
      `!cancelled() && needs.${prerequisite}.result == 'success' && ${policy}`,
    ]);
  }
  assert.ok(promote.includes('group: container-ghcr-promotion-${{ github.sha }}'));
});
test('distribution installs locked smoke dependencies before the step that receives the registry token', () => {
  const [, distribute] = workflow.split(/\n  (?:distribute|promote):/);
  const install = distribute.indexOf('npm ci --ignore-scripts --no-audit --no-fund');
  const credential = distribute.indexOf('GH_TOKEN:');
  assert.ok(install >= 0 && credential > install);
});
test('both build workflows use the hosted-runner smoke entry point', () => {
  for (const build of [workflow, release]) {
    assert.match(build, /run: bash scripts\/ci\/smoke-container\.sh/);
    assert.doesNotMatch(build, /scripts\/smoke\/server\/smoke-container\.mjs/);
  }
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
  await writeFile(join(dir, 'sysctl'), '#!/bin/sh\n[ -n "$USERNS_RESTRICTION" ] && echo "$USERNS_RESTRICTION"\n', { mode: 0o755 });
  await writeFile(join(dir, 'sudo'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$COMMAND_LOG"\n', { mode: 0o755 });
  const node = process.execPath;
  await writeFile(join(dir, 'node'), `#!/bin/sh
if [ "$1" = scripts/smoke/server/smoke-container.mjs ]; then
  echo "smoke $OPENCRAFT_IMAGE $OPENCRAFT_CONTAINER_SMOKE_NO_HANDS_APPARMOR" >> "$COMMAND_LOG"
  exit "$SMOKE_EXIT"
fi
exec "${node}" "$@"
`, { mode: 0o755 });
  const result = spawnSync('bash', [resolve(`scripts/ci/${script}-container.sh`)], {
    encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`,
      COMMAND_LOG: log, GH_TOKEN: 'test-only', GITHUB_ACTOR: 'test', GITHUB_SHA: sha,
      GITHUB_REF: 'refs/heads/main', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', GITHUB_STEP_SUMMARY: join(dir, 'summary'),
      REMOTE_SHA: sha, ARCH: 'amd64', ARCHITECTURES: 'amd64 arm64',
      USERNS_RESTRICTION: '1', SMOKE_EXIT: '0', ...env },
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
test('a Join release publishes its SHA without moving edge, even if the SHA matches main', async t => {
  const r = await simulate(t, { ARCHITECTURES: 'amd64', GITHUB_REF: 'refs/heads/release/join-drill' });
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
  assert.deepEqual(r.commands.trim().split('\n').slice(-3), [
    'sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0',
    `smoke ghcr.io/opencraft-app/opencraft@${digest} 1`,
    'sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=1',
  ]);
});
test('distribution restores the host restriction and propagates a smoke failure', async t => {
  const r = await simulate(t, { SMOKE_EXIT: '23' }, 'distribute');
  assert.equal(r.status, 23);
  assert.match(r.commands, /smoke [^\n]+\nsysctl -q -w kernel\.apparmor_restrict_unprivileged_userns=1\n$/);
});
test('distribution does not write the host sysctl where it is unavailable or already zero', async t => {
  for (const restriction of ['', '0']) {
    const r = await simulate(t, { USERNS_RESTRICTION: restriction }, 'distribute');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.commands, /smoke [^\n]+ 1\n$/);
    assert.doesNotMatch(r.commands, /sysctl -q -w/);
  }
});
test('a failed registry pull fails closed before smoke', async t => {
  const r = await simulate(t, { FAIL_PULL: '1' }, 'distribute'); assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.commands, /smoke/);
});
