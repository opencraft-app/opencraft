# Conversation CLI

Ordinary conversations may work directly or coordinate child conversations. There is no separate Manager identity or execution queue. Human SSH connection mode remains available. An execution selects the private launcher through `OPENCRAFT_THREAD_CLI`; the Host also prepends its namespace to PATH so `opencraft` is stable.

## Opening the CLI

The configured Host publishes a private launcher after Server domain admission. No `thread_cli` discovery tool is injected. Use `opencraft context` after compaction to rediscover the current authorized context. Each execution has its own namespace; do not copy another execution's descriptor. Unsupported execution adapters report `cliUnavailable` and do not restore orchestration MCP tools.

The endpoint is loopback-only, rejects browser Origin headers, and requires a live opaque Host credential. Host retains the Server-signed execution capability for forwarding. Source server, conversation and execution come from that signed scope, not command arguments. Each operation rechecks the original bounded human delegation and target resource permission. Session-only credentials and unbound executions cannot invoke the CLI. The generated private launcher/configuration live under the managed Host data directory; expiry or revocation of their delegation invalidates operations even if the files remain.

## Commands

Use `opencraft` or the launcher named by `OPENCRAFT_THREAD_CLI`:

```sh
opencraft context
opencraft thread list --children --limit 20
opencraft thread spawn --prompt 'Implement the requested change' --title 'Implementation' --idempotency-key implementation-1
opencraft thread show 'opencraft://conversation/v1/server/thread' --turns 2
opencraft thread tell 'opencraft://conversation/v1/server/thread' --message 'Add the agreed validation' --idempotency-key followup-1
opencraft thread output 'opencraft://conversation/v1/server/thread'
opencraft thread operation show '<operation-id>'
opencraft thread input status '<operation-id>'
opencraft thread wait 'opencraft://conversation/v1/server/thread' --timeout 3000
```

New spawn requests require a nonblank, single-line `--title`. Output is JSON. Writes require an explicit idempotency key. After an uncertain response, reuse that key with identical arguments; a changed request is rejected. A queued/submitted receipt does not mean the task succeeded. Short waits return a durable ticket when unsettled; the existing parent notification machinery handles later outcomes.

`list --children` reads Broker parentage across drivers, including hidden children. It returns metadata only, never transcript bodies, and does not start or resume an engine. Pagination scans a bounded page and filters child read permission before returning metadata. Follow `nextCursor` even when a page is empty after authorization filtering; null marks the end. Cursors are bound to the parent. Runtime is the last observed authoritative snapshot, with `observedAt`; it is not inferred from tool completion.

`show` reads bounded user/assistant text. `tell` defaults to queue; steer requires `--delivery native --expected-turn <exact-id>` and never silently falls back to queue. Child results and direct user intervention must be reviewed before issuing follow-ups. A user's stop is intentional: do not automatically retry, replace, or resume that work. Preserve independent work as separate children, and reuse the original conversation for a continuing task.

## Execution ownership and limits

The CLI adds no engine owner, database or task queue. It shares the existing delegation budget, durable tool receipts, input queue and parent notifications. The configured Host negotiates CLI capability independently of other MCP tools. Interrupt delivery remains explicitly unsupported by the current Broker permission contract; it never becomes queue implicitly. Legacy DSH, arbitrary ACP providers, expired delegation recovery, and native tool schema migration are not implied by the command interface.

An input claimed by the Codex Host immediately before an ambiguous transport loss can remain `unknown` and block later input. The CLI does not blindly replay or discard such input. A new idempotency key is not a safe recovery strategy; inspect delivery and the original conversation. This boundary is independent of CLI operation-receipt deduplication.

## Schedule a task from a conversation

Ask the Agent, “Every morning at 9 Beijing time, open a new conversation and
summarize recent changes in this directory.” In a direct Human turn with an
execution CLI, the corresponding commands are:

```sh
"$OPENCRAFT_THREAD_CLI" automation create-new 'Summarize recent changes' \
  --cwd "$PWD" --cron '0 9 * * *' --timezone Asia/Shanghai --key daily-summary
"$OPENCRAFT_THREAD_CLI" automation list
"$OPENCRAFT_THREAD_CLI" automation show "$task_id"
```

Use `--project` for a project destination. Use `--at` with an explicit offset
for a one-time run. For the current conversation rather than a new one, use
`automation create <reference> <prompt>`. Read the reference with
`opencraft context`. New runs use Codex in read-only mode and, on a server
with spaces, open in the originating space.

The direct turn's Human owns the revocable grant and task. The scheduler
rechecks the Human and target access for later occurrences. A schedule's
execution cannot create or mutate another automation. Use `pause`, `resume`,
`edit`, `delete`, `run-now` and `runs` with that task ID. Use the latest
revision from `show` for an edit. `run-now` is a separate occurrence and
does not move the scheduled time. Give each write a distinct `--key`, and
reuse exactly the same arguments and key after an uncertain response.

