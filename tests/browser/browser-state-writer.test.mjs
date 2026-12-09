import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireBrowserStateWriter } from "../../apps/headless-server/src/remote-browser-state-file.mjs";

test(
  "browser writers for separate directories can bind concurrently at the same path",
  { skip: process.platform !== "linux" },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "browser-writer-"));
    const path = join(root, "state");
    const firstDirectory = join(root, "first-state");
    let releaseFirst, releaseSecond;
    try {
      await mkdir(path);
      releaseFirst = await acquireBrowserStateWriter(path);

      // Reuse the same canonical path for a different backing directory, as
      // separate mounts do, while keeping both writers in the same netns.
      await rename(path, firstDirectory);
      await mkdir(path);
      releaseSecond = await acquireBrowserStateWriter(path);

      await assert.rejects(acquireBrowserStateWriter(firstDirectory), { code: "BROWSER_UNAVAILABLE", retryable: true });
      await releaseFirst();
      releaseFirst = await acquireBrowserStateWriter(firstDirectory);
    } finally {
      await releaseSecond?.();
      await releaseFirst?.();
      await rm(root, { recursive: true, force: true });
    }
  },
);
