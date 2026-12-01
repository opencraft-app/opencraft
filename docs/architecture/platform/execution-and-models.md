# Platform: Execution and models

[Architecture index](../README.md) · [Documentation index](../../README.md)

### Human model admission and personal/team credentials

The optional [human model gateway](../execution/model-gateway.md) adds explicit key
contributions (personal by default, team sharing by explicit consent), bounded
Human task authorization with actual executor identity, transactional token reservations and
receipt-based settlement to the existing Codex/assistant proxies. Its budget
ledger does not replace participant-allocation analytics or upstream account
quota observations. Enablement, currently supported engines and accounting limits
are documented separately; it is not an unconditional deployment-wide billing cap.

### Host-side provider account pooling

In server Web deployments, the Server Connections extension
(`opencraft.server-connections`) contributes the Codex account settings entry in
the Server group beside model services. The composition root
disables the built-in local account page in that deployment; standalone Web and
Electron retain their existing local account entry and Host ownership.
Account identity text masks email mailbox and private domain labels by default,
including email-based account names, details, accessible action labels and remove
confirmations. Expanding details does not reveal the full address. This is a
presentation policy, not an authorization boundary or a mutation of stored account
identity; existing account RPC metadata and credentials remain owned by the Host.

An Account Pool is a Host-private provider credential-routing policy. It is not
a Host, execution Engine, Thread, model, authentication session or renderer
preference. `account-pool-host` owns account metadata, separate 0600 credential
files, quota observations, the provider cursor and affinity keyed by
`(provider, hostId, providerThreadId)`. Renderer-facing projections expose only
metadata and credential presence. Storage roots are injected by the platform
directory resolver; the package never derives product state from `homedir()` or
the process cwd.

Codex device authorization is completed by the Host-owned maintenance client,
independently of Renderer polling. On a matching native completion notification,
the Host imports credentials once, starts subscription maintenance and closes the
isolated login worker. Pending logins expire after ten minutes even if no page
returns; explicit cancellation prevents subsequent import. A completion already
received wins over cancellation and shutdown drains its import before closing
storage. Terminal results remain idempotently queryable for thirty minutes in a
bounded in-memory receipt cache; a server restart retains imported accounts, not
pending authorization sessions. Before cleaning old isolated profiles, startup
recovers reusable credentials already written by native authorization through
the same account owner; newest profiles fill missing credentials while existing
configured credentials and enablement remain authoritative. Storage errors retain
those profiles for retry. It never
restarts an unfinished authorization. No credentials or device codes enter browser
storage. Account Settings reads the server account list on mount, pageshow,
focus and return to visible state, and resumes a retained login poll when present.
A page reload can therefore discover a completed login without its former
session ID. A pending login lost on reload can finish on the Host, but its code
is not restored; starting again is an explicit user action.

Codex subscription maintenance also retains the backend-issued reset-credit count
and its own last-successful observation time. Only a nonnegative safe integer in
`rate_limit_reset_credits.available_count` is a known count; missing or invalid
metadata is unknown, including on older Hosts. A failed refresh preserves the
previous observation. This metadata never affects account selection, affinity,
or inferred recovery from a blocked quota.

Hosts with `resetCreditActions` expose on-demand credit details and explicit
redemption through the same account owner in Core and the embedded adapter.
Settings keeps this action hidden for older Hosts. Detail reads never redeem a
credit. Only credit metadata reaches the Renderer: ID, title, status, supported
plan, issue/expiry times and observation time; profile identities and OAuth
credentials do not. Raw HTTP ISO times are normalized to milliseconds. Unknown
expiry is distinct from explicit no-expiry, and the backend total is independent
of the possibly capped detail list.

Redemption requires a confirmation for one account and one credit. The Host
re-reads details and rejects unavailable, expired, unsupported or unrecognized
credits before POST. It binds `credit_id` and `redeem_request_id`, coalesces
duplicate attempts and rejects concurrent attempts for the same account. An
uncertain network, HTTP or payload result never reports success or automatically
replays POST. Settings requires a fresh detail read before a further explicit
confirmation and retains the same retry key for an unresolved attempt during the
application service's lifetime. This in-memory tracking is not a durable queue
or a cross-client guarantee; upstream credit identity/idempotency remains the
redemption authority. No fallback selects a different credit. The original
quota/count owners are refreshed afterward; a successful reset followed by a
failed usage read remains a successful reset with a refresh-needed notice.
Closing the account owner drains its credit requests before closing storage.

Codex AppServer connects to one synthetic Responses provider on a loopback-only
HTTP proxy. Each AppServer child receives only the proxy URL and a Host-scoped
token through its environment; real account OAuth credentials do not enter
process arguments, AppServer configuration, Renderer state or logs. The proxy
authenticates the Host, strips inbound credentials, selects the account, and
injects the upstream bearer token plus ChatGPT account identity at the final
HTTP boundary. Forks may inherit their parent's affinity within the same Host;
identical provider Thread IDs on different Hosts never share a binding.
Native startup establishes ephemeral `chatgptAuthTokens` auth using a locally
issued broker JWT with no upstream identity, plan or OAuth credentials. This
retains the native image-generation surface, which API-key mode hides. The
account pool remains the only upstream credential owner. Both the native provider
and ChatGPT metadata base URL point at loopback; the broker JWT is never sent to
an external backend. No shared auth file is copied into native runtime state.
Initialization waits for native auth before releasing logical clients.

The native hosted MCP route `/api/codex/ps/mcp` maps to ChatGPT's
`/backend-api/ps/mcp`, outside the Codex Responses prefix. It authenticates the
loopback broker bearer before injecting an account credential. Native launch
also supplies that synthetic bearer through `CODEX_CONNECTORS_TOKEN`, which the
implicit hosted MCP client resolves separately from external account login.
Neither value is an upstream OAuth credential. Tool calls use
native `params._meta.threadId` for Host-scoped affinity; initialization and
catalog requests do not reserve a conversation or advance the cursor. Hosted
tool failures retain their upstream status and never replay on another account
or change text quota. This is not an unrestricted ChatGPT API proxy.