Codex Bridge exposes this guide beside its built-in session tools. Other
adapters that supply the execution launcher include it in the CLI note.
If the execution launcher is missing or inaccessible, check the engine and
Host deployment. Never reuse a descriptor from another turn or substitute
employee credentials for the execution CLI.

On split Docker deployments, the Gateway issues these short-lived launchers
into the shared execution mount. This is not an isolation boundary between
concurrent shells with the same UID or root Hands shells. They may read one
another's launcher and connection bearer while both leases are live. Use
shell CLI mode only where those shells share the same trust boundary. Per-run
filesystem isolation is separate work.

The older grant-based `create --grant-id`, `update` and `run` syntax remains
available for installations using pre-authorized legacy project grants.

See [Agent bridge Host decisions](../../apps/agent-bridge-host/README.md#design-decisions-and-known-limits)
for grant fields, schedules, reconciliation, script Host configuration, decisions
and remaining real-execution gaps.

## Schedule an existing conversation over SSH

Use the same Human SSH connection and conversation reference accepted by `thread show`.
Existing local Codex, Pi and DSH conversations can be scheduled on Linux Headless and split Compose.
A split Codex Bridge requires account-environment delivery to enforce the grant at turn start.
Pi and DSH require an execution Host that exposes the conversation's policy and native input receipts.
A successful create authorizes the task with the conversation's current execution permissions.

```sh
opencraft automation create "$conversation" "Check the status" --at 2030-01-01T09:00:00+08:00 --key status-once
opencraft automation create "$conversation" "Check the status" --cron '0 9 * * 1-5' --timezone Asia/Shanghai --key status-weekdays
opencraft automation list --conversation "$conversation"
opencraft automation show "$task_id"
opencraft automation edit "$task_id" --revision "$revision" --prompt "Check the new status" --key edit-status
opencraft automation pause "$task_id" --key pause-status
opencraft automation resume "$task_id" --key resume-status
opencraft automation run-now "$task_id" --key manual-status
opencraft automation runs "$task_id"
opencraft automation reconcile "$task_id"
opencraft automation review "$task_id" "$run_key" --key reviewed-status
opencraft automation revoke "$task_id" --key stop-status
opencraft automation reauthorize "$task_id" --revision "$revision" --key renew-status
opencraft automation delete "$task_id" --key delete-status
```

When an existing conversation is idle, the occurrence starts one turn. A busy Codex
conversation can receive a steer for its current turn. Pi and DSH currently expose
queue delivery to this CLI. When either is busy, its run records `steer_unavailable`.
`automation runs` reports the engine, delivery mode and known turn ID for these
occurrences. A native receipt determines the outcome for a started Pi or DSH turn.

Use a distinct key for each mutation and reuse the same key and arguments after
an uncertain response. Use the current revision from `show` for edits and
re-authorization. The Scheduled tasks page and the conversation’s Automations
menu use the same task ID. The conversation menu preselects that conversation
when creating an automation. Editing `--conversation` or `--prompt` refreshes
the grant in place. `reauthorize` captures the current execution permissions
without changing the task ID or clearing its run history. A paused task stays
paused after re-authorization.

Run history identifies each occurrence by task ID, task revision, and occurrence ID.
The run records the input identity when available. A completed steer records native
acceptance for the observed turn. If delivery is uncertain, the task pauses. Use
`reconcile` to look for execution evidence.
If the outcome remains unknown, check the conversation and then use `review`
with the exact run key. This acknowledgement keeps the receipt in history and
the task paused. `resume` enables future occurrences. If a one-time schedule
has already passed, edit it to a future date before resuming. `run-now` starts
a separate occurrence for an enabled task and preserves the scheduled time.

The task grant belongs to its Human creator and binds the prompt, target,
server, project scope, environment, and execution permissions. Signing out
leaves the grant valid. The scheduler checks current access on each occurrence
and stops the task if access or its permission scope changes. Revocation stops
future executions. A pending legacy conversation schedule must be retired
before authorizing a new task for that conversation.

## Schedule a new Codex conversation over SSH

`automation create-new` schedules a fresh Codex conversation per occurrence on a
local Headless server. Choose a project or a server-side working directory.
With both flags, the directory must be inside the project. The optional
`--model`, `--reasoning-effort` and `--permission-mode` flags apply to the new
conversation and its first turn. The default permission mode is `read-only`.
Use `automation runs` to read the conversation and turn IDs.

```sh
opencraft automation create-new "Review the latest changes" --project "$project_id" --at 2030-01-01T09:00:00+08:00 --key review-once
opencraft automation create-new "Summarize the latest changes" --server "$server_id" --cwd /path/on/server --cron '0 9 * * 1-5' --timezone Asia/Shanghai --key daily-summary
```
