# Host session capabilities

`packages/session-capabilities` owns the transport-independent catalog and call
entry point. Trusted composition supplies a canonical `serverId/threadId`;
model arguments cannot select the calling session. Domain providers decide
which declarations are available and retain authorization, effect receipts and
recovery. Both listing and execution resolve the current catalog. Duplicate
names fail closed. A successful transport response does not itself prove an
external effect; the domain provider's receipt does.

Capability context can carry execution provenance in addition to conversation
identity. Adapters to conversation-only domains, including IM, project
`serverId/threadId` for both discovery and invocation. They retain those domains'
strict identity validation and leave the full context intact for other providers.
An ordinary Web conversation with no IM tools must still be able to prepare its
catalog when execution provenance is present.

## Core-resolved execution context

Providers that need to know which Host runs a session or which human owns the
current run read `CapabilitySession.context`; they must not parse `serverId`,
open core SQLite stores or query `execution_submissions` / `execution_leases`
themselves. Trusted Host composition installs one resolver with
`SessionCapabilities.resolveContext()`. `SessionCapabilities` discards any
`context` a caller, transport or token supplies and attaches only the resolver's
answer, frozen:

| Field | Source in the Headless Host | Present when |
|---|---|---|
| `host.id` / `host.engine` | Conversation routing (`serverForHost`) or the registered remote execution authority | The server owns this thread |
| `actor.id` / `generation` / `bindings` | Collaboration execution authority (owner Worker) or the remote native authority, then the Actor projection | An admitted human Actor is still current for this input/turn |
| `lease` (`inputId`, `executionId`, `generation`, `turnId`, `incarnation`) | Human Git execution handoff (owner Worker plus native incarnation check) | The lease is active, belongs to the same Actor generation and matches any supplied execution identity |

Each part is omitted, never defaulted, when core cannot verify it: unknown
route, bot or unowned runs, revoked or expired authority, pending or ended
leases, or an installation without the lease owner. Resolution runs no SQL on
the network thread. `refresh` resolves context for the provider refresh and the
synchronous catalog of the same execution (ignoring `callId`); every `call`
resolves it again, so providers authorize invocations against current state.
Credentials and resource ownership key on the Actor; `bindings` lists its
verified login identities for providers that map to an external account.

## Personal Git status provider

When the Headless Host has a human Git execution owner, it registers
`opencraft.git-status`, which contributes one read-only tool,
`git_identity_status`, with no arguments. It is listed and callable only when
core resolved the run's Host (`local-codex` or `opencraft-server`), a verified
Actor and an active lease; otherwise it is absent and calls fail closed. The
provider asks the owner about that exact lease input. The owner re-verifies the
sealed grant against current Actor authority and native liveness, and the
provider rejects an answer for a different Actor, execution or lease generation.

The result is `{ available, hosts: [{ host, bound, transport, signing,
username }] }`: per configured Git host, whether the person has a credential
bound, whether it authenticates over `ssh` or `https`, whether commits are
signed, and the bound username. Tokens, keys, sealed grants and the account key
never leave the owner. The tool reports binding state only; it does not run a
Git command or probe the remote. Ordinary `git` commands in the run use the
identity through the existing execution environment.

## Personal MCP tokens

A composition that owns its vault Worker can offer a third-party MCP service
that each person reaches with their own token, from configuration only:
`{ id, prefix, endpoint, service, tokenPattern }` (`PersonalMcpService`).

- Worker: `createPersonalMcpOwner({ vault, services, sessions, actors })`
  (`@opencraft/plugin-assets/server/personal-mcp`), passed to
  `createAssetsStorage` as `personalMcp: (vault) => ...`, which adds its
  `personalMcp*` methods and closes it before the execution records and the
  vault. `sessions` and `actors` come from `createHeadlessExecutionRecords`.
  The token is stored, replaced and deleted (`personalMcpTokenState`,
  `personalMcpTokenReplace` with a revision) in the `actor:<actorId>`
  partition only under the caller's Human proof (`WorkspaceActorAdmission`),
  rechecked against committed Actor and member records before the write. The
  MCP SDK, the token and the upstream network stay in this Worker
  (`AuthenticatedMcpProvider` runs there); Main only sees catalogs and results
  with reflected tokens redacted, token presence and revisions, and generic
  error codes.
- Session owner: `sessions.owner(locator, phase)` is the same lease, Actor and
  member check as Git execution admission (`GitExecutionAuthority`), so a
  composition never reads `execution_submissions` / `execution_leases` itself.
  Discovery accepts an admitted pending input or an active Turn; a call needs
  the active Turn. An execution without Actor provenance, another person's
  proof, another Thread or input, and an ended or replaced execution are
  refused. Every request, response chunk and status read rechecks the proof,
  the session owner and the token revision, and a change cancels the
  operation; uncertain calls are never replayed.
