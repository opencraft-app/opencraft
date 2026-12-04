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
  automation create-new <prompt> --key <key> (--project <id> | --cwd <absolute-path>)
    [--server <id>] [--model <model>] [--reasoning-effort <effort>]
    [--permission-mode <read-only|accept-edits|full>]
    (--at <RFC3339> | --cron <expression> --timezone <IANA-zone>)
  automation list [--project <id>] [--cursor <cursor>] [--limit <count>]
  automation show <id>
  automation runs <id> [--cursor <cursor>] [--limit <count>]
  automation reconcile <id>
  automation revoke <id> --key <key>`;

interface Options {
  at?: string;
  cron?: string;
  timezone?: string;
  key?: string;
  project?: string;
  cursor?: string;
  limit?: string;
  server?: string;
  cwd?: string;
  model?: string;
  "reasoning-effort"?: string;
  "permission-mode"?: string;
}
export const automationCommands: Record<string, { count: number; flags: (keyof Options)[] }> = {
  create: { count: 4, flags: ["at", "cron", "timezone", "key", "server"] },
  "create-new": {
    count: 3,
    flags: ["at", "cron", "timezone", "key", "server", "project", "cwd", "model", "reasoning-effort", "permission-mode"],
  },
  list: { count: 2, flags: ["project", "cursor", "limit"] },
  show: { count: 3, flags: [] },
  runs: { count: 3, flags: ["cursor", "limit"] },
  reconcile: { count: 3, flags: [] },
  revoke: { count: 3, flags: ["key"] },
};

function idempotencyKey(key: string | undefined): string {
  if (!key?.trim() || key.length > 128 || /[\x00-\x1f\x7f]/u.test(key))
    throw new CliError(2, "AUTOMATION_KEY_REQUIRED", "Give a stable --key and reuse it after an uncertain response.");
  return key;
}

export function automationRequest(args: string[], options: Options, resolveRef: (value: string) => ConversationRef,
  resolveServer: (servers: ConversationServer[]) => string) {
  const command = args[1],
    id = args[2]!;
  let request: AutomationCommand;
  if (command === "create" || command === "create-new") {
    const key = idempotencyKey(options.key);
    const at =
      options.at && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/u.test(options.at)
        ? Date.parse(options.at)
        : NaN;
    let schedule: AutomationSchedule;
    if (Number.isFinite(at) && at >= 0 && options.cron === undefined && options.timezone === undefined)
      schedule = { kind: "once", at };
    else if (options.at === undefined && options.cron?.trim() && options.timezone?.trim())
      schedule = { kind: "cron", expression: options.cron, timezone: options.timezone };
    else
      throw new CliError(
        2,
        "INVALID_AUTOMATION_SCHEDULE",
        "Choose --at with an explicit offset or --cron and --timezone.",
      );
    const prompt = (command === "create" ? args[3] : id)!;
    if (!prompt.trim() || prompt.length > 16384)
      throw new CliError(2, "INVALID_ARGUMENTS", "Give a prompt of at most 16384 characters.");
    if (command === "create-new") {
      if ((!options.project && !options.cwd) || options.project === "" || options.cwd === "")
        throw new CliError(2, "AUTOMATION_DESTINATION_REQUIRED", "Choose --project or --cwd.");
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
            model: options.model, reasoningEffort: options["reasoning-effort"], initialPermissionMode,
          },
          schedule,
        },
        idempotencyKey: key,
      });
    }
    return (client: CollaborationClient) => {
      const { serverId, threadId } = resolveRef(id);
      return client.automation({
        command,
        arguments: { serverId, target: { kind: "existing-conversation", threadId, prompt }, schedule },
        idempotencyKey: key,
      });
    };
  }
  const limit = options.limit === undefined ? undefined : Number(options.limit);
  if (limit !== undefined && (!/^\d+$/u.test(options.limit!) || limit < 1 || limit > 100))
    throw new CliError(2, "INVALID_ARGUMENTS", "Use --limit 1 through 100.");
  const page = { cursor: options.cursor, limit };
  if (command === "list") request = { command, arguments: { projectId: options.project, ...page } };
  else if (command === "runs") request = { command, arguments: { id, ...page } };
  else if (command === "revoke") request = { command, arguments: { id }, idempotencyKey: idempotencyKey(options.key) };
  else if (command === "show" || command === "reconcile") request = { command, arguments: { id } };
  else throw new CliError(2, "INVALID_ARGUMENTS", "Check automation --help.");
  return (client: CollaborationClient) => client.automation(request);
}
