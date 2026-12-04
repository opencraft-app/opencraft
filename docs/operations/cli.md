# OpenCraft CLI

The bundled `opencraft` command connects to a Headless server through its
authenticated OpenCraft SSH ingress. Configure your own SSH identity, agent and
known_hosts first. System maintenance SSH access alone does not grant an Actor.
The existing managed website launcher remains `opencraft-web`; service units
continue to use their installed runtime entry.

```sh
opencraft connection add work --ssh my-opencraft --default --json
opencraft server list --json
opencraft project list --server '<server-id>' --json
opencraft project list --server '<server-id>' --cursor '<nextCursor>' --json
opencraft server models --server '<server-id>' --json
opencraft thread options '<conversation-uri-or-https-link>' --json
opencraft status --server '<server-id>' --json
opencraft thread list --server '<server-id>' --json
opencraft thread create 'Start a review' --cwd /remote/repo --permission-mode read-only --json
opencraft thread create 'Start a review' --project '<project-id>' --json
opencraft thread show '<conversation-uri-or-https-link>' --json
opencraft thread archive '<conversation-uri-or-https-link>' --connection work --json
opencraft thread unarchive '<conversation-uri-or-https-link>' --connection work --json
opencraft thread log '<conversation-uri>' --json
opencraft thread log '<conversation-uri>' --tail 2 --json
opencraft thread log '<conversation-uri>' --cursor '<nextCursor>' --json
opencraft thread send '<conversation-uri>' 'Review this change' --mode queue --key review-01 --json
opencraft thread send '<conversation-uri>' --message-file ./message.txt --key review-02 --wait delivered --timeout 30s --json
opencraft thread lookup '<conversation-uri>' --key review-01 --json
opencraft thread lookup --server '<server-id>' --key create-01 --json
opencraft thread show '<conversation-uri>' --delivery '<request-id>' --json
opencraft thread send '<conversation-uri>' 'Adjust the current turn' --mode steer --expected-turn '<exact-turn-id>' --key steer-01 --wait delivered --json
opencraft thread list --server '<server-id>' --project '<project-id>' --cwd /remote/repo --json
opencraft thread list --space myself --engine codex --limit 30 --json
```

Profiles contain only the SSH alias, expected installation identity and optional
default Server. They are stored at `~/.config/opencraft/connections.json`;
`OPENCRAFT_CONFIG` selects another file. Set `--default-server` during connection
registration to choose an explicit default. `--connection` overrides
`OPENCRAFT_CONNECTION`, which overrides the configured default. Multiple Servers
require a selection. Explicit options that conflict with a URI fail. Links are
parsed locally and never cause requests to their origin. Unknown installations
and legacy page links are not guessed.

Project filters use exact IDs, never project names. `--cwd` is an absolute path
in the selected Server's filesystem and is normalized there; the caller's cwd
is not substituted. Each request remains a bounded native catalog page. Filters
are negotiated independently; this release supports Codex filters, and other
engines explicitly return unsupported rather than ignore a filter.

