# Execution control is not credential custody

## Independent facts and owners

| Fact | Authority | Must not be inferred from |
| --- | --- | --- |
| Caller may participate/control Thread | existing ingress, Actor/ThreadAccess and current logical lease | a native PID, ENV cache or display author |
| Native Turn exists and accepts exact-target input | native read + atomic `expectedTurnId` admission | latest sender or cached Gateway `activeTurns` |
| Original input/executor provenance | immutable admitted submission and execution lease | a viewer, Goal editor, steer author or last known human |
| Personal ENV currently installed | acknowledged configuration snapshot | Thread creation metadata or presence of a durable lease |
| Payer/budget authority | exact durable model-gateway execution, current sponsor checks | the person steering or cached ENV |
| Goal intent/version/accounting | native Goal store | a second Gateway Goal database or matching text |

The operation-effects classifier is the single policy vocabulary:
`none`, `admit-input`, `queued-intent`, `thread-control`, `active-turn-input`,
`configured-execution`. Unknown execution methods stay conservative.
It does not grant ingress/Thread access and is not itself authentication.

## Input control

Trusted Headless composition explicitly delegates shared native Turn input.
Restricted compositions retain owner-only input/billing behavior. No Renderer
parameter can enable this delegation. Presence of an ENV provider or an entry in
its configuration cache is not the delegation policy.

Shared direct/queued steering verifies native active state using one bounded
read-only summary (no Resume, Subscribe, tools, ENV install or callback claim).
After asynchronous attachment/context work, queued steering verifies again and
rechecks caller/lease before admission. The native `expectedTurnId` transaction
remains the final race fence. A stale target is never replaced with another Turn;
existing native rejection/custody reconciliation remains authoritative.
A read failure or non-active native execution produces structured
`EXECUTION_CONTROL_UNAVAILABLE`, known non-submission and no account-mismatch
claim. Existing queued input remains in custody, not silently retried as a new
execution. A lost native write acknowledgement remains unknown as before.

Shared steering retains the exact model-gateway execution and checks its current
sponsor/budget both before admission and at the physical-send fence. ENV cache
loss does not revoke that sponsor, and a successor execution cannot inherit the
pending control. The steer author remains an input author, not the executor.

## Goal and queue intent

Goal set/pause/resume/clear are authorized native intent mutations, NOT read-only
operations. Activating a Goal can continue native work using its existing native
configuration; shared control intentionally permits influence over that work,
as shared steering does. It does not install the editor's ENV, acquire their
credentials or transfer payer/executor attribution. Native Goal identity,
conditional versions (when supported), accounting, acknowledgement and unknown
outcome reconciliation are preserved. No implicit clear/set replacement or replay.

Automatic native Goal continuations with unknown provenance stay unknown. This
change does NOT invent human provenance, add a native continuation credential
contract, or permit personal tools to borrow the last human's credentials.
Pause/edit of a Goal does not require a human-owned running Turn to exist.

Ordinary queue edits change intent/custody, not the originally admitted input
principal. Queue start/new Turn admission still prepares that principal's ENV.
Actor-owned immutable inputs and ambiguous/delivered claims keep their existing
fences. Shell/settings/review remain configured-execution operations; uncertainty
about installed ENV does not authorize them even for a participating viewer.

## Recovery and validation

Gateway configuration/active-Turn caches are projections. Their absence can
coexist with a live independent native Turn and a durable original submission.
Do not rebuild custody from an ENV cache or refill ENV from the reconnecting
viewer. Recover provenance through the existing lease/native reconciliation; do
not use an unknown automatic continuation as evidence of a human identity.

Regression fixtures exercise actual Codex adapter routing/queue/state, synthetic
native RPC and authenticated principals: cache eviction, lease reconciliation,
shared direct/queued input, exact target rejection, sponsor retention/successor
fence, idle/active/unattributed Goal control, anonymous rejection, failure to
confirm native state, failed ENV handoffs and direct-shell refusal. These are
not physical-device, employee-account or production-Goal mutation tests. Native
CAS/receipt limitations remain as documented in the Goal contract.

## Platform administration and maintenance

On an instance with membership enabled, `--platform-admin-actor HUMAN_ACTOR_ID`
(or `OPENCRAFT_PLATFORM_ADMIN_ACTORS`, a comma-separated list) designates current,
admitted Humans who can read private conversations and control their turns and
Goals. Ordinary instance membership and instance membership administration do
not confer this role. It is checked at command admission and before delivery.
The server commits an audit row in `actor_collaboration_audit` before it admits a
platform admin operation. The row contains the actor, server, conversation,
operation, and time; it contains no conversation content or credentials.

An authenticated platform admin uses `opencraft/collaboration` with
`action: "platformMaintenance"` on the serving installation:

| Operation | Parameters |
| --- | --- |
| `register` | `id` (32 lowercase hex digits) and `targets` (array of `{serverId, threadId, turnId}`) |
| `resume` | Same `id` and one registered `target` |
| `read` | Same `id`, to read target receipts |

Register the active targets before a hard stop. The installation checks what
is running and records exact Turn authority when available. After restart,
resume each registered target, including ones that may have completed between
registration and the stop. The Host rechecks the predecessor before starting
one continuation. A live, completed, or superseded predecessor cannot trigger
another turn. Normal crash recovery yields the reserved predecessor to the
maintenance operation.
A new registration on the same running Gateway settles an abandoned
registration as `window_superseded`. After a Gateway restart, settle the
previous window before opening a new one.

A successful receipt has `status: "resumed"` and `newTurnId`. A refused or
failed operation has `status: "failed"` and a stable reason. Each dispatched
receipt and audit row identifies the Human whose authority it used:
`executor.source` is `original` when the recorded Human authority remains
valid, and `platform-admin` otherwise. The admin's authority cannot transfer
the previous owner's personal credentials. After a transport failure, repeat
the same resume request; the journal reads the exact Host receipt without
sending another turn. A temporary `maintenance_receipt_pending` RPC error
means the Host has not yet supplied enough evidence to settle the receipt.
For an independent Host, an empty lookup alone cannot prove that a delayed
request will never arrive. The Host reconciles within its input admission lane
and durably closes an unclaimed input before it reports failure. In-progress
or accepted input instead keeps its original receipt path.
