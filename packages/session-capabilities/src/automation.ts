import {
  isConversationInitialPermissionMode,
  type AutomationCommand,
  type AutomationGeneralAccess,
  type AutomationRole,
  type AutomationSchedule,
  type ConversationRef,
} from "@opencraft/appserver-protocol/collaboration";
import type { CapabilitySession, CapabilityTool, SessionCapabilityProvider } from "./index.js";

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;
const scheduleSchema = {
  oneOf: [
    {
      type: "object",
      properties: { cron: string, timezone: string },
      required: ["cron", "timezone"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: { at: { type: "string", format: "date-time" } },
      required: ["at"],
      additionalProperties: false,
    },
  ],
} as const;
const page = { limit: { ...integer, minimum: 1, maximum: 100 }, cursor: string };
const id = { id: string },
  key = { key: { type: "string", maxLength: 128 } };
const generalAccessSchema = {
  oneOf: [
    {
      type: "object",
      properties: { mode: { ...string, enum: ["added-members"] } },
      required: ["mode"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: { mode: { ...string, enum: ["all-members"] }, role: { ...string, enum: ["viewer", "editor"] } },
      required: ["mode", "role"],
      additionalProperties: false,
    },
  ],
} as const;
const roleSchema = { ...string, enum: ["viewer", "editor", "owner"] } as const;
const tool = (
  suffix: string,
  description: string,
  properties: Record<string, unknown>,
  required: readonly string[] = [],
) =>
  ({
    name: "automation_" + suffix,
    // The Host still enforces domain authorization on every call.
    approval: "preauthorized",
    description:
      description +
      (Object.hasOwn(properties, "key")
        ? " Use a distinct key per operation and reuse the exact request and key after an uncertain response."
        : ""),
    inputSchema: { type: "object", properties, required, additionalProperties: false },
  }) satisfies CapabilityTool;

export const AUTOMATION_SESSION_TOOLS = [
  tool(
    "create_new",
    'Schedule a fresh OpenCraft conversation when the person asks for daily, weekly, timed, or reminder work (每天、每周、定时、提醒). For every morning at 9 Beijing time, use {"prompt":"Summarize recent changes","schedule":{"cron":"0 9 * * *","timezone":"Asia/Shanghai"},"key":"daily-summary-unique"}. Uses the current directory unless a workspace path or project is given, or you explicitly request workspace: "empty" on a server that supports fresh private workspaces. Each run opens a Codex conversation in the originating space. It inherits the source conversation’s current permission mode at creation unless you specify a lower initialPermissionMode.',
    {
      prompt: string,
      schedule: scheduleSchema,
      cwd: string,
      projectId: string,
      workspace: { ...string, enum: ["empty"] },
      initialPermissionMode: { ...string, enum: ["read-only", "accept-edits", "full"] },
      ...key,
    },
    ["prompt", "schedule", "key"],
  ),
  tool(
    "create",
    "Schedule a future or recurring prompt in this conversation, without opening a new one.",
    {
      prompt: string,
      schedule: scheduleSchema,
      ...key,
    },
    ["prompt", "schedule", "key"],
  ),
  tool(
    "list",
    "List the current Human’s visible OpenCraft automations. Use this for questions about reminders or scheduled tasks.",
    { projectId: string, ...page },
  ),
  tool("show", "Inspect one scheduled task and get the current revision before editing.", id, ["id"]),
  tool(
    "access_read",
    "Read who can access a scheduled task: its general access, added members and your own role. Use this before changing access.",
    id,
    ["id"],
  ),
  tool(
    "access_set_general",
    "Change whether every server member or only added members can access a scheduled task. All server members default to Editor, or can be limited to Viewer. Only an Owner can change access.",
    { ...id, generalAccess: generalAccessSchema, ...key },
    ["id", "generalAccess", "key"],
  ),
  tool(
    "access_add_member",
    "Add one server member to a scheduled task with a Viewer, Editor or Owner role. Only an Owner can add members.",
    { ...id, actorId: string, role: roleSchema, ...key },
    ["id", "actorId", "role", "key"],
  ),
  tool(
    "access_set_role",
    "Change one added member’s role on a scheduled task. The last Owner cannot be demoted. Only an Owner can change roles.",
    { ...id, actorId: string, role: roleSchema, ...key },
    ["id", "actorId", "role", "key"],
  ),
  tool(
    "access_remove_member",
    "Remove one added member from a scheduled task. The last Owner cannot be removed. Only an Owner can remove members.",
    { ...id, actorId: string, ...key },
    ["id", "actorId", "key"],
  ),
  tool(
    "access_take_over",
    "Take over a scheduled task that was paused because its executor is unavailable. You become its executor and the task resumes. You need an Editor or Owner role, and a task targeting a private conversation can only be taken over by that conversation’s owner.",
    { ...id, ...key },
    ["id", "key"],
  ),
  tool(
    "targets",
    "List conversations that can be chosen as automation targets. Pass a task id to list targets for that task’s executor (you need an Editor or Owner role); omit it to list your own shared conversations and private conversations.",
    { id: string, cursor: string, limit: { ...integer, minimum: 1, maximum: 100 } },
  ),
  tool(
    "edit",
    "Change the prompt, trigger or initial permission mode of a scheduled task. Get its current revision with automation_show first. A permission mode applies only to tasks that open fresh conversations.",
    {
      ...id,
      revision: integer,
      prompt: string,
      schedule: scheduleSchema,
      initialPermissionMode: { ...string, enum: ["read-only", "accept-edits", "full"] },
      ...key,
    },
    ["id", "revision", "key"],
  ),
  tool("pause", "Pause future occurrences of a schedule without deleting it.", { ...id, ...key }, ["id", "key"]),
  tool("resume", "Resume a previously paused schedule.", { ...id, ...key }, ["id", "key"]),
  tool(
    "run_now",
    "Start a separate occurrence without changing the scheduled time. Use automation_runs to see whether it completed.",
    { ...id, ...key },
    ["id", "key"],
  ),
  tool(
    "runs",
    "Read the execution history for a task, including the resulting conversation and turn when available.",
    { ...id, ...page },
    ["id"],
  ),
  tool("delete", "Delete a scheduled task so it cannot run again.", { ...id, ...key }, ["id", "key"]),
] as const;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_automation_arguments");
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 256): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0"))
    throw Error("invalid_automation_arguments");
  return value;
}
function number(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max)
    throw Error("invalid_automation_arguments");
  return value;
}
function role(value: unknown): AutomationRole {
  if (value === "viewer" || value === "editor" || value === "owner") return value;
  throw Error("invalid_automation_role");
}
function generalAccess(value: unknown): AutomationGeneralAccess {
  const input = record(value);
  if (input.mode === "added-members" && Object.keys(input).length === 1) return { mode: "added-members" };
  if (
    input.mode === "all-members" &&
    Object.keys(input).length === 2 &&
    (input.role === "viewer" || input.role === "editor")
  )
    return { mode: "all-members", role: input.role };
  throw Error("invalid_automation_general_access");
}
function schedule(value: unknown): AutomationSchedule {
  const input = record(value);
  if (input.at !== undefined && Object.keys(input).length === 1) {
    const at = text(input.at);
    if (
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/u.test(at) &&
      Number.isFinite(Date.parse(at))
    )
      return { kind: "once", at: Date.parse(at) };
  } else if (Object.keys(input).length === 2) {
    return { kind: "cron", expression: text(input.cron, 128), timezone: text(input.timezone, 128) };
  }
  throw Error("invalid_automation_schedule");
}

