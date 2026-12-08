import type {
  AutomationCommand,
  AutomationRole,
  AutomationSchedule,
  ConversationRef,
  ExistingConversationAutomationTarget,
  ImportedAutomationSchedule,
} from "@opencraft/appserver-protocol/collaboration";

export const legacySchedulePresentationEnabled = import.meta.env?.VITE_INCLUDE_SCHEDULES_PRESENTATION !== "false";
export const scheduledTasksPresentationEnabled =
  legacySchedulePresentationEnabled || import.meta.env?.VITE_INCLUDE_HEADLESS_APPHOST === "true";

export interface AutomationManagementPort {
  readonly scope: string;
  readonly hostId: string;
  command(command: AutomationCommand): Promise<Record<string, unknown>>;
  reference(threadId: string): Promise<ConversationRef>;
}

export interface ExistingAutomation {
  id: string;
  serverId: string;
  revision: number;
  enabled: boolean;
  effectiveRole?: AutomationRole;
  target: ExistingConversationAutomationTarget;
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

export async function listExistingAutomations(port: AutomationManagementPort, threadId?: string, cursor?: string) {
  const reference = threadId === undefined ? undefined : await port.reference(threadId);
  const page = (await port.command({
    command: "list",
    arguments: { reference, cursor },
  })) as unknown as AutomationPage<ExistingAutomation>;
  return { ...page, items: page.items.filter((item) => item.target.kind === "existing-conversation") };
}

/** The managed Codex Bridge and the original native Codex lane use distinct IDs. */
export function isExistingCodexConversation(threadId: string) {
  return threadId.startsWith("bridge:codex:") || /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(threadId);
}
