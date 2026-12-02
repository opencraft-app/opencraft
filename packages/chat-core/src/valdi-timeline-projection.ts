import {
  compileMarkdownToValdiBlocks,
  projectChatDocumentToValdiBlocks,
  tokenizeCodeForValdi,
  type ChatDocumentCompilerOptions,
  type ChatDocumentStreamingSession,
  type ValdiCodeToken,
  type ValdiCodeTokenRole,
  type ValdiDocBlock,
  type ValdiDocumentProjectionOptions,
  type ValdiListItemModel,
  type ValdiMentionDecoration,
  type ValdiRichSpan,
} from "@opencraft/chat-document";
import {
  deriveAgentActivityHeaderPresentation,
  isVisibleAgentActivityRow,
  resolveAgentActivityLayout,
  type AgentActivityContentUnit,
  type AgentActivityHeaderSummary,
  type AgentActivityRenderUnit,
  type ReasoningRenderUnit,
  type SubagentActivityRenderUnit,
} from "./agent-activity";
import { presentApprovalRequest, type ApprovalDetailRow } from "./approval-request";
import {
  formatAutomaticApprovalReviewTitle,
  isAutomaticApprovalReviewWarning,
} from "./automatic-approval-review";
import { presentAutomationUpdate } from "./automation-update";
import { compactionLabel, todoSummary, type ConversationDetailLevel } from "./conversation-presentation";
import { formatDuration } from "./format-duration";
import { deriveSubagentActivityPresentation, deriveSubagentActivitySummary } from "./subagent-activity";
import type {
  ApprovalTimelineBlock,
  AsyncQuestion,
  AutomaticApprovalReview,
  McpElicitationTimelineBlock,
  OptionPickerTimelineBlock,
  QuestionTimelineBlock,
  TextTimelineBlock,
  TimelineBlock,
  ToolCallTimelineBlock,
  UserInputQuestion,
  UserMessageTimelineBlock,
} from "./timeline";
import {
  extractToolCallContentParts,
  presentToolActivity,
  type ToolActivityIcon,
  type ToolActivityPresenterRegistry,
} from "./tool-activity";
import type { UserInputQuestionDraft } from "./request-user-input";
import { parseLeadingSlashCommand } from "./user-message";

export {
  compileMarkdownToValdiBlocks,
  projectChatDocumentToValdiBlocks,
  tokenizeCodeForValdi,
  type ValdiCodeToken,
  type ValdiCodeTokenRole,
  type ValdiDocBlock,
  type ValdiDocumentProjectionOptions,
  type ValdiListItemModel,
  type ValdiMentionDecoration,
  type ValdiRichSpan,
};

export type ValdiMessageAppearance =
  | "user-bubble"
  | "assistant-stream"
  | "im-incoming"
  | "im-outgoing";

export interface ValdiMessageReplyQuote {
  readonly author: string;
  readonly preview: string;
}

export interface ValdiMessageForwardedRecord {
  readonly id: string;
  readonly title: string;
  readonly summaryLines: readonly string[];
  readonly countLabel?: string;
}

export interface ValdiMessageMediaItem {
  readonly id: string;
  readonly src: string | null;
  readonly alt: string;
  readonly loading?: boolean;
}

export interface ValdiMessageAttachmentChip {
  readonly id: string;
  readonly kind: "file" | "context" | "comment" | "mcp";
  readonly label: string;
  readonly detail?: string;
  readonly target?: string | null;
}

export interface ValdiMessageStatusBadge {
  readonly label: string;
  readonly tone: "neutral" | "accent" | "warning" | "danger";
}

/**
 * Reusable L1 Chat Message ViewModel shared across:
 * - Ordinary 1v1 / group IM channels (`im-incoming`, `im-outgoing`)
 * - Agent conversation user prompts (`user-bubble`)
 * - Agent conversation assistant responses (`assistant-stream`)
 */
export interface ValdiChatMessageModel {
  readonly id: string;
  readonly appearance: ValdiMessageAppearance;
  readonly senderName?: string;
  readonly senderInitial?: string;
  readonly senderAvatarUrl?: string;
  readonly senderBadge?: string;
  readonly scheduledBadge?: string;
  readonly slashCommandName?: string;
  readonly replyQuote?: ValdiMessageReplyQuote;
  readonly forwardedRecord?: ValdiMessageForwardedRecord;
  readonly blocks: readonly ValdiDocBlock[];
  readonly collapsible?: {
    readonly collapsed: boolean;
    readonly toggleLabel: string;
  };
  readonly mediaItems?: readonly ValdiMessageMediaItem[];
  readonly attachments?: readonly ValdiMessageAttachmentChip[];
  readonly statusBadge?: ValdiMessageStatusBadge;
  readonly statusBadges?: readonly ValdiMessageStatusBadge[];
  readonly timestampText?: string;
  readonly copyText?: string;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly forkLabel?: string;
  readonly retryLabel?: string;
  readonly hasActionsSlot?: boolean;
}

function stripAnsiCodes(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/\u001B\[[0-9;]*[A-Za-z]/gu, "");
}

function pushAnsiToken(out: ValdiCodeToken[], text: string, role: ValdiCodeTokenRole): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.role === role) {
    out[out.length - 1] = { text: last.text + text, role };
  } else {
    out.push({ text, role });
  }
}

/**
 * Tokenizes terminal output containing ANSI CSI SGR color codes into ValdiCodeToken spans
 * while cleanly stripping non-color control sequences.
 */