interface AutomationSessionCommands {
  /** Resolved Host, Human, and turn come from SessionCapabilities, not argv or tool arguments. */
  enabled(actorId?: string): boolean;
  refresh?(session: CapabilitySession): Promise<void>;
  destination(session: CapabilitySession): Promise<{ serverId: string; cwd: string | null }>;
  execute(session: CapabilitySession, request: AutomationCommand, signal: AbortSignal): Promise<unknown>;
}

async function requestFor(
  name: string,
  input: Record<string, unknown>,
  source: ConversationRef,
  destination: () => ReturnType<AutomationSessionCommands["destination"]>,
): Promise<AutomationCommand> {
  const { id, key, limit, cursor, projectId } = input;
  const pages = {
    ...(limit === undefined ? {} : { limit: number(limit, 100) }),
    ...(cursor === undefined ? {} : { cursor: text(cursor, 2048) }),
  };
  switch (name) {
    case "automation_access_read":
      return { command: "access.read", arguments: { id: text(id) } };
    case "automation_access_set_general":
      return {
        command: "access.set-general",
        arguments: { id: text(id), generalAccess: generalAccess(input.generalAccess) },
        idempotencyKey: text(key, 128),
      };
    case "automation_access_add_member":
    case "automation_access_set_role":
      return {
        command: name === "automation_access_add_member" ? "access.add-member" : "access.set-role",
        arguments: { id: text(id), actorId: text(input.actorId), role: role(input.role) },
        idempotencyKey: text(key, 128),
      };
    case "automation_access_remove_member":
      return {
        command: "access.remove-member",
        arguments: { id: text(id), actorId: text(input.actorId) },
        idempotencyKey: text(key, 128),
      };
    case "automation_access_take_over":
      return {
        command: "access.take-over",
        arguments: { id: text(id) },
        idempotencyKey: text(key, 128),
      };
    case "automation_targets": {
      const resolved = await destination();
      return {
        command: "targets",
        arguments: {
          serverId: resolved.serverId,
          ...(id === undefined ? {} : { id: text(id) }),
          ...(cursor === undefined ? {} : { cursor: text(cursor, 2048) }),
          ...(limit === undefined ? {} : { limit: number(limit, 100) }),
        },
      };
    }
    case "automation_create_new": {
      const { initialPermissionMode } = input;
      if (initialPermissionMode !== undefined && !isConversationInitialPermissionMode(initialPermissionMode))
        throw Error("invalid_automation_permission_mode");
      const resolved = await destination();
      const empty = input.workspace === "empty";
      if (empty ? projectId !== undefined || input.cwd !== undefined : input.workspace !== undefined)
        throw Error("automation_destination_required");
      const project = projectId === undefined ? undefined : text(projectId);
      const cwd = input.cwd === undefined ? (project || empty ? undefined : (resolved.cwd ?? undefined)) : text(input.cwd, 4096);
      if ((!empty && !project && !cwd) || (cwd && !cwd.startsWith("/"))) throw Error("automation_destination_required");
      return {
        command: "create",
        idempotencyKey: text(key, 128),
        arguments: {
          serverId: resolved.serverId,
          target: {
            kind: "new-conversation",
            prompt: text(input.prompt, 16384),
            ...(project ? { projectId: project } : {}),
            ...(cwd ? { cwd } : {}),
            ...(empty ? { workspace: 'empty' as const } : {}),
            ...(initialPermissionMode === undefined ? {} : { initialPermissionMode }),
          },
          schedule: schedule(input.schedule),
        },
      };
    }
    case "automation_create":
      return {
        command: "create",
        idempotencyKey: text(key, 128),
        arguments: {
          serverId: source.serverId,
          target: { kind: "existing-conversation", threadId: source.threadId, prompt: text(input.prompt, 16384) },
          schedule: schedule(input.schedule),
        },
      };
    case "automation_list":
      return {
        command: "list",
        arguments: { ...pages, ...(projectId === undefined ? {} : { projectId: text(projectId) }) },
      };
    case "automation_show":
      return { command: "show", arguments: { id: text(id) } };
    case "automation_edit": {
      const { initialPermissionMode } = input;
      if (initialPermissionMode !== undefined && !isConversationInitialPermissionMode(initialPermissionMode))
        throw Error("invalid_automation_permission_mode");
      if (input.prompt === undefined && input.schedule === undefined && initialPermissionMode === undefined)
        throw Error("automation_edit_required");
      return {
        command: "update",
        idempotencyKey: text(key, 128),
        arguments: {
          id: text(id),
          revision: number(input.revision),
          ...(input.prompt === undefined ? {} : { prompt: text(input.prompt, 16384) }),
          ...(input.schedule === undefined ? {} : { schedule: schedule(input.schedule) }),
          ...(initialPermissionMode === undefined ? {} : { initialPermissionMode }),
        },
      };
    }
    case "automation_pause":
      return { command: "pause", arguments: { id: text(id) }, idempotencyKey: text(key, 128) };
    case "automation_resume":
      return { command: "resume", arguments: { id: text(id) }, idempotencyKey: text(key, 128) };
    case "automation_run_now":
      return { command: "run", arguments: { id: text(id) }, idempotencyKey: text(key, 128) };
    case "automation_runs":
      return { command: "runs", arguments: { id: text(id), ...pages } };
    case "automation_delete":
      return { command: "delete", arguments: { id: text(id) }, idempotencyKey: text(key, 128) };
    default:
      throw Error("automation_tool_unavailable");
  }
}

