import type {
  ChatValdiActivityGroup,
  ChatValdiActivityPatchFile,
  ChatValdiActivityRow,
  ChatValdiResourceCard,
} from "./ChatActivitySurface";
import type {
  ChatValdiCodeToken,
  ChatValdiDocBlock,
  ChatValdiListItem,
  ChatValdiRichSpan,
} from "./ChatDocumentView";
import type {
  ChatValdiApprovalDecision,
  ChatValdiInteractionModel,
} from "./ChatInteractionSurface";
import type { ComposerSuggestionsViewModel } from "./ComposerSurface";
import type { MobileNativeChatTimelineItem } from "./MobileNativeChatSurface";
import type { NativeAppCopy, NativeLocaleCode } from "./NativeAppI18n";
import { normalizeNativeLocale } from "./NativeAppI18n";
import { normalizeNativeThemeId, type NativeThemeId } from "./NativeAppThemes";
import {
  compileMarkdownToValdiDocBlocks,
  parseValdiInlineRichSpans,
  tokenizeValdiCodeBlock,
  tokenizeValdiCodeLine,
} from "./presenters/MarkdownValdiCompiler";
import {
  syncToUnifiedPreferences,
  type HeadlessQuestionItemSpec,
} from "./presenters/HeadlessWorkbenchSessionStore";
import {
  parseUnifiedDiffFiles,
  type PortableOutboxEntry,
} from "./presenters/PortableSessionStateMachine.generated";

export type NativeRoute =
  | { readonly kind: "welcome" }
  | { readonly kind: "conversation"; readonly conversationKey: string }
  | {
      readonly kind: "settings";
      readonly section:
        | "appearance"
        | "chat"
        | "servers"
        | "machines"
        | "plugins"
        | "voice"
        | "shortcuts"
        | "archived"
        | "usage"
        | "uikit";
    }
  | {
      readonly kind: "app";
      readonly appId: "inbox" | "assistants" | "assets" | "usage" | "plugins" | "uikit";
    };

export interface NativeServerProfile {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly status: "disconnected" | "connecting" | "connected" | "error";
  readonly lastError?: string;
}

export interface NativeModelEntry {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly efforts: readonly string[];
  readonly defaultEffort: string;
  readonly supportsFast?: boolean;
}

export interface NativeThreadRecord {
  readonly key: string;
  readonly hostId: string;
  readonly threadId: string;
  readonly isLocalDraft?: boolean;
  readonly title: string;
  readonly preview: string;
  readonly updatedAtMs: number;
  readonly archived?: boolean;
  readonly running?: boolean;
  readonly activeTurnId?: string | null;
  readonly nextCursor?: string | null;
  readonly hasOlder?: boolean;
  readonly loadingOlder?: boolean;
  readonly readError?: string | null;
  readonly items: readonly MobileNativeChatTimelineItem[];
  readonly activeTodo?: ChatValdiResourceCard | null;
  readonly pendingInteraction?: {
    readonly rpcRequestId: string | number;
    readonly method: string;
    readonly model: ChatValdiInteractionModel;
    readonly questionSpec?: {
      readonly questions: readonly HeadlessQuestionItemSpec[];
      readonly stepIndex: number;
      readonly drafts: Readonly<
        Record<string, { readonly selectedIds: readonly string[]; readonly otherText: string }>
      >;
    };
  } | null;
}

export interface NativeRateWindow {
  readonly usedPercent: number;
  readonly resetsAtText?: string;
}

export interface PersistedNativeWorkbenchState {
  readonly version: 1;
  readonly onboarded: boolean;
  readonly locale: NativeLocaleCode;
  readonly themeMode: "light" | "dark" | "system";
  readonly themeId: NativeThemeId;
  readonly touchMode: "auto" | "on" | "off";
  readonly immediateFollowUp: boolean;
  readonly keepSplitSidebar: boolean;
  readonly sidebarWidth: number;
  readonly notifyEnabled: boolean;
  readonly voiceMethod: "system" | "whisper";
  readonly voiceModel: string;
  readonly permissionMode: "on-request" | "auto-edit" | "never";
  readonly selectedModelId: string;
  readonly selectedEffortId: string;
  readonly fastMode: boolean;
  readonly servers: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly url: string;
  }>;
  readonly activeServerId: string | null;
  readonly pinnedKeys: readonly string[];
  readonly outbox?: readonly PortableOutboxEntry[];
}