The loopback bridge preserves request bytes, including native compressed Responses
bodies, without a UTF-8 round trip. Upstream Fetch decodes response compression;
the bridge omits its stale `Content-Encoding` and compressed length so clients
consume the decoded JSON or event stream once.
The proxy also allows POST `/v1/images/generations` and `/v1/images/edits`.
Native image turn IDs resolve through a bounded, Host-scoped map populated by
Responses turn metadata to the same thread affinity. Unknown or cross-Host turns
are rejected. Native image requests run once and retain their backend status and
image failure metadata; their separate image quota cannot exhaust text quota or
trigger cross-account replay. The native engine owns image saving and events;
Renderer consumes its existing image-generation presentation. The native
`image_generation` feature remains the enablement authority rather than a second
application-only switch.

The synthetic provider's `/v1/responses` and `/v1/models` paths are translated
to ChatGPT Codex's `/responses` and `/models` paths, preserving query parameters
and Codex-owned request metadata. The Codex child generates its own persistent
installation ID in its runtime `CODEX_HOME`; migrating account credentials does
not copy another device's installation identity.

New independent Threads use equal round-robin admission across eligible accounts,
wrapping in configured priority order. Priority defines order, not a preferred
account to exhaust first. Selection commits the Thread binding and provider
cursor atomically before any upstream I/O; parallel first requests for the same
Thread therefore share a binding, while different Threads spread immediately.
Bindings are reservations, not proof of a successful upstream execution.
Success only records last usage and cannot replace a newer binding or rewind
the cursor. Metadata/model discovery reads do not create bindings or consume
round-robin slots. This balances new Thread admission, not token consumption
or active-stream concurrency; existing bound traffic does not advance the cursor.

An eligible bound Thread stays pinned. A short temporary hold returns bounded
`Retry-After` for that Thread while new Threads may use another account. The
proxy advances within one request only after an explicit pre-success quota or
authorization rejection; successful responses, transport failures and
indeterminate streaming outcomes are never replayed. HTTP 429 with exhausted
quota headers or JSON `error.type` equal to `usage_limit_reached` is an explicit
quota rejection; an ordinary temporary rate limit does not trigger replay.
A body-only rejection excludes that account for the current request without
inventing a quota window or reset time; subscription refresh owns durable usage.
The provider cursor moves to the next eligible account after the current account
and wraps in configured priority order; recovery of an earlier account does not
pull new Threads back.
The loopback HTTP bridge owns each response stream until completion. When its
client disconnects, it aborts the upstream request and consumes the resulting
stream error without terminating the Host process or replaying the request.
The proxy uses a dedicated HTTP/1.1 pool with sixteen non-pipelined connections
and the loopback bridge admits at most sixteen concurrent upstream requests.
Waiting for response headers is bounded to 60 seconds and an idle response body
to 180 seconds. Slow headers, queue delay and transport failure emit
content-free diagnostics keyed only by provider Thread/account identity. A
timeout or other transport failure is surfaced to the owning Turn and is never
replayed on another account, because the upstream execution outcome is unknown.
The bridge accepts request bodies up to 128 MiB. It drains an oversized body
without forwarding it and returns HTTP 413, so a large Codex history produces
an explicit size error instead of a disconnected stream.
Account order, enablement, quota, admission cursor and reserved affinity survive Host restart.
Affinity expires after 30 idle minutes and storage retains only the 4,096 most
recent bindings, within the bounded scheduling contract.

Codex subscription state is distinct from credential presence. The Host reads
the ChatGPT Usage endpoint with the selected account credential on add/enable,
manual refresh and a five-minute background interval. It persists plan type,
primary/secondary limit windows, reset times, observation time, last-use
metadata and the derived `ready | held | exhausted | error | disabled` state.
Header observations from real inference merge into the same windows. Renderer
projections contain only this metadata; access and refresh tokens remain in the
Host-private 0600 secret files. Usage refresh failure does not invalidate an
otherwise usable inference credential.
The Codex account Settings projection renders each reported window reset time
as visible local time in the quota row and full date/time in account details;
touch access must not depend on hover. An absent reset time remains explicitly
unknown rather than being inferred from the window duration or account status.

Electron now contributes a `local-codex` Host backed by the Daemon-owned
`CodexEngineAdapter`. One physical stdio AppServer serves the Host generation;
the adapter virtualizes request IDs, shares physical initialize, and restores
logical-client targeting for responses, Thread notifications and server
requests. The Daemon owns the physical Host generation independently of Renderer
claims. A lost or closed Renderer revokes only its logical client lease; the
adapter and an admitted Turn continue until the owning service closes or the
transport fails. Reconnection creates a fresh logical client lease on the same
physical generation and resumes the Thread. A failed physical generation is
closed and recreated before it accepts a new claim.
Queue-to-active-Turn steering is a separate Host capability. Stock Codex
AppServer has no single queued-steer operation, and its idle queue drain cannot
be fenced by two independent RPCs from the adapter. The Daemon therefore owns
Codex queued messages in its Host-state database (`opencraft-host-state.sqlite`
for new stores; existing `codex-host-queue.sqlite` remains in place); its physical AppServer is
only the execution target for standard `turn/start` and `turn/steer`. The Host
serializes queue dispatch per Thread, persists a claim before sending, and
advertises `atomicSteer` and `unconfirmedDeliveryRetry` from this Host-owned
implementation, independently of a patched Codex binary. Interrupted or timed-out
ordinary user dispatch remains delivery-unconfirmed without blocking subsequent queued input;
it is never automatically resent. Execution-fault quarantine still blocks admission
until the existing recovery owner confirms the source exit; retry cannot erase it. The Host checks paged Codex user-message history
by client ID before settling a claim. The Composer shows only a localized status
and Retry, without a discard dialog or a second global failure notice.
`thread/queue/retry` records an explicit retry on the same queue row and client
message ID. While the original Turn is active it remains pending. After observing
idle, reconciliation checks history again: an existing message settles as delivered;
otherwise the input re-enters the queue once. Duplicate retry requests do not create
new rows or replay delivered input. Managed Actor inputs retain their authority ordering
and cannot be retried through this human action. A retry whose own acknowledgement is lost
returns to unconfirmed and requires a new user decision. The legacy target-bound
discard protocol remains for older clients and still requires an idle Thread and
successful history check; its UI is no longer exposed.
Before starting the physical AppServer, the Host migrates any legacy native
queued rows into its own store and removes the old rows. Migration is
idempotent and fails closed on malformed or conflicting rows. The single
Host/AppServer owner for the data directory remains required. DSH retains its
own Host-side queue plus native `session.updateQueue(steer)` execution path;
it does not inherit Codex's recovery capability.
For pending Codex server requests, the adapter retains the exact request frame
and Thread ID within that physical generation. Disconnect revokes the previous
Client's response authority, not the AppServer request; successful `thread/resume`
lets a new logical Client claim and receive unowned requests. Merely being an
initialized or subscribed Client is not authority to answer. A late resume from
a disconnected Client cannot reclaim ownership. The routing ledger is bounded
and in-process, while the AppServer remains the pending/resolved authority; this
does not add multi-tenant authentication to the single-user direct topology.
Codex also declares `opencraft/thread-start-durability` because `thread/start`
can return an in-memory ID before a recoverable rollout exists. The Workbench
therefore dispatches the first `turn/start` before retiring and navigating away
from the Draft. DSH and Hermes do not inherit this policy: absence of the
capability preserves their durable-Thread-first promotion path.

