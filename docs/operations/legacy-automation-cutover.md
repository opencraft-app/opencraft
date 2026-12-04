# Legacy automation cutover

The Linux Headless archive and the split Compose image ship
`runtime/automation-migrate.mjs`. Both use the same installation data layout.

| Legacy Host | Store under the server data directory |
| --- | --- |
| Codex | `codex/conversation-schedules.sqlite` |
| Pi | `pi/conversation-schedules.sqlite` |
| DSH | `agent/conversation-schedules.sqlite` |

Existing project automations and their grants already live in the Server core
database. The Host schedule importer leaves those records in place. Desktop
local Host and the optional Cloudflare assembly have separate rollouts.

Stop the old Gateway and its execution owners and disable automatic restart.
For split Compose, stop the project before taking the backup and keep the old
image and layout alongside it. Take a consistent backup of the installation's
SQLite databases and deployment configuration. Include the legacy schedule and
queue databases and preserve any SQLite sidecars when copying database files.
Restore a rehearsal copy into an independent directory with its own lock inodes.

Run the candidate's maintenance entry as the deployment user. With the unpacked
Headless archive, the command is

```sh
bin/node runtime/automation-migrate.mjs /absolute/server-data import
```

For split Compose, use the candidate image and the deployment's data mount. For
example, this command uses the candidate image selected in the deployment environment.

```sh
docker compose run --rm --no-deps \
  --entrypoint /opt/opencraft/bin/node gateway \
  /opt/opencraft/runtime/automation-migrate.mjs /absolute/container-data import
```

If Gateway uses a product storage composition, keep its read-only composition
mount and the same `OPENCRAFT_GATEWAY_COMPOSITION_DIRECTORY` and
`OPENCRAFT_GATEWAY_COMPOSITION_SHA256` values on the offline importer. The
importer verifies the package and opens the Server database with its declared
storage extensions and migration lineages before importing plans.

Keep the JSON receipt with the backup. It reports imported and archived totals
for plans and runs and the SHA-256 of `legacy-automation-archive.json`. The
importer copies convertible plans and their run history into the Server
database. Records such as deleted plans, orphaned runs and targets outside
the supported installation engines are accounted for in the archive. The archive
contains private plan configuration and run details, including each original
occurrence ID. Repeating the import with the same source returns the same
receipt. An indication of changed source data requires reconciliation before
continuing. The maintenance entry also fences any Codex queue row that matches
a legacy schedule occurrence, so the ordinary queue cannot resubmit it.

An imported plan starts with execution disabled. A legacy display name gives
no authority to run the plan. An admitted Human with the existing conversation
and automation permissions can inspect it with `opencraft automation list` and
`opencraft automation show <id>`, then authorize it in place:

```sh
opencraft automation reauthorize <id> --revision <revision> --key <stable-key>
```

An active plan becomes eligible at its saved next time once the grant has been
issued. Paused and completed plans remain disabled. The current conversation
must use the permission profile saved by the old plan. An older OpenCraft mode
ID matches when the Host binds it to that same allowed native profile. The scheduler
uses the original timing rules and retains the occurrence ID on each imported
run. Use `automation runs` and `automation reconcile` to inspect unresolved
records. Explicit review keeps the original receipt and requires a subsequent
resume.

For rollback, stop the new owners and retain their last state and receipt for
reconciliation. Restore the pre-cutover databases and configuration. Keep native
conversation data and workspaces at their current locations. Then run
`automation-migrate.mjs /absolute/restored-data prepare-rollback` using the
candidate program before starting any old owner. This pauses restored active
plans and marks unfinished occurrences as unknown while keeping their IDs and
turn bindings. The old scheduler can inspect these occurrences without
resubmitting them. Keep the plans paused until the operator has reconciled
the old and new run histories.