For a Space inventory, pass `--space` and `--engine` together. Follow
`data.nextCursor` using `--cursor` and the same options, even if
`data.conversations` is empty. The command returns only unarchived threads
visible to your authenticated Actor in that Space. See the
[active conversation contract](../architecture/conversation-interoperability.md#active-conversations-in-a-space)
for the fields and pagination behavior.

On the Codex Server, `project list` returns IDs, names and workspace roots
from the same Server catalog used for creation. Follow `nextCursor` for
another bounded page. Use the exact project ID in `thread create --project`;
the catalog does not grant access to a workspace or a conversation.

On a Headless Codex Server, `server models` returns one bounded page of
currently visible model IDs, supported reasoning efforts and advertised service
tiers after Server and Actor model policy. Follow `nextCursor` with
`server models --cursor`, including when a page was filtered to zero rows.
An installation without a configured model source may return an empty page.
Catalog entries describe availability and do not establish model use.

`thread options` reads the thread's current or last persisted model and reasoning
effort, its first model catalog page, and observed permission and collaboration
modes for its Server workspace. A null source or allowed value means the Server
could not confirm that observation. Policy and profile checks inform the
permission list; it cannot grant execution authority. This command neither
loads conversation messages nor changes a thread's settings.

On Headless Codex, DSH and Pi Servers, `thread create` starts a thread and
submits its first message using the authenticated Actor and the installation's
default collaboration Space. Pass an absolute Server-side `--cwd`, an existing
`--project` ID, or both. A project alone uses its first root. With both options
the Server checks that the resolved directory is inside a project root. The
default permission mode is `read-only`. Codex and DSH apply the requested
permission profile through their Host policy. Pi requires an explicit
`--permission-mode full` and uses the resolved working directory as its single
workspace root.
The response includes a `reference` for subsequent commands. Submitted
means the first Turn was accepted. It does not establish task completion.

On servers advertising `createLookup`, a creation key is scoped to the current
Actor on that installation. Repeating the same key and request returns the
recorded outcome; changing the Server, workspace, permission mode or message
conflicts. Set `--key` in automation. A generated key is saved before sending
under `operations/` beside the profiles file, without the message or workspace.

After a lost acknowledgement use `thread lookup --server <server-id> --key <key>`
without a conversation reference. It reads the durable receipt without creating
a thread or sending input, including after a Headless restart. A receipt can
confirm the thread while the first input remains unknown. An absent receipt or
unknown outcome is not authority to resend. A confirmed rejection before
allocation is recorded as `creationState: rejected` without a thread
reference. The original operation key remains settled. On older Servers without
`createLookup`, create remains available where advertised; the key is only a
correlation ID. An uncertain result exits 7 and retains any known reference.
An explicit first-message rejection after allocation exits 8 with the reference.

`thread archive` removes an authorized thread from the active list.
`thread unarchive` restores it to the active list so it can receive input again.
`thread show` includes `archived` when the Host supplies the archive state.
Both writes return `data: {ref: {serverId, threadId}, archived: boolean}` on
confirmed success. `archived` is true after archive and false after unarchive.
If the Host rejects a repeated or conflicting transition, the CLI returns
`ARCHIVE_STATE_CONFLICT` (exit 5). If the write cannot be confirmed, it returns
`ARCHIVE_OUTCOME_UNKNOWN` (exit 7, `retryable: false`). Inspect the thread
before retrying. The CLI does not retry archive writes automatically.

Check `capabilities.archive` and `capabilities.unarchive` on the target entry
in `server list --json`. Each flag must be true to attempt the corresponding
operation. The Headless Codex Server exposes both. An unsupported server or
Host returns `UNSUPPORTED_CAPABILITY` (exit 6). The current Human Actor and
the conversation access policy still authorize each write.

Steer requires `--mode steer --expected-turn <exact-turn-id>`. It targets only
that running Turn; stale/finished Turns are rejected without queue fallback.
The Turn ID from a known delivery receipt can be used as the explicit target.
Metadata may leave currentTurnId null when it cannot establish the native value.
Queue remains the default mode.

`attention` contains only the waiting kind and available interaction identity,
never questions or approval payloads. Approval/question native flags are exposed;
unavailable login/setup details are not guessed. Configure the connection with
`--web-url https://your-server.example/` to attach a canonical UI link. Without a
configured public URL the link is null. Open that UI to act; the CLI does not
answer interactions. Queue acceptance can carry the last observed attention and
timestamp while remaining unconsumed. Recovery metadata comes from the existing
Host recovery read; recovering/unknown/idle do not establish task completion.
Recovery reads are optional and bounded to one second; unavailable recovery stays
null while native metadata remains available. Steer performs no attention read.
Queue is durably accepted before its optional attention read, which has a
two-second budget. Failure reports an unknown attention kind and preserves
the accepted receipt; it cannot delay admission behind a slow Host read.

`list` and `show` return metadata without titles, previews, messages or tools.
`list --include-title` includes only explicit native titles, without a preview
fallback. Metadata reads use native metadata operations, with rollout repair
disabled on discovery. Unavailable facts remain null or unknown. `log` explicitly
reads user/assistant text, one bounded native item per page and at most 2,000
Unicode characters per chunk; follow `nextCursor` to preserve long-message tails.
Tool items can produce an empty page with a continuation. A changed watermark
requires a new read without a cursor. The CLI never resumes a conversation.
`log --tail 1` through `--tail 5` reads the last N turns in chronological
order with the same text-only projection. It cannot be combined with
`--cursor`. The tail has no continuation; `truncated` means older history or
text was omitted from this bounded window.
The CLI supports bounded logs on Codex, DSH and Pi. The same Actor, Space
membership and conversation access checks apply to new and existing threads.
DSH and Pi serve text pages from their transcript index after reconciling it
with the native history. Each page reads at most one indexed turn.
Check the target Server's `boundedRead` and `tailRead` capabilities before
reading a log.

Send accepts positional text, a UTF-8 `--message-file`, or stdin (including
`--message-file -`); choose one. Non-interactive calls require an explicit `--key`.
Interactive calls can generate a key saved before sending, with only the Actor,
installation, target and timestamp, in `operations/` beside the profiles file.
Identical Actor/key/payload repeats return the original request; changed content
or target conflicts. A disconnected send returns exit 7 and the original key.
Use `thread lookup --key` or `thread show --delivery-key` for read-only accounting;
a missing record remains unknown and is not permission to resend or change keys.

`--wait delivered` polls until submitted/injected, which means the engine accepted
the input. It does not mean the task completed: `taskOutcome` remains unknown.
Timeout/disconnection exits 7 and preserves the key and known receipt. Explicit
rejection/cancellation while waiting exits 8. Querying those facts succeeds with
exit 0. The CLI creates no second queue and never resumes or stops the target.

Every `--json` invocation writes exactly one envelope to stdout:
`{schemaVersion:1,ok:true,data:...}` or
`{schemaVersion:1,ok:false,error:{code,message,retryable,details?}}`.
Additive fields are compatible; breaking changes require a new schema major.
Capabilities are negotiated individually. Older Hosts return
`UNSUPPORTED_CAPABILITY`; content reads are never a metadata fallback.

| Exit | Meaning |
| --- | --- |
| 0 | Command succeeded; this does not establish task completion |
| 2 | Invalid arguments, input or configuration |
| 3 | Unregistered or unavailable connection, instance or resource |
| 4 | Authentication or permission required |
| 5 | Ambiguity or state conflict, including changed history |
| 6 | Unsupported link, protocol or capability |
| 7 | Timeout, disconnection or uncertain result |
| 8 | Explicit server rejection or internal failure |

Run `opencraft --help` for the installed command set. HTTPS credential exchange,
desktop CLI admission and Session bearer admission are separate future work.

## Schedule a script on the installation's execution Host

An operator with the explicit `actors.manage` grant can create a script
automation over the Human SSH connection. The installation must configure a
[script Host](../../apps/agent-bridge-host/README.md#project-automations-p7b) first.
Use the configured Host and environment IDs, and a working directory in that
environment. The first entry in `--argv` is the executable; the remaining JSON
strings are passed as separate arguments without shell expansion.

```sh
opencraft automation create-script --host-id work-scripts --environment maintenance \
  --cwd /srv/work --argv '["./report.sh","daily summary"]' \
  --at 2030-01-01T09:00:00+08:00 --key daily-report
opencraft automation show "$task_id"
opencraft automation runs "$task_id"
```

Use `--cron` with `--timezone` for recurring work. Reuse the same key and
arguments after a disconnected create. The task grant fixes the Host,
environment, sandbox policy, working directory and arguments. The scheduler
rechecks authorization before dispatch. Run history shows the exit status and
bounded stdout and stderr, with a truncation flag when output was shortened.

## Current execution and child conversations

Human SSH profiles retain the commands above. A configured execution Host supplies
`opencraft` on PATH and `OPENCRAFT_THREAD_CLI` as a private launcher path after
Server admission. It adds context, paginated child discovery and output,
spawn/tell/wait, operation lookup and input delivery status over the existing
Broker. See [Conversation CLI](thread-cli.md). Environment variables contain paths,
never bearers. Do not copy descriptors or switch to a human SSH profile when
execution authorization fails. Orchestration discovery no longer uses a
`thread_cli` MCP tool; other MCP tools retain their existing transports.
