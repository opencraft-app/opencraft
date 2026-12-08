# Security

## Reporting a vulnerability

Report vulnerabilities privately through the repository's GitHub private security advisory (Security → Advisories → Report a vulnerability). Include the
affected version or commit, reproduction steps, impact and a redacted diagnostic
sample. Keep credentials, private host addresses, user conversations and prompts
out of public issues, pull requests and Actions logs.

The current release and `main` are the active maintenance targets. Older releases
should be upgraded or assessed against the current code before reporting.

## Repository checks

- PR and merge queue workflows check the newly introduced commits before build
  planning, tests and security scans. Author, committer and `Co-authored-by`
  addresses ending in `@tencent.com` are rejected, case-insensitively.
  Historical exceptions apply to explicitly listed full commit IDs. New commits using the same address are checked.
  The check uses the recorded Git identities and compares against the event's
  base commit. The required `build-checks` and `security-checks` both require admission.
- The `security` workflow scans every PR and main push with Gitleaks. PR dependency
  audits select changed npm installation roots; main pushes, weekly and manual
  runs audit all three roots. Managed Web regression/Playwright runs when update
  or deployment inputs change. The selection policy and stable aggregate checks
  are documented in [Build Matrix](docs/develop/build-matrix.md#pull-request-ci-selection).
- Dependabot covers the root workspace, isolated DSH runtime, `apps/bridges/hermes` and
  GitHub Actions. Credentials belong to a deployment user's private configuration.
- The CodeQL workflow analyzes JavaScript/TypeScript when the repository is public.
  Private repositories require the corresponding GitHub Code Security entitlement.
- `.gitleaks.toml` uses the default rules without repository-specific exceptions.

For local inspection, scan a clean export of the intended commit with Gitleaks
8.30.1 or newer, using this repository's configuration. Run `npm audit` in the root,
`runtime/dsh` and `apps/bridges/hermes`; retain the findings and verify each lockfile is
unchanged. A failed audit is a finding, not a completed remediation.

### Outstanding dependency findings (2026-10-13)

Compatible dependency updates clear the isolated DSH runtime audit. The root
workspace audit still reports high-severity findings from `braces@3.0.3`
([GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)) and
`node-forge@1.4.0`
([GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv)),
including their dependent packages. Neither package has a patched release at
the time of this check. npm's suggested Expo major downgrade is not a compatible
fix for the current Expo/React Native stack. Lower-severity findings also remain;
rerun `npm audit` for the current inventory. These findings are not remediated.
The upstream CI policy below determines whether findings block integration.

### Upstream audit policy (2026-10-18)

Dependency vulnerability findings are advisory rather than integration blockers
under the owner's current migration decision. This policy is independent of
repository visibility. The security workflow runs the full audit at each
selected installation root and retains its complete JSON report for three days.
The Actions summary explicitly identifies advisory findings as unresolved.
Registry errors, invalid reports, failed installations and lockfile changes
still fail. Secrets scans, managed Web regressions and required aggregate checks
remain mandatory. No dependency versions or advisory records are hidden.

Local invocation defaults to the existing high-severity failure threshold;
`NPM_AUDIT_REPORT_ONLY=true` explicitly selects advisory output. CI keeps that
mode when the upstream becomes public. No findings are represented as fixed.
Source cleanup was removed from the upstream migration prerequisites, and a later
provenance scan and de-sensitization pass removed internal host, contact and
identity references from the public tree. That pass neither cleared nor rewrote
source records and notices.

### Compatible dependency remediation (2026-10-17)

The lockfile now selects DOMPurify 3.4.17 and shell-quote 1.12.0 within
their existing dependency ranges. Hermes selects fflate 0.4.9, a patch in its
existing 0.4 series; its generated gzip consumer is unchanged. These versions
address [DOMPurify rawtext](https://github.com/advisories/GHSA-6688-9rhm-gjv2),
[DOMPurify detached hooks](https://github.com/advisories/GHSA-p98j-92pf-mc4p),
[fflate ZIP64 parsing](https://github.com/advisories/GHSA-px8p-9vwx-vf98) and
[shell-quote line terminators](https://github.com/advisories/GHSA-pqg4-j6r4-53mv).
Updating a library does not establish that the product used the vulnerable
configuration. The root audit still has other findings and remains a failing
release check; no exception, framework downgrade or provenance clearance is
implied. Audit the exact candidate and all its workspace manifests rather than
comparing counts from different source trees.

### Compatible dependency remediation (2026-10-18)

A further update within the existing dependency ranges selects brace-expansion
1.1.21, 2.1.7 and 5.0.12, fast-uri 3.1.8, http-cache-semantics 4.3.0,
undici 6.29.1 and 7.30.1, and react-router 7.18.4. The exact candidate audit
no longer reports those five package names. No unrelated lock entries, framework
versions or audit rules are removed. These changes require the original routing,
HTTP, packaging and cross-platform regression checks before delivery.

The root audit still fails: the candidate has 70 affected package entries
(3 low, 16 moderate, 51 high, no critical), compared with 75 on its exact base.
These counts include dependent packages and are not counts of independent
vulnerabilities. The unresolved braces/node-forge findings remain in force;
sharp outside the existing 0.34 dependency line requires separate compatibility
assessment. This update neither clears provenance nor authorizes publication.

## Publication boundaries

Public-release preparation includes source and Git-history secret scans,
author/committer identity checks, dependency findings, and the project's license
and third-party notices. A source scan does not erase historical data. Keep
machine deployment records in ignored `.local/`, and report any unverified steps.

Use an approved personal Git identity for new commits. Published-history cleanup
requires the repository owner's explicit authorization; ordinary commits and
pushes preserve history and repository visibility. The owner has authorized the
canonical GitHub public cutover, with the previous repository retained as a
private archive. Do not expose credentials or account data.

### Image packaging dependency remediation (2026-10-18)

The separately assessed direct development dependency Sharp moves from 0.34.5
to 0.35.5, retaining its no-install-script policy and the existing image
optimizer. The exact candidate audit no longer reports Sharp; it still fails
with 69 affected package entries (3 low, 16 moderate, 50 high, no critical).
These are associated dependency records, not independent vulnerability counts.
No audit rule, framework dependency or unpatched finding is exempted.

Compatibility checks exercise PNG pixels/alpha, JPEG orientation, WebP format
and dimension limits, non-enlargement and corrupt-input failure under build
and release Node runtimes. Original product image sources remain unchanged;
actual copied-asset comparisons distinguish encoded-byte differences from
decoded-pixel differences. Public release, provenance and upstream acceptance
remain separate checks.

### Dependency security updates (2026-11-02)

The root workspace overrides body-parser 2.4.0, qs 6.16.1, node-forge 1.4.1,
zod 4.6.6, @hono/node-server 2.1.3, fast-uri 3.1.9, hono 4.13.11, ip-address
10.7.4, minimatch 11.0.1, glob 14.0.2 and katex 0.19.0. The isolated DSH runtime
selects body-parser 2.4.0, qs 6.16.1, zod 4.6.6, fast-uri 3.1.9,
@hono/node-server 2.1.3, hono 4.13.13 and ip-address 10.7.4. The desktop
toolchain moves Electron to 44.9.1 and @electron/universal and @electron/asar
to 3.0.6 and 4.3.1. The major updates are exercised by workspace typechecks and
the connector, MCP-app and DSH bridge suites.

The root workspace vendors `deepmerge` 4.3.1 as `vendor/deepmerge` version
4.3.2-opencraft.1 and pins it through a `file:` dependency and the
`$deepmerge` override. Upstream has not published a release after 4.3.1. The
backport writes `__proto__`, `constructor` and `prototype` keys as own data
properties, so a source object cannot change the merged object's prototype
([GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4)).
`npm ci`, the workspace dependency audit and Expo config resolution pass with
the vendored package, and the lockfile records the non-vulnerable version.
Remove the vendor copy once upstream publishes a fixed release or Expo stops
depending on `deepmerge`.

The DSH runtime still installs @deepseek-ai/dsh-client-connection 0.1.1-rc.2
([GHSA-8m2g-8cgm-3vcp](https://github.com/advisories/GHSA-8m2g-8cgm-3vcp)).
The advisory is fixed in 0.1.2-alpha.1, but every 0.1.2+ engine release also
requires the DSH engine migration: browser launch-token authentication for the
`/api` transport, Remote RPC names changed from dotted (`settings.describe`,
`session.history`, `credentials.*`, `llm.*`) to slash names, and `llm.*` no
longer exists. Engine 0.1.2-rc.1 crashes while watching `--patch` layers
because the Cordis HMR service is absent; 0.1.7-rc.2 removed
`ctx.jobs.onJobsChanged`, so the capability plugin cannot activate;
0.1.6-alpha.2 boots that plugin but rejects the existing dotted calls (401
without the launch token exchange, 404 after it). This finding is not
remediated and needs a coordinated engine migration rather than a
dependency-only update.

### Compatible dependency remediation (2026-11-07, updated 2026-11-11)

The root workspace overrides six transitive dependency lines to fixed
releases: `lodash-es` 4.18.1
([GHSA-r5fr-rjxr-66jc](https://github.com/advisories/GHSA-r5fr-rjxr-66jc),
[GHSA-xxjr-mmjv-4gpg](https://github.com/advisories/GHSA-xxjr-mmjv-4gpg))
below Mermaid's Chevrotain grammar packages; `nanoid` 3.3.20 and 5.1.16
([GHSA-28wg-ghj8-5hjv](https://github.com/advisories/GHSA-28wg-ghj8-5hjv),
[GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8),
[GHSA-mwcw-c2x4-8c55](https://github.com/advisories/GHSA-mwcw-c2x4-8c55) and
[GHSA-xwg4-73v4-xw9w](https://github.com/advisories/GHSA-xwg4-73v4-xw9w))
under Excalidraw and mermaid-to-excalidraw; `re2js` 2.8.7
([GHSA-gg6h-894w-4m9c](https://github.com/advisories/GHSA-gg6h-894w-4m9c))
under pi-interactive-shell; `undici` 8.12.3
([GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx) and
seven related HTTP, TLS, WebSocket and EventSource advisories) under the Pi
coding agent; the esbuild 0.18 line to 0.25.12
([GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99)) used
by Drizzle Kit's @esbuild-kit config loader; and `node-forge` 1.4.3
([GHSA-6889-vf6x-f3g5](https://github.com/advisories/GHSA-6889-vf6x-f3g5),
[GHSA-6cv4-p8m7-4r25](https://github.com/advisories/GHSA-6cv4-p8m7-4r25),
[GHSA-j8rw-jp99-435v](https://github.com/advisories/GHSA-j8rw-jp99-435v) and
[GHSA-w4xr-hqv8-ch44](https://github.com/advisories/GHSA-w4xr-hqv8-ch44))
below Expo CLI's code-signing certificate helper. The node-forge line moves
from the previously selected 1.4.1 to 1.4.3; the only consumer is
`@expo/code-signing-certificates`, and the patch release keeps that API. The
nanoid 4 to 5 and esbuild 0.18 to 0.25 overrides cross a major line; both
callers are checked against the selected release. nanoid 4 and 5 are ESM-only
and the consumers use only the named `nanoid` export; the loader uses the
stable `transform` and `transformSync` API.

`npm ci`, the root dependency audit and an OSV query over all 1,769
package/version entries in the root lockfile report no advisories. The
candidate passes the typechecks of the seven affected workspaces, the Pi
engine suite (78 tests), the structured-preview tests, the Web build
(including the Excalidraw and Mermaid dynamic imports) and the 1,038-file
browser compatibility check. A Node smoke parses a Mermaid diagram, generates
nanoid values, signs a SHA-256 digest with node-forge, compiles a RE2JS matcher
and loads the Drizzle config through the upgraded esbuild. No lock entries
outside the named lines changed except the in-range undici 7.30.2 patch and
the new esbuild platform binaries.

The isolated DSH runtime remains unremediated. The 2026-11-12 registry check
still finds 0.1.1-rc.2 as the newest release in the 0.1.1 line and 0.2.2-rc.1
as the newest published engine. The installed
`@deepseek-ai/dsh-client-connection` 0.1.1-rc.2 still serves the
`/api/events.mux` and `/api/events.host` downlinks used by
`apps/local-agent-host`; fixed engine releases changed that transport to the
launch-token/signed-cookie browser flow, so the engine migration described
above is still required.

### Transitive undici 5 remediation (2026-11-12)

`@cursor/sdk` 1.0.32 pulls `@connectrpc/connect-node` 1.7.0, which selected
undici 5.29.0 and its `@fastify/busboy` 2.1.1 dependency. The 5.x line has no
fixed release for the 16 undici advisories (including
[GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx) and
[GHSA-qrxm-fqhp-jwvm](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm)) or
for busboy ([GHSA-gxm5-99cw-xjw9](https://github.com/advisories/GHSA-gxm5-99cw-xjw9)
and [GHSA-x8mw-p69m-v3mx](https://github.com/advisories/GHSA-x8mw-p69m-v3mx)).
The root workspace overrides `undici@5` to 8.12.3, the release already used
for the `undici@8` line; that removes the busboy edge. `@connectrpc/connect-node`
consumes only the `Headers` export for its Node polyfill, so the major-line
change keeps the API used by the Cursor bridge. `npm ci`, `npm audit`, the
Cursor bridge typecheck/build, the agent-bridge suite (314 pass, 1 skipped) and
a Node smoke importing connect-node and the Cursor SDK pass; OSV reports 0
hits over the lockfile and installed tree.

### Compatible dependency remediation (2026-11-13)

The root workspace and the isolated DSH runtime move `hono` from 4.13.11
(root) and 4.13.13 (DSH) to 4.13.16
([GHSA-3gg2-335m-rxc6](https://github.com/advisories/GHSA-3gg2-335m-rxc6),
[GHSA-46wx-v44x-9hh2](https://github.com/advisories/GHSA-46wx-v44x-9hh2),
[GHSA-4h7h-rv7c-7m2v](https://github.com/advisories/GHSA-4h7h-rv7c-7m2v),
[GHSA-4m76-xfj5-7975](https://github.com/advisories/GHSA-4m76-xfj5-7975) and
[GHSA-h7mg-cq63-vhpq](https://github.com/advisories/GHSA-h7mg-cq63-vhpq)) and
`@hono/node-server` from 2.1.3 to 2.1.6
([GHSA-jpvv-r467-5p4w](https://github.com/advisories/GHSA-jpvv-r467-5p4w) and
[GHSA-qv5m-9pm6-hqp3](https://github.com/advisories/GHSA-qv5m-9pm6-hqp3)).
Both are patch releases within the existing major lines. The consumers are
`@modelcontextprotocol/sdk` 1.32.2 under `@opencraft/connector-host` and
1.32.1 under the DSH MCP client. The SDK imports `getRequestListener` from
`@hono/node-server` for its Node HTTP adapter, and the patch keeps that API.

`npm ci` exits 0 in both roots and `npm audit` reports 0. The MCP transport
tests (10 pass), the typechecks for `@opencraft/session-capabilities` and
`@opencraft/connector-host`, and a Node smoke that serves a Hono route through
`@hono/node-server` and calls `getRequestListener` pass. OSV reports 0 hits
over the root lockfile (1,668 entries) and installed tree (1,605 entries).

The isolated DSH runtime still reports one finding in both its lockfile (506
entries) and installed tree (448 entries):
`@deepseek-ai/dsh-client-connection` 0.1.1-rc.2
([GHSA-8m2g-8cgm-3vcp](https://github.com/advisories/GHSA-8m2g-8cgm-3vcp)).
The 2026-11-13 registry recheck still finds 0.1.1-rc.2 as the newest release in
the 0.1.1 line; the first published fixed release is 0.1.2-alpha.2, and
0.2.2-rc.2 is now published under `next` alongside the 0.2.2-rc.1 `latest`
tag. `apps/local-agent-host` still requires the `/api/events.mux` and
`/api/events.host` downlinks, which the fixed engines replaced with the
launch-token/signed-cookie browser flow, so the coordinated engine migration
remains required instead of a dependency-only update.

### Dependency security updates (2026-12-03)

The root workspace moves the following dependency lines to releases that clear the
2026-12-03 OSV scan. `tar` crosses a major line; the other live packages stay on
their existing major lines.

- `cross-spawn` 7.1.0 clears [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m).
- `minimatch` 11.0.8 clears [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) and [GHSA-cf2h-pxjq-68xw](https://github.com/advisories/GHSA-cf2h-pxjq-68xw).
- `sharp` 0.35.5 clears [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c) and [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w).
- `tar` 8.1.0 clears the 20 advisories recorded for this line, including [GHSA-25mm-r35j-6hgm](https://github.com/advisories/GHSA-25mm-r35j-6hgm), [GHSA-3wwj-8j6r-q339](https://github.com/advisories/GHSA-3wwj-8j6r-q339), [GHSA-4pf9-5fpx-xmr6](https://github.com/advisories/GHSA-4pf9-5fpx-xmr6) and [GHSA-6wwr-g865-f46r](https://github.com/advisories/GHSA-6wwr-g865-f46r).
- `undici` 7.30.2 clears the 23 advisories recorded for this line, including [GHSA-2gqq-gqf2-x968](https://github.com/advisories/GHSA-2gqq-gqf2-x968), [GHSA-2jfj-6hjv-fm6j](https://github.com/advisories/GHSA-2jfj-6hjv-fm6j), [GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx) and [GHSA-3wwx-pv8p-q78v](https://github.com/advisories/GHSA-3wwx-pv8p-q78v).
- `ws` 8.23.0 clears [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr).
- `@opentelemetry/core` 2.12.0 for the 2.x SDK packages and 3.1.1 for the 3.x OTLP transformer tree clears [GHSA-8988-4f7v-96qf](https://github.com/advisories/GHSA-8988-4f7v-96qf). The personal-assistant package also moves `@opentelemetry/resources` to 2.12.0 and `@opentelemetry/sdk-logs` to 0.223.0, which select the fixed core; the 3.x transformer keeps its own 3.1.1 core copy.
- `glob` 14.0.6 clears [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c).

The scan proposed `tar` 7.5.24, but a live OSV query on 2026-12-03 still
reports 19 of the 20 advisories for 7.5.24. The first fully clean release is
8.1.0; 8.0.0 still has [GHSA-7c32-79xj-j3jp](https://github.com/advisories/GHSA-7c32-79xj-j3jp),
fixed in 8.0.2. tar 8 keeps the high-level `create`/`extract`/`list` commands and
the CommonJS entry point, but requires Node.js 22 and removed the stream-based
`Parser`, `ReadEntry` and `Pack` APIs. `scripts/full-release/archive.mjs` now
drives the tar 8 `Parser` state machine directly, and
`apps/personal-assistant` passes its exporter through the new
`SimpleLogRecordProcessor({ exporter })` options object. `npm install` for the
lock update used `--legacy-peer-deps` because `@opentelemetry/api` 1.10.0 is
required by the 3.x OTLP transformer while the 2.x SDK packages still declare
peers below 1.10.0; the frozen `npm ci` that CI runs succeeds from the committed
lock.

`node-pty@1.1.0` invokes node-gyp from its install script, and node-gyp 12.4.0
still uses tar 7's stream-destination extraction API. The root package denies
the node-pty install script in `allowScripts`; its `postinstall` first applies
`scripts/postinstall/patch-node-gyp-tar.mjs` (guarded by node-gyp 12.4.0 and tar
8) and then runs `scripts/postinstall/build-node-pty.mjs`. Linux builds node-pty
from source against the patched node-gyp, while macOS and Windows keep their
published prebuilds. This keeps a single tar 8.1.0 copy instead of accepting a
vulnerable tar 7 build-tool copy.

Both `npm ci --ignore-scripts --no-audit --no-fund` (the dependency-audit path)
and `npm ci --no-audit --no-fund` (the build/test path, which applies the
node-gyp patch and rebuilds node-pty with a fresh headers cache) exit 0 and
leave the lockfile unchanged. `npm ls cross-spawn minimatch sharp tar undici ws glob
@opentelemetry/core --all` exits 0. An OSV query over the installed target
versions reports no hits. The personal-assistant suite passes 522 of 568 tests
with 46 skipped, its integration suite passes 28 of 31 with 3 skipped, the
telemetry suite passes 9, the web deployment closure/full-release suites pass
39, and the Miniflare RelayHub suite passes 6. A tar 8 create/extract/list smoke
also passes. The lockfile also drops the stale `apps/mobile` workspace entry,
the tar 7-only dependencies, and the old nested Miniflare sharp platform
binaries; no audit rule or finding is suppressed.

### Dependency security updates (2026-12-04)

The root workspace overrides DOMPurify 3.5.0 under Mermaid's existing
`^3.3.3` range, clearing
[GHSA-hrxw-jjj6-2g2j](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j).

The isolated DSH runtime overrides `cross-spawn` 7.1.0
([GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)) and
`ws` 8.23.0
([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr));
both are patch releases within the engine's existing major lines.

`@deepseek-ai/dsh-client-connection` 0.1.1-rc.2 remains affected by
[GHSA-8m2g-8cgm-3vcp](https://github.com/advisories/GHSA-8m2g-8cgm-3vcp). The
advisory is fixed in 0.1.2-alpha.1, and no fixed 0.1.1 release exists. The first
fixed engine line replaces the local HTTP control-plane with browser
launch-token/signed-cookie authentication and renames the Remote RPC paths;
`apps/local-agent-host` still depends on the `/api/events.mux` and
`/api/events.host` downlinks and the dotted RPC names. Overriding only the
client package would not install the fixed server and would break the existing
transport, so this finding remains and needs the coordinated engine migration.
The 2026-12-04 registry check finds 0.2.2-rc.5 and 0.2.3-alpha.3 as the newest
engine lines.

### Dependency security updates (2026-12-05)

Two advisories published on 2026-12-04 after the initial remediation raise the
selected patches:

- `cross-spawn` 7.1.2 clears
  [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f)
  (high, command injection on Windows when the command is not a plain program
  name or path; 7.1.1 is the minimum fixed release).
- `minimatch` 11.0.10 clears
  [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w)
  (low, shared matcher cache key weighting; 11.0.10 is the first release
  outside the affected `11.0.6`-`11.0.9` range).

The root override and the isolated DSH runtime override select the new
versions. The remaining `glob` 7.2.3 copy under `rimraf` 2.6.3
(`electron-winstaller` -> `temp`) is reported by
[GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)
(range `<= 14.0.5`). That line has no 7.x patch; the fixed release is 14.0.6,
which is already selected for the root and 13.x consumers. Forcing the 7.x
consumer across the major line would break `rimraf` 2.x's callback contract, so
the dev-only Windows packaging edge is left for a coordinated
`electron-winstaller`/`temp` update and recorded here rather than hidden.

Verified with a frozen `npm ci` (Node 26.7.0, npm 11.19.0): the install and
lockfile resolve `cross-spawn` 7.1.2 and `minimatch` 11.0.10, and `npm ls` has
no 7.1.0/11.0.8 copies. `npm audit` drops the three high findings and the low
minimatch finding; the remaining moderate entries are the known
`electron-winstaller`/`glob` 7.2.3 edge above. No audit rule or finding is
suppressed.

### Dependency security updates (2026-12-06)

The recurring scan reported the 2026-12-04/05 package lines against the
maintenance snapshot before it had advanced to the branch head. The snapshot
now matches `99e8f57192` (cross-spawn 7.1.2, minimatch 11.0.10), and the frozen
install is repeated in the target workspace.

`glob` 7.2.3 under `rimraf` 2.6.3 (`electron-winstaller` -> `temp` 0.9.4) is
now removed. The root overrides `glob@7` to 14.0.6, clearing
[GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g).
`glob` 14 removed the callable CommonJS default and the callback API that
`rimraf` 2.6.3 uses, so `scripts/postinstall/patch-rimraf-glob.mjs` adapts the
pinned caller to `glob.glob()` and keeps `glob.sync`/`glob.hasMagic` available.
The version-guarded patch covers `rimraf.sync`, callback deletion, a magic
pattern and `temp` cleanup. `npm ls glob --all` resolves only 14.0.6.

`@deepseek-ai/dsh-client-connection` 0.1.1-rc.2 remains affected by
[GHSA-8m2g-8cgm-3vcp](https://github.com/advisories/GHSA-8m2g-8cgm-3vcp). The
2026-12-06 registry check still finds no 0.1.1 patch. The latest `next` engine
0.2.2-rc.5 still uses the browser launch-token transport, while the `alpha`
0.2.3-alpha.4 line replaces it with an authentication-provider registry and a
generic Connection RPC transport; neither is compatible with
`apps/local-agent-host`'s `/api/events.mux`/`/api/events.host` downlinks and
dotted RPC names, and `@deepseek-ai/dsh-host-apiproxy` has no 0.2.x release.
The finding needs the coordinated engine migration, not a dependency-only
override.

Verified in the target workspace with Node 26.7.0 and npm 11.19.0: frozen
`npm ci --ignore-scripts` and `npm ci` (scripts enabled) exit 0 with the
lockfile unchanged; `prepare:dsh-runtime` exits 0; `npm audit` reports no
findings at either root; an OSV query over 1,254 root and 448 DSH installed
package versions reports only the documented client-connection entry. The
focused tooling tests pass 17, and the rimraf/temp smoke passes. No audit rule
or finding is suppressed.

### Remaining dependency overrides (2026-12-08)

The root workspace pins `ws` 7.x to 7.5.14
([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)),
pins `terser` to 5.51.3
([GHSA-6jpm-p5cq-9q44](https://github.com/advisories/GHSA-6jpm-p5cq-9q44)),
and moves the `node-forge` pin from 1.4.3 to 1.4.4
([GHSA-w73w-hhm4-q25p](https://github.com/advisories/GHSA-w73w-hhm4-q25p)).
These overrides are preventive: the root lockfile contains no `ws` 7.x,
`terser`, or `node-forge` entries. Miniflare already resolves `ws` 8.23.0
through the earlier remediation, and this change leaves that override and
its lockfile resolution unchanged.
