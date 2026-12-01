import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, renameSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { changedPaths, planChanges, planRun, portableTargets } from "../../scripts/ci/ci-plan.mjs";

const webTargets = ['web-browser'];
const emptyPlan = { targets: [], audits: [], managedWeb: false, native: false, headlessTests: false, headlessPackage: false, extensions: false, website: false, websiteOnly: false };
const repository = { id: 42, full_name: 'opencraft-app/opencraft' };
const internalRequest = {
  repository,
  pull_request: { author_association: 'MEMBER', base: { ref: 'main', repo: repository }, head: { repo: repository } },
};
const planPullRequest = (paths, options = {}) => planRun(paths, { eventName: 'pull_request', event: internalRequest, ...options });

test('internal PRs defer the selected full jobs to the merge queue and run affected quick suites', () => {
  const paths = ['apps/workbench-web/src/runtime/example.ts', 'apps/local-agent-host/src/main.ts'];
  assert.deepEqual(planPullRequest(paths), { ...emptyPlan, fastPr: true, quickTests: ['chat', 'appserver-client'] });
  assert.deepEqual(planPullRequest(['apps/android/app/src/main/java/app/opencraft/host/MainActivity.kt']), { ...emptyPlan, fastPr: true, quickTests: ['chat', 'startup'] });
  assert.deepEqual(planPullRequest(['examples/extensions/example.ts']), { ...emptyPlan, fastPr: true, quickTests: ['extensions'] });
  assert.deepEqual(planPullRequest(['docs/develop/example.md']), { ...emptyPlan, fastPr: true, quickTests: [] });

  const group = planRun(paths, { eventName: 'merge_group', event: internalRequest });
  assert.deepEqual(group, { ...planChanges(paths, { event: 'merge_group' }), fastPr: false, quickTests: [] });
  assert.equal(group.headlessTests, true);
  assert.deepEqual(group.targets, webTargets);
  assert.equal(planRun(['packages/chat-core/src/index.ts'], { eventName: 'merge_group', event: {} }).managedWeb, true);
});

test('lightweight CI is limited to known organization members on canonical same-repository main PRs', () => {
  const path = 'apps/workbench-web/src/a.ts';
  const pull = internalRequest.pull_request;
  for (const candidate of [
    { ...pull, author_association: 'COLLABORATOR' },
    { ...pull, author_association: 'CONTRIBUTOR' },
    { ...pull, author_association: undefined },
    { ...pull, head: { repo: { id: 99 } } },
    { ...pull, head: { repo: null } },
    { ...pull, base: { ...pull.base, ref: 'release' } },
    { ...pull, base: { ...pull.base, repo: { id: 99 } } },
  ]) {
    const result = planPullRequest([path], { event: { repository, pull_request: candidate } });
    assert.deepEqual(result, { ...planChanges([path]), fastPr: false, quickTests: [] });
  }
  assert.equal(planPullRequest([path], { event: { repository: { ...repository, full_name: 'fork/opencraft' }, pull_request: pull } }).fastPr, false);
  assert.equal(planPullRequest([path], { event: { repository, pull_request: { ...pull, author_association: 'OWNER' } } }).fastPr, true);
  const missingDiff = planPullRequest([], { unknownDiff: true });
  assert.equal(missingDiff.fastPr, false);
  assert.equal(missingDiff.headlessPackage, true);
});

test('website changes retain the dedicated website plan for internal PRs', () => {
  for (const paths of [['website/static/site.css'], ['website/static/site.css', 'apps/workbench-web/src/runtime/example.ts']]) {
    assert.deepEqual(planPullRequest(paths), { ...planChanges(paths), fastPr: false, quickTests: [] });
  }
});

test('CI, dependency and server archive changes retain their existing PR checks', () => {
  for (const path of [
    '.github/workflows/build-matrix.yml', '.github/workflows/security.yml', '.gitleaks.toml',
    'scripts/ci/check-contribution-admission.py', 'scripts/check/check-source-text-tests.mjs',
    'tests/support/test-isolation.mjs', 'tests/tooling/ci-plan.test.mjs', 'config/build-matrix.json',
    'apps/workbench-web/package.json', 'runtime/dsh/package-lock.json',
    'packages/storage-node/src/index.ts', 'deploy/docker/Dockerfile',
  ]) assert.deepEqual(planPullRequest([path]), { ...planChanges([path]), fastPr: false, quickTests: [] }, path);
});

