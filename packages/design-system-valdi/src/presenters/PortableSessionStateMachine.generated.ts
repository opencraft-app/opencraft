// AUTO-GENERATED from packages/appserver-session/src/session-state-machine.ts via scripts/sync-portable-session.mjs.
// DO NOT EDIT MANUALLY — edit packages/appserver-session/src/session-state-machine.ts and run sync-portable-session.mjs.
/**
 * Pure-ES2022, zero-dependency Four-Platform Session State Machine Core.
 *
 * Canonical source of truth shared across Web, Electron, iOS (JavaScriptCore),
 * and Android (QuickJS).Synced into `packages/design-system-valdi` via
 * `packages/design-system-valdi/scripts/sync-portable-session.mjs`.
 */

export interface PortableDiffFileEntry {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface PortableTurnDiffRecord {
  readonly turnId: string;
  readonly unifiedDiff: string;
  readonly files: readonly PortableDiffFileEntry[];
  readonly updatedAtMs: number;
}

export interface PortablePlanStepEntry {
  readonly id: string;
  readonly text: string;
  readonly status: "complete" | "in-progress" | "pending";
}

export interface PortableOutboxEntry {
  readonly id: string;
  readonly serverId: string;
  readonly conversationKey: string;
  readonly threadId: string;
  readonly isLocalDraft: boolean;
  readonly text: string;
  readonly modelId: string;
  readonly effort: string;
  readonly permissionMode: "on-request" | "auto-edit" | "never";
  readonly createdAtMs: number;
}

export interface PortableThreadSessionState {
  readonly key: string;
  readonly serverId: string;
  readonly threadId: string;
  readonly revision: number;
  readonly running: boolean;
  readonly activeTurnId: string | null;
  readonly titleOverride: string | null;
  readonly turns: readonly Record<string, unknown>[];
  readonly planSteps: readonly PortablePlanStepEntry[];
  readonly diffsByTurnId: Readonly<Record<string, PortableTurnDiffRecord>>;
  readonly latestDiffTurnId: string | null;
}

export type PortableNotificationEffect =
  | { readonly kind: "ignored" }
  | { readonly kind: "thread-renamed"; readonly key: string; readonly title: string }
  | {
      readonly kind: "rate-limits-updated";
      readonly serverId: string;
      readonly primaryUsedPercent: number | null;
      readonly secondaryUsedPercent: number | null;
    }
  | {
      readonly kind: "thread-updated";
      readonly key: string;
      readonly threadId: string;
      readonly immediate: boolean;
      readonly turnCompleted: boolean;
      readonly state: PortableThreadSessionState;
    };

function asObj(val: unknown): Record<string, unknown> | null {
  return typeof val === "object" && val !== null && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function extractGitDiffHeaderTargetPath(line: string): string {
  const rest = line.slice("diff --git ".length).trim();
  if (rest.startsWith("a/")) {
    const sep = rest.lastIndexOf(" b/");
    if (sep > 2 && sep + 3 < rest.length) {
      return rest.slice(sep + 3).trim();
    }
  }
  return rest;
}

export function parseUnifiedDiffFiles(unifiedDiff: string): readonly PortableDiffFileEntry[] {
  if (!unifiedDiff) return [];
  const byPath = new Map<string, { additions: number; deletions: number }>();
  let currentPath: string | null = null;

  for (const line of unifiedDiff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const nextPath = extractGitDiffHeaderTargetPath(line);
      currentPath = nextPath;
      if (!byPath.has(nextPath)) {
        byPath.set(nextPath, { additions: 0, deletions: 0 });
      }
      continue;
    }
    if (line.startsWith("+++ b/")) {
      const nextPath = line.slice("+++ b/".length).trim();
      if (nextPath && nextPath !== "/dev/null") {
        currentPath = nextPath;
        if (!byPath.has(nextPath)) {
          byPath.set(nextPath, { additions: 0, deletions: 0 });
        }
      }
      continue;
    }
    if (!currentPath) continue;
    if (line.startsWith("+") && !line.startsWith("+++")) {
      const entry = byPath.get(currentPath);
      if (entry) entry.additions += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      const entry = byPath.get(currentPath);
      if (entry) entry.deletions += 1;
    }
  }

  const out: PortableDiffFileEntry[] = [];
  for (const [path, stats] of byPath.entries()) {
    out.push({ path, additions: stats.additions, deletions: stats.deletions });
  }
  return out;
}

/**
 * Deterministic FNV-1a 64-bit hex digest over ordered thread summary tuples.
 * Prevents redundant catalog re-renders when `thread/list` polls return unchanged data.
 */
export function computePortableCatalogDigest(threadsRaw: readonly unknown[], archived: boolean): string {
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0xcbf29ce4 >>> 0;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ ((c << 3) | (c >>> 5)), 0x01000193) >>> 0;
    }
  };
  feed(archived ? "arch:1|" : "arch:0|");
  for (const item of threadsRaw) {
    const t = asObj(item);
    if (!t || typeof t.id !== "string") continue;
    feed(`${t.id}:${String(t.updatedAt ?? "")}:${String(t.name ?? t.title ?? "")}:${String(t.preview ?? "")}|`);
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/**
 * Unified Four-Platform Session State Machine.
 * Owns connection generation fencing, immutable copy-on-write turn/item delta reduction,
 * snapshot-vs-stream merge barriers, turn diff indexing, and durable offline outbox replay.
 */
export class PortableSessionStateMachine {
  private readonly generationByServer = new Map<string, number>();
  private readonly threads = new Map<string, PortableThreadSessionState>();
  private readonly catalogDigests = new Map<string, string>();
  private outbox: PortableOutboxEntry[] = [];

  beginConnectionGeneration(serverId: string): number {
    const next = (this.generationByServer.get(serverId) ?? 0) + 1;
    this.generationByServer.set(serverId, next);
    return next;
  }

  getConnectionGeneration(serverId: string): number {
    return this.generationByServer.get(serverId) ?? 0;
  }

  isCurrentGeneration(serverId: string, generation: number): boolean {
    return this.getConnectionGeneration(serverId) === generation;
  }

  shouldIngestCatalog(serverId: string, archived: boolean, threadsRaw: readonly unknown[]): boolean {
    const digestKey = `${serverId}:${archived ? "1" : "0"}`;
    const nextDigest = computePortableCatalogDigest(threadsRaw, archived);
    if (this.catalogDigests.get(digestKey) === nextDigest) {
      return false;
    }
    this.catalogDigests.set(digestKey, nextDigest);
    return true;
  }

  invalidateCatalogDigest(serverId: string): void {
    this.catalogDigests.delete(`${serverId}:0`);
    this.catalogDigests.delete(`${serverId}:1`);
  }

  getThreadState(key: string): PortableThreadSessionState | undefined {
    return this.threads.get(key);
  }

  ensureThreadState(serverId: string, threadId: string): PortableThreadSessionState {
    const key = `${serverId}:${threadId}`;
    const existing = this.threads.get(key);
    if (existing) return existing;
    const created: PortableThreadSessionState = {
      key,
      serverId,
      threadId,
      revision: 0,
      running: false,
      activeTurnId: null,
      titleOverride: null,
      turns: [],
      planSteps: [],
      diffsByTurnId: {},
      latestDiffTurnId: null,
    };
    this.threads.set(key, created);
    return created;
  }

  /**
   * Merges an authoritative `thread/read` or `thread/resume` turn page with any
   * live in-flight turns buffered at a higher revision, preventing late HTTP/RPC
   * reads from clobbering newer streaming deltas.
   */
  ingestAuthoritativeTurns(
    serverId: string,
    generation: number,
    threadId: string,
    serverTurnsRaw: readonly unknown[],
    options?: { readonly prependOlder?: boolean },
  ): PortableThreadSessionState | null {
    if (!this.isCurrentGeneration(serverId, generation)) {
      return null;
    }
    const prev = this.ensureThreadState(serverId, threadId);
    const normalizedIncoming: Record<string, unknown>[] = [];
    for (const raw of serverTurnsRaw) {
      const obj = asObj(raw);
      if (obj) normalizedIncoming.push({ ...obj });
    }

    let mergedTurns: Record<string, unknown>[];
    if (options?.prependOlder) {
      const existingIds = new Set(prev.turns.map((t) => (typeof t.id === "string" ? t.id : "")).filter(Boolean));
      const uniqueOlder = normalizedIncoming.filter((t) => {
        const id = typeof t.id === "string" ? t.id : "";
        return !id || !existingIds.has(id);
      });
      mergedTurns = [...uniqueOlder, ...prev.turns];
    } else {
      const incomingById = new Map<string, Record<string, unknown>>();
      for (const turn of normalizedIncoming) {
        if (typeof turn.id === "string" && turn.id) {
          incomingById.set(turn.id, turn);
        }
      }
      // Preserve live streaming items if local turn has more items or longer streamed text
      mergedTurns = normalizedIncoming.map((inc) => {
        const turnId = typeof inc.id === "string" ? inc.id : "";
        const localTurn = turnId ? prev.turns.find((t) => t.id === turnId) : undefined;
        if (!localTurn) return inc;
        const localStatus = typeof localTurn.status === "string" ? localTurn.status : "";
        const incStatus = typeof inc.status === "string" ? inc.status : "";
        if (
          (localStatus === "inProgress" || localStatus === "running") &&
          (incStatus === "inProgress" || incStatus === "running")
        ) {
          const localItems = Array.isArray(localTurn.items) ? localTurn.items : [];
          const incItems = Array.isArray(inc.items) ? inc.items : [];
          if (localItems.length >= incItems.length) {
            return localTurn;
          }
        }
        return inc;
      });
      // Append any live turns started locally after the snapshot was taken
      for (const localTurn of prev.turns) {
        const localId = typeof localTurn.id === "string" ? localTurn.id : "";
        const localStatus = typeof localTurn.status === "string" ? localTurn.status : "";
        if (localId && !incomingById.has(localId) && (localStatus === "inProgress" || localStatus === "running")) {
          mergedTurns.push(localTurn);
        }
      }
    }

    // Extract any embedded turn diffs from historical turns
    const nextDiffs: Record<string, PortableTurnDiffRecord> = { ...prev.diffsByTurnId };
    let latestDiffTurnId = prev.latestDiffTurnId;
    for (const turn of mergedTurns) {
      const turnId = typeof turn.id === "string" ? turn.id : "";
      const diffStr =
        typeof turn.diff === "string" ? turn.diff : typeof turn.unifiedDiff === "string" ? turn.unifiedDiff : "";
      if (turnId && diffStr && !nextDiffs[turnId]) {
        nextDiffs[turnId] = {
          turnId,
          unifiedDiff: diffStr,
          files: parseUnifiedDiffFiles(diffStr),
          updatedAtMs: Date.now(),
        };
        latestDiffTurnId = turnId;
      }
    }

    const lastTurn = mergedTurns.length > 0 ? mergedTurns[mergedTurns.length - 1] : null;
    const lastStatus = typeof lastTurn?.status === "string" ? lastTurn.status : "completed";
    const running = lastStatus === "inProgress" || lastStatus === "running";
    const activeTurnId = running && typeof lastTurn?.id === "string" ? lastTurn.id : null;

    const nextState: PortableThreadSessionState = {
      ...prev,
      revision: prev.revision + 1,
      running,
      activeTurnId,
      turns: mergedTurns,
      diffsByTurnId: nextDiffs,
      latestDiffTurnId,
    };
    this.threads.set(prev.key, nextState);
    return nextState;
  }

  appendOptimisticUserTurn(
    serverId: string,
    threadId: string,
    turnId: string,
    userText: string,
  ): PortableThreadSessionState {
    const prev = this.ensureThreadState(serverId, threadId);
    const optimisticTurn: Record<string, unknown> = {
      id: turnId,
      status: "inProgress",
      items: [
        {
          id: `u-${Date.now()}`,
          type: "userMessage",
          content: [{ type: "text", text: userText }],
        },
      ],
    };
    const nextState: PortableThreadSessionState = {
      ...prev,
      revision: prev.revision + 1,
      running: true,
      activeTurnId: turnId,
      turns: [...prev.turns, optimisticTurn],
    };
    this.threads.set(prev.key, nextState);
    return nextState;
  }

  applyNotification(
    serverId: string,
    generation: number,
    method: string,
    params: Record<string, unknown>,
  ): PortableNotificationEffect {
    if (!this.isCurrentGeneration(serverId, generation)) {
      return { kind: "ignored" };
    }

    if (method === "account/rateLimits/updated") {
      const limits = asObj(params.rateLimits) ?? params;
      const p = asObj(limits.primary);
      const s = asObj(limits.secondary);
      return {
        kind: "rate-limits-updated",
        serverId,
        primaryUsedPercent: p && typeof p.usedPercent === "number" ? p.usedPercent : null,
        secondaryUsedPercent: s && typeof s.usedPercent === "number" ? s.usedPercent : null,
      };
    }

    const threadId =
      typeof params.threadId === "string"
        ? params.threadId
        : asObj(params.thread) && typeof asObj(params.thread)!.id === "string"
          ? (asObj(params.thread)!.id as string)
          : "";
    if (!threadId) {
      return { kind: "ignored" };
    }

    const prev = this.ensureThreadState(serverId, threadId);

    if (method === "thread/name/updated") {
      const nextTitle =
        typeof params.name === "string"
          ? params.name.trim()
          : typeof params.threadName === "string"
            ? params.threadName.trim()
            : "";
      if (!nextTitle) return { kind: "ignored" };
      const nextState: PortableThreadSessionState = {
        ...prev,
        revision: prev.revision + 1,
        titleOverride: nextTitle,
      };
      this.threads.set(prev.key, nextState);
      return { kind: "thread-renamed", key: prev.key, title: nextTitle };
    }

    if (method === "turn/started") {
      const turnObj = asObj(params.turn) ?? {
        id: typeof params.turnId === "string" ? params.turnId : `turn-${Date.now()}`,
        status: "inProgress",
        items: [],
      };
      const turnId = typeof turnObj.id === "string" ? turnObj.id : `turn-${Date.now()}`;
      const existingIdx = prev.turns.findIndex((t) => t.id === turnId);
      const nextTurns = prev.turns.slice();
      if (existingIdx >= 0) {
        const oldTurn = nextTurns[existingIdx]!;
        nextTurns[existingIdx] = {
          ...oldTurn,
          ...turnObj,
          status: "inProgress",
          items:
            Array.isArray(turnObj.items) && turnObj.items.length > 0
              ? [...turnObj.items]
              : Array.isArray(oldTurn.items)
                ? [...oldTurn.items]
                : [],
        };
      } else {
        nextTurns.push({
          id: turnId,
          status: "inProgress",
          items: Array.isArray(turnObj.items) ? [...turnObj.items] : [],
        });
      }
      const nextState: PortableThreadSessionState = {
        ...prev,
        revision: prev.revision + 1,
        running: true,
        activeTurnId: turnId,
        turns: nextTurns,
      };
      this.threads.set(prev.key, nextState);
      return {
        kind: "thread-updated",
        key: prev.key,
        threadId,
        immediate: true,
        turnCompleted: false,
        state: nextState,
      };
    }

    if (method === "turn/completed") {
      const turnObj = asObj(params.turn);
      const turnId =
        typeof turnObj?.id === "string" ? turnObj.id : typeof params.turnId === "string" ? params.turnId : "";
      const nextTurns = prev.turns.slice();
      for (let i = nextTurns.length - 1; i >= 0; i -= 1) {
        const rec = nextTurns[i]!;
        if (!turnId || rec.id === turnId) {
          nextTurns[i] = {
            ...rec,
            ...(turnObj ?? {}),
            status: typeof turnObj?.status === "string" ? turnObj.status : "completed",
            items: Array.isArray(rec.items) ? rec.items : [],
          };
          break;
        }
      }
      const nextState: PortableThreadSessionState = {
        ...prev,
        revision: prev.revision + 1,
        running: false,
        activeTurnId: null,
        turns: nextTurns,
      };
      this.threads.set(prev.key, nextState);
      return {
        kind: "thread-updated",
        key: prev.key,
        threadId,
        immediate: true,
        turnCompleted: true,
        state: nextState,
      };
    }

    if (method === "item/started" || method === "item/completed") {
      const itemObj = asObj(params.item);
      if (!itemObj || typeof itemObj.id !== "string") return { kind: "ignored" };
      const nextTurns = prev.turns.slice();
      const targetTurnId = typeof params.turnId === "string" ? params.turnId : (prev.activeTurnId ?? "turn-live");
      let turnIdx = nextTurns.findIndex((t) => t.id === targetTurnId);
      if (turnIdx < 0 && nextTurns.length > 0) {
        turnIdx = nextTurns.length - 1;
      }
      const baseTurn: Record<string, unknown> =
        turnIdx >= 0 ? { ...nextTurns[turnIdx]! } : { id: targetTurnId, status: "inProgress", items: [] };
      const itemsArr = Array.isArray(baseTurn.items) ? (baseTurn.items as Record<string, unknown>[]).slice() : [];
      const itemIdx = itemsArr.findIndex((x) => x.id === itemObj.id);
      if (itemIdx >= 0) {
        itemsArr[itemIdx] = { ...itemsArr[itemIdx]!, ...itemObj };
      } else {
        itemsArr.push({ ...itemObj });
      }
      baseTurn.items = itemsArr;
      if (turnIdx >= 0) nextTurns[turnIdx] = baseTurn;
      else nextTurns.push(baseTurn);

      const nextState: PortableThreadSessionState = {
        ...prev,
        revision: prev.revision + 1,
        running: true,
        activeTurnId: String(baseTurn.id),
        turns: nextTurns,
      };
      this.threads.set(prev.key, nextState);
      return {
        kind: "thread-updated",
        key: prev.key,
        threadId,
        immediate: true,
        turnCompleted: false,
        state: nextState,
      };
    }

    if (
      method === "item/agentMessage/delta" ||
      method === "item/commandExecution/outputDelta" ||
      method === "item/fileChange/outputDelta" ||
      method === "item/reasoning/summaryTextDelta" ||
      method === "item/reasoning/textDelta"
    ) {
      const delta = typeof params.delta === "string" ? params.delta : "";
      const itemId = typeof params.itemId === "string" ? params.itemId : "stream-item";
      if (!delta) return { kind: "ignored" };

      const nextTurns = prev.turns.slice();
      const targetTurnId = typeof params.turnId === "string" ? params.turnId : (prev.activeTurnId ?? "turn-live");
      let turnIdx = nextTurns.findIndex((t) => t.id === targetTurnId);
      if (turnIdx < 0 && nextTurns.length > 0) {
        turnIdx = nextTurns.length - 1;
      }
      const baseTurn: Record<string, unknown> =
        turnIdx >= 0 ? { ...nextTurns[turnIdx]! } : { id: targetTurnId, status: "inProgress", items: [] };
      const itemsArr = Array.isArray(baseTurn.items) ? (baseTurn.items as Record<string, unknown>[]).slice() : [];
      const itemIdx = itemsArr.findIndex((x) => x.id === itemId);
      const inferredType =
        method === "item/agentMessage/delta"
          ? "agentMessage"
          : method === "item/commandExecution/outputDelta"
            ? "commandExecution"
            : method === "item/fileChange/outputDelta"
              ? "fileChange"
              : "reasoning";
      const prevItem: Record<string, unknown> =
        itemIdx >= 0
          ? { ...itemsArr[itemIdx]! }
          : { id: itemId, type: inferredType, status: "inProgress", text: "", aggregatedOutput: "" };

      if (method === "item/commandExecution/outputDelta" || method === "item/fileChange/outputDelta") {
        prevItem.aggregatedOutput = `${typeof prevItem.aggregatedOutput === "string" ? prevItem.aggregatedOutput : ""}${delta}`;
      } else {
        prevItem.text = `${typeof prevItem.text === "string" ? prevItem.text : ""}${delta}`;
      }

      if (itemIdx >= 0) itemsArr[itemIdx] = prevItem;
      else itemsArr.push(prevItem);
      baseTurn.items = itemsArr;
      if (turnIdx >= 0) nextTurns[turnIdx] = baseTurn;
      else nextTurns.push(baseTurn);

      const nextState: PortableThreadSessionState = {
        ...prev,
        revision: prev.revision + 1,
        running: true,
        activeTurnId: String(baseTurn.id),
        turns: nextTurns,
      };
      this.threads.set(prev.key, nextState);
      return {
        kind: "thread-updated",
        key: prev.key,
        threadId,
        immediate: false,
        turnCompleted: false,
        state: nextState,
      };
    }

    if (method === "turn/diff/updated") {
      const unifiedDiff = typeof params.diff === "string" ? params.diff : "";
      const turnId =
        typeof params.turnId === "string" && params.turnId ? params.turnId : (prev.activeTurnId ?? "turn-latest");
      if (!unifiedDiff) return { kind: "ignored" };
      const files = parseUnifiedDiffFiles(unifiedDiff);
      const diffRecord: PortableTurnDiffRecord = {
        turnId,
        unifiedDiff,
        files,
        updatedAtMs: Date.now(),
      };
      // Also attach diff onto matching turn so timeline projection surfaces the "View changes" card!
      const nextTurns = prev.turns.slice();
      let turnIdx = nextTurns.findIndex((t) => t.id === turnId);
      if (turnIdx < 0 && nextTurns.length > 0) turnIdx = nextTurns.length - 1;
      if (turnIdx >= 0) {
        nextTurns[turnIdx] = {
          ...nextTurns[turnIdx]!,
          unifiedDiff,
        };
      }
      const nextState: PortableThreadSessionState = {
        ...prev,
        revision: prev.revision + 1,
        turns: nextTurns,
        diffsByTurnId: { ...prev.diffsByTurnId, [turnId]: diffRecord },
        latestDiffTurnId: turnId,
      };
      this.threads.set(prev.key, nextState);
      return {
        kind: "thread-updated",
        key: prev.key,
        threadId,
        immediate: false,
        turnCompleted: false,
        state: nextState,
      };
    }

    if (method === "turn/plan/updated") {
      const stepsRaw = Array.isArray(params.plan) ? params.plan : [];
      const planSteps: PortablePlanStepEntry[] = stepsRaw.map((s, idx) => {
        const sr = asObj(s) ?? {};
        const st = typeof sr.status === "string" ? sr.status : "pending";
        return {
          id: `todo-${idx}`,
          text: typeof sr.step === "string" ? sr.step : typeof sr.title === "string" ? sr.title : "",
          status:
            st === "completed" || st === "done"
              ? "complete"
              : st === "inProgress" || st === "in_progress"
                ? "in-progress"
                : "pending",
        };
      });
      const nextState: PortableThreadSessionState = {
        ...prev,
        revision: prev.revision + 1,
        planSteps,
      };
      this.threads.set(prev.key, nextState);
      return {
        kind: "thread-updated",
        key: prev.key,
        threadId,
        immediate: true,
        turnCompleted: false,
        state: nextState,
      };
    }

    return { kind: "ignored" };
  }

  enqueueOutbox(entry: PortableOutboxEntry): readonly PortableOutboxEntry[] {
    this.outbox = [...this.outbox, entry];
    return this.outbox;
  }

  getOutboxForConversation(conversationKey: string): readonly PortableOutboxEntry[] {
    return this.outbox.filter((e) => e.conversationKey === conversationKey);
  }

  drainOutboxForServer(serverId: string): readonly PortableOutboxEntry[] {
    const matching = this.outbox.filter((e) => e.serverId === serverId);
    if (matching.length > 0) {
      this.outbox = this.outbox.filter((e) => e.serverId !== serverId);
    }
    return matching;
  }

  getAllOutbox(): readonly PortableOutboxEntry[] {
    return this.outbox;
  }

  hydrateOutbox(entries: readonly unknown[]): void {
    const valid: PortableOutboxEntry[] = [];
    for (const raw of entries) {
      const o = asObj(raw);
      if (
        o &&
        typeof o.id === "string" &&
        typeof o.serverId === "string" &&
        typeof o.conversationKey === "string" &&
        typeof o.threadId === "string" &&
        typeof o.text === "string"
      ) {
        valid.push({
          id: o.id,
          serverId: o.serverId,
          conversationKey: o.conversationKey,
          threadId: o.threadId,
          isLocalDraft: Boolean(o.isLocalDraft),
          text: o.text,
          modelId: typeof o.modelId === "string" ? o.modelId : "gpt-5.4",
          effort: typeof o.effort === "string" ? o.effort : "medium",
          permissionMode:
            o.permissionMode === "never" || o.permissionMode === "auto-edit" ? o.permissionMode : "on-request",
          createdAtMs: typeof o.createdAtMs === "number" ? o.createdAtMs : Date.now(),
        });
      }
    }
    this.outbox = valid;
  }
}