- Main: `createPersonalMcpProvider({ service, port, authorize })`
  (`@opencraft/headless-server/personal-mcp-provider`) is the session
  capability. It locates the run from core's `CapabilitySession.context`
  (Host and Actor), asks the Worker's session reader for the owner, requires
  it to be the Actor core resolved, and sends that Actor's proof from
  `authorize` (for example `admitResource` of the workspace execution
  service). A person with no token has an empty catalog. For Server Codex
  Bridge, the Host configures MCP after recording the native pending lease.
  Only the personal MCP lease query uses the Bridge owner's native Thread
  and Turn mapping; collaboration and the MCP credential keep the public
  session identity.

## Protocol and lifecycle

The Streamable HTTP MCP outlet uses the pinned MCP SDK on a dedicated loopback
listener. It accepts POST `/mcp`, rejects ambient browser Origin requests, bounds
request bodies to 64 KiB and authenticates a signed session credential before
processing JSON-RPC. It exposes only authorized tools, without another CLI,
PATH dependency, global MCP configuration or renderer callback. Credentials bind
the canonical session, not a caller-controlled argument or daemon-wide token.
The signing key is a private file; creation bindings use managed SQLite v1.
There is no general connector credential store, second execution queue or
universal effect ledger in this package.

A native engine can allocate its Thread ID after MCP initialization. Trusted
composition can reserve declarations before creation, then bind that credential
once to the returned session. Unbound reservations expire in sixty seconds and
cannot execute tools. After binding, calls always use the normal domain catalog. Declarations can
remain staged for the reservation window until the admission commit is visible;
the first authorized listing retires that staging. This closes the asynchronous
MCP initialization/admission race without permitting an early effect. Persisted bindings contain only credential IDs and session references;
restart preserves identity while rotating the listener address. Pending
reservations are bounded and are not recovered as completed creations.

The Host starts capability providers before allowing Codex sessions restored
after a restart to prepare their tools. Shutdown withdraws domain providers,
drains admitted calls, then closes the listener and storage. Closing a browser does not revoke
Host ownership. Actor/channel revocation still rejects calls immediately.
Signing-key rotation invalidates credentials; native session preparation then
rebuilds the runtime configuration at its next idle boundary.

## Harness adapters

Codex existing durable sessions refresh the owned `opencraft_session` MCP entry
at an idle unsubscribe/resume boundary before the next turn. The thread ID and
history remain; model, workspace, approval and permission selections are carried
from the native live response. No native process, account writer or global
configuration is replaced. Unrelated MCP entries are inherited. Native
unsubscribe does not mean its durable catalog row disappears. Active turns are
never cancelled to refresh tools. Ephemeral inference threads cannot gain these
capabilities.

The managed native launch fixes `thread_unload_delay_secs=0`. The Host already
owns the subscription release grace period; native must not add another idle
retention delay after that explicit release. Native still requires the last
subscription to leave and the execution to be idle. This preserves active turns
and execution-bound credentials while allowing idle tool rotation to complete
promptly. The setting is consumed at AppServer startup: changing a thread config,
writing config at runtime or reloading MCP does not establish that an existing
native owner adopted it. Verify the actual launch and owner generation separately
from a Web update.

Refresh preparation is single-flight per thread and physical connection. Callers
resolve the current provider configuration after waiting; they cannot reinstall
an older captured value. The applied snapshot uses structural equality, so JSON
key order alone does not trigger native work. Provider values are cloned before
native awaits. Configuration is confirmed only after settings restoration.
The preparation record retains the original settings through both retirement and
restoration. A failed settings update retries that stage directly when the same
tools/environment are still loaded; changed configuration or an unloaded native
thread reapplies tools using those saved settings. Only successful restoration
releases the record. Thus retries cannot capture temporary native defaults as
the user's chosen effort or collaboration mode.

The previous confirmation is invalidated before native configuration changes;
failed or retired preparations cannot publish success, send a turn, or continue
native mutations into a later connection. A blocked thread does not serialize
other threads. Both resume calls exclude turns and status reads exclude history.
The first lightweight resume preserves native settings; the second applies the
thread-local MCP override. The present native settings API has no thread-local
MCP update field, so this change retains that boundary rather than substituting
a daemon-wide reload. This is configuration preparation, not a second execution
or history owner. Live native settings and provider authorization remain their
existing authorities.

A new Codex session may have no rollout until its first accepted turn. IM
creation therefore installs a reserved MCP entry at `thread/start`, binds the
returned ID and commits message admission before starting execution. This avoids
resuming an empty thread. The adapter records the already installed runtime
configuration; it does not duplicate the first preparation. A failed native
creation is not silently retried or compensated by deleting durable history.

Pi and DSH consume `SessionCapabilityPort` natively. Host declarations are merged
with connection-owned declarations, and Host calls execute directly through the
same service. Browser registration is a full replacement of that browser
contribution only. Names cannot shadow Host tools. Browser disconnect revokes its
lease without withdrawing Host tools. DSH's native registry is reconciled at the
existing idle execution boundary; Pi uses its native registry replacement.
Neither adapter persists the Host catalog as browser-owned capabilities.