test('selected targets exist in the build artifact contract', () => {
  const matrix = JSON.parse(readFileSync(new URL("../../config/build-matrix.json", import.meta.url), 'utf8'));
  for (const target of portableTargets) assert(matrix.targets.some(entry => entry.id === target), target);
});
test('visual-only changes build Web without native packaging, server tests or update E2E', () => {
  assert.deepEqual(planChanges(['apps/workbench-web/src/components/sidebar.tsx', 'packages/design-system/src/tokens.web.scss']), {
    ...emptyPlan, targets: webTargets,
  });
});
test('docs-only and empty diffs need no build; main and weekly runs still audit unchanged dependencies', () => {
  for (const paths of [[], ['docs/develop/build-matrix.md', 'README.md', 'design/invariants.md']]) {
    assert.deepEqual(planChanges(paths), emptyPlan);
  }
  for (const event of ['push', 'schedule']) {
    assert.deepEqual(planChanges([], { event }).audits, ['.', 'runtime/dsh', 'apps/bridges/hermes']);
    assert.equal(planChanges([], { event }).managedWeb, false);
  }
});
test('website-only PRs and merge groups select the site and skip product checks', () => {
  const sitePaths = ['website/static/site.css', 'website/wrangler.jsonc', 'website/package-lock.json'];
  for (const event of ['pull_request', 'merge_group']) {
    assert.deepEqual(planChanges(sitePaths, { event }), { ...emptyPlan, website: true, websiteOnly: true });
    assert.deepEqual(planChanges([...sitePaths, 'packages/chat-core/src/index.ts'], { event }), {
      ...emptyPlan, website: true, targets: webTargets, managedWeb: true, headlessTests: true,
    });
  }
  assert.equal(planChanges(sitePaths, { event: 'push' }).websiteOnly, false);
  assert.equal(planChanges(sitePaths, { unknownDiff: true }).websiteOnly, false);
  assert.equal(planChanges(['apps/workbench-web/public/opencraft-icon.svg']).website, true);
});
test('taste Markdown skips product jobs for PRs and merge groups', () => {
  const docs = ['taste/conversation.md', 'taste/examples/session.md'];
  for (const event of ['pull_request', 'merge_group']) {
    assert.deepEqual(planChanges(docs, { event }), emptyPlan);
    for (const source of ['taste/example.ts', 'packages/chat-core/src/index.ts']) {
      assert.deepEqual(planChanges([...docs, source], { event }), {
        ...emptyPlan, targets: webTargets, managedWeb: true, headlessTests: true,
      }, source);
    }
  }
});
test('platform source never starts Electron, Android or macOS builds automatically', () => {
  assert.deepEqual(planChanges(['apps/android/app/src/main/java/app/opencraft/host/MainActivity.kt']), { ...emptyPlan, targets: webTargets });
  for (const path of ['apps/local-agent-host/src/main.ts', 'apps/opencraft-daemon/src/index.ts',
    'runtime/dsh/src/index.ts', 'apps/desktop/native/speech.swift']) {
    assert.deepEqual(planChanges([path]), { ...emptyPlan, headlessTests: true }, path);
  }
});
test('shared contracts and unknown build inputs retain Web and server coverage', () => {
  for (const path of ['packages/chat-core/src/index.ts', 'plugins/new-plugin/src/index.ts',
    'new-build-tool.config.js', 'packages/prompt-core/system-prompt.md', 'tests/sync.test.mjs']) {
    assert.deepEqual(planChanges([path]), {
      ...emptyPlan, targets: webTargets, managedWeb: true, headlessTests: true,
    }, path);
  }
});
test('release scripts, their tooling tests and other workflows need no product build', () => {
  for (const path of ['.github/workflows/codeql.yml', '.github/workflows/ios-testflight.yml',
    '.github/workflows/app-release.yml', '.github/workflows/container.yml', 'scripts/release/testflight-ios.mjs',
    'scripts/release/publish-container-release.sh', 'tests/tooling/ios-testflight.test.mjs']) {
    assert.deepEqual(planChanges([path]), emptyPlan, path);
  }
  // The matrix definition, its selector, shared actions and Web publishing keep their coverage.
  for (const path of ['.github/workflows/build-matrix.yml', '.github/workflows/ci-plan.yml',
    '.github/actions/owned-electron/action.yml', 'scripts/release/publish-workbench-web.mjs']) {
    assert.deepEqual(planChanges([path]).targets, webTargets, path);
  }
  // A release-tooling change beside product source still builds that source.
  assert.deepEqual(planChanges(['scripts/release/testflight-ios.mjs', 'apps/android/app/build.gradle.kts']).targets, webTargets);
});
test('root toolchain, lockfile, workflow and selector changes stay on Web/Linux', () => {
  for (const path of ['package.json', 'package-lock.json', '.nvmrc', '.npmrc', 'tsconfig.base.json',
    'config/build-matrix.json', '.github/workflows/ci-plan.yml', 'scripts/ci/ci-plan.mjs', 'tests/tooling/ci-plan.test.mjs']) {
    const plan = planChanges([path]);
    assert.deepEqual(plan.targets, webTargets, path);
    assert.deepEqual(plan.audits, ['.', 'runtime/dsh', 'apps/bridges/hermes'], path);
    assert.equal(plan.native, false, path);
    assert.equal(plan.headlessTests, true, path);
    assert.equal(plan.headlessPackage, path === 'config/build-matrix.json', path);
  }
});
test('server runtime changes test without packaging; archive inputs also build and smoke the archive', () => {
  for (const path of ['apps/headless-server/src/headless-server.mjs', 'apps/headless-server/src/headless-identity.mjs', 'tests/server/headless-server.test.mjs']) {
    const plan = planChanges([path]);
    assert.equal(plan.headlessTests, true, path);
    assert.equal(plan.headlessPackage, false, path);
  }
  for (const path of ['scripts/packaging/package-headless-linux.mjs', 'scripts/packaging/headless-web-build.mjs', 'scripts/packaging/install-headless-linux.sh',
    'scripts/packaging/headless-codex-launcher.sh', 'scripts/packaging/headless-server-launcher.sh', 'apps/headless-server/src/headless-web-release.mjs',
    'scripts/smoke/server/smoke-headless-package.mjs', 'scripts/server-deployment/service.mjs',
    'scripts/smoke/server/smoke-headless-release-upgrade.mjs', 'packages/storage-node/src/server/index.ts',
    'packages/sqlite-node/src/lifecycle.ts',
    'tests/server/headless-installer.test.mjs', 'tests/server/server-deployment.test.mjs', 'deploy/web-server/package.json']) {
    const plan = planChanges([path]);
    assert.equal(plan.headlessTests, true, path);
    assert.equal(plan.headlessPackage, true, path);
    assert.equal(plan.native, false, path);
    assert.deepEqual(plan.targets, webTargets, path);
  }
});
test('changes to the Headless upgrade action select the archive rehearsal', () => {
  const plan = planChanges(['.github/actions/headless-upgrade/action.yml']);
  assert.equal(plan.headlessPackage, true);
});
test('isolated lockfiles audit their own install roots and workspace manifests audit the root', () => {
  assert.deepEqual(planChanges(['runtime/dsh/package-lock.json']).audits, ['runtime/dsh']);
  assert.deepEqual(planChanges(['apps/bridges/hermes/package-lock.json']).audits, ['apps/bridges/hermes']);
  assert.deepEqual(planChanges(['apps/workbench-web/package.json']).audits, ['.']);
  assert.deepEqual(planChanges(['plugins/voice-input/package.json']).audits, ['.']);
});
test('managed Web is selected for update UI, deployment, protocol and Vite changes', () => {
  for (const path of ['apps/workbench-web/src/components/web-updates-settings.tsx',
    'apps/workbench-web/vite.config.ts', 'apps/workbench-web/public/opencraft-host-proxy-sw.js',
    'scripts/web-deployment/server.mjs', 'scripts/server-deployment/gateway.mjs',
    'packages/web-update-protocol/src/index.mjs', 'tests/server/web-deployment-source.test.mjs',
    'config/playwright.web-updates.config.mjs', 'config/playwright.web-updates.live.config.mjs', 'deploy/web-server/package.json']) {
    assert.equal(planChanges([path]).managedWeb, true, path);
  }
});
test('manual Web is the default, and missing diffs conservatively validate the Linux server archive', () => {
  const automatic = { ...emptyPlan, targets: webTargets, audits: ['.', 'runtime/dsh', 'apps/bridges/hermes'],
    managedWeb: true, headlessTests: true, extensions: true, website: true };
  assert.deepEqual(planChanges([], { event: 'workflow_dispatch' }), automatic);
  assert.deepEqual(planChanges([], { unknownDiff: true }), { ...automatic, headlessPackage: true });
});
test('only explicit manual full requests restore other platforms and macOS', () => {
  assert.deepEqual(planChanges([], { event: 'workflow_dispatch', fullMatrix: true }), {
    targets: portableTargets, audits: ['.', 'runtime/dsh', 'apps/bridges/hermes'], managedWeb: true,
    native: true, headlessTests: true, headlessPackage: true, extensions: true, website: true, websiteOnly: false,
  });
  for (const event of ['pull_request', 'push', 'schedule']) {
    assert.equal(planChanges(['package-lock.json'], { event, fullMatrix: true }).native, false);
    assert.deepEqual(planChanges(['package-lock.json'], { event, fullMatrix: true }).targets, webTargets);
  }
});
test('real Git diff covers merge-base semantics, deletions, renames, and more than 300 paths', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'opencraft-ci-plan-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => { mkdirSync(join(cwd, path, '..'), { recursive: true }); writeFileSync(join(cwd, path), text); };
  try {
    git('init', '-b', 'main'); git('config', 'user.name', 'CI test'); git('config', 'user.email', 'ci@example.invalid');
    put('apps/workbench-web/old.ts', 'old'); git('add', '.'); git('commit', '-m', 'base');
    const base = git('rev-parse', 'HEAD');
    git('checkout', '-b', 'feature');
    put('apps/android/new.kt', 'new');
    renameSync(join(cwd, 'apps/workbench-web/old.ts'), join(cwd, 'apps/android/moved.ts'));
    for (let i = 0; i < 350; i++) put(`docs/file-${i}.md`, 'docs');
    git('add', '.'); git('commit', '-m', 'changes'); const head = git('rev-parse', 'HEAD');
    git('checkout', 'main'); put('unrelated.config.js', 'base advanced'); git('add', '.'); git('commit', '-m', 'advance main');
    const advanced = git('rev-parse', 'HEAD');
    const paths = changedPaths('pull_request', { pull_request: { base: { sha: advanced }, head: { sha: head } } }, cwd);
    assert.equal(paths.length, 353);
    assert(paths.includes('apps/workbench-web/old.ts'));
    assert(paths.includes('apps/android/moved.ts'));
    assert(!paths.includes('unrelated.config.js'));
    assert.deepEqual(planChanges(paths).targets, webTargets);
    assert.deepEqual(new Set(changedPaths('push', { before: base, after: head }, cwd)), new Set(paths));
    assert.deepEqual(new Set(changedPaths('merge_group', { merge_group: { base_sha: base, head_sha: head } }, cwd)), new Set(paths));
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
test('CLI writes machine-readable outputs and falls back when a base commit is unavailable', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'opencraft-ci-output-'));
  try {
    const eventPath = join(cwd, 'event.json'), output = join(cwd, 'output'), summary = join(cwd, 'summary');
    writeFileSync(eventPath, JSON.stringify({ before: '0'.repeat(40), after: 'a'.repeat(40) }));
    execFileSync(process.execPath, [resolve('scripts/ci/ci-plan.mjs')], { cwd,
      env: { ...process.env, GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
      stdio: 'pipe',
    });
    const values = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => {
      const split = line.indexOf('='); return [line.slice(0, split), line.slice(split + 1)];
    }));
    assert.equal(values['has-builds'], 'true'); assert.equal(values['has-audits'], 'true');
    assert.equal(values['fast-pr'], 'false'); assert.deepEqual(JSON.parse(values['quick-tests']), []);
    assert.deepEqual(JSON.parse(values.targets), webTargets);
    assert.equal(values.native, 'false');
    assert.equal(values['headless-tests'], 'true');
    assert.equal(values['headless-package'], 'true');
    assert.match(readFileSync(summary, 'utf8'), /Diff unavailable: true/);
    assert.throws(() => changedPaths('push', { before: '--bad', after: 'a'.repeat(40) }, cwd));
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
test('CLI propagates explicit manual full-matrix requests without widening PRs', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'opencraft-ci-manual-'));
  try {
    const eventPath = join(cwd, 'event.json');
    writeFileSync(eventPath, '{}');
    for (const [event, full, expectedTargets, expectedNative] of [
      ['workflow_dispatch', 'false', webTargets, 'false'],
      ['workflow_dispatch', 'true', portableTargets, 'true'],
      ['pull_request', 'true', webTargets, 'false'],
    ]) {
      const output = join(cwd, `output-${event}-${full}`);
      execFileSync(process.execPath, [resolve('scripts/ci/ci-plan.mjs')], { cwd,
        env: { ...process.env, GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: eventPath,
          CI_FULL_MATRIX: full, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '' }, stdio: 'pipe' });
      const values = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => {
        const split = line.indexOf('='); return [line.slice(0, split), line.slice(split + 1)];
      }));
      assert.deepEqual(JSON.parse(values.targets), expectedTargets);
      assert.equal(values.native, expectedNative);
      assert.equal(values['headless-tests'], 'true');
      assert.equal(values['headless-package'], String(full === 'true'));
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});


