# Conversation CLI

Ordinary conversations may work directly or coordinate child conversations. There is no separate Manager identity or execution queue. Human SSH connection mode remains available. An execution selects the private launcher through `OPENCRAFT_THREAD_CLI`; the Host also prepends its namespace to PATH so `opencraft` is stable.

## Opening the CLI

The configured Host publishes a private launcher after Server domain admission. No `thread_cli` discovery tool is injected. Use `opencraft context` after compaction to rediscover the current authorized context. Each execution has its own namespace; do not copy another execution's descriptor. Unsupported shell adapters report `cliUnavailable`. In managed deployments with an execution-bound `opencraft_session` connector, agents can use the conversation tools below.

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

## Built-in conversation tools

In a managed conversation, use the `opencraft_session` connector when shell
CLI access is unavailable. It provides the same delegation and receipts:

- `conversation_context` and `conversation_list_children` find your current
  conversation, readable parent, and existing children.
- `conversation_spawn` delegates independent work; `conversation_tell` sends
  a follow-up. Both need explicit idempotency keys. A native steer needs the
  exact expected turn; there is no automatic fallback.
- `conversation_show` previews recent messages; `conversation_output` reads
  paginated output. `conversation_operation_show` and
  `conversation_input_status` inspect an operation and its input delivery.
- `conversation_wait` waits for at most five seconds before returning an
  unsettled ticket. Let the existing parent notification continue the work.

A bound, active Human execution is required. These tools use its existing
delegation without a second approval prompt. If transport loses a receipt,
inspect the original operation and conversation; a new key may duplicate work.
Codex Bridge uses MCP; participating Pi and DSH hosts use their existing
native session capability ports. Engine-specific orchestration restrictions
still apply.

## Project automations

`opencraft automation --help` documents list, show, create, update, pause, resume,
delete, run and runs. Every mutation needs `--idempotency-key`. Manual run also
needs `--occurrence-id` and the exact `--run-key` combining automation ID,
revision and occurrence ID. List and runs accept `--cursor` and `--limit`.

Create takes `--grant-id` and `--schedule` JSON. A human creates the revocable
project grant through the authenticated collaboration `automation-grants` HTTP
surface. The grant fixes the target and permissions, and contains no saved
execution bearer. Existing execution credentials cannot create that grant.
Derived automation execution cannot create or mutate another automation.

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

## Schedule work from a conversation

When the server offers **OpenCraft Automations**, ask the agent directly.
For example, “Every morning at 9 Beijing time, open a new conversation,
summarize yesterday’s changes in this project, and tell me the task ID.”
No separate approval is needed. The agent uses the built-in
`opencraft_session` connector with this `automation_create_new` request:

```json
{
  "prompt": "Summarize yesterday's changes in the current project",
  "schedule": { "cron": "0 9 * * *", "timezone": "Asia/Shanghai" },
  "key": "daily-changes-a-unique-key"
}
```

Use `schedule.at` with an offset-bearing ISO timestamp for a one-off run.
The current working directory is the default. Set `projectId` or an absolute
`cwd` to choose another supported workspace. Each run starts a Codex
conversation in the originating space. By default it inherits the source
conversation's permission mode at creation. Set `initialPermissionMode` to
`read-only` or `accept-edits` to narrow a more permissive mode. The server
rejects higher modes. If the source mode cannot be verified, select
`read-only` explicitly. The task, grant, and run history retain the selected mode.
Manage Host scripts and tasks with unrecognized permission profiles through
the employee CLI. This does
not change the employee CLI's `--permission-mode` option or its default.
Use `automation_create` to put future inputs in the current conversation instead.

Calls act with the role of the Human who started the turn. New tasks are
shared with all server members as Editors by default, with their creator as
the Owner. Writes do not open an approval dialog. Use `automation_list` and
`automation_show` to verify the result. Edit with the revision returned by
show. Generate a different key for each write. If its outcome is uncertain,
inspect the task before retrying the identical request with the same key.
Run now is a separate occurrence, including for one-off schedules. Check
`automation_runs` for the actual conversation, turn and result.

Use `automation_access_read` to read a task's general access, added members
and the caller's effective role. Only an Owner can change access: use
`automation_access_set_general` to allow all members with a Viewer or Editor
role, or only added members; `automation_access_add_member`,
`automation_access_set_role` and `automation_access_remove_member` manage
individual roles. The last Owner cannot be removed or demoted. A Viewer can
list, inspect and read run history but cannot edit, pause, resume, run or
delete the task. Use `automation_access_take_over` when a task paused because
its executor is unavailable: an Editor or Owner becomes the executor and the
task resumes. `automation_targets` lists the conversations a task or the
caller may target. An automation targeting a private conversation stays
private: only a Human who both owns that conversation and executes the
automation can read or run it, and its share controls are unavailable. If
the target becomes private later, the automation Owner and server
administrators can still pause or delete it by ID; those responses contain
only `id`, `revision` and `enabled`.

If the tools are missing, check **OpenCraft Automations** in Workbench's
connector directory. Start a Human-initiated turn on the supported server
after enabling it. The connector switch affects access from conversations,
not the schedule of an existing task. Automated turns cannot
create or manage tasks. Split-role servers neither install a session shell
CLI launcher nor require one to start a direct or queued Codex turn. Native
MCP or execution environment setup can still refuse a turn before sending its
input. A configuration refusal without an issued launcher is reported as
`Execution configuration unavailable`, not as a CLI failure. The authenticated
employee SSH CLI below is a separate entry point.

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