Headless IM execution supports existing durable Codex, Pi and DSH conversations.
Canonical server/thread identity selects each native input port; browser Host IDs
are presentation addresses and never replace the server identity. Pi uses native
submission receipts and DSH uses its existing Host execution journal. Busy inputs
remain admitted in Collaboration until native admission is possible. An explicit
safe deferral can return to accepted; uncertain transfers remain unknown and are
never automatically replayed. Pi/DSH reject steer before any native input.

An independent DSH Host consumes the same capability service over Remote MCP.
The gateway atomically publishes an owned private `session-capabilities.json`
endpoint descriptor beside the existing signing key. The same-uid Host signs a
single canonical session credential, refreshes its catalog before execution, and
rediscovers the endpoint on each operation. Gateway absence clears its cached Host
declarations; invocations and input authorization fail closed. No capability
provider or credential authority moves into DSH. The read-only `/admission`
endpoint checks an exact admitted input ID against current Collaboration authority
for the signed server/thread. DSH checks it after native model preparation and
immediately before `session.prompt`.

The independent Host's private `/host-inputs` HTTP lane requires its existing
owned descriptor token and rejects browser Origin requests. It is not forwarded
by the WebSocket browser proxy. Older Hosts explicitly defer without attempting
native input and need a separate drained Host upgrade; a gateway update alone
does not upgrade their execution owner. Host inputs preserve the live browser
contribution and its reply owner; browser disconnection revokes only those tools.
Actor run bindings and conversation delegation source remain Codex-scoped.

## IM reply and received-message read provider

IM contributes `im_reply(replyRef, text)` only to a conversation with a current,
authorized IM reply record. Each admitted arrival captures its own opaque
reference, source, sender, target, expiry and reply mode in SQLite migration v3.
The model cannot choose a channel or destination. Owner, human, sender linkage,
channel state and conversation permissions are checked again at invocation.

The same provider contributes `im_read_context` and `im_search_messages` only
where a current, authorized retained arrival exists. Each call uses its opaque
replyRef as an anchor to the same bot, sender and canonical conversation; context
additionally restricts the source. They read only content already admitted to
that conversation, with explicit received-only coverage and bounded excerpts.
No model-selected topic/actor/conversation scope or provider-wide history is
exposed. Reads may outlive the transport reply deadline within retention, but
always recheck current policy. See [received-message tools](../extensions/im-switchboard.md#received-message-read-tools).
Trusted read declarations are also preauthorized per tool, including creation
reservations; the hint never replaces domain checks or changes global approvals.

The trusted reply declaration marks this bounded effect as preauthorized by the
admitted incoming message. The Codex adapter configuration projects that choice
only to `opencraft_session.tools.im_reply.approval_mode = "approve"`, including
creation reservations. It does not change the session approval policy, sandbox
or another tool's approval. Ordinary providers retain native approval defaults.
The hint never appears in the MCP schema and grants no domain authority: signed
session identity and all current IM checks still apply. Already pending native
approval requests are not automatically answered or replayed by configuration
refresh; native active-turn ownership remains unchanged.

New tool-mode arrivals skip processing stream feedback and automatic final
forwarding. A normal final remains in the workbench. The explicit tool sends one
complete text response within the original transport deadline and a 20,000-byte
budget. WeCom still uses its required final stream protocol frame, without
incremental content updates. The separate native WeCom `wecom_send_post` tool can publish a standalone post
when explicitly requested by the current authorized human. It uses native channel
discovery/membership and an IM-owned durable effect journal, not the callback
reply stream; see [standalone posts](../extensions/im-switchboard.md#native-wecom-standalone-posts).

Claiming an unsent reply and persisting its text occur before transport I/O.
An identical retry after success returns the stored delivered receipt; a
concurrent call, changed second answer, expiry or unknown delivery is rejected.
A crash after the claim becomes `reply_unknown`; it never causes an automatic
resend. The existing explicit operator resend action retains its original
warning and original destination. Records admitted before migration retain
`reply_mode=final` and finish through the previous recovery path.

Verification entries: `tests/execution/session-capabilities.test.ts`,
`tests/extensions/im-tool-reply.test.ts`, `tests/execution/pi-durable-engine.test.ts` and
`tests/execution/dsh-capability-broker.test.ts`. Real native fixtures with local synthetic
models distinguish protocol/tool isolation evidence from real IM delivery.

Host tool refresh in Pi confirms an immutable schema snapshot only after native
installation. An installation failure invalidates that confirmation, including
rollback to an older declaration; the next attempt must reinstall. DSH serializes
registration per logical thread, resolves the current provider after waiting,
and skips only a confirmed identical declaration for the current bridge and
native generation. Bridge replacement clears confirmations and fences pending
results. Partial/deferred/failed registrations cannot become confirmed cache hits.
Configuration owners and permission checks remain unchanged.
