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
  readonly items: readonly MobileNativeChatTimelineItem[];
  readonly activeTodo?: ChatValdiResourceCard | null;
  readonly pendingInteraction?: {
    readonly rpcRequestId: string | number;
    readonly method: string;
    readonly model: ChatValdiInteractionModel;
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

const CODE_KEYWORDS = new Set([
  "import",
  "from",
  "export",
  "default",
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "class",
  "interface",
  "type",
  "extends",
  "implements",
  "new",
  "async",
  "await",
  "try",
  "catch",
  "finally",
  "throw",
  "true",
  "false",
  "null",
  "undefined",
  "struct",
  "enum",
  "func",
  "guard",
  "private",
  "public",
  "readonly",
  "void",
]);

export function tokenizeCodeLine(line: string, isDiff: boolean): ChatValdiCodeToken[] {
  if (isDiff) {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")) {
      return [{ text: line, role: "diff-meta" }];
    }
    if (line.startsWith("+")) {
      return [{ text: line, role: "diff-add" }];
    }
    if (line.startsWith("-")) {
      return [{ text: line, role: "diff-del" }];
    }
  }
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("# ")) {
    return [{ text: line, role: "comment" }];
  }

  const tokens: ChatValdiCodeToken[] = [];
  const pattern = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;
  let cursor = 0;
  let match = pattern.exec(line);
  while (match !== null) {
    if (match.index > cursor) {
      tokens.push({ text: line.slice(cursor, match.index), role: "plain" });
    }
    const word = match[0];
    const first = word[0] ?? "";
    if (first === '"' || first === "'" || first === "`") {
      tokens.push({ text: word, role: "string" });
    } else if (first >= "0" && first <= "9") {
      tokens.push({ text: word, role: "number" });
    } else if (CODE_KEYWORDS.has(word)) {
      tokens.push({ text: word, role: "keyword" });
    } else if (first >= "A" && first <= "Z") {
      tokens.push({ text: word, role: "type" });
    } else {
      tokens.push({ text: word, role: "plain" });
    }
    cursor = match.index + word.length;
    match = pattern.exec(line);
  }
  if (cursor < line.length) {
    tokens.push({ text: line.slice(cursor), role: "plain" });
  }
  return tokens;
}

export function tokenizeCodeBlock(code: string, language: string | null): readonly ChatValdiCodeToken[] {
  const isDiff = language === "diff" || language === "patch";
  const lines = code.split("\n");
  const out: ChatValdiCodeToken[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rowTokens = tokenizeCodeLine(lines[i] ?? "", isDiff);
    for (const t of rowTokens) {
      out.push(t);
    }
    if (i < lines.length - 1) {
      out.push({ text: "\n", role: "plain" });
    }
  }
  return out;
}

export function parseInlineRichSpans(text: string): readonly ChatValdiRichSpan[] {
  if (!text) return [{ text: "" }];
  const spans: ChatValdiRichSpan[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|\*[^*\s][^*]*\*|@[A-Za-z0-9_.-]+)/g;
  let cursor = 0;
  let match = pattern.exec(text);
  while (match !== null) {
    if (match.index > cursor) {
      spans.push({ text: text.slice(cursor, match.index) });
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      spans.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      spans.push({ text: token.slice(1, -1), code: true });
    } else if (token.startsWith("[") && match[2]) {
      const closeBracket = token.indexOf("](");
      const label = closeBracket > 1 ? token.slice(1, closeBracket) : match[2];
      spans.push({ text: label, linkHref: match[2] });
    } else if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      spans.push({ text: token.slice(1, -1), italic: true });
    } else if (token.startsWith("@") && token.length > 1) {
      spans.push({ text: token, mentionActorId: token.slice(1) });
    } else {
      spans.push({ text: token });
    }
    cursor = match.index + token.length;
    match = pattern.exec(text);
  }
  if (cursor < text.length) {
    spans.push({ text: text.slice(cursor) });
  }
  return spans.length > 0 ? spans : [{ text }];
}