test('extension guide and example select contract tests without platform builds', () => {
  for (const path of ['CONTRIBUTING.md', 'docs/develop/extension-development.md', 'docs/architecture/extensions/plugin-architecture.md',
    'docs/architecture/extensions/architecture-and-lifecycle.md',
    'docs/architecture/extensions/manifest-and-contributions.md',
    'docs/architecture/extensions/identity-and-execution.md',
    'docs/architecture/extensions/product-composition.md',
    'docs/architecture/extensions/implementation-and-acceptance.md',
    'examples/extensions/README.md', 'examples/extensions/hello.mjs', 'examples/extensions/serve.mjs', 'tests/extensions/extension-example.test.ts']) {
    assert.deepEqual(planChanges([path]), { ...emptyPlan, extensions: true }, path);
  }
});
test('contract, runtime, loader and regression changes retain builds and add extension tests', () => {
  for (const path of ['packages/extension-contract/src/index.ts', 'packages/extension-runtime/src/manager.ts',
    'apps/workbench-web/src/runtime/module-url-extension-loader.ts', 'tests/extensions/extension-installations.test.ts']) {
    const plan = planChanges([path]);
    assert.equal(plan.extensions, true, path);
    assert.deepEqual(plan.targets, webTargets, path);
  }
  assert.equal(planChanges(['README.md']).extensions, false);
  assert.equal(planChanges(['docs/architecture/browser/overview-and-ownership.md']).extensions, false);
  assert.equal(planChanges(['docs/architecture/extensions-guide.md']).extensions, false);
  assert.equal(planChanges(['package-lock.json']).extensions, true);
});