The builtin Codex Accounts Settings page consumes Host extension methods for
redacted list, enable, reorder, remove, subscription refresh and Device Login
operations. It presents the plan, live limit windows, reset times and derived
account state without growing a second account or quota authority in React.
Device Login runs an isolated Codex maintenance AppServer using the official
`chatgptDeviceCode` flow; only a completed login with a valid private auth file
commits an account. An explicit import action reads the external Codex authority
(`CODEX_HOME`, otherwise `~/.codex`) supplied by Electron Main and stores a
read-only file reference, never a token copy. The external owner renews its login;
OpenCraft never rewrites or refreshes the source `auth.json`. Managed accounts
(device-code logins and earlier copies) retain refresh through an isolated
managed-auth profile that verifies account identity does not change. Login
and refresh profiles are 0700/0600 temporary state and stale profiles are pruned
on the next service construction. Renderer snapshots never include tokens.
The external Codex executable is resolved once by Electron from an explicit
override, PATH or the official user installation location; it is not bundled.

Servers can explicitly opt into an independent `codex-core` owner through the
daemon's `--codex-core-endpoint`. It owns the native Unix WebSocket AppServer,
account proxy, login, refresh and usage maintenance. The daemon remains the
logical-client/product-protocol adapter and closes only its own native connection;
the final page leaving or the execution service restarting does not stop Codex
work. The account service is shared with the default desktop embedded path, not
duplicated in remote daemons. Both owners acquire the same data-directory writer
lock. See [Codex core operations](../execution/codex-core.md) for authentication, independent
systemd units, migration and the interrupting CLI/proxy maintenance boundary.
Web/gateway readiness is independent of this Host's protocol compatibility:
Headless serves HTTP and other Hosts while its Codex connection initializes in
an abortable, bounded retry worker. Deployment observes the preserved Core
process identity separately from connection compatibility; incompatible Core
connections fail locally and never turn into a second writer or a Web release
barrier. Host readiness is a separate health projection, not HTTP readiness.

`codexCoreEndpoint` is explicitly optional in both desktop and SSH daemon
composition. Without it, the downstream product retains embedded/SSH execution, including the
Host-owned queue, verified senders and enterprise identity participant metadata. The core bridge
does not own or reproduce those downstream Host overlays and rejects verified sender
attribution. Existing internal Headless deployments are not switched to core mode.

The transport packages are peers. Replay is not a wrapper around WebSocket and
Memory is not a fake method surface: all three carry the same JSON-RPC text
frames through the same `DuplexTransport` contract. `RecordingTransport` is the
only decorator; it can wrap any physical transport and produces Replay input.

- Protocol, content models, session state, restore/replica logic, commands,
  deterministic tests, routing identifiers, and design tokens: 100% shared.
- React subscriptions and feature view-model hooks: share when they remain
  renderer-neutral.
- Account authentication and cloud Bot availability do not own the Web/Electron
  conversation surface. Zero cloud Bots, account refresh/errors, and sign-in do
  not replace a usable local or other-Host Workbench with a creation guide.
  Account-level `applicationIntervention` is a deprecated compatibility field
  ignored by the Shell. Only the selected Host's actual connection failure can
  request a matching provider intervention. the downstream product no longer contributes an
  automatic `empty-workbench` creation guide; zero-Host startup has a neutral
  no-Agent state with a Settings action. Environment discovery and cloud
  creation services do not create an application-level Environment surface.
  The onboarding `bot-required` projection is retained for explicitly selected
  the downstream product configuration, not as a global desktop prerequisite. Native Expo
  account onboarding is a separate adapter and is not changed by this desktop fix.
- Product onboarding shares a renderer-neutral account-state projection. An
  authenticated the downstream product account with zero executable Bots can still enter
  Collaboration; `bot-required` belongs only to an explicitly selected Bot Host path, not
  to the application account gate. Web and Expo still resolve the same
  region-aware `/dashboard/create` target when a user explicitly enters that
  Agent path, then refresh the account catalog after regaining focus.
- Conversation and composer behavior: shared models/controllers; separate DOM
  and native views.
- Workbench resource identity and durable routes: shared. AppShell geometry,
  right/bottom panel placement, iPad split view, gestures, text editing and
  accessibility: platform implementations with matching semantic APIs.
- Extension manifest, activation identity, install permissions, commands and
  declarative contributions: shared. Arbitrary React DOM/React Native component
  bodies are not a public cross-platform plugin ABI.
- Embedded feature controls share semantic state contracts rather than raw
  renderer markup. Web `Select`/`Option` primitives emit stable state and role
  attributes, while the Host theme adapter owns their colors, focus, selected
  and disabled presentation. Body-portaled controls must choose a named Host
  presentation plane such as `floating-control`; feature code must not invent a
  numeric `z-index` relative to an application modal.
- Modal windows follow the same ownership rule. Feature code supplies content
  plus a renderer-neutral descriptor; the platform owns the controller, the
  single modal Host, the window surface and all modality behavior. Web adapts
  that contract through Radix Dialog for Portal, focus, Escape and outside
  interaction. Expo adapts it through React Native `Modal` today and may map a
  fullscreen presentation to a navigation Stack later. Features must not own a
  scrim, focus loop, Escape listener, Portal or numeric modal `z-index`.
