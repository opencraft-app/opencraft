import type { CollaborationClient } from "@opencraft/appserver-client/collaboration";
import { isConversationInitialPermissionMode } from "@opencraft/appserver-protocol/collaboration";
import type {
  AutomationCommand,
  AutomationSchedule,
  ConversationRef,
  ConversationServer,
} from "@opencraft/appserver-protocol/collaboration";
import { CliError } from "./errors";

export const automationHelp = `  automation create <ref-or-link> <prompt> --key <key>
    (--at <RFC3339> | --cron <expression> --timezone <IANA-zone>)
  automation create-new <prompt> --key <key> (--project <id> | --cwd <absolute-path> | --empty-workspace)
    [--server <id>] [--model <model>] [--reasoning-effort <effort>]
    [--permission-mode <read-only|accept-edits|full>]
    (--at <RFC3339> | --cron <expression> --timezone <IANA-zone>)
  automation create-script --host-id <id> --environment <id> --cwd <absolute-path>
    --argv <JSON-array> --key <key> (--at <RFC3339> | --cron <expression> --timezone <IANA-zone>)
  automation list [--project <id>] [--conversation <ref-or-link>] [--cursor <cursor>] [--limit <count>]
  automation show <id>
  automation edit <id> --revision <revision> --key <key>
    [--conversation <ref-or-link>] [--prompt <text>] [--at <RFC3339> | --cron <expression> --timezone <IANA-zone>]
  automation pause <id> --key <key>
  automation resume <id> --key <key>
  automation run-now <id> --key <key>
  automation runs <id> [--cursor <cursor>] [--limit <count>]
  automation reconcile <id>
  automation review <id> <run-key> --key <key>
  automation revoke <id> --key <key>
  automation reauthorize <id> --revision <revision> --key <key>
  automation delete <id> --key <key>`;

interface Options {
  at?: string;
  cron?: string;
  timezone?: string;
  key?: string;
  project?: string;
  "host-id"?: string;
  environment?: string;
  argv?: string;
  cursor?: string;
  limit?: string;
  server?: string;
  cwd?: string;
  model?: string;
  "reasoning-effort"?: string;
  "permission-mode"?: string;
  "empty-workspace"?: boolean;
  revision?: string;
  conversation?: string;
  prompt?: string;
}
export const automationCommands: Record<string, { count: number; flags: (keyof Options)[] }> = {
  create: { count: 4, flags: ["at", "cron", "timezone", "key", "server"] },
  "create-new": {
    count: 3,
    flags: ["at", "cron", "timezone", "key", "server", "project", "cwd", "model", "reasoning-effort", "permission-mode", "empty-workspace"],
  },
  "create-script": { count: 2, flags: ["at", "cron", "timezone", "key", "host-id", "environment", "cwd", "argv"] },
  list: { count: 2, flags: ["project", "conversation", "server", "cursor", "limit"] },
  show: { count: 3, flags: [] },
  edit: { count: 3, flags: ["revision", "at", "cron", "timezone", "conversation", "server", "prompt", "key"] },
  pause: { count: 3, flags: ["key"] },
  resume: { count: 3, flags: ["key"] },
  "run-now": { count: 3, flags: ["key"] },
  runs: { count: 3, flags: ["cursor", "limit"] },
  reconcile: { count: 3, flags: [] },
  review: { count: 4, flags: ["key"] },
  revoke: { count: 3, flags: ["key"] },
  reauthorize: { count: 3, flags: ["revision", "key"] },
  delete: { count: 3, flags: ["key"] },
};

function idempotencyKey(key: string | undefined): string {
  if (!key?.trim() || key.length > 128 || /[\x00-\x1f\x7f]/u.test(key))
    throw new CliError(2, "AUTOMATION_KEY_REQUIRED", "Give a stable --key and reuse it after an uncertain response.");
  return key;
}

function revision(value: string | undefined): number {
  const number = Number(value);
  if (!value || !/^\d+$/u.test(value) || !Number.isSafeInteger(number) || number < 1)
    throw new CliError(2, "AUTOMATION_REVISION_REQUIRED", "Use --revision from automation show.");
  return number;
}

function readSchedule({ at, cron, timezone }: Options): AutomationSchedule {
  const timestamp = at && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/u.test(at) ? Date.parse(at) : NaN;
  if (Number.isFinite(timestamp) && timestamp >= 0 && cron === undefined && timezone === undefined)
    return { kind: "once", at: timestamp };
  if (at === undefined && cron?.trim() && timezone?.trim())
    return { kind: "cron", expression: cron, timezone };
  throw new CliError(2, "INVALID_AUTOMATION_SCHEDULE", "Choose --at with an explicit offset or --cron and --timezone.");
}

function readPrompt(prompt: string): string {
  if (!prompt.trim() || prompt.length > 16384)
    throw new CliError(2, "INVALID_ARGUMENTS", "Give a prompt of at most 16384 characters.");
  return prompt;
}