// This guards the executable CI configuration, not a product's source shape:
// these production-owner regressions must be selected and invoked by automation.
test('AppServer client owner selects an automatic job that executes its lifecycle regressions', () => {
  for (const path of ['packages/appserver-client/src/client.ts',
    'tests/protocol/appserver-client.test.ts', 'tests/protocol/appserver-connection-lifecycle.test.ts']) {
    assert.equal(planChanges([path]).headlessTests, true, path);
  }
  const scripts = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts;
  const clientSuite = scripts['test:appserver-client'].split(/\s+/);
  for (const file of ['tests/protocol/appserver-client.test.ts', 'tests/protocol/appserver-connection-lifecycle.test.ts']) {
    assert.ok(clientSuite.includes(file), file);
    assert.equal(scripts['test:appserver'].split(/\s+/).includes(file), false, 'aggregate delegates instead of duplicating the keeper');
  }
  assert.ok(scripts['test:appserver'].includes('npm run test:appserver-client'));
  const workflow = readFileSync(new URL('../../.github/workflows/build-matrix.yml', import.meta.url), 'utf8');
  const headlessJob = workflow.split('  linux-headless:')[1]?.split('\n  build-checks:')[0];
  assert.ok(headlessJob, 'automatic headless job remains present');
  assert.match(headlessJob, /\n        run: npm run test:appserver-client\n/u);
});