- Announcement windows are a content specialization of that modal contract,
  not another window manager. Trusted JavaScript calls
  `api.window.showAnnouncement()` with a serializable descriptor and awaits a
  data result; `AnnouncementCenter` owns request/extension lifetime, while the
  renderer supplies the themed content recipe through the existing modal Host.
  Campaign eligibility, impression persistence and automatic scheduling stay
  in a separate orchestration layer.
  Renderer-owned static assets must be resolved to an absolute HTTP(S) or blob
  URL before entering that descriptor. Relative Vite asset strings are a Web
  adapter concern and must not weaken the renderer-neutral validation contract.
- Timeline windowing, restore anchors and latest-Turn follow policy: shared
  algorithms. DOM `ResizeObserver`/scrollTop and RN `onLayout`/contentOffset are
  thin platform adapters; neither platform may introduce another virtualizer
  as window authority.

Trying to share the Web DOM frame through React Native Web would weaken the
desktop result. Trying to embed the DOM composer in native would create a
WebView boundary and break native input behavior. The reusable unit is the
typed feature contract, not the rendered element tree.

### Settings-owned local Model Services

Settings owns only the page placement, category navigation and master-detail
viewport. The extension-owned Model Services View keeps its provider directory,
drafts and immutable local Host client across Settings reattachment. Connected and
hostless shells use the same Settings route; neither creates an Environment parent
or a second model settings service. Removing the page from view must not dispose a
Host, alter the active conversation, or rewrite model/provider configuration.

Electron activates these settings with its daemon-owned `local` and
`local-codex` Host profiles. The generic OpenCraft Web package includes these
settings views and activates them from website-owned HTML configuration before
Host startup. The website derives `local` (managed site) and `local-codex`
(managed site), both `remote-control`, from its primary and Codex proxy targets. URLs
remain same-origin; private execution addresses and HyperNode user headers are
not exposed. The managed website disables the HyperNode plugin to avoid a duplicate
primary profile; its user header remains transport configuration only. Explicit `VITE_APPSERVER_HOSTS_JSON` overrides the runtime
list; explicit Agent/HyperNode build flags override activation. Static/Vite
pages without configuration retain existing defaults; invalid injected data
fails startup through the existing error boundary. Legacy generic Web HyperNode
links and remembered history resolve to `local` at the Router boundary; missing
local thread/project selections are copied without deleting legacy values or
overwriting existing local intent. This compatibility applies only to the
website-owned primary proxy without explicit Host overrides or a real saved
HyperNode profile. the downstream product excludes these
plugins and Electron ignores website configuration. The Web
extension registers presentation only; the deployment's WebSocket profiles own
the Host connections, and provider credentials remain on the AppServer Host.

Implement a feature in this order:

1. protocol/domain types;
2. renderer-free runtime command and snapshot projection;
3. first vertical platform adapter;
4. a second physically different adapter that proves the SPI;
5. freeze the smallest contract that both implementations need;
6. remaining platform adapters and cross-platform capability tests.

If a feature starts in either app with networking, timers, persistence, or
business state embedded in a component, it has crossed the boundary too early.

### Embedded console model authority

The embedded the downstream product Chat uses the Host's configured model policy. Its model
and reasoning controls are omitted; saved Composer choices cannot override the
current Bot/Profile configuration. Before each new Turn the runtime re-reads
the profile-scoped Host model catalog, validates input against its declared
default and submits that canonical model. It does not hard-code `auto`, choose
the first model, or overwrite Hermes reasoning settings. Missing defaults fail
before sending and direct users to model settings. Steering and queued follow-ups
retain the running Turn's model semantics. The full Workbench keeps user-owned
model selection.

### Host-owned automatic Codex conversation titles

The shared local or SSH Codex product adapter observes newly created durable Threads and starts
one background title attempt after their first accepted text input. It uses the existing initialized AppServer connection for a
private
ephemeral Thread, a structured `turn/start` result, then `thread/name/set` on the
original Thread. Actual `model/list` availability selects Luna, then mini; it
never changes the conversation model or creates a second credential owner.
A missing small model, invalid result, error or 30-second deadline preserves the
existing preview. Existing/resumed/forked Threads are not bulk renamed.

The Host owns at most two simultaneous inference turns and 32 pending jobs; a
View disconnect does not cancel title generation. Inference has no project
documents, tools, plugins, hooks, memory, search or runtime workspace roots.
Private frames do not enter the conversation UI, completion notifications or
product metadata indexes. Cleanup interrupts only an unfinished private turn
and unsubscribes its ephemeral Thread. Host disposal cancels all pending work.

Manual rename, deletion and archive invalidate pending generation at admission.
Before applying, the Host serializes against original-Thread mutations and
rechecks the native name; an existing name is preserved. Successful persistence
invalidates catalogs for every initialized Client, including readers without an
open Thread View. Native storage remains the title authority. Only the adapter receiving the creation response owns the title attempt; other
Hubs or Clients observing notifications do not start another attempt. Pure native
core forwarding does not create a second owner; DSH and Hermes
continue to use their existing title sources.

### Connected ACP conversation titles

The ACP owner persists a first-text preview and an initial conversation name
before publishing the accepted input. Native `session_info_update.title` replaces
that initial name, including updates arriving after a Turn completes. Empty or
malformed titles do not clear it. An engine-side manual rename, including names
in older records, takes precedence over late automatic updates. Resuming an
unnamed older record may recover its title through a declared native
`session/list` capability, without sending another input. A newer title arriving
during that read invalidates the older catalog observation.

The local Host broadcasts committed title changes to initialized catalog
observers even without an open conversation. Its existing catalog read path
merges current connected-agent metadata, so an older Host snapshot cannot erase
a title during refresh. These reads load saved ACP metadata without starting or
resuming native sessions. Host-owned manual names continue to override native
names; notification projection reads that precedence from memory, without adding
SQL to the event path. The shared sidebar and header consume the same catalog.

### Connected ACP transcript reads

Connected Codex and Cursor sessions use native, read-only history adapters.
Codex messages and tool items come from its session rollout; Cursor messages
come from the ordered conversation graph rooted in its local ACP database.
Unreachable prompt blobs are not conversation history. The Host supplies native
homes and session identities; public callers cannot supply file paths.

A lifecycle-owned Worker performs parsing and native SQLite reads outside the
network event loop. Source identity and file/WAL stamps fence the small in-memory
projection cache. Turn and item pages share the normal bound cursors and order;
opening or refreshing history never issues native load/resume/prompt or tool
calls. Missing or invalid sources fail the read instead of reporting an empty
conversation. Unsupported connected peers likewise cannot claim empty history.
While a Turn is streaming, the accepted live Turn and Item identities replace
its matching native tail exactly once; older native Turns remain readable.
Provider storage remains authority across browser refresh and Host restart.