export type NativeHostInboundEvent =
  | { readonly seq: number; readonly type: "ws-open"; readonly connId: string }
  | { readonly seq: number; readonly type: "ws-message"; readonly connId: string; readonly data: string }
  | { readonly seq: number; readonly type: "ws-close"; readonly connId: string; readonly reason?: string }
  | { readonly seq: number; readonly type: "ws-error"; readonly connId: string; readonly message: string }
  | {
      readonly seq: number;
      readonly type: "model-picker-action";
      readonly sessionId: string;
      readonly action: string;
      readonly value?: string | null;
    }
  | { readonly seq: number; readonly type: "model-picker-dismissed"; readonly sessionId: string }
  | { readonly seq: number; readonly type: "pair-server"; readonly url: string; readonly name?: string };

export const PRESET_MODELS: readonly NativeModelEntry[] = [
  {
    id: "gpt-5.4",
    label: "GPT-5.4",
    description: "Codex Flagship",
    efforts: ["low", "medium", "high", "xhigh"],
    defaultEffort: "high",
    supportsFast: true,
  },
  {
    id: "claude-sonnet-4-5",
    label: "Claude 4.5 Sonnet",
    description: "Anthropic Coding",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
    supportsFast: false,
  },
  {
    id: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    description: "Deep Reasoning",
    efforts: ["low", "medium", "high"],
    defaultEffort: "high",
    supportsFast: true,
  },
  {
    id: "o4-mini",
    label: "o4-mini",
    description: "Fast Agentic",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
    supportsFast: true,
  },
];

export function tokenizeCodeLine(line: string, isDiff: boolean): ChatValdiCodeToken[] {
  return tokenizeValdiCodeLine(line, isDiff);
}

export function tokenizeCodeBlock(code: string, language: string | null): readonly ChatValdiCodeToken[] {
  return tokenizeValdiCodeBlock(code, language);
}

export function parseInlineRichSpans(text: string): readonly ChatValdiRichSpan[] {
  return parseValdiInlineRichSpans(text);
}

export function markdownToValdiBlocks(markdown: string, keyPrefix: string): readonly ChatValdiDocBlock[] {
  return compileMarkdownToValdiDocBlocks(markdown, keyPrefix) as readonly ChatValdiDocBlock[];
}