export function tokenizeAnsiForValdi(raw: string): readonly ValdiCodeToken[] {
  if (!raw) return [];
  // eslint-disable-next-line no-control-regex
  const re = /\u001B\[([0-9;]*)([A-Za-z])/gu;
  const out: ValdiCodeToken[] = [];
  let role: ValdiCodeTokenRole = "plain";
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(raw)) !== null) {
    if (match.index > cursor) {
      pushAnsiToken(out, raw.slice(cursor, match.index), role);
    }
    if (match[2] === "m") {
      const codes = (match[1] ?? "")
        .split(";")
        .map((part) => (part.length === 0 ? 0 : Number.parseInt(part, 10)));
      for (const code of codes) {
        if (code === 0 || code === 39) {
          role = "plain";
        } else if (code === 31 || code === 91) {
          role = "diff-del";
        } else if (code === 32 || code === 92) {
          role = "diff-add";
        } else if (code === 33 || code === 93) {
          role = "number";
        } else if (code === 34 || code === 36 || code === 94 || code === 96) {
          role = "type";
        } else if (code === 35 || code === 95) {
          role = "keyword";
        } else if (code === 90 || code === 2) {
          role = "comment";
        }
      }
    }
    cursor = match.index + match[0].length;
  }

  if (cursor < raw.length) {
    pushAnsiToken(out, raw.slice(cursor), role);
  }
  return out;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function isSafeHtmlHref(href: string): boolean {
  const trimmed = href.trim();
  return /^(?:https?:\/\/|mailto:|file:\/\/|\/|#)/iu.test(trimmed);
}

function renderValdiSpansToHtml(spans: readonly ValdiRichSpan[]): string {
  return spans
    .map((span) => {
      let html = escapeHtml(span.text).replace(/\n/gu, "<br />");
      if (span.code) {
        html = `<code>${html}</code>`;
      }
      if (span.bold) {
        html = `<strong>${html}</strong>`;
      }
      if (span.italic) {
        html = `<em>${html}</em>`;
      }
      if (span.strikethrough) {
        html = `<del>${html}</del>`;
      }
      if (span.linkHref && isSafeHtmlHref(span.linkHref)) {
        html = `<a href="${escapeHtml(span.linkHref.trim())}">${html}</a>`;
      }
      return html;
    })
    .join("");
}

/**
 * Pure TypeScript serializer from `ValdiDocBlock[]` to semantic HTML for rich clipboard copy
 * (`text/html` alongside `text/plain`) when `timelineEngine === "valdi"`.
 */
export function renderValdiBlocksToHtml(blocks: readonly ValdiDocBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case "paragraph":
          return `<p>${renderValdiSpansToHtml(block.spans)}</p>`;
        case "heading":
          return `<h${block.depth}>${renderValdiSpansToHtml(block.spans)}</h${block.depth}>`;
        case "code-fence": {
          const langAttr = block.language ? ` class="language-${escapeHtml(block.language)}"` : "";
          return `<pre><code${langAttr}>${escapeHtml(block.code)}</code></pre>`;
        }
        case "blockquote":
          return `<blockquote>${renderValdiBlocksToHtml(block.blocks)}</blockquote>`;
        case "list": {
          const tag = block.ordered ? "ol" : "ul";
          const startAttr = block.ordered && block.start !== 1 ? ` start="${block.start}"` : "";
          const itemsHtml = block.items
            .map((item) => {
              const checkPrefix =
                item.checked === null
                  ? ""
                  : `<input type="checkbox" disabled${item.checked ? " checked" : ""} /> `;
              return `<li>${checkPrefix}${renderValdiBlocksToHtml(item.blocks)}</li>`;
            })
            .join("");
          return `<${tag}${startAttr}>${itemsHtml}</${tag}>`;
        }
        case "table": {
          const thHtml = block.header
            .map((cell, idx) => {
              const align = block.align[idx];
              const styleAttr = align ? ` style="text-align:${align}"` : "";
              return `<th${styleAttr}>${renderValdiSpansToHtml(cell)}</th>`;
            })
            .join("");
          const trsHtml = block.rows
            .map((row) => {
              const tds = row
                .map((cell, idx) => {
                  const align = block.align[idx];
                  const styleAttr = align ? ` style="text-align:${align}"` : "";
                  return `<td${styleAttr}>${renderValdiSpansToHtml(cell)}</td>`;
                })
                .join("");
              return `<tr>${tds}</tr>`;
            })
            .join("");
          return `<table><thead><tr>${thHtml}</tr></thead><tbody>${trsHtml}</tbody></table>`;
        }
        case "divider":
          return "<hr />";
        case "image":
          return isSafeHtmlHref(block.src)
            ? `<img src="${escapeHtml(block.src)}" alt="${escapeHtml(block.alt)}" />`
            : `<p>${escapeHtml(block.alt || block.src)}</p>`;
        case "embed":
          return `<pre><code>${escapeHtml(block.rawSource)}</code></pre>`;
      }
    })
    .join("\n");
}

function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const half = Math.floor(maxChars / 2);
  return `${text.slice(0, half)}\n… (${text.length - maxChars} chars omitted) …\n${text.slice(-half)}`;
}

function safeJsonPreview(value: unknown, maxChars = 2400): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return truncateMiddle(value, maxChars);
  try {
    return truncateMiddle(JSON.stringify(value, null, 2), maxChars);
  } catch {
    return String(value);
  }
}

export function projectUserMessageBlockToValdi(
  block: UserMessageTimelineBlock,
  options: {
    readonly collapsed?: boolean;
    readonly showCollapseToggle?: boolean;
    readonly showMoreLabel?: string;
    readonly showLessLabel?: string;
    readonly scheduledLabel?: string;
    readonly copyLabel?: string;
    readonly copiedLabel?: string;
    readonly timestampText?: string;
    readonly resolvedImageSources?: Readonly<Record<string, string | null>>;
    readonly session?: ChatDocumentStreamingSession;
  } = {},
): ValdiChatMessageModel {
  const scheduledMatch = /^\[Scheduled task\]\r?\n/u.exec(block.message);
  const cleanMessage = scheduledMatch ? block.message.slice(scheduledMatch[0].length) : block.message;
  const slashCommand = block.goal ? null : parseLeadingSlashCommand(cleanMessage);
  const slashCommandName = slashCommand ? `/${slashCommand.name}` : undefined;
  const bodySource = slashCommand ? slashCommand.args : cleanMessage;
  const docBlocks = bodySource
    ? compileMarkdownToValdiBlocks(bodySource, {
        dialect: "user-message",
        slotPrefix: `user-${block.id}`,
        session: options.session,
      })
    : [];

  const mediaItems: ValdiMessageMediaItem[] = [];
  const attachments: ValdiMessageAttachmentChip[] = [];

  let imgIdx = 0;
  for (const part of block.content) {
    if (part.type === "image" || part.type === "local-image") {
      const id = `${block.id}:img:${imgIdx++}`;
      const resolved =
        options.resolvedImageSources && part.source in options.resolvedImageSources
          ? options.resolvedImageSources[part.source] ?? null
          : /^(?:data:image\/|blob:|https?:\/\/)/iu.test(part.source)
            ? part.source
            : null;
      mediaItems.push({
        id,
        src: resolved,
        alt: part.detail ?? "Attached image",
        loading: resolved === null && part.type === "local-image",
      });
    } else if (part.type === "mention" || part.type === "skill") {
      attachments.push({
        id: `${block.id}:ref:${part.path || part.name}`,
        kind: "context",
        label: part.type === "skill" ? `$${part.name}` : `@${part.name}`,
        target: part.path || null,
      });
    }
  }

  for (const att of block.attachments) {
    if (att.type === "file") {
      const lineSuffix =
        att.startLine !== null
          ? att.endLine !== null && att.endLine !== att.startLine
            ? `:${att.startLine}-${att.endLine}`
            : `:${att.startLine}`
          : "";
      attachments.push({
        id: att.id,
        kind: "file",
        label: `${att.name}${lineSuffix}`,
        target: att.target,
      });
    } else if (att.type === "comment") {
      attachments.push({
        id: att.id,
        kind: "comment",
        label: att.label,
        detail: att.body ?? undefined,
        target: att.target,
      });
    } else if (att.type === "mcp-context") {
      attachments.push({
        id: att.id,
        kind: "mcp",
        label: att.label,
        detail: att.provider ?? undefined,
        target: att.target,
      });
    }
  }

  const statusBadges: ValdiMessageStatusBadge[] = [];
  const steer = block.steerEvidence;
  if (block.inputDelivery && block.inputDelivery.context === "unobserved") {
    const label =
      block.inputDelivery.execution === "running" || block.inputDelivery.execution === "unbound"
        ? "Received"
        : block.inputDelivery.execution === "interrupted"
          ? "Received; turn stopped"
          : "Received; turn ended";
    statusBadges.push({ label, tone: "neutral" });
  } else if (steer) {
    if (steer.evidence.value === "context-confirmed") {
      statusBadges.push({ label: "Input confirmed in task context", tone: "accent" });
    } else if (steer.admission.value === "accepted") {
      statusBadges.push({ label: "Accepted; context not yet confirmed", tone: "neutral" });
    } else if (steer.admission.value === "rejected" || steer.admission.value === "failed") {
      statusBadges.push({ label: "Input rejected", tone: "danger" });
    } else {
      statusBadges.push({ label: "Delivery unconfirmed", tone: "warning" });
    }
  } else if (block.deliveryStatus === "sending") {
    statusBadges.push({ label: "Sending…", tone: "neutral" });
  } else if (block.deliveryStatus === "not-sent") {
    statusBadges.push({ label: "Hook blocked this message", tone: "danger" });
  } else if (block.deliveryStatus === "failed") {
    statusBadges.push({ label: "Not sent", tone: "danger" });
  } else if (block.deliveryStatus === "unknown") {
    statusBadges.push({ label: "Delivery unconfirmed", tone: "warning" });
  } else if (block.messageKind === "steering") {
    if (block.steeringStatus === "pending") {
      statusBadges.push({ label: "Steering…", tone: "accent" });
    } else if (block.steeringStatus === "declined" || block.steeringStatus === "cancelled") {
      statusBadges.push({ label: "Steer skipped", tone: "warning" });
    }
  }

  if (block.goal) {
    statusBadges.push({ label: "Sent as goal", tone: "accent" });
  } else if (block.hookFeedback) {
    statusBadges.push({ label: "Hook feedback", tone: "neutral" });
  }
  if (block.reviewMode) {
    statusBadges.push({ label: "Review mode", tone: "accent" });
  }
  if (block.pullRequestFixMode) {
    statusBadges.push({ label: "PR fix", tone: "accent" });
  }
  if (block.autoResolveSync) {
    statusBadges.push({ label: "Auto resolve conflicts", tone: "neutral" });
  }
  if (block.commentCount > 0) {
    statusBadges.push({
      label: `${block.commentCount} ${block.commentCount === 1 ? "comment" : "comments"}`,
      tone: "neutral",
    });
  }

  const lineCount = bodySource.split("\n").length;
  const canCollapse = options.showCollapseToggle ?? (lineCount > 20 || bodySource.length > 1400);
  const isCollapsed = canCollapse ? (options.collapsed ?? true) : false;

  return {
    id: block.id,
    appearance: "user-bubble",
    senderName: block.sender?.loginName,
    scheduledBadge: scheduledMatch ? (options.scheduledLabel ?? "Scheduled task") : undefined,
    slashCommandName,
    blocks: docBlocks,
    collapsible: canCollapse
      ? {
          collapsed: isCollapsed,
          toggleLabel: isCollapsed
            ? (options.showMoreLabel ?? "Show more")
            : (options.showLessLabel ?? "Show less"),
        }
      : undefined,
    mediaItems: mediaItems.length > 0 ? mediaItems : undefined,
    attachments: attachments.length > 0 ? attachments : undefined,
    statusBadge: statusBadges[0],
    statusBadges: statusBadges.length > 0 ? statusBadges : undefined,
    timestampText: options.timestampText,
    copyText: block.message.length > 0 ? block.message : undefined,
    copyLabel: options.copyLabel ?? "Copy message",
    copiedLabel: options.copiedLabel ?? "Copied",
  };
}