### Shared Codex credentials

The account settings action “Use local Codex login” (`opencraft/codex/accounts/import`)
stores a read-only reference to the Host-configured native Codex home's `auth.json`.
The RPC accepts no file path. It never copies tokens or changes an existing account's
credential ownership: remove the existing account before adding a reference.
Device-code login continues to create independent pool-managed credentials.
Older copied accounts remain managed until explicitly removed; the list distinguishes
external references from pool credentials, whose historical login origin is unknown.
If the external login expires or is rejected, run `codex login` on the host, or remove
the reference and use device-code login. OpenCraft does not automatically renew it.

An operator may bind an account to an existing OAuth `auth.json` owned by another local credential manager. Run the packaged `runtime/codex-account-reference.mjs` with the installation's Node binary, the Codex data directory, the absolute shared auth file and an optional local account ID. Run as the service identity in its actual mount namespace while no Codex writer owns that directory; the command acquires the existing writer lock. It stores an external file reference and fixed upstream account identity, never the source tokens or shared session databases. This is an operator tool, not a browser RPC for reading arbitrary paths.

Each credential selection rereads the file, including atomic replacements and symlink targets. Source identity must still match the registered account. Missing, malformed or changed-identity files fail closed without a cached credential. Such a source read failure marks only that account as authorization-rejected and follows the existing authorization-failure selection path; it does not change affinity or quota policy. With no usable alternative, inference returns an actionable 401 asking for host `codex login` or device-code login. After the external owner repairs the file, the existing usage-refresh entry can restore the account. The external owner alone refreshes the source; OpenCraft neither refreshes these credentials nor writes or imports over the reference. Expiry or rejection requires that owner to renew the login. Ordinary managed accounts retain their existing refresh behavior.

An ordinary open account Core validates Host authentication and local credential
records before serving, but does not require an external credential owner to be
available at process startup. A temporarily absent mount or external auth file
must not prevent control, login or account-management service from starting.
Inference still rereads the external credential and fails closed for that account;
when its owner restores the file, selection can recover without restarting Core.
Frozen handoff successors retain strict external credential and sealed-storage
validation before they can attest readiness or resume admission. Before sealing,
the source validates external auth mode, token format and registered account
identity against the very bytes included in the storage hash. Invalid external
credentials therefore reject release while the source can still abort its fence;
they are never sealed into a state that only a failing successor can open. Neither path
copies a credential, edits the reference, clears unknown work or replays a request.

The service must have read access to the source in its real mount namespace; do not assume root access, copy credentials, relax permissions globally or share the whole `CODEX_HOME`. Reference files use the existing private account-secret directory and file permissions. Removing the account removes its local reference, never the external source. Older readers do not understand references: remove the newly registered external account before rolling back to one, preserving all conversation and source data.

### Codex subscription windows and extra credits

Account pooling preserves subscription percentages even when extra credits remain.
Verified usage `credits.has_credits` or `credits.unlimited`, without an overage cap,
permits an enabled account beyond a full subscription window. Window JSON persists
this optional fact without resetting utilization or changing credential ownership.
Successful upstream responses can update the credit fact; the `x-codex-credits-has-credits`
and `x-codex-credits-unlimited` header booleans are parsed without case sensitivity
(including upstream `True` / `False`). Omitted headers retain the latest observation. A real upstream429 explicitly removes that exception.
Unknown/exhausted credits, authentication errors, disabled accounts and retry
backoff retain the existing admission rules. Usage refresh owns later recovery.

### Codex model capacity retry

The Codex Host owns a durable provider retry queue in `@opencraft/host-recovery`.
Only structured native failures qualify: overload, connection/stream loss and
HTTP 500/502/503/504 (including native retry exhaustion carrying that status).
Authorization, budget/context, policy, malformed requests and tool/sandbox
failures are terminal. Error prose cannot authorize a retry.

A chain permits four automatic continuations after the original attempt.
Overload waits start at 5 seconds; other transient failures at 60 seconds.
Exponential delay is capped at 120 seconds before up-to-one-delay jitter.
Rate-limit failures consult the existing account-pool owner: a ready account
can route again, held/exhausted accounts require known reset times. Unknown
or unavailable routing facts decline retry; subscription waits beyond six hours
are declined. Waiting adds a 15-second buffer and up to 30 seconds of jitter.
No credit/reset policy is changed. Native global quota notifications cannot
identify a pooled account and are not used to invent reset times.

The engine writer lease protects `provider-turn-retry.sqlite`. It retains IDs,
category, due time and spent attempts across restarts, without prompts or
credentials. Preparation consumes a durable attempt before asynchronous work.
Duplicate failure events cannot create another queued attempt. Before sending,
the Host rechecks native thread status, latest failed Turn and pending user work.
A new message, steer, queue/Goal change, stop, archive or delete revokes pending
continuation, including during tool preparation. A final admission fence precedes
the native send. A native `systemError` thread is eligible only with its matching
failed Turn; active or unknown state never authorizes continuation. Summary history
omits error details, so a waiting receipt reuses its exact Turn-bound observed
classification. A running successor cannot inherit that previous failure fact.
Unknown acceptance is visible and is never blindly replayed.

Codex has already accepted the failed Turn, so continuation starts with empty
input rather than re-sending the user's task or replaying shell commands.
Automatic work keeps system provenance and existing native model/thread settings.
`opencraft/turn-recovery` reports scheduled, exhausted and unconfirmed states;
reconnecting clients read the same Host projection. The old
`opencraft/capacity-retry` v1 capability remains advertised to suppress legacy
client timers. Failed historical Turns are not scanned or retroactively retried.
DSH/Pi retain their existing native failure behavior and shared process-loss
recovery; the new provider retry policy is currently wired to Codex only.

### Native history read fault boundary

The single-stack Server Codex Host uses `TranscriptReadCache` for initial Turn
pages and subsequent Turn pages, including Threads adopted by the provider
bridge. It reuses `codex/cache/transcript-index.sqlite` and the companion
`cache/transcripts` projections: database migration 1 and projection schema 2
are unchanged. A warm read validates native metadata and the rollout watermark,
then the storage Worker reads indexed byte ranges. No native Item body is read
on a warm hit. Adoption keeps the same native cache key; Bridge history identity
projection still maps newly created Turns and Items to their public IDs.

