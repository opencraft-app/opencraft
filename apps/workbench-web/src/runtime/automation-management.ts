import type {
  AutomationCommand,
  AutomationAccess,
  AutomationRole,
  AutomationSchedule,
  ConversationRef,
  ConversationServer,
  ExistingConversationAutomationTarget,
  ImportedAutomationSchedule,
  NewConversationAutomationTarget,
  ScriptAutomationTarget,
} from "@opencraft/appserver-protocol/collaboration";

export const legacySchedulePresentationEnabled = import.meta.env?.VITE_INCLUDE_SCHEDULES_PRESENTATION !== "false";
export const scheduledTasksPresentationEnabled =
  legacySchedulePresentationEnabled || import.meta.env?.VITE_INCLUDE_HEADLESS_APPHOST === "true";

export interface AutomationManagementPort {
  readonly scope: string;
  readonly hostId: string;
  readonly access: boolean;
  readonly targetServers?: () => Promise<readonly ConversationServer[]>;
  command(command: AutomationCommand): Promise<Record<string, unknown>>;
  reference(threadId: string): Promise<ConversationRef>;
}

export interface ManagedAutomation {
  id: string;
  name?: string;
  creatorActorId?: string;
  executorActorId?: string | null;
  privateTarget?: boolean;
  nextRunAt?: number | null;
  access?: AutomationAccess;
  effectiveRole?: AutomationRole;
  serverId?: string;
  revision: number;
  enabled: boolean;
  target: ExistingConversationAutomationTarget | NewConversationAutomationTarget | ScriptAutomationTarget
    | { kind: "once" | "cron"; prompt: string };
  schedule: AutomationSchedule | ImportedAutomationSchedule;
  legacy?: { status: "active" | "paused" | "completed" };
  blockedReason?: "authorization_required" | "grant_revoked" | "permissions_changed" | "target_access_revoked" | "executor_unavailable";
  reviewRunKey?: string;
  reviewRequired?: true;
}

export interface AutomationRunSummary {
  key: string;
  state: "planned" | "admitted" | "running" | "completed" | "failed" | "unknown" | "skipped";
  at: number;
  reviewedAt?: number;
  result?: { reason?: string };
}

export interface AutomationPage<T> {
  items: T[];
  nextCursor: string | null;
}

export function automationQueryKey(port: AutomationManagementPort) {
  return ["automation-management", port.scope] as const;
}

export async function listManagedAutomations(port: AutomationManagementPort, threadId?: string, cursor?: string) {
  const reference = threadId === undefined ? undefined : await port.reference(threadId);
  const page = (await port.command({
    command: "list",
    arguments: { reference, cursor },
  })) as unknown as AutomationPage<ManagedAutomation>;
  return page;
}

/** The managed Codex Bridge and the original native Codex lane use distinct IDs. */
export function isExistingCodexConversation(threadId: string) {
  return threadId.startsWith("bridge:codex:") || /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(threadId);
}