export function projectAssistantTextBlockToValdi(
  block: TextTimelineBlock,
  options: {
    readonly session?: ChatDocumentStreamingSession;
    readonly compilerOptions?: ChatDocumentCompilerOptions;
    readonly showActions?: boolean;
    readonly copyText?: string;
    readonly copyLabel?: string;
    readonly copiedLabel?: string;
    readonly forkLabel?: string;
    readonly retryLabel?: string;
    readonly timestampText?: string;
    readonly hasActionsSlot?: boolean;
  } = {},
): ValdiChatMessageModel {
  const showText = (block.asyncQuestions?.length ?? 0) === 0;
  const blocks = showText
    ? compileMarkdownToValdiBlocks(block.text, {
        ...options.compilerOptions,
        streaming: block.streaming,
        dialect: "assistant",
        slotPrefix: `asst-${block.id}`,
        session: options.session,
      })
    : [];

  return {
    id: block.id,
    appearance: "assistant-stream",
    blocks,
    timestampText: options.showActions ? options.timestampText : undefined,
    copyText: options.showActions && options.copyText ? options.copyText : undefined,
    copyLabel: options.copyLabel ?? "Copy response",
    copiedLabel: options.copiedLabel ?? "Copied",
    forkLabel: options.showActions ? options.forkLabel : undefined,
    retryLabel: options.showActions ? options.retryLabel : undefined,
    hasActionsSlot: options.showActions && options.hasActionsSlot,
  };
}

// ---------------------------------------------------------------------------
// L1 Agent Activity & Tool Rows Projection
// ---------------------------------------------------------------------------

export interface ValdiActivityPatchFileItem {
  readonly key: string;
  readonly verb: string;
  readonly pathLabel: string;
  readonly targetPath: string;
  readonly additions: number;
  readonly deletions: number;
  readonly diffTokens?: readonly ValdiCodeToken[];
}

export interface ValdiActivitySubagentMember {
  readonly key: string;
  readonly threadId: string | null;
  readonly displayName: string;
  readonly status: "waiting" | "working" | "done" | "failed" | "unknown";
}

export interface ValdiActivityToolImageItem {
  readonly id: string;
  readonly src: string | null;
  readonly alt: string;
}