Missing, corrupt or stale disposable projections follow the existing cache
reconciliation path. Native Turn headers rebuild the index, and only requested
Turns hydrate through paginated Items, with at most four cold Turns acquired
before returning a continuation cursor. Warm pages retain their requested Turn
count subject to the byte budget. Older natives without Item pagination use
opaque native header cursors to materialize just the selected Turn. Natives
without header pagination fall back to shrinking full Turn pages. Native pages and Worker-to-Host pages
are bounded to 8 MiB; a smaller successful page retains its continuation cursor.
A large Turn is acquired inside the storage Worker from the native read-only
`thread_history_1.sqlite` projection, one Item at a time. Completed Turns keep
the existing schema-2 JSONL and content-addressed output blobs. Disposable
per-Item offsets live in companion `.items` directories; deleting these rebuilds
them by scanning the original JSONL with bounded buffers. Running Turns and
older native schemas retain the native paginator, whose page count adapts to
measured bytes and explicit budget errors. No native database is migrated.
Presentation pages keep collapsed outputs, including generated images,
deferred with the existing detail cursor. Individually oversized Items carry
`historyDetail.byteLength` and `sha256`; `detailItemRange` reads at most 1 MiB of
canonical UTF-8 Item JSON as base64 per response. Offsets and content hashes are
verified before publication. The session SDK restores disclosed Items through
these ranges, preserving public Item IDs and cancellation/source fencing, with
a separate 64 MiB inline assembly limit. Larger bodies remain range-readable
without allocating them in an initial page. Detail Item IDs are reverse-projected
through the route's fenced identity history before storage selects and budgets
the requested Item, including after Gateway restart; publication rechecks the
public identity. Each cache request has a 30-second
deadline and at most 64 requests can be admitted; cancellation of a native
fallback RPC retires its isolated socket. Every single-stack `thread/read`
response declares paginated history, including metadata retries after an
oversized initial page. Client `thread/read` and `thread/items/list` native
responses use the same 8 MiB limit. Explicit unpaged reads assemble chronological
cache pages within that total budget and never request a full native transcript, so client
fallbacks cannot reintroduce large history frames. Internal native observations
use the same 8 MiB native response budget. The Bridge Host validates archive
intent and retained ownership before local acquisition and before publication.

Codex Core history reads (`thread/read`, `thread/turns/list`, `thread/items/list`) use a Host-owned pool of bounded read-only native sockets with capped concurrency and queue depth. The private Brain history lane has an independent four-read pool and the same 8 MiB response limit; an oversized native frame returns explicit, retryable `-32072` instead of terminating the Gateway connection. Responses use 1 MiB fragments with pong credit under one delivery deadline. Execution/callback lanes retain their existing queue budget. A socket initializes once and serves at most one RPC at a time; subsequent reads reuse it without repeating native connection initialization. Each RPC has a unique transport ID mapped back to its caller ID, so duplicate or late replies cannot satisfy another request. Its deadline includes queueing, health lookup, initialization and response delivery. Expired queued work starts no new connection. Timeout, malformed or oversized replies retire that slot; failed requests are not replayed. Transport reset fails old reads and retires their connections before a new incarnation can initialize. Host close drains pending reads and prevents late health results from allocating sockets. They do not subscribe, resume, run tools or own the Core process. An oversized response or read socket failure resolves only its originating RPC; it cannot publish failure on the shared execution/subscription socket. Host queue/Goal/tool-configuration resumes explicitly exclude history. Capacity retries inspect one summary turn, and schedule inspection scans bounded summary pages, retaining unknown when the target is unavailable. This is a failure-domain boundary, not tenant data separation or process-level resource isolation.

### Execution observation and bounded history delivery

