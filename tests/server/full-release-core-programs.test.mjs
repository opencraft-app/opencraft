import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleCodexCore } from '../../scripts/full-release/core-programs.mjs';

test('independently packaged Core ships account Core, APP server and its history Worker together', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oc-packaged-core-'));
  const repositoryRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const directory = join(root, 'package/full/core');
  try {
    await bundleCodexCore({ repositoryRoot, directory });
    assert.deepEqual((await readdir(directory)).sort(), ['app-server.cjs', 'main.cjs', 'transcript-cache-storage-worker.mjs']);
    assert.match(await readFile(join(directory, 'transcript-cache-storage-worker.mjs'), 'utf8'), /parentPort/);
    for (const name of ['app-server.cjs', 'main.cjs']) {
      assert.doesNotMatch(await readFile(join(directory, name), 'utf8'), /generation-registry-worker|router-evidence-worker/u);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