export type ValdiActivityRowModel =
  | {
      readonly kind: "command";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly command: string;
      readonly cwd: string | null;
      readonly exitCode: number | null;
      readonly startedAtMs: number | null;
      readonly turnInProgress: boolean;
      readonly durationLabel: string | null;
      readonly outputPreview: string | null;
      readonly rawOutput: string | null;
      readonly outputTokens?: readonly ValdiCodeToken[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "patch";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly files: readonly ValdiActivityPatchFileItem[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
    }
  | {
      readonly kind: "tool";
      readonly id: string;
      readonly icon: ToolActivityIcon;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly detail: string | null;
      readonly durationLabel: string | null;
      readonly inputPreview: string | null;
      readonly outputPreview: string | null;
      readonly errorText: string | null;
      readonly imageItems?: readonly ValdiActivityToolImageItem[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "subagent";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly actionLabel: string;
      readonly statusLabel: string;
      readonly prompt: string | null;
      readonly members: readonly ValdiActivitySubagentMember[];
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "reasoning";
      readonly id: string;
      readonly active: boolean;
      readonly title: string;
      readonly bodyBlocks: readonly ValdiDocBlock[];
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "worked-divider";
      readonly id: string;
      readonly label: string;
    };

export interface ValdiActivityGroupModel {
  readonly id: string;
  readonly standalone: boolean;
  readonly headerText: string | null;
  readonly icon: ToolActivityIcon | "thinking" | null;
  readonly running: boolean;
  readonly canExpand: boolean;
  readonly open: boolean;
  readonly rows: readonly ValdiActivityRowModel[];
}

export interface ValdiActivityUnitModel {
  readonly id: string;
  readonly phase: "before-final-answer" | "after-final-answer";
  readonly showOuterToggle: boolean;
  readonly outerOpen: boolean;
  readonly outerWorking: boolean;
  readonly outerHeaderLabel: string | null;
  readonly preToggleGroups: readonly ValdiActivityGroupModel[];
  readonly bodyGroups: readonly ValdiActivityGroupModel[];
  readonly inlineSubagentRow: Extract<ValdiActivityRowModel, { kind: "subagent" }> | null;
}

function summarizeHeaderParts(summary: AgentActivityHeaderSummary): string {
  if (summary.kind === "text") return summary.text;
  if (summary.parts.length === 0) return "Worked";
  return summary.parts
    .map((part, idx) => {
      const text = idx === 0 ? part.text : part.text.charAt(0).toLowerCase() + part.text.slice(1);
      if (idx === 0) return text;
      const sep = idx === summary.parts.length - 1 ? (summary.parts.length === 2 ? " and " : ", and ") : ", ";
      return `${sep}${text}`;
    })
    .join("");
}

function formatWorkedLabel(
  status: "working" | "worked" | "stopped" | undefined,
  durationMs: number | null,
  count: number,
  locale: string,
): string {
  if (status === "working") return "Working…";
  const dur = durationMs !== null ? formatDuration(durationMs, { locale }) : null;
  if (status === "stopped") {
    return dur ? `Stopped after ${dur}` : "Stopped";
  }
  if (dur) return `Worked for ${dur}`;
  if (count > 0) return `Completed ${count} ${count === 1 ? "step" : "steps"}`;
  return "Worked";
}

function patchVerb(kind: "add" | "modify" | "delete" | "unknown", state: string): string {
  if (state === "failed") return "Rejected";
  if (state === "interrupted") {
    return kind === "add" ? "Stopped creating" : kind === "delete" ? "Stopped deleting" : "Stopped editing";
  }
  if (state === "running") {
    return kind === "add" ? "Creating" : kind === "delete" ? "Deleting" : "Editing";
  }
  return kind === "add" ? "Created" : kind === "delete" ? "Deleted" : "Edited";
}

function summarizeReviewBadge(reviews: readonly AutomaticApprovalReview[]): {
  readonly badge: string | null;
  readonly warning: boolean;
} {
  if (reviews.length === 0) return { badge: null, warning: false };
  const latest = reviews[reviews.length - 1]!;
  return {
    badge: formatAutomaticApprovalReviewTitle(latest),
    warning: isAutomaticApprovalReviewWarning(latest),
  };
}

function collectRawToolImages(
  block: ToolCallTimelineBlock,
): readonly { readonly source: string; readonly alt: string }[] {
  const seen = new Set<string>();
  const out: { readonly source: string; readonly alt: string }[] = [];
  if (block.imagePaths) {
    for (const p of block.imagePaths) {
      if (p && !seen.has(p)) {
        seen.add(p);
        out.push({ source: p, alt: fileBasename(p) || "Viewed image" });
      }
    }
  }
  for (const part of extractToolCallContentParts(block)) {
    if (part.kind === "image" && part.source && !seen.has(part.source)) {
      seen.add(part.source);
      out.push({ source: part.source, alt: part.alt ?? (block.name || "Tool image") });
    }
  }
  return out;
}

export function collectAgentActivityImageSources(unit: AgentActivityRenderUnit): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const block of unit.blocks) {
    if (block.type !== "tool-call") continue;
    for (const img of collectRawToolImages(block)) {
      if (!/^(?:data:image\/|blob:|https?:\/\/)/iu.test(img.source) && !seen.has(img.source)) {
        seen.add(img.source);
        out.push(img.source);
      }
    }
  }
  return out;
}

interface CachedActivityRowEntry {
  readonly locale: string;
  readonly registryVersion: number;
  readonly row: ValdiActivityRowModel;
}

const settledActivityRowCache = new WeakMap<TimelineBlock, CachedActivityRowEntry>();

function isActivityBlockCacheable(block: TimelineBlock): boolean {
  switch (block.type) {
    case "command-execution":
    case "patch":
    case "subagent":
      return block.status === "complete" || block.status === "failed" || block.status === "interrupted";
    case "tool-call":
      return (
        (block.status === "complete" || block.status === "failed" || block.status === "interrupted") &&
        collectRawToolImages(block).length === 0
      );
    case "reasoning":
    case "text":
      return !block.streaming;
    default:
      return false;
  }
}

function projectBlockToActivityRow(
  block: TimelineBlock,
  registry: ToolActivityPresenterRegistry | undefined,
  locale: string,
  resolvedImageSources?: Readonly<Record<string, string | null>>,
): ValdiActivityRowModel | null {
  const registryVersion = registry ? registry.getSnapshot() : -1;
  const cacheable = isActivityBlockCacheable(block);
  if (cacheable) {
    const hit = settledActivityRowCache.get(block);
    if (hit && hit.locale === locale && hit.registryVersion === registryVersion) {
      return hit.row;
    }
  }

  let row: ValdiActivityRowModel | null = null;
  switch (block.type) {
    case "command-execution": {
      const pres = presentToolActivity(block, registry);
      const rawStripped = block.output ? stripAnsiCodes(block.output).trim() : "";
      const cleanOut = rawStripped.length > 0 ? truncateMiddle(rawStripped, 4000) : null;
      const ansiSource = block.output ? truncateMiddle(block.output.trim(), 4000) : "";
      const outputTokens =
        ansiSource.length > 0 && ansiSource.includes("\u001B[")
          ? tokenizeAnsiForValdi(ansiSource)
          : undefined;
      const review = summarizeReviewBadge(block.automaticApprovalReviews);
      row = {
        kind: "command",
        id: block.id,
        state: pres.state,
        summary: pres.summary,
        command: block.command,
        cwd: block.cwd,
        exitCode: block.exitCode,
        startedAtMs: block.startedAtMs,
        turnInProgress: block.turnInProgress,
        durationLabel: block.durationMs !== null ? formatDuration(block.durationMs, { locale }) : null,
        outputPreview: cleanOut,
        rawOutput: rawStripped.length > 0 ? truncateMiddle(rawStripped, 32_000) : null,
        outputTokens,
        reviewBadge: review.badge,
        reviewWarning: review.warning,
        canExpand: Boolean(block.command || cleanOut || block.historyDetail),
      };
      break;
    }
    case "patch": {
      const pres = presentToolActivity(block, registry);
      const review = summarizeReviewBadge(block.automaticApprovalReviews);
      row = {
        kind: "patch",
        id: block.id,
        state: pres.state,
        summary: pres.summary,
        reviewBadge: review.badge,
        reviewWarning: review.warning,
        files: block.changes.map((ch, idx) => ({
          key: `${block.id}:${ch.path}:${idx}`,
          verb: patchVerb(ch.kind, pres.state),
          pathLabel: ch.movePath ? `${ch.path} → ${ch.movePath}` : ch.path,
          targetPath: ch.movePath ?? ch.path,
          additions: ch.additions ?? 0,
          deletions: ch.deletions ?? 0,
          diffTokens:
            ch.unifiedDiff && ch.unifiedDiff.trim().length > 0
              ? tokenizeCodeForValdi(truncateMiddle(ch.unifiedDiff, 6000), "diff")
              : undefined,
        })),
      };
      break;
    }
    case "tool-call": {
      const pres = presentToolActivity(block, registry);
      const rawImages = collectRawToolImages(block);
      const imageItems: ValdiActivityToolImageItem[] = rawImages.map((img, idx) => {
        const resolved =
          resolvedImageSources && img.source in resolvedImageSources
            ? resolvedImageSources[img.source] ?? null
            : /^(?:data:image\/|blob:|https?:\/\/)/iu.test(img.source)
              ? img.source
              : null;
        return {
          id: `${block.id}:img:${idx}`,
          src: resolved,
          alt: img.alt,
        };
      });
      const inputPreview = block.kind === "image-view" ? null : safeJsonPreview(block.input, 1600);
      const outputPreview = block.kind === "image-view" ? null : safeJsonPreview(block.output, 2400);
      const review = summarizeReviewBadge(block.automaticApprovalReviews);
      row = {
        kind: "tool",
        id: block.id,
        icon: pres.icon,
        state: pres.state,
        summary: pres.summary,
        detail: pres.detail ?? block.toolSummary ?? block.progressText ?? null,
        durationLabel: block.durationMs !== null ? formatDuration(block.durationMs, { locale }) : null,
        inputPreview,
        outputPreview,
        errorText: block.errorMessage,
        imageItems: imageItems.length > 0 ? imageItems : undefined,
        reviewBadge: review.badge,
        reviewWarning: review.warning,
        canExpand:
          pres.canExpand ||
          imageItems.length > 0 ||
          Boolean(inputPreview || outputPreview || block.errorMessage || block.historyDetail),
      };
      break;
    }
    case "subagent": {
      const subPres = deriveSubagentActivityPresentation(block);
      const pres = presentToolActivity(block, registry);
      row = {
        kind: "subagent",
        id: block.id,
        state: pres.state,
        actionLabel: subPres.actionLabel,
        statusLabel: subPres.groupStatusLabel,
        prompt: block.prompt,
        members: subPres.agents.map((ag) => ({
          key: ag.threadId,
          threadId: ag.threadId,
          displayName: ag.displayName,
          status: ag.status,
        })),
        canExpand: Boolean(block.prompt || subPres.agents.length > 0),
      };
      break;
    }
    case "reasoning": {
      const bodyText = block.detail?.trim() || block.summary.trim();
      row = {
        kind: "reasoning",
        id: block.id,
        active: block.streaming,
        title: block.summary.trim() || (block.streaming ? "Thinking…" : "Thought"),
        bodyBlocks: bodyText ? compileMarkdownToValdiBlocks(bodyText, { slotPrefix: `rsn-${block.id}` }) : [],
        canExpand: Boolean(block.detail && block.detail.trim().length > 0),
      };
      break;
    }
    case "text": {
      row = {
        kind: "reasoning",
        id: block.id,
        active: block.streaming,
        title: block.text.split("\n")[0]?.slice(0, 96) || "Note",
        bodyBlocks: compileMarkdownToValdiBlocks(block.text, {
          streaming: block.streaming,
          slotPrefix: `act-txt-${block.id}`,
        }),
        canExpand: false,
      };
      break;
    }
    default:
      row = null;
      break;
  }

  if (cacheable && row !== null) {
    settledActivityRowCache.set(block, { locale, registryVersion, row });
  }
  return row;
}

export function projectSubagentGroupToValdi(unit: SubagentActivityRenderUnit): Extract<ValdiActivityRowModel, { kind: "subagent" }> {
  const summary = deriveSubagentActivitySummary(unit.blocks);
  const isRunning = summary.status === "working" || summary.status === "starting";
  const isFailed = summary.status === "failed";
  return {
    kind: "subagent",
    id: unit.id,
    state: isFailed ? "failed" : isRunning ? "running" : summary.status === "interrupted" ? "interrupted" : "completed",
    actionLabel: summary.actionLabel,
    statusLabel: summary.groupStatusLabel,
    prompt: unit.blocks.find((b) => b.prompt)?.prompt ?? null,
    members: summary.members,
    canExpand: summary.expandable || summary.members.length > 0,
  };
}

export function projectStandaloneReasoningToValdi(unit: ReasoningRenderUnit): Extract<ValdiActivityRowModel, { kind: "reasoning" }> {
  const bodySource = unit.presentation.content || unit.block.detail || "";
  return {
    kind: "reasoning",
    id: unit.id,
    active: unit.active,
    title: unit.presentation.header || (unit.active ? "Thinking…" : "Thought"),
    bodyBlocks: bodySource
      ? compileMarkdownToValdiBlocks(bodySource, {
          streaming: unit.active,
          slotPrefix: `rsn-${unit.id}`,
        })
      : [],
    canExpand: Boolean(bodySource.trim().length > 0),
  };
}

const MAX_OPEN_GROUP_ROWS = 80;
const WINDOW_HEAD_ROWS = 10;
const WINDOW_TAIL_ROWS = 70;

function projectWindowedGroupRows(
  groupId: string,
  blocks: readonly TimelineBlock[],
  registry: ToolActivityPresenterRegistry | undefined,
  locale: string,
  resolvedImageSources: Readonly<Record<string, string | null>> | undefined,
  pinnedBlockIds: ReadonlySet<string> | undefined,
  disableRowWindowing: boolean | undefined,
): readonly ValdiActivityRowModel[] {
  if (disableRowWindowing || blocks.length <= MAX_OPEN_GROUP_ROWS) {
    return blocks
      .map((b) => projectBlockToActivityRow(b, registry, locale, resolvedImageSources))
      .filter((r): r is ValdiActivityRowModel => r !== null);
  }

  const out: ValdiActivityRowModel[] = [];
  let omittedRun = 0;
  const tailStart = blocks.length - WINDOW_TAIL_ROWS;

  for (let idx = 0; idx < blocks.length; idx += 1) {
    const block = blocks[idx]!;
    const isPinned =
      pinnedBlockIds !== undefined &&
      (pinnedBlockIds.has(block.id) || block.sourceItemIds.some((id) => pinnedBlockIds.has(id)));
    const keep = idx < WINDOW_HEAD_ROWS || idx >= tailStart || isPinned;
    if (!keep) {
      omittedRun += 1;
      continue;
    }
    if (omittedRun > 0) {
      out.push({
        kind: "worked-divider",
        id: `${groupId}:omitted:${idx}`,
        label: `… ${omittedRun} earlier ${omittedRun === 1 ? "step" : "steps"} …`,
      });
      omittedRun = 0;
    }
    const projected = projectBlockToActivityRow(block, registry, locale, resolvedImageSources);
    if (projected !== null) {
      out.push(projected);
    }
  }
  return out;
}

function projectContentUnitsToGroups(
  units: readonly AgentActivityContentUnit[],
  collapsedById: Readonly<Record<string, boolean>>,
  registry: ToolActivityPresenterRegistry | undefined,
  detailLevel: ConversationDetailLevel,
  locale: string,
  resolvedImageSources?: Readonly<Record<string, string | null>>,
  forceExpandGroupIds?: ReadonlySet<string>,
  pinnedBlockIds?: ReadonlySet<string>,
  disableRowWindowing?: boolean,
): readonly ValdiActivityGroupModel[] {
  const groups: ValdiActivityGroupModel[] = [];
  for (const unit of units) {
    if (unit.type === "group" || (unit.type === "standalone" && unit.groupOrigin)) {
      const standalone = unit.type === "standalone";
      const header =
        unit.type === "group" ? deriveAgentActivityHeaderPresentation(unit, registry, detailLevel) : null;
      const visibleBlocks = (unit.type === "group" ? unit.blocks : [unit.block]).filter((b) =>
        isVisibleAgentActivityRow(b, registry, detailLevel),
      );
      const defaultCollapsed =
        unit.type === "group" ? unit.lifecycle.isActivitySliceClosed && !unit.lifecycle.inProgress : false;
      const forcedOpen = forceExpandGroupIds?.has(unit.id) ?? false;
      const isCollapsed = forcedOpen ? false : (collapsedById[unit.id] ?? defaultCollapsed);
      const open = standalone ? true : !isCollapsed;
      const rows = open
        ? projectWindowedGroupRows(
            unit.id,
            visibleBlocks,
            registry,
            locale,
            resolvedImageSources,
            pinnedBlockIds,
            disableRowWindowing,
          )
        : [];
      groups.push({
        id: unit.id,
        standalone,
        headerText: header ? summarizeHeaderParts(header.summary) : null,
        icon: header?.state === "thinking" ? "thinking" : (header?.icon ?? null),
        running: header?.active ?? false,
        canExpand: visibleBlocks.length > 0 && !standalone,
        open,
        rows,
      });
    } else if (unit.type === "reasoning") {
      const forcedOpen = forceExpandGroupIds?.has(unit.id) ?? false;
      const isCollapsed = forcedOpen ? false : (collapsedById[unit.id] ?? !unit.active);
      const bodySource = unit.presentation.content || unit.block.detail || "";
      const rsn: Extract<ValdiActivityRowModel, { kind: "reasoning" }> = isCollapsed
        ? {
            kind: "reasoning",
            id: unit.id,
            active: unit.active,
            title: unit.presentation.header || (unit.active ? "Thinking…" : "Thought"),
            bodyBlocks: [],
            canExpand: Boolean(bodySource.trim().length > 0),
          }
        : projectStandaloneReasoningToValdi(unit);
      groups.push({
        id: unit.id,
        standalone: true,
        headerText: rsn.title,
        icon: "thinking",
        running: unit.active,
        canExpand: rsn.canExpand,
        open: !isCollapsed,
        rows: [rsn],
      });
    } else if (unit.type === "worked-for") {
      const elapsedMs =
        unit.item.completedAtMs !== null
          ? Math.max(0, unit.item.completedAtMs - unit.item.startedAtMs)
          : null;
      const dur = elapsedMs !== null ? formatDuration(elapsedMs, { locale }) : null;
      groups.push({
        id: unit.id,
        standalone: true,
        headerText: null,
        icon: null,
        running: unit.item.status === "working",
        canExpand: false,
        open: true,
        rows: [
          {
            kind: "worked-divider",
            id: unit.id,
            label:
              unit.item.status === "working"
                ? "Working…"
                : unit.item.status === "stopped"
                  ? dur
                    ? `Stopped after ${dur}`
                    : "Stopped"
                  : dur
                    ? `Worked for ${dur}`
                    : "Worked",
          },
        ],
      });
    } else if (unit.type === "standalone") {
      const row = projectBlockToActivityRow(unit.block, registry, locale, resolvedImageSources);
      if (row) {
        groups.push({
          id: unit.id,
          standalone: true,
          headerText: null,
          icon: null,
          running: false,
          canExpand: false,
          open: true,
          rows: [row],
        });
      }
    }
  }
  return groups;
}

export function projectAgentActivityUnitToValdi(
  unit: AgentActivityRenderUnit,
  options: {
    readonly persistedCollapsed?: boolean;
    readonly innerCollapsedById?: Readonly<Record<string, boolean>>;
    readonly registry?: ToolActivityPresenterRegistry;
    readonly detailLevel?: ConversationDetailLevel;
    readonly locale?: string;
    readonly resolvedImageSources?: Readonly<Record<string, string | null>>;
    readonly forceExpandGroupIds?: ReadonlySet<string>;
    readonly pinnedBlockIds?: ReadonlySet<string>;
    readonly disableRowWindowing?: boolean;
  } = {},
): ValdiActivityUnitModel {
  const locale = options.locale ?? "en";
  const detailLevel = options.detailLevel ?? "STEPS_COMMANDS";
  const innerCollapsed = options.innerCollapsedById ?? {};
  const layout = resolveAgentActivityLayout(unit, options.persistedCollapsed);
  const open = !layout.isCollapsed;
  const staticWork = unit.contentUnits.find((c) => c.type === "worked-for");
  const staticHeader =
    !layout.showToggle &&
    unit.inlineSubagentActivity === null &&
    unit.contentUnits.every((c) => c.type === "worked-for") &&
    (staticWork?.type !== "worked-for" || staticWork.item.status !== "working") &&
    (unit.workedDurationMs !== null ||
      (staticWork?.type === "worked-for" && staticWork.item.status !== "working"));

  const visibleUnits = staticHeader ? [] : open ? layout.visibleUnits : layout.persistentUnits;
  const workItem = staticHeader
    ? staticWork?.type === "worked-for"
      ? staticWork.item
      : null
    : layout.workedForItem;

  const outerWorking = workItem?.status === "working" || (!layout.showToggle && unit.status === "streaming");
  const outerHeaderLabel =
    layout.showToggle || staticHeader
      ? formatWorkedLabel(workItem?.status, unit.workedDurationMs, layout.collapsedItemCount, locale)
      : null;

  return {
    id: unit.id,
    phase: unit.phase,
    showOuterToggle: layout.showToggle,
    outerOpen: open,
    outerWorking,
    outerHeaderLabel,
    preToggleGroups: projectContentUnitsToGroups(
      layout.preToggleUnits,
      innerCollapsed,
      options.registry,
      detailLevel,
      locale,
      options.resolvedImageSources,
      options.forceExpandGroupIds,
      options.pinnedBlockIds,
      options.disableRowWindowing,
    ),
    bodyGroups: projectContentUnitsToGroups(
      visibleUnits,
      innerCollapsed,
      options.registry,
      detailLevel,
      locale,
      options.resolvedImageSources,
      options.forceExpandGroupIds,
      options.pinnedBlockIds,
      options.disableRowWindowing,
    ),
    inlineSubagentRow:
      open && unit.inlineSubagentActivity ? projectSubagentGroupToValdi(unit.inlineSubagentActivity) : null,
  };
}

function fileBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/gu, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

// ---------------------------------------------------------------------------
// L1 Resource / Status Card Projection (turn-diff, plan, todo, compaction, error, etc.)
// ---------------------------------------------------------------------------

export type ValdiResourceCardModel =
  | {
      readonly kind: "turn-diff";
      readonly id: string;
      readonly headerTitle: string;
      readonly additions: number;
      readonly deletions: number;
      readonly statsAvailable: boolean;
      readonly canReview?: boolean;
      readonly viewChangesLabel?: string;
      readonly maxVisibleFiles?: number;
      readonly showMoreFilesLabel?: string;
      readonly collapseFilesLabel?: string;
      readonly files: readonly {
        readonly path: string;
        readonly additions: number;
        readonly deletions: number;
      }[];
      readonly diffTokens?: readonly ValdiCodeToken[];
    }
  | {
      readonly kind: "plan";
      readonly id: string;
      readonly title: string;
      readonly completed: boolean;
      readonly rawText: string;
      readonly isLong?: boolean;
      readonly streamingLabel?: string;
      readonly copyLabel?: string;
      readonly copiedLabel?: string;
      readonly downloadLabel?: string;
      readonly expandLabel?: string;
      readonly collapseLabel?: string;
      readonly blocks: readonly ValdiDocBlock[];
    }
  | {
      readonly kind: "todo";
      readonly id: string;
      readonly summaryLabel: string;
      readonly explanation: string | null;
      readonly compact?: boolean;
      readonly entries: readonly {
        readonly id: string;
        readonly text: string;
        readonly status: "pending" | "in-progress" | "complete";
      }[];
    }
  | {
      readonly kind: "compaction";
      readonly id: string;
      readonly label: string;
      readonly completed: boolean;
    }
  | {
      readonly kind: "error";
      readonly id: string;
      readonly message: string;
      readonly streamingNotice: boolean;
      readonly canRetry: boolean;
      readonly retryLabel?: string;
    }
  | {
      readonly kind: "automation";
      readonly id: string;
      readonly title: string;
      readonly subtitle: string;
      readonly canOpen: boolean;
    }
  | {
      readonly kind: "transcript";
      readonly id: string;
      readonly entries: readonly { readonly speaker: string; readonly text: string }[];
    }
  | {
      readonly kind: "image";
      readonly id: string;
      readonly src: string | null;
      readonly alt: string;
      readonly status: string;
    };

export function projectTimelineResourceBlockToValdi(
  block: TimelineBlock,
  options: {
    readonly canRetry?: boolean;
    readonly retryLabel?: string;
    readonly errorMessageOverride?: string;
    readonly canOpenAutomation?: boolean;
    readonly canReviewTurnDiff?: boolean;
    readonly viewChangesLabel?: string;
    readonly showMoreFilesLabel?: string;
    readonly collapseFilesLabel?: string;
    readonly planStreamingLabel?: string;
    readonly planCopyLabel?: string;
    readonly planCopiedLabel?: string;
    readonly planDownloadLabel?: string;
    readonly planExpandLabel?: string;
    readonly planCollapseLabel?: string;
    readonly compactTodo?: boolean;
  } = {},
): ValdiResourceCardModel | null {
  switch (block.type) {
    case "turn-diff": {
      const count = block.files.length;
      const headerTitle =
        count === 1
          ? `Edited ${fileBasename(block.files[0]!.path)}`
          : count > 1
            ? `Edited ${count} files`
            : "Edited files";
      const hiddenCount = Math.max(0, count - 3);
      return {
        kind: "turn-diff",
        id: block.id,
        headerTitle,
        additions: block.additions,
        deletions: block.deletions,
        statsAvailable: block.statsAvailable !== false,
        canReview: Boolean(options.canReviewTurnDiff),
        viewChangesLabel: options.viewChangesLabel ?? "View changes",
        maxVisibleFiles: 3,
        showMoreFilesLabel:
          options.showMoreFilesLabel ??
          (hiddenCount > 0 ? `Show ${hiddenCount} more ${hiddenCount === 1 ? "file" : "files"}` : undefined),
        collapseFilesLabel: options.collapseFilesLabel ?? "Show fewer files",
        files: block.files,
        diffTokens:
          block.unifiedDiff && block.unifiedDiff.trim().length > 0
            ? tokenizeCodeForValdi(truncateMiddle(block.unifiedDiff, 8000), "diff")
            : undefined,
      };
    }
    case "plan": {
      const isLong = block.text.split("\n").length > 14 || block.text.length > 900;
      return {
        kind: "plan",
        id: block.id,
        title: block.title?.trim() || "Plan",
        completed: block.completed,
        rawText: block.text,
        isLong,
        streamingLabel: block.completed ? undefined : (options.planStreamingLabel ?? "Writing plan…"),
        copyLabel: options.planCopyLabel ?? "Copy plan",
        copiedLabel: options.planCopiedLabel ?? "Copied",
        downloadLabel: options.planDownloadLabel ?? "Download plan",
        expandLabel: options.planExpandLabel ?? "Expand plan",
        collapseLabel: options.planCollapseLabel ?? "Collapse",
        blocks: compileMarkdownToValdiBlocks(block.text, {
          streaming: !block.completed,
          slotPrefix: `plan-${block.id}`,
        }),
      };
    }
    case "todo":
      return {
        kind: "todo",
        id: block.id,
        summaryLabel: block.entries.length > 0 ? todoSummary(block) : "Tasks",
        explanation: block.explanation,
        compact: options.compactTodo,
        entries: block.entries,
      };
    case "compaction":
      return {
        kind: "compaction",
        id: block.id,
        label: compactionLabel(block),
        completed: block.completed,
      };
    case "error":
      return {
        kind: "error",
        id: block.id,
        message: options.errorMessageOverride ?? block.message,
        streamingNotice: block.recovery === "automatic",
        canRetry: Boolean(options.canRetry && block.recovery !== "automatic"),
        retryLabel: options.retryLabel ?? "Continue",
      };
    case "auto-review-interruption-warning":
      return {
        kind: "error",
        id: block.id,
        message: `${block.message}: ${block.detail}`,
        streamingNotice: false,
        canRetry: false,
      };
    case "automation-update": {
      const pres = presentAutomationUpdate(block);
      return {
        kind: "automation",
        id: block.id,
        title: pres.title,
        subtitle: pres.subtitle,
        canOpen: Boolean(pres.canOpen && options.canOpenAutomation),
      };
    }
    case "realtime-transcript":
      return {
        kind: "transcript",
        id: block.id,
        entries: block.entries.map((e) => ({
          speaker: e.role === "user" ? "You" : "Assistant",
          text: e.text,
        })),
      };
    case "image":
      return {
        kind: "image",
        id: block.id,
        src: block.uri,
        alt: block.alt ?? "Generated image",
        status: block.status,
      };
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// L1 Interaction Card Projection (Approval, Question, OptionPicker, AsyncQuestion)
// ---------------------------------------------------------------------------

export type ValdiInteractionCardModel =
  | {
      readonly kind: "approval";
      readonly id: string;
      readonly requestId: string;
      readonly identityLabel: "Terminal" | "Internet access" | "Edit files" | "Ask permission";
      readonly title: string;
      readonly commandSubtitle: string | null;
      readonly description: string | null;
      readonly details: readonly ApprovalDetailRow[];
      readonly state: "pending" | "accepted" | "declined" | "cancelled";
      readonly disabled: boolean;
      readonly submitting: boolean;
      readonly error: string | null;
      readonly allowOnce: boolean;
      readonly allowDeny: boolean;
      readonly allowAlways: boolean;
      readonly approveLabel: string;
      readonly scopedLabel: string | null;
      readonly leadingNetworkLabel: string | null;
    }
  | {
      readonly kind: "question";
      readonly id: string;
      readonly requestId: string;
      readonly state: "pending" | "answered" | "cancelled";
      readonly stepLabel: string | null;
      readonly header: string | null;
      readonly prompt: string;
      readonly detail: string | null;
      readonly multiSelect: boolean;
      readonly options: readonly {
        readonly id: string;
        readonly label: string;
        readonly description: string | null;
        readonly selected: boolean;
      }[];
      readonly allowOther: boolean;
      readonly otherValue: string;
      readonly canGoBack: boolean;
      readonly isLastQuestion: boolean;
      readonly submitLabel: string;
      readonly disabled: boolean;
      readonly submitting: boolean;
      readonly error: string | null;
      readonly settledSummary: string | null;
    }
  | {
      readonly kind: "async-question";
      readonly id: string;
      readonly titleBlocks: readonly ValdiDocBlock[];
      readonly options: readonly { readonly index: number; readonly label: string; readonly selected: boolean }[];
      readonly otherText: string;
      readonly state: "pending" | "answered" | "expired";
      readonly queued: boolean;
      readonly submitting: boolean;
      readonly answeredValue: string | null;
      readonly error: string | null;
      readonly canAnswer: boolean;
    };

export function projectApprovalBlockToValdi(
  block: ApprovalTimelineBlock,
  status: {
    readonly disabled?: boolean;
    readonly submitting?: boolean;
    readonly error?: string | null;
  } = {},
): Extract<ValdiInteractionCardModel, { kind: "approval" }> {
  const pres = presentApprovalRequest(block);
  return {
    kind: "approval",
    id: block.id,
    requestId: block.requestId,
    identityLabel: pres.identityLabel,
    title: pres.title,
    commandSubtitle: pres.subtitle,
    description: pres.description,
    details: pres.details,
    state: block.state,
    disabled: Boolean(status.disabled),
    submitting: Boolean(status.submitting),
    error: status.error ?? null,
    allowOnce: pres.allowOnce,
    allowDeny: pres.allowDeny,
    allowAlways: pres.allowAlways,
    approveLabel: pres.approveLabel,
    scopedLabel: pres.allowSession && pres.scopedApproval ? pres.scopedApproval.label : null,
    leadingNetworkLabel: pres.leadingApproval?.label ?? null,
  };
}

export function projectQuestionBlockToValdi(
  block: QuestionTimelineBlock,
  state: {
    readonly questionIndex: number;
    readonly draft: UserInputQuestionDraft | undefined;
    readonly disabled?: boolean;
    readonly submitting?: boolean;
    readonly error?: string | null;
  },
): Extract<ValdiInteractionCardModel, { kind: "question" }> | null {
  const q: UserInputQuestion | undefined =
    block.questions[state.questionIndex] ?? block.questions[0];
  if (!q) return null;
  const selectedIds = new Set(
    q.multiSelect
      ? (state.draft?.selectedOptionIds ?? [])
      : state.draft?.selectedOptionId
        ? [state.draft.selectedOptionId]
        : [],
  );
  const confirmedSummary =
    block.state === "answered"
      ? block.questions
          .flatMap((item) => item.confirmedAnswer ?? [])
          .filter(Boolean)
          .join(", ") || "Answered"
      : block.state === "cancelled"
        ? "Skipped"
        : null;
  const isLast = state.questionIndex >= block.questions.length - 1;
  return {
    kind: "question",
    id: block.id,
    requestId: block.requestId,
    state: block.state,
    stepLabel:
      block.questions.length > 1 ? `${state.questionIndex + 1} / ${block.questions.length}` : null,
    header: q.header,
    prompt: q.prompt,
    detail: q.detail ?? null,
    multiSelect: Boolean(q.multiSelect),
    options: q.options.map((opt) => ({
      id: opt.id,
      label: opt.label,
      description: opt.description,
      selected: selectedIds.has(opt.id),
    })),
    allowOther: q.isOther,
    otherValue: state.draft?.freeformText ?? "",
    canGoBack: state.questionIndex > 0,
    isLastQuestion: isLast,
    submitLabel: isLast ? (q.intent?.approve ?? "Submit") : "Next",
    disabled: Boolean(state.disabled),
    submitting: Boolean(state.submitting),
    error: state.error ?? null,
    settledSummary: confirmedSummary,
  };
}

export function projectOptionPickerBlockToValdi(
  block: OptionPickerTimelineBlock,
  state: {
    readonly selectedIds: ReadonlySet<string>;
    readonly allowOther?: boolean;
    readonly otherValue?: string;
    readonly disabled?: boolean;
    readonly submitting?: boolean;
    readonly error?: string | null;
  },
): Extract<ValdiInteractionCardModel, { kind: "question" }> {
  return {
    kind: "question",
    id: block.id,
    requestId: block.requestId,
    state: block.state,
    stepLabel: null,
    header: null,
    prompt: block.question,
    detail: null,
    multiSelect: block.allowMultiple,
    options: block.options.map((opt) => ({
      id: opt.id,
      label: opt.label,
      description: opt.description,
      selected: state.selectedIds.has(opt.id) || state.selectedIds.has(opt.label),
    })),
    allowOther: state.allowOther ?? true,
    otherValue: state.otherValue ?? "",
    canGoBack: false,
    isLastQuestion: true,
    submitLabel: block.submitLabel ?? "Confirm",
    disabled: Boolean(state.disabled),
    submitting: Boolean(state.submitting),
    error: state.error ?? null,
    settledSummary: block.state === "answered" ? "Selected" : block.state === "cancelled" ? "Skipped" : null,
  };
}

export function projectAsyncQuestionToValdi(
  question: AsyncQuestion,
  state: {
    readonly status: "pending" | "answered" | "expired";
    readonly answeredValue?: string | null;
    readonly queued?: boolean;
    readonly submitting?: boolean;
    readonly selectedIndex: number | null;
    readonly otherText: string;
    readonly error?: string | null;
    readonly canAnswer: boolean;
  },
): Extract<ValdiInteractionCardModel, { kind: "async-question" }> {
  return {
    kind: "async-question",
    id: question.id,
    titleBlocks: compileMarkdownToValdiBlocks(question.title, { slotPrefix: `aq-${question.id}` }),
    options: question.options.map((label, index) => ({
      index,
      label,
      selected: state.selectedIndex === index,
    })),
    otherText: state.otherText,
    state: state.status,
    queued: Boolean(state.queued),
    submitting: Boolean(state.submitting),
    answeredValue: state.answeredValue ?? null,
    error: state.error ?? null,
    canAnswer: state.canAnswer,
  };
}

export function isElicitationFallbackBlock(block: TimelineBlock): block is McpElicitationTimelineBlock {
  return block.type === "elicitation";
}