export function automationRequest(
  args: string[],
  options: Options,
  resolveRef: (value: string) => ConversationRef,
  resolveServer: (servers: ConversationServer[]) => string,
) {
  const command = args[1], id = args[2]!;
  if (command === "create" || command === "create-new" || command === "create-script") {
    const idempotencyKeyValue = idempotencyKey(options.key);
    const schedule = readSchedule(options);
    if (command === "create-script") {
      const { "host-id": hostId, environment, cwd } = options;
      if (!hostId?.trim() || !environment?.trim() || !cwd?.startsWith("/"))
        throw new CliError(2, "INVALID_ARGUMENTS", "Give --host-id, --environment and an absolute --cwd on the Host.");
      let argv: unknown;
      try { argv = JSON.parse(options.argv ?? "null"); } catch { /* Invalid JSON. */ }
      if (!Array.isArray(argv) || typeof argv[0] !== "string" || !argv[0].trim() ||
          !argv.every(value => typeof value === "string" && !value.includes("\0")))
        throw new CliError(2, "INVALID_ARGUMENTS", "Give --argv as a JSON array with an executable followed by string arguments.");
      return (client: CollaborationClient) => {
        client.require("automationScript");
        return client.automation({
          command: "create",
          arguments: { target: { kind: "script", hostId, environment, cwd, argv }, schedule },
          idempotencyKey: idempotencyKeyValue,
        });
      };
    }
    const prompt = readPrompt(command === "create" ? args[3]! : id);
    if (command === "create-new") {
      const empty = options["empty-workspace"] === true;
      if (empty ? options.project !== undefined || options.cwd !== undefined
        : (!options.project && !options.cwd) || options.project === "" || options.cwd === "")
        throw new CliError(2, "AUTOMATION_DESTINATION_REQUIRED", "Choose --project, --cwd or --empty-workspace.");
      if (options.cwd !== undefined && !options.cwd.startsWith("/"))
        throw new CliError(2, "INVALID_ARGUMENTS", "--cwd must be absolute on the Server.");
      const initialPermissionMode = options["permission-mode"];
      if (initialPermissionMode !== undefined && !isConversationInitialPermissionMode(initialPermissionMode))
        throw new CliError(2, "INVALID_ARGUMENTS", "--permission-mode must be read-only, accept-edits or full.");
      return (client: CollaborationClient, servers: ConversationServer[]) => client.automation({
        command: "create",
        arguments: {
          serverId: resolveServer(servers),
          target: {
            kind: "new-conversation", prompt, projectId: options.project, cwd: options.cwd,
            ...(empty ? { workspace: "empty" as const } : {}),
            model: options.model, reasoningEffort: options["reasoning-effort"], initialPermissionMode,
          },
          schedule,
        },
        idempotencyKey: idempotencyKeyValue,
      });
    }
    return (client: CollaborationClient) => {
      const { serverId, threadId } = resolveRef(id);
      return client.automation({
        command,
        arguments: { serverId, target: { kind: "existing-conversation", threadId, prompt }, schedule },
        idempotencyKey: idempotencyKeyValue,
      });
    };
  }
  if (command === "edit") {
    const expectedRevision = revision(options.revision), idempotencyKeyValue = idempotencyKey(options.key);
    const schedule = options.at !== undefined || options.cron !== undefined || options.timezone !== undefined
      ? readSchedule(options) : undefined;
    const prompt = options.prompt === undefined ? undefined : readPrompt(options.prompt);
    if (schedule === undefined && prompt === undefined && options.conversation === undefined)
      throw new CliError(2, "INVALID_ARGUMENTS", "Give a new schedule, prompt or conversation.");
    return (client: CollaborationClient) => client.automation({
      command: "update",
      arguments: { id, revision: expectedRevision, schedule, prompt,
        reference: options.conversation === undefined ? undefined : resolveRef(options.conversation) },
      idempotencyKey: idempotencyKeyValue,
    });
  }
  const limit = options.limit === undefined ? undefined : Number(options.limit);
  if (limit !== undefined && (!/^\d+$/u.test(options.limit!) || limit < 1 || limit > 100))
    throw new CliError(2, "INVALID_ARGUMENTS", "Use --limit 1 through 100.");
  const page = { cursor: options.cursor, limit };
  if (command === "list") return (client: CollaborationClient) => client.automation({
    command, arguments: { projectId: options.project, ...page,
      reference: options.conversation === undefined ? undefined : resolveRef(options.conversation) },
  });

  let request: AutomationCommand;
  if (command === "runs") request = { command, arguments: { id, ...page } };
  else if (command === "reauthorize") request = {
    command, arguments: { id, revision: revision(options.revision) }, idempotencyKey: idempotencyKey(options.key),
  };
  else if (command === "review") request = { command, arguments: { id, runKey: args[3]! }, idempotencyKey: idempotencyKey(options.key) };
  else if (command === "run-now") request = { command: "run", arguments: { id }, idempotencyKey: idempotencyKey(options.key) };
  else if (command === "pause" || command === "resume" || command === "revoke" || command === "delete")
    request = { command, arguments: { id }, idempotencyKey: idempotencyKey(options.key) };
  else if (command === "show" || command === "reconcile") request = { command, arguments: { id } };
  else throw new CliError(2, "INVALID_ARGUMENTS", "Check automation --help.");
  return (client: CollaborationClient) => client.automation(request);
}