/** First-party MCP projection of the existing automation command owner. */
export function createAutomationCapability(commands: AutomationSessionCommands): SessionCapabilityProvider {
  return {
    id: "opencraft.automation",
    refresh: commands.refresh,
    tools: (session) => {
      const actor = session.context?.actor;
      return (!session.execution || actor) && commands.enabled(actor?.id) ? AUTOMATION_SESSION_TOOLS : [];
    },
    async call(session, name, args, signal) {
      if (!session.context?.actor || !session.execution || !commands.enabled(session.context.actor.id))
        throw Error("automation_tool_unavailable");
      const tool = AUTOMATION_SESSION_TOOLS.find((candidate) => candidate.name === name);
      const input = record(args);
      if (!tool || Object.keys(input).some((key) => !Object.hasOwn(tool.inputSchema.properties, key)))
        throw Error("invalid_automation_arguments");
      let request: AutomationCommand;
      try {
        request = await requestFor(name, input, session, () => commands.destination(session));
      } catch (error) {
        const code = (error as Error).message;
        return { error: /^automation_|^invalid_automation_/u.test(code) ? code : "automation_destination_unavailable" };
      }
      signal.throwIfAborted();
      if (!commands.enabled(session.context.actor.id)) return { error: "automation_connector_disabled" };
      try {
        return await commands.execute(session, request, signal);
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        if (typeof code === "string" && /^[a-z_]+$/u.test(code)) return { error: code };
        throw error;
      }
    },
    formatResult: (value) => ({
      success: !(value && typeof value === "object" && "error" in value),
      contentItems: [{ type: "inputText", text: JSON.stringify(value) ?? "null" }],
    }),
  };
}
