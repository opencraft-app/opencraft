import type {
  AutomationCommand,
  AutomationSchedule,
  ConversationRef,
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
const tool = (
  suffix: string,
  description: string,
  properties: Record<string, unknown>,
  required: readonly string[] = [],
) =>
  ({
    name: "automation_" + suffix,
    // This is the transport's native approval hint. The connector's one-shot
    // Host approval still owns every write, including non-Codex calls.
    approval: "preauthorized",
    description:
      description +
      (Object.hasOwn(properties, "key")
        ? " Requires one-time Human approval. Use a distinct key per operation and reuse the exact request and key after an uncertain response."
        : ""),
    inputSchema: { type: "object", properties, required, additionalProperties: false },
  }) satisfies CapabilityTool;

export const AUTOMATION_SESSION_TOOLS = [
  tool(
    "create_new",
    'Schedule a fresh OpenCraft conversation when the person asks for daily, weekly, timed, or reminder work (每天、每周、定时、提醒). For every morning at 9 Beijing time, use {"prompt":"Summarize recent changes","schedule":{"cron":"0 9 * * *","timezone":"Asia/Shanghai"},"key":"daily-summary-unique"}. Uses the current directory unless a workspace path or project is given. Each run opens a read-only Codex conversation in the originating space.',
    {
      prompt: string,
      schedule: scheduleSchema,
      cwd: string,
      projectId: string,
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
    "edit",
    "Change the prompt or trigger of a scheduled task. Get its current revision with automation_show first.",
    {
      ...id,
      revision: integer,
      prompt: string,
      schedule: scheduleSchema,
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

/** Leave time for the existing 60-second Host consent queue and the command. */
export function automationApprovalBudget(name: string): number | undefined {
  return AUTOMATION_SESSION_TOOLS.some(
    (tool) => tool.name === name && Object.hasOwn(tool.inputSchema.properties, "key"),
  )
    ? 75_000
    : undefined;
}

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
  approve(
    session: CapabilitySession,
    tool: CapabilityTool,
    request: AutomationCommand,
    signal: AbortSignal,
  ): Promise<boolean>;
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
    case "automation_create_new": {
      const resolved = await destination();
      const project = projectId === undefined ? undefined : text(projectId);
      const cwd = input.cwd === undefined ? (project ? undefined : (resolved.cwd ?? undefined)) : text(input.cwd, 4096);
      if ((!project && !cwd) || (cwd && !cwd.startsWith("/"))) throw Error("automation_destination_required");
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
            initialPermissionMode: "read-only",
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
      if (input.prompt === undefined && input.schedule === undefined) throw Error("automation_edit_required");
      return {
        command: "update",
        idempotencyKey: text(key, 128),
        arguments: {
          id: text(id),
          revision: number(input.revision),
          ...(input.prompt === undefined ? {} : { prompt: text(input.prompt, 16384) }),
          ...(input.schedule === undefined ? {} : { schedule: schedule(input.schedule) }),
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
      if ("idempotencyKey" in request && !(await commands.approve(session, tool, request, signal)))
        return { error: "automation_approval_denied" };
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