export function markdownToValdiBlocks(markdown: string, keyPrefix: string): readonly ChatValdiDocBlock[] {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }

  const lines = normalized.split("\n");
  const blocks: ChatValdiDocBlock[] = [];
  let idx = 0;
  let blockSeq = 0;

  while (idx < lines.length) {
    const rawLine = lines[idx] ?? "";
    const trimmed = rawLine.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const langRaw = trimmed.slice(3).trim();
      const language = langRaw.length > 0 ? langRaw : null;
      idx += 1;
      const codeLines: string[] = [];
      while (idx < lines.length && !(lines[idx] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[idx] ?? "");
        idx += 1;
      }
      if (idx < lines.length) idx += 1;
      const code = codeLines.join("\n");
      blocks.push({
        kind: "code-fence",
        key: `${keyPrefix}-code-${blockSeq++}`,
        language,
        code,
        tokens: tokenizeCodeBlock(code, language),
      });
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: "divider", key: `${keyPrefix}-div-${blockSeq++}` });
      idx += 1;
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const depth = Math.min(6, Math.max(1, headingMatch[1]!.length)) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({
        kind: "heading",
        key: `${keyPrefix}-h-${blockSeq++}`,
        depth,
        spans: parseInlineRichSpans(headingMatch[2]!),
      });
      idx += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (idx < lines.length && (lines[idx] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[idx] ?? "").trim().replace(/^>\s?/, ""));
        idx += 1;
      }
      blocks.push({
        kind: "blockquote",
        key: `${keyPrefix}-quote-${blockSeq++}`,
        blocks: markdownToValdiBlocks(quoteLines.join("\n"), `${keyPrefix}-q${blockSeq}`),
      });
      continue;
    }

    const unorderedMatch = /^[-*+]\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(trimmed);
    const orderedMatch = /^(\d+)\.\s+(.+)$/.exec(trimmed);
    if (unorderedMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const start = orderedMatch ? Number(orderedMatch[1]) || 1 : 1;
      const listItems: ChatValdiListItem[] = [];
      while (idx < lines.length) {
        const candidate = (lines[idx] ?? "").trim();
        const uMatch = !ordered ? /^[-*+]\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(candidate) : null;
        const oMatch = ordered ? /^(\d+)\.\s+(.+)$/.exec(candidate) : null;
        if (!uMatch && !oMatch) break;
        const checked = uMatch && uMatch[1] !== undefined ? uMatch[1].toLowerCase() === "x" : null;
        const itemText = uMatch ? uMatch[2]! : oMatch![2]!;
        const itemKey = `${keyPrefix}-li-${blockSeq}-${listItems.length}`;
        listItems.push({
          key: itemKey,
          checked,
          blocks: [
            {
              kind: "paragraph",
              key: `${itemKey}-p`,
              spans: parseInlineRichSpans(itemText),
            },
          ],
        });
        idx += 1;
      }
      blocks.push({
        kind: "list",
        key: `${keyPrefix}-list-${blockSeq++}`,
        ordered,
        start,
        items: listItems,
      });
      continue;
    }

    const paragraphLines: string[] = [];
    while (idx < lines.length) {
      const candidate = lines[idx] ?? "";
      const cTrim = candidate.trim();
      if (
        !cTrim ||
        cTrim.startsWith("```") ||
        cTrim.startsWith(">") ||
        /^(#{1,6})\s+/.test(cTrim) ||
        /^[-*+]\s+/.test(cTrim) ||
        /^\d+\.\s+/.test(cTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cTrim)
      ) {
        break;
      }
      paragraphLines.push(cTrim);
      idx += 1;
    }
    blocks.push({
      kind: "paragraph",
      key: `${keyPrefix}-p-${blockSeq++}`,
      spans: parseInlineRichSpans(paragraphLines.join("\n")),
    });
  }

  return blocks;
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
    const candidates = [
      { id: "@AGENTS.md", label: "AGENTS.md", detail: "Workspace architecture & rules", icon: "file" as const },
      { id: "@package.json", label: "package.json", detail: "Workspace scripts & packages", icon: "file" as const },
      { id: "@design.md", label: "design.md", detail: "OpenCraft UI & density specification", icon: "file" as const },
      ...models.slice(0, 3).map((m) => ({
        id: `@${m.id}`,
        label: m.label,
        detail: m.description ?? "Model target",
        icon: "bot" as const,
      })),
    ].filter((item) => !q || item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q));
    if (candidates.length === 0) return null;
    return {
      kind: "mention",
      ariaLabel: "Mentions",
      heading: "Context & Models",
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

export function projectServerTurnsToTimeline(
  threadKey: string,
  turnsRaw: readonly unknown[],
  copy: NativeAppCopy,
): readonly MobileNativeChatTimelineItem[] {
  const out: MobileNativeChatTimelineItem[] = [];

  for (let tIdx = 0; tIdx < turnsRaw.length; tIdx += 1) {
    const turnObj = asRecord(turnsRaw[tIdx]);
    if (!turnObj) continue;
    const turnId = asString(turnObj.id, `turn-${tIdx}`);
    const status = asString(turnObj.status, "completed");
    const isRunning = status === "inProgress" || status === "running";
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
      out.push({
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
          out.push({
            kind: "user-message",
            key: `${threadKey}-${itemId}`,
            id: itemId,
            blocks: markdownToValdiBlocks(userText, `${threadKey}-${itemId}`),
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
          out.push({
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
      } else if (itemType === "agentMessage") {
        flushActivity(`a${iIdx}`);
        const msgText = asString(item.text);
        if (msgText) {
          lastAssistantText = msgText;
          out.push({
            kind: "assistant-text",
            key: `${threadKey}-${itemId}`,
            id: itemId,
            blocks: markdownToValdiBlocks(msgText, `${threadKey}-${itemId}`),
          });
        }
      }
    }

    flushActivity("end");

    if (isRunning && !lastAssistantText) {
      out.push({
        kind: "thinking-placeholder",
        key: `${threadKey}-${turnId}-thinking`,
        id: `${turnId}-thinking`,
        label: copy.chat.thinkingLabel,
      });
    } else if (!isRunning && lastAssistantText) {
      out.push({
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

    const themeMode =
      parsed.themeMode === "light" || parsed.themeMode === "dark" || parsed.themeMode === "system"
        ? parsed.themeMode
        : "system";
    const touchMode =
      parsed.touchMode === "auto" || parsed.touchMode === "on" || parsed.touchMode === "off"
        ? parsed.touchMode
        : "auto";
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
      onboarded: Boolean(parsed.onboarded),
      locale: normalizeNativeLocale(asString(parsed.locale, defaultLocale)),
      themeMode,
      themeId: normalizeNativeThemeId(asString(parsed.themeId, "porcelain")),
      touchMode,
      immediateFollowUp: parsed.immediateFollowUp !== false,
      keepSplitSidebar: parsed.keepSplitSidebar !== false,
      sidebarWidth: rawSidebarWidth,
      notifyEnabled: parsed.notifyEnabled !== false,
      voiceMethod: parsed.voiceMethod === "whisper" ? "whisper" : "system",
      voiceModel: asString(parsed.voiceModel, "whisper-1"),
      permissionMode,
      selectedModelId: asString(parsed.selectedModelId, PRESET_MODELS[0]!.id),
      selectedEffortId: asString(parsed.selectedEffortId, "high"),
      fastMode: Boolean(parsed.fastMode),
      servers,
      activeServerId: typeof parsed.activeServerId === "string" ? parsed.activeServerId : null,
      pinnedKeys: Array.isArray(parsed.pinnedKeys)
        ? parsed.pinnedKeys.filter((k): k is string => typeof k === "string")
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
