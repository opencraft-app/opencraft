export interface UsageMachineOption {
  readonly hostId: string;
  readonly memberHostIds?: readonly string[];
  readonly label: string;
  readonly remote: boolean;
  readonly connected?: boolean;
  readonly detail?: string | null;
}

export interface UsageMachineSourceHost {
  readonly hostId: string;
  readonly kind: string;
  readonly label: string;
}

export interface UsageMachineSourceProfile {
  readonly hostId: string;
  readonly enabled: boolean;
  readonly displayName: string;
  readonly transportEndpoint: string | null;
  readonly executionLocation: string | null;
  readonly agent?: "OpenCraft" | "Codex" | null;
  readonly machineIdentity?: {
    readonly machineId?: string | null;
    readonly name?: string | null;
  } | null;
}

export function sanitizeEndpointDetail(endpoint: string | null | undefined): string | null {
  if (!endpoint) return null;
  const trimmed = endpoint.trim();
  if (!trimmed) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed);
  try {
    const parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    const path = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.replace(/\/+$/u, "") : "";
    return `${parsed.host}${path}` || null;
  } catch {
    return (
      trimmed
        .replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "")
        .replace(/^[^/?#@]+@/u, "")
        .replace(/[?#].*$/u, "")
        .replace(/\/+$/u, "") || null
    );
  }
}

function isCodexOnlyHost(hostId: string, profile: UsageMachineSourceProfile | undefined): boolean {
  return profile?.agent === "Codex" || hostId === "local-codex";
}

export function isUsageUnsupportedHost(hostId: string, profiles: readonly UsageMachineSourceProfile[]): boolean {
  return isCodexOnlyHost(
    hostId,
    profiles.find((entry) => entry.hostId === hostId),
  );
}

export function isQuotaRelevantThreadId(threadId: string | null | undefined): boolean {
  return typeof threadId === "string" && /^(codex|cursor)_/u.test(threadId);
}

export function isUnsupportedAgentUsageError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const rpc = error as { readonly code?: unknown; readonly message?: unknown };
  const message = typeof rpc.message === "string" ? rpc.message : "";
  if (rpc.code === -32601) return true;
  if (rpc.code === -32600 && /unknown variant\s+[`'"]opencraft\/agents\/usage[`'"]/iu.test(message)) return true;
  if (rpc.code === -32603 && /^Method not supported.*opencraft\/agents\/usage/iu.test(message)) return true;
  return false;
}

interface MachineCandidate {
  readonly host: UsageMachineSourceHost;
  readonly profile: UsageMachineSourceProfile | undefined;
  readonly phase: string;
  readonly codexOnly: boolean;
}

function candidateRank(candidate: MachineCandidate): number {
  const agentScore = candidate.codexOnly ? 0 : candidate.profile?.agent === "OpenCraft" ? 20 : 10;
  const phaseScore = candidate.phase === "ready" ? 4 : 0;
  const kindScore = candidate.host.kind === "local" || candidate.host.kind === "durable" ? 2 : 1;
  return agentScore + phaseScore + kindScore;
}

export function buildUsageMachineOptions({
  hosts,
  profiles,
  getPhase,
  localFallbackLabel,
}: {
  readonly hosts: readonly UsageMachineSourceHost[];
  readonly profiles: readonly UsageMachineSourceProfile[];
  readonly getPhase: (hostId: string) => string;
  readonly localFallbackLabel: string;
}): readonly UsageMachineOption[] {
  const enabledCandidates: MachineCandidate[] = [];
  for (const host of hosts) {
    const profile = profiles.find((entry) => entry.hostId === host.hostId);
    if (profile && !profile.enabled) continue;
    enabledCandidates.push({
      host,
      profile,
      phase: getPhase(host.hostId),
      codexOnly: isCodexOnlyHost(host.hostId, profile),
    });
  }

  const builtinCompanion = enabledCandidates.find(
    (entry) => !entry.codexOnly && (entry.host.hostId === "opencraft-server" || entry.host.hostId === "local"),
  );
  const groupKeyFor = (candidate: MachineCandidate): string => {
    const machineId = candidate.profile?.machineIdentity?.machineId?.trim();
    if (machineId) return `machine:${machineId}`;
    if (candidate.host.hostId === "local-codex" && builtinCompanion) {
      const siblingMachineId = builtinCompanion.profile?.machineIdentity?.machineId?.trim();
      return siblingMachineId ? `machine:${siblingMachineId}` : `host:${builtinCompanion.host.hostId}`;
    }
    return `host:${candidate.host.hostId}`;
  };

  const groups = new Map<string, MachineCandidate[]>();
  for (const candidate of enabledCandidates) {
    const key = groupKeyFor(candidate);
    const members = groups.get(key);
    if (members) members.push(candidate);
    else groups.set(key, [candidate]);
  }

  const items: UsageMachineOption[] = [];
  for (const members of groups.values()) {
    const usageMembers = members.filter((entry) => !entry.codexOnly);
    if (usageMembers.length === 0) continue;
    const primary = [...usageMembers].sort((left, right) => candidateRank(right) - candidateRank(left))[0]!;
    const { host, profile, phase } = primary;
    const remote = host.kind !== "local";
    const machineName = members.map((entry) => entry.profile?.machineIdentity?.name?.trim()).find(Boolean) ?? null;
    const label =
      host.kind === "local" ? machineName || localFallbackLabel : machineName || profile?.displayName || host.label;
    const detail =
      sanitizeEndpointDetail(profile?.transportEndpoint) ||
      profile?.executionLocation ||
      (profile?.displayName && profile.displayName !== label ? profile.displayName : null) ||
      host.hostId;
    const memberHostIds = members.map((entry) => entry.host.hostId);
    items.push({
      hostId: host.hostId,
      ...(memberHostIds.length > 1 ? { memberHostIds } : {}),
      label,
      remote,
      connected: phase === "ready",
      detail,
    });
  }
  return items;
}

/** Resolve the usage-capable Host owning `hostId`, or `null` if `hostId` does not belong to any machine in `machines`. */
export function resolveUsageHostId(machines: readonly UsageMachineOption[], hostId: string): string | null {
  const matched = machines.find(
    (machine) => machine.hostId === hostId || machine.memberHostIds?.includes(hostId) === true,
  );
  return matched?.hostId ?? null;
}

/** Pick the effective usage Host for a machine selector: explicit selection -> owning machine -> first machine. */
export function selectEffectiveUsageHostId(
  machines: readonly UsageMachineOption[],
  selectedHostId: string | null | undefined,
  activeHostId: string,
): string | null {
  if (machines.length === 0) return null;
  if (selectedHostId && machines.some((machine) => machine.hostId === selectedHostId)) return selectedHostId;
  return resolveUsageHostId(machines, activeHostId) ?? machines[0]!.hostId;
}
