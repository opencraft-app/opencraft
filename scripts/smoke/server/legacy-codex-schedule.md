# Expired Codex conversation schedule fixture

Run on Linux x64 with the repository's Node version, Python 3.11 or later on `PATH`, and installed workspace dependencies. The fixture builds the affected managed Headless release from a clean checkout of `e2bec5d4c1ecee7c4d35725655e8716511a907b1`.

```sh
git worktree add --detach ../legacy-codex-baseline e2bec5d4c1ec
(cd ../legacy-codex-baseline && npm ci --no-audit --no-fund)
release_dir="$(mktemp -d)"
node scripts/smoke/server/build-legacy-codex-schedule.mjs ../legacy-codex-baseline "$release_dir"
node --import tsx scripts/smoke/server/legacy-codex-schedule.mjs "$release_dir/package"
```

The smoke checks that the first naturally due occurrence completes while the historical authorization is current. The next occurrence of the same plan fails after expiry, and the original conversation gains zero additional native turns. A second session for the same Human observes both occurrences after the seeding connection closes. Append `--expect-delivery` to run the desired assertion directly and see it fail with expected `completed` and one new turn. The isolated release uses the built-in Human OIDC flow, a loopback model, and opaque account-environment delivery through the native Codex AppServer. The test deployment supplies the legacy sender name from the verified OIDC subject.

## Reuse in scheduler and upgrade tests

Import `withLegacyCodexSchedule` from `legacy-codex-schedule.mjs` in a Node test running with `--import tsx`. Call `await withLegacyCodexSchedule(releaseDirectory, async (fixture) => { /* upgrade and check */ })`. The callback receives the existing `dataDirectory`, `workspace`, `home`, `origin`, `authConfig` and `modelUrl`, along with the Human `actorId`, the original conversation and schedule IDs in `seed`, the completed control in `firstRun`, and the failed occurrence in `run`.

The old release is stopped before the callback, so it can run the offline importer against that data directory. Start the candidate on the same loopback origin to reuse the fixture's OIDC issuer and account. Call `await fixture.login()` to obtain a fresh session for the same Human. The issuer, model and temporary state remain available until the callback returns.

For a test that already owns a running release, `seedLegacyCodexSchedule(request, { expiresAt, workspace })` creates the conversation and schedule through an authenticated AppHost request function. The test supplies the short-lived Human session's expiry. `assertScheduledTurnDelivered({ state, newTurns })` applies the desired assertion to the candidate's observed outcome.