The shared schedule owner tracks plans and occurrence bindings, while native
execution events and engine receipts supply outcomes. Codex/DSH/Pi implement the
same port with native-specific recovery; Pi now declares schedules and paginated
history. Per-conversation bounded flights keep slow admissions from holding peer
completion. History RPC serialization fails oversized results within the request
without retiring the shared connection. Configuration snapshots are confirmed
only after native installation in each adapter. The detailed ownership and
limits are in [execution ownership](../execution/execution-ownership.md#bounded-history-replies)
and [session capabilities](../execution/session-capabilities.md).

### Connector HTTP recovery and consumers

Headless connector reads use the selected browser server context. Polling owns state and pending approvals; a successful read only invalidates managed configuration when supported definitions or instances change. Management views retain and release their Host subscription independently of background connection/approval synchronization. List reads coalesce while in flight and support cancellation; a configuration invalidation during a read schedules at most one subsequent read. Authentication failure revokes earlier requests across Hosts and backs off recovery; stale rejections cannot invalidate a newer successful response. Origin/protocol or resource denial clears only the affected Host and waits for an explicit retry. Mutations are never automatically replayed.

### Responses stream completion and account-owner handoff

A successful `/v1/responses` SSE stream ends at a complete JSON data record
with `type: "response.completed"` and a response identity. The loopback bridge
forwards that record, finishes downstream HTTP and cancels the remaining provider
body without waiting for asynchronous provider cancellation to settle; socket
cleanup must not delay downstream HTTP completion. Native consumers already stop
reading at this protocol boundary. Waiting
for provider HTTP EOF can turn an ordinary native close into an uncertain write.
SSE framing is incremental across UTF-8/chunk/line boundaries. A terminal CR
waits for the following byte so a split CRLF delimiter is forwarded intact, as
required by native streaming parsers. Completion-looking
model text, incomplete records and malformed JSON do not end the stream. The
observer limits recognition to 1,048,576 UTF-16 code units per record; larger
records pass through without
completion recognition and retain conservative transport-failure handling.

A client disconnect before completion or a failed upstream transport after
dispatch still calls the owner uncertainty hook. No POST is replayed by this
bridge, no historical uncertainty is removed, and installing a Web package does
not replace an independently running account Core. Owner handoff must separately
preserve its exact historical uncertainty list.

## Advisory service tier capability

Capability lookup reuses recent successful pages from the same runtime Host (preferring the Thread scope), with a two-second total pre-send budget. An uncached catalog request has a 1.8-second timeout. Submission includes a selected service tier only when the resolved model catalog declares it. Catalog failures or missing models omit the tier and leave model and reasoning validation to the Host. An explicit model-selection policy rejection and cancelled dispatch still block submission. Unsupported tiers are omitted silently without changing the saved preference.

## Administrator model usage policy

Deployment restrictions belong to the server, independently of personal model defaults. The managed policy database commits revision changes and actor-attributed audit records atomically. Only current server administrators may read management settings or mutate them; provider identities remain supplied by product composition. The gateway filters catalogs and rejects execution against restricted models or reasoning levels. Native Pi queue dispatch, DSH resolved request admission, ACP prompt admission and Codex internal recovery/goal admission also check policy. An already admitted Turn continues; the next Turn reads current rules. A denied persisted selection remains selected until the user chooses another option. See [policy design](../../../design/model-usage-policy.md).

### Creation-time execution tools

The Host installs a single-use execution-bound MCP reservation when it creates
an empty Thread. While the same live Host still has positive confirmation of the
installed creation environment, the first attested execution binds the reservation
without attempting to resume missing rollout history. With an execution-environment
provider, a saved creator identity or restored MCP reservation alone is not that
confirmation after Host reconnect or a
partially failed configuration handoff. In those cases the Host refreshes the
current execution environment and tools before dispatch, retaining sandbox and
permission settings; it must not recover installed-configuration caches from
creation provenance. An admitted shared participant may differ from the creator.
If the owner is already unloaded and no previously captured permission profile or
sandbox is available, preparation refuses before resuming or dispatching. Applying
host defaults could broaden a formerly restricted session. This protects execution
but means that session cannot continue through this handoff until its original
permissions can be established safely. If environment injection is unsupported,
preparation also refuses an empty requested environment: an empty request does not
prove the independent Native owner cleared a previous participant's credentials.

For paginated Native history, creation confirms the Native-owned empty index
before publication. Persisting session metadata alone does not confirm that index.
Once confirmed, empty history can support normal resume and configuration refresh
without inventing a Turn. Index readiness is not execution authorization or proof
of installed credentials. A legacy owner that cannot resume empty history must
reject preparation when the required fresh configuration cannot be confirmed;
it must not dispatch with assumed credentials. This limitation is distinct from
recovering the empty conversation for viewing.

Preparation failures are classified separately from a physical native send: only positive
not-submitted evidence permits a new attempt. Unknown outcomes retain their
input identity and require reconciliation. Failed or disconnected preparation
retires only its own reservation; an accepted native execution is never replayed
because a View failed to activate. Terminal system-error contexts retire once
before a subsequent tool configuration is applied.


### History admission and cold reconstruction

Authenticated `thread/read`, `thread/turns/list`, `thread/items/list` and
`thread/history/cancel` use the independent AppHost read path alongside catalog
reads. A pending `turn/start` tool preparation must not hold these requests in
the Host mutation FIFO. Session authorization, logical-client fencing and the
existing write FIFO still apply; cancelling a history operation can reach its
owner while another request is pending.

Codex cold history indexes every canonical Turn through header-only pages and
materializes Item bodies only for the requested page. This keeps the complete
count and stable cursor ordering without transferring hidden tool output before
first paint. The paired header/Item port is optional; older native protocols and
other engines retain their full-page path. Disposable projection schema 2 fences
old readers from lazy placeholders; see [SQLite lifecycle](../server/sqlite-lifecycle.md).
The isolated native regression is documented in
[history cold reproduction](../../../scripts/performance/README.md).

### Account proxy uncertain diagnostics

Each newly persisted HTTP uncertainty retains a local random `requestId`, method,
handler stage, first observed failure reason (`client-disconnected`,
`upstream-failed`, or `response-stream-failed`), acceptance/dispatch/observation
times, HTTP status and header state, and whether a complete Responses terminal
record, upstream EOF, or upstream read failure was observed. Completion observation
is not a client delivery acknowledgement. The owner adds its owner/boot/incarnation,
PID and admission epoch. One record represents one failed local HTTP request; it
does not count native retries or prove how many upstream executions occurred.

Only UUID thread/turn coordinates explicitly present in `thread-id` or
`x-codex-turn-metadata` are retained with their header source. Conflicting thread
coordinates suppress the metadata turn association. Session/affinity/cache keys
are not inferred thread IDs. No call ID is inferred when absent, and HTTP request
IDs are not router leases or RPC IDs. Diagnostics do not retain input, arbitrary
metadata, credentials, response content or raw error strings. Old id/route-only
records remain unchanged; cold handoff preserves each entire record, including
optional evidence, in its exact historical manifest. These additions do not
change admission, replay, cancellation or uncertainty classification.


### Explicit account Core maintenance interruption

Routine account Core shutdown still waits for active inference. A necessary
migration may explicitly fence admission and invoke `maintenance-interrupt` on
`/owner-handoff`, using the current source owner, epoch, operation and fence.
This aborts accepted HTTP streams, including partially received request bodies,
and waits for their handlers to persist any dispatched mutation as unknown.
Its diagnostic reason is `maintenance-interrupted`; it never certifies delivery
or replays a POST. It does not terminate the AppServer or Native process.
The interruption runs outside the owner transition queue so uncertainty writes
can finish. Concurrent lifecycle actions are rejected while it runs.

The operator reads the final exact unknown list, then submits it explicitly as
`historicalUnknown` with `maintenance-accept-unknown`. This action is available
only after a completed maintenance interruption on the fenced source, and only
when all account handlers have settled. It does not clear or rewrite unknown;
it binds the exact list to the existing release/cold-ready/resume protocol.
New uncertainty or a changed list invalidates release as before. Abort before
release restores the source listener using current data. Account mutations and
credential maintenance must finish recording their own results before release;
this proxy interruption never abandons their storage writes.

Callers hold deployment locks continuously across interruption, release,
successor activation and any rollback. Natural drain has a caller-owned budget
(e.g. 30 seconds); this API does not introduce an automatic interruption timeout
into routine updates. Native may retry the model stream within the same Turn;
that retry is distinct from replaying a tool invocation or submitting a new Turn.
Older source binaries do not gain this endpoint merely by installing a new Web
package: callers must check source capability before using the protocol.


#### Device-login interruptions during necessary migrations

A maintenance controller may cancel an active device login through the original
owner's existing `deviceLogin/cancel` API, with new and accepted external ingress
still closed. It sends at most one cancel per session and reconciles a lost reply
with read-only polls. A caller-owned deadline bounds settlement. If a terminal
receipt cannot be proved in time, the caller restores the original owner under
the same deployment locks; it does not clear active counts or force release.
The original login error receipt is carried unchanged with the other retained
state. Natural success racing cancellation stays a success, not an interruption.

A separate, account-owner-only presentation annotation may identify an observed
`Login cancelled.` error as `maintenance-interrupted`. Its standard location is
`device-login-maintenance/<session UUID>.json` under the account data directory.
Version 1 records kind `device-login-maintenance`, the exact session ID, source
owner/epoch/operation/fence, `cancelAttempted: true`, `terminal: true`, disposition
`maintenance-interrupted`, the original result and its SHA-256 of canonical JSON
(sorted object keys, no whitespace). It contains no credentials or device code.
The same directory may hold unconfirmed cancel intents to prevent POST replay
across maintenance operations; these do not assert a terminal result or add a
display reason. This metadata is outside the original sealed account-storage hash and does not
replace, rewrite or authorize a retained receipt. The reader accepts only a
private owner file and an exact matching original error; absent, malformed or
ambiguous metadata leaves the original error unchanged.

The account poll response may add `reason: "maintenance-interrupted"`; existing
clients can continue displaying `message`. The account Settings service displays
“登录被维护中断，请重新登录” for this reason. Manual cancellation is unchanged. The
projection never starts another login or repeats a cancellation. Cold successors
and same-source rollback retain the original account result as their authority.


Responses completion recognition uses complete protocol records on successful
`/v1/responses` bodies, independently of the provider's Content-Type header.
Some compatible providers omit or mislabel MIME while returning valid SSE.
Waiting for HTTP EOF in that case misclassifies a client's normal close after
`response.completed` as uncertain. The bounded parser preserves incomplete
records and actual disconnect/read failures as unknown; non-SSE bodies continue
unchanged to EOF. Historical unknown is never retroactively cleared.

### Session tool preparation diagnostics

Tool-preparation errors expose a bounded `error.data.stage`, `reason`, `nativeCode`
and opaque `diagnosticId`. The displayed error includes the same stage/reason and
reference ID as the `session-mcp-preparation-failed` Host diagnostic, which also
identifies the Thread and input when available. Busy Threads report that the
previous Turn is still active. Only controlled local failure reasons and known
native status values are exposed; raw native exception text, credentials, MCP
configuration and environment values are omitted. These diagnostics preserve
missing/archived classification, recovery retryability and rejected-input semantics;
they do not authorize automatic replay.

### Recovering definitely unsent session inputs

Native unsubscribe acknowledgement is not unload completion. Tool-only preparation
reconciles native `notLoaded` for up to one second before returning a retryable
refusal; environment handoff retains its existing 90-second budget. Neither path
resumes the old runtime to poll it, and connection generation fences every read.

Tool preparation marks only controlled transient reasons (busy Thread, retired or
closed connection, preparation timeout and retirement pending) as retryable. The
response must also prove `submissionOutcome = rejected`. Existing text inputs
may transfer to the durable client outbox with the original command/message ID;
that owner enqueues them when the connection is ready instead of issuing another
`turn/start`. Queue admission while the native connection is unavailable returns
`QUEUE_NOT_READY` before persistence and dispatch. Creation and exact-Turn steering
keep their existing semantics. Permanent tool/permission/environment faults and
unknown execution outcomes do not enter automatic replay.

A Host queue claim whose tool preparation raises `RecoveryNotSubmitted` returns
to `queued`, not `unknown`. Transient preparation waits receive a scoped retry
wakeup; permanent preparation errors pause for explicit correction. A new queued
preparation may finish abandoned retirement after the previous owner exits,
without an observation `thread/resume` reviving the old runtime. Lost native send
acknowledgements remain `unknown` and never schedule a resend.

## Native Agent usage observations

Local Host advertises `opencraft/agent-usage` and serves `opencraft/agents/usage`.
This read-only observation is separate from the server's token allocation ledger.
Codex and Cursor quota services borrow the CLI credential in memory, call their
native usage endpoints, and return only normalized plan/window values. They do
not sign in, refresh credentials, start inference or write account configuration.
Quota refresh is single-flight with a one-minute account-identity cache and
bounded cancellation. Expiry invalidates success, and late results from another
account or a closed owner cannot restore cached observations.

Conversation counts come from native transcript readers in the existing Worker:
Codex uses the latest cumulative `token_count` snapshot, never a sum of repeated
snapshots; Cursor exposes its reported context size/limit without fabricated
input/output totals. Live ACP `usage_update` persists only changed context values.
Opening or refreshing usage does not resume native execution. Client queries are
scoped to Host, human account and conversation; older Hosts without the extension
do not acquire a simulated usage capability.

ACP forwards reported plan entries to shared plan observations. This does not
enable a missing planning tool. Definitive prompt failures and lost connections
produce controlled localized error items after failure persistence. Explicit
Continue translates empty input to a native continuation only for known failed
or interrupted outcomes; unknown native outcomes remain fenced from replay.

## Default local Agent discovery

The local Host discovers installed Codex, Claude Code, Cursor and CodeBuddy with
the operating-system user's environment. A separate OpenCraft data directory does
not imply a separate HOME or a second CLI login. GUI/service discovery also checks
the user's NVM installations and supplies their interpreter paths to native peers.
Explicitly disabled Agents remain disabled in UI preferences.

CodeBuddy has no read-only `auth status` subcommand. Readiness uses the native
`_codebuddy.ai/getUserInfo` account lookup, which starts the peer once and does
not create a session or write the model cache. A missing account remains signed
out; a transport or service error remains unknown. Saved model metadata is not
authentication evidence, and discovery never sends a model prompt.

When native Pi is installed, the local Host exposes its configured model catalog
through the existing Pi owner. Authentication and models are referenced from
`PI_CODING_AGENT_DIR` or `~/.pi/agent`; the initial native model/thinking preference
is preserved in the new Host's own defaults. Credentials and native transcripts
are not copied or imported. New sessions, defaults and model-cache files remain
under the OpenCraft data root. Explicit standalone Pi composition retains its own
model-configuration authority and does not add a duplicate native Pi owner.

Discovery uses the OS user's existing home as an operational cwd. Actual new
conversations share the Host's existing Project/Projectless workspace resolver,
so a blank Draft allocates its own workspace rather than executing in a package
or shared discovery directory.