export function normalizeWebSocketServerUrl(raw: string): {
  readonly ok: boolean;
  readonly wsUrl: string;
  readonly displayHost: string;
  readonly error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, wsUrl: "", displayHost: "", error: "URL is required" };
  }
  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const isLocal =
      candidate.startsWith("127.0.0.1") ||
      candidate.startsWith("localhost") ||
      candidate.startsWith("[::1]");
    candidate = `${isLocal ? "ws" : "wss"}://${candidate}`;
  } else if (candidate.startsWith("https://")) {
    candidate = `wss://${candidate.slice("https://".length)}`;
  } else if (candidate.startsWith("http://")) {
    candidate = `ws://${candidate.slice("http://".length)}`;
  }

  const match = /^(wss?):\/\/([^/\s?#]+)(\/[^\s]*)?$/i.exec(candidate);
  if (!match) {
    return { ok: false, wsUrl: "", displayHost: "", error: "Invalid WebSocket URL" };
  }
  const scheme = match[1]!.toLowerCase();
  const authority = match[2]!;
  const pathPart = match[3] ?? "";
  return {
    ok: true,
    wsUrl: `${scheme}://${authority}${pathPart}`,
    displayHost: authority,
  };
}

export function buildComposerSuggestions(
  text: string,
  models: readonly NativeModelEntry[],
): ComposerSuggestionsViewModel | null {
  const atMatch = /(?:^|\s)@([A-Za-z0-9_./-]*)$/.exec(text);
  if (atMatch) {
    const q = atMatch[1]!.toLowerCase();
    const candidates = models
      .map((m) => ({
        id: `@${m.id}`,
        label: m.label,
        detail: m.description ?? "Model target",
        icon: "bot" as const,
      }))
      .filter((item) => !q || item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q))
      .slice(0, 6);
    if (candidates.length === 0) return null;
    return {
      kind: "mention",
      ariaLabel: "Mentions",
      heading: "Models",
      selectedIndex: 0,
      items: candidates.map((c) => ({
        id: c.id,
        kind: "mention",
        prefix: "@",
        label: c.label,
        detail: c.detail,
        icon: c.icon,
      })),
    };
  }

  const slashMatch = /^\/([A-Za-z0-9_-]*)$/.exec(text);
  if (slashMatch) {
    const q = slashMatch[1]!.toLowerCase();
    const commands = [
      { id: "/plan ", label: "plan", detail: "Draft a structured implementation plan" },
      { id: "/review ", label: "review", detail: "Inspect changes and verify invariants" },
      { id: "/compact ", label: "compact", detail: "Summarize older context window turns" },
      { id: "/clear", label: "clear", detail: "Start a fresh draft conversation" },
    ].filter((cmd) => !q || cmd.label.includes(q));
    if (commands.length === 0) return null;
    return {
      kind: "command",
      ariaLabel: "Commands",
      heading: "Slash Commands",
      selectedIndex: 0,
      items: commands.map((c) => ({
        id: c.id,
        kind: "command",
        prefix: "/",
        label: c.label,
        detail: c.detail,
        icon: "terminal",
      })),
    };
  }

  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

const settledTurnCache = new WeakMap<object, readonly MobileNativeChatTimelineItem[]>();

export function projectServerTurnsToTimeline(
  threadKey: string,
  turnsRaw: readonly unknown[],
  copy: NativeAppCopy,
): readonly MobileNativeChatTimelineItem[] {
  const out: MobileNativeChatTimelineItem[] = [];
  const seenClientIds = new Set<string>();

  for (let tIdx = 0; tIdx < turnsRaw.length; tIdx += 1) {
    const turnObj = asRecord(turnsRaw[tIdx]);
    if (!turnObj) continue;
    const turnId = asString(turnObj.id, `turn-${tIdx}`);
    const status = asString(turnObj.status, "completed");
    const isRunning = status === "inProgress" || status === "running";
    if (!isRunning) {
      const cachedTurnItems = settledTurnCache.get(turnObj);
      if (cachedTurnItems) {
        out.push(...cachedTurnItems);
        continue;
      }
    }
    const turnOut: MobileNativeChatTimelineItem[] = [];
    const itemsRaw = Array.isArray(turnObj.items) ? turnObj.items : [];

    const activityRows: ChatValdiActivityRow[] = [];
    let lastAssistantText = "";

    const flushActivity = (suffix: string) => {
      if (activityRows.length === 0) return;
      const rowsSnapshot = [...activityRows];
      activityRows.length = 0;
      const anyRunning = rowsSnapshot.some((r) =>
        r.kind === "worked-divider" ? false : r.kind === "reasoning" ? r.active : r.state === "running",
      );
      const group: ChatValdiActivityGroup = {
        id: `${threadKey}-${turnId}-grp-${suffix}`,
        standalone: rowsSnapshot.length === 1,
        headerText: anyRunning ? copy.chat.activityHeaderWorking : copy.chat.activityHeaderDone,
        icon: "wrench",
        running: anyRunning,
        canExpand: true,
        open: anyRunning,
        rows: rowsSnapshot,
      };
      turnOut.push({
        kind: "activity",
        key: `${threadKey}-${turnId}-act-${suffix}`,
        id: `${threadKey}-${turnId}-act-${suffix}`,
        showOuterToggle: rowsSnapshot.length > 1,
        initialOuterOpen: anyRunning,
        outerWorking: anyRunning,
        outerHeaderLabel: anyRunning ? copy.chat.activityHeaderWorking : copy.chat.activityHeaderDone,
        preToggleGroups: [],
        bodyGroups: [group],
        inlineSubagentRow: null,
      });
    };

    for (let iIdx = 0; iIdx < itemsRaw.length; iIdx += 1) {
      const item = asRecord(itemsRaw[iIdx]);
      if (!item) continue;
      const itemId = asString(item.id, `${turnId}-item-${iIdx}`);
      const itemType = asString(item.type);

      if (itemType === "userMessage") {
        const clientId = asString(item.clientId);
        if (clientId) {
          if (seenClientIds.has(clientId)) continue;
          seenClientIds.add(clientId);
        }
        flushActivity(`u${iIdx}`);
        const contentArr = Array.isArray(item.content) ? item.content : [];
        const textParts: string[] = [];
        for (const part of contentArr) {
          const pRec = asRecord(part);
          if (pRec && typeof pRec.text === "string") {
            textParts.push(pRec.text);
          }
        }
        const userText = textParts.join("\n").trim() || asString(item.text);
        if (userText) {
          const stableId = clientId ? `cid-${clientId}` : itemId;
          turnOut.push({
            kind: "user-message",
            key: `${threadKey}-${stableId}`,
            id: stableId,
            blocks: markdownToValdiBlocks(userText, `${threadKey}-${stableId}`),
            copyText: userText,
          });
        }
      } else if (itemType === "reasoning") {
        const summaryArr = Array.isArray(item.summary) ? item.summary : [];
        const rawText =
          summaryArr.filter((s): s is string => typeof s === "string").join("\n") ||
          asString(item.text);
        if (rawText) {
          flushActivity(`r${iIdx}`);
          turnOut.push({
            kind: "reasoning",
            key: `${threadKey}-${itemId}`,
            id: itemId,
            active: isRunning && iIdx === itemsRaw.length - 1,
            header: copy.chat.thinkingLabel,
            bodyBlocks: markdownToValdiBlocks(rawText, `${threadKey}-${itemId}-r`),
            canExpand: true,
            initialOpen: false,
          });
        }
      } else if (itemType === "commandExecution") {
        const cmd = asString(item.command, "command");
        const cmdStatus = asString(item.status, "completed");
        const rowState =
          cmdStatus === "inProgress"
            ? "running"
            : cmdStatus === "failed" || cmdStatus === "declined"
              ? "failed"
              : "completed";
        const output = asString(item.aggregatedOutput);
        activityRows.push({
          kind: "command",
          id: itemId,
          state: rowState,
          summary: cmd,
          command: cmd,
          cwd: typeof item.cwd === "string" ? item.cwd : null,
          exitCode: typeof item.exitCode === "number" ? item.exitCode : null,
          durationLabel: null,
          outputPreview: output ? output.slice(0, 800) : null,
          rawOutput: output || null,
          canExpand: Boolean(output),
        });
      } else if (itemType === "fileChange") {
        const changesArr = Array.isArray(item.changes) ? item.changes : [];
        const patchFiles: ChatValdiActivityPatchFile[] = changesArr.map((ch, cIdx) => {
          const rec = asRecord(ch) ?? {};
          const pathStr = asString(rec.path, `file-${cIdx}`);
          const diffStr = asString(rec.diff);
          return {
            key: `${itemId}-f-${cIdx}`,
            verb: asString(rec.kind, "update"),
            pathLabel: pathStr.split("/").pop() ?? pathStr,
            targetPath: pathStr,
            additions: diffStr ? diffStr.split("\n").filter((l) => l.startsWith("+")).length : 0,
            deletions: diffStr ? diffStr.split("\n").filter((l) => l.startsWith("-")).length : 0,
            diffTokens: diffStr ? tokenizeCodeBlock(diffStr, "diff") : undefined,
          };
        });
        activityRows.push({
          kind: "patch",
          id: itemId,
          state: asString(item.status) === "inProgress" ? "running" : "completed",
          summary: `${patchFiles.length} files`,
          files: patchFiles,
        });
      } else if (itemType === "mcpToolCall" || itemType === "dynamicToolCall") {
        const toolName = asString(item.tool, asString(item.server, "tool"));
        activityRows.push({
          kind: "tool",
          id: itemId,
          icon: "wrench",
          state: asString(item.status) === "inProgress" ? "running" : "completed",
          summary: toolName,
          detail: null,
          durationLabel: null,
          inputPreview: item.arguments ? JSON.stringify(item.arguments, null, 2) : null,
          outputPreview: item.result ? JSON.stringify(item.result, null, 2) : null,
          errorText: item.error ? JSON.stringify(item.error) : null,
          canExpand: true,
        });
      } else if (itemType === "plan") {
        flushActivity(`p${iIdx}`);
        const planText = asString(item.text);
        if (planText) {
          turnOut.push({
            kind: "resource",
            key: `${threadKey}-${itemId}`,
            id: itemId,
            turnId,
            card: {
              kind: "plan",
              id: itemId,
              title: copy.chat.labels.writingPlan,
              completed: asString(item.status) !== "inProgress",
              rawText: planText,
              isLong: planText.split("\n").length > 8,
              streamingLabel: copy.chat.labels.writingPlan,
              copyLabel: copy.chat.labels.copyPlan,
              copiedLabel: copy.chat.labels.copied,
              expandLabel: copy.chat.labels.expandPlan,
              collapseLabel: copy.chat.labels.collapsePlan,
              blocks: markdownToValdiBlocks(planText, `${threadKey}-${itemId}-plan`),
            },
          });
        }
      } else if (itemType === "turnDiff") {
        flushActivity(`d${iIdx}`);
        const diffStr = asString(item.diff);
        if (diffStr) {
          const parsedFiles = parseUnifiedDiffFiles(diffStr);
          const additions = parsedFiles.length > 0
            ? parsedFiles.reduce((acc, f) => acc + f.additions, 0)
            : diffStr.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
          const deletions = parsedFiles.length > 0
            ? parsedFiles.reduce((acc, f) => acc + f.deletions, 0)
            : diffStr.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
          turnOut.push({
            kind: "resource",
            key: `${threadKey}-${itemId}`,
            id: itemId,
            turnId,
            card: {
              kind: "turn-diff",
              id: itemId,
              additions,
              deletions,
              statsAvailable: true,
              canReview: true,
              viewChangesLabel: copy.chat.labels.reviewDiff,
              collapseFilesLabel: copy.chat.labels.showFewerFiles,
              showMoreFilesLabel: copy.chat.labels.showMoreFiles,
              files:
                parsedFiles.length > 0
                  ? parsedFiles
                  : [
                      {
                        path: "diff",
                        additions,
                        deletions,
                      },
                    ],
              diffTokens: tokenizeCodeBlock(diffStr, "diff"),
            },
          });
        }
      } else if (itemType === "error") {
        flushActivity(`e${iIdx}`);
        const errMsg = asString(item.message, asString(asRecord(item.error)?.message, "Turn error"));
        turnOut.push({
          kind: "resource",
          key: `${threadKey}-${itemId}`,
          id: itemId,
          turnId,
          card: {
            kind: "error",
            id: itemId,
            message: errMsg,
            streamingNotice: false,
            canRetry: false,
          },
        });
      } else if (itemType === "agentMessage") {
        flushActivity(`a${iIdx}`);
        const msgText = asString(item.text);
        if (msgText) {
          lastAssistantText = msgText;
          turnOut.push({
            kind: "assistant-text",
            key: `${threadKey}-${itemId}`,
            id: itemId,
            blocks: markdownToValdiBlocks(msgText, `${threadKey}-${itemId}`),
          });
        }
      }
    }

    flushActivity("end");

    const turnLevelDiff = asString(turnObj.unifiedDiff, asString(turnObj.diff));
    const alreadyHasDiffCard = turnOut.some((entry) => entry.kind === "resource" && entry.card.kind === "turn-diff");
    if (turnLevelDiff && !alreadyHasDiffCard) {
      const parsedFiles = parseUnifiedDiffFiles(turnLevelDiff);
      const additions = parsedFiles.length > 0
        ? parsedFiles.reduce((acc, f) => acc + f.additions, 0)
        : turnLevelDiff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
      const deletions = parsedFiles.length > 0
        ? parsedFiles.reduce((acc, f) => acc + f.deletions, 0)
        : turnLevelDiff.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
      turnOut.push({
        kind: "resource",
        key: `${threadKey}-${turnId}-turndiff`,
        id: `${turnId}-turndiff`,
        turnId,
        card: {
          kind: "turn-diff",
          id: `${turnId}-turndiff`,
          additions,
          deletions,
          statsAvailable: true,
          canReview: true,
          viewChangesLabel: copy.chat.labels.reviewDiff,
          collapseFilesLabel: copy.chat.labels.showFewerFiles,
          showMoreFilesLabel: copy.chat.labels.showMoreFiles,
          files:
            parsedFiles.length > 0
              ? parsedFiles
              : [{ path: "diff", additions, deletions }],
          diffTokens: tokenizeCodeBlock(turnLevelDiff, "diff"),
        },
      });
    }

    if (isRunning && !lastAssistantText) {
      turnOut.push({
        kind: "thinking-placeholder",
        key: `${threadKey}-${turnId}-thinking`,
        id: `${turnId}-thinking`,
        label: copy.chat.thinkingLabel,
      });
    } else if (!isRunning && lastAssistantText) {
      turnOut.push({
        kind: "turn-actions",
        key: `${threadKey}-${turnId}-actions`,
        id: `${turnId}-actions`,
        turnId,
        visible: true,
        canCopy: true,
        copyText: lastAssistantText,
        showFork: true,
        showRetry: true,
        showHookStats: false,
      });
    }

    if (!isRunning) {
      settledTurnCache.set(turnObj, turnOut);
    }
    out.push(...turnOut);
  }

  return out;
}

export function parsePersistedWorkbenchState(
  rawJson: string | undefined | null,
  systemLocale: string | undefined,
): PersistedNativeWorkbenchState {
  const defaultLocale = normalizeNativeLocale(systemLocale);
  const fallback: PersistedNativeWorkbenchState = {
    version: 1,
    onboarded: false,
    locale: defaultLocale,
    themeMode: "system",
    themeId: "porcelain",
    touchMode: "auto",
    immediateFollowUp: true,
    keepSplitSidebar: true,
    sidebarWidth: 288,
    notifyEnabled: true,
    voiceMethod: "system",
    voiceModel: "whisper-1",
    permissionMode: "on-request",
    selectedModelId: PRESET_MODELS[0]!.id,
    selectedEffortId: "high",
    fastMode: false,
    servers: [],
    activeServerId: null,
    pinnedKeys: [],
  };

  if (!rawJson) return fallback;
  try {
    const parsed = asRecord(JSON.parse(rawJson));
    if (!parsed) return fallback;
    const serversRaw = Array.isArray(parsed.servers) ? parsed.servers : [];
    const servers = serversRaw
      .map((entry) => {
        const rec = asRecord(entry);
        if (!rec) return null;
        const id = asString(rec.id);
        const url = asString(rec.url);
        const name = asString(rec.name, url);
        return id && url ? { id, name, url } : null;
      })
      .filter((x): x is { id: string; name: string; url: string } => x !== null);

    const unified = syncToUnifiedPreferences({
      nativePrefs: {
        themeMode:
          parsed.themeMode === "light" || parsed.themeMode === "dark" || parsed.themeMode === "system"
            ? parsed.themeMode
            : undefined,
        themeId: typeof parsed.themeId === "string" ? parsed.themeId : undefined,
        locale: typeof parsed.locale === "string" ? parsed.locale : defaultLocale,
        touchMode:
          parsed.touchMode === "auto" || parsed.touchMode === "on" || parsed.touchMode === "off"
            ? parsed.touchMode
            : undefined,
        immediateFollowUp:
          typeof parsed.immediateFollowUp === "boolean" ? parsed.immediateFollowUp : undefined,
        notifyEnabled:
          typeof parsed.notifyEnabled === "boolean" ? parsed.notifyEnabled : undefined,
        voiceMethod: parsed.voiceMethod === "whisper" ? "whisper" : "system",
        servers,
        activeServerId: typeof parsed.activeServerId === "string" ? parsed.activeServerId : null,
      },
      shellPrefs: {
        themePreference:
          parsed.themePreference === "light" ||
          parsed.themePreference === "dark" ||
          parsed.themePreference === "system"
            ? parsed.themePreference
            : undefined,
        themeId: typeof parsed.themeId === "string" ? parsed.themeId : undefined,
        localeOverride: typeof parsed.localeOverride === "string" ? parsed.localeOverride : undefined,
        touchMode:
          parsed.touchMode === "auto" || parsed.touchMode === "on" || parsed.touchMode === "off"
            ? parsed.touchMode
            : undefined,
        chatImmediateFollowUp:
          typeof parsed.chatImmediateFollowUp === "boolean"
            ? parsed.chatImmediateFollowUp
            : undefined,
        chatNotifyEnabled:
          typeof parsed.chatNotifyEnabled === "boolean" ? parsed.chatNotifyEnabled : undefined,
        hosts: Array.isArray(parsed.hosts)
          ? (parsed.hosts as Array<Record<string, unknown>>)
              .filter((h) => typeof h?.hostId === "string" && typeof h?.url === "string")
              .map((h) => ({
                hostId: String(h.hostId),
                displayName: typeof h.displayName === "string" ? h.displayName : String(h.url),
                url: String(h.url),
                enabled: h.enabled !== false,
              }))
          : undefined,
      },
    });

    const permissionMode =
      parsed.permissionMode === "on-request" ||
      parsed.permissionMode === "auto-edit" ||
      parsed.permissionMode === "never"
        ? parsed.permissionMode
        : "on-request";

    const rawSidebarWidth =
      typeof parsed.sidebarWidth === "number" && Number.isFinite(parsed.sidebarWidth)
        ? Math.round(Math.max(240, Math.min(520, parsed.sidebarWidth)))
        : 288;

    return {
      version: 1,
      onboarded: Boolean(parsed.onboarded) || unified.servers.length > 0,
      locale: normalizeNativeLocale(unified.locale),
      themeMode: unified.themeMode,
      themeId: normalizeNativeThemeId(unified.themeId),
      touchMode: unified.touchMode,
      immediateFollowUp: unified.immediateFollowUp,
      keepSplitSidebar: parsed.keepSplitSidebar !== false,
      sidebarWidth: rawSidebarWidth,
      notifyEnabled: unified.notifyEnabled,
      voiceMethod: unified.voiceMode === "whisper" ? "whisper" : "system",
      voiceModel: asString(parsed.voiceModel, "whisper-1"),
      permissionMode,
      selectedModelId: asString(parsed.selectedModelId, PRESET_MODELS[0]!.id),
      selectedEffortId: asString(parsed.selectedEffortId, "high"),
      fastMode: Boolean(parsed.fastMode),
      servers: unified.servers.map((s) => ({ id: s.id, name: s.name, url: s.url })),
      activeServerId: unified.activeServerId,
      pinnedKeys: Array.isArray(parsed.pinnedKeys)
        ? parsed.pinnedKeys.filter((k): k is string => typeof k === "string")
        : [],
      outbox: Array.isArray(parsed.outbox)
        ? (parsed.outbox as readonly PortableOutboxEntry[])
        : [],
    };
  } catch {
    return fallback;
  }
}

export function mapDecisionToServerApproval(
  decision: ChatValdiApprovalDecision,
): "accept" | "acceptForSession" | "decline" {
  if (decision === "decline") return "decline";
  if (decision === "approve-always" || decision === "approve-scoped") return "acceptForSession";
  return "accept";
}
