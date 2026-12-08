import {
  type AsyncQuestion,
  type AttachedInteractionTimelineBlock,
  type ConversationDetailLevel,
  type TimelineSnapshot,
  type ToolActivityPresenterRegistry,
  type TurnDiffTimelineBlock,
  type TurnId,
  type UserInputQuestionDraft,
  assistantMessageActions,
  createTimelineTurnGrouper,
  createTimelineTurnPresentationPlan,
  createUserInputQuestionDrafts,
  deriveAsyncQuestionPresentation,
  isTimelineTurnSettled,
  presentApprovalRequest,
} from "@opencraft/chat-core";
import {
  projectAgentActivityUnitToValdi,
  projectApprovalBlockToValdi,
  projectAssistantTextBlockToValdi,
  projectAsyncQuestionToValdi,
  projectOptionPickerBlockToValdi,
  projectQuestionBlockToValdi,
  projectStandaloneReasoningToValdi,
  projectSubagentGroupToValdi,
  projectTimelineResourceBlockToValdi,
  projectUserMessageBlockToValdi,
} from "@opencraft/chat-core/valdi-timeline-projection";
import { ChatDocumentStreamingSession } from "@opencraft/chat-document";
import { resolveStandardChatResource, writeTextToClipboard } from "@opencraft/chat-render-web";
import {
  isMobileContainerEvent,
  resolveMobileContainerTransport,
  type MobileContainerRequest,
} from "@opencraft/client-product/mobile-container";
import {
  composerDocumentToPlainText,
  composerTrailingControls,
  encodeComposerTarget,
  reasoningCapability,
  resolveComposerFollowUpAction,
  resolveModelSelection,
  resolveReasoningEffort,
  shouldSearchComposerCatalog,
  type ComposerAttachment,
  type ComposerCatalog,
  type ComposerController,
  type ComposerFollowUpAction,
  type ComposerSubmissionSettlement,
  type SubmitIntent,
} from "@opencraft/composer-core";
import {
  ComposerTextProjectionSession,
  queryComposerTrigger,
  type ComposerTriggerMatch,
} from "@opencraft/composer-core/text-projection";
import {
  catalogSuggestion,
  compactModelLabel,
  displayPermissionDescription,
  displayPermissionLabel,
  hasPermissionProfileChoices,
  localCommandSuggestions,
  modelEffortLabel,
  readableModelIdentifier,
  useConversationReferences,
  type AttachmentResolver,
  type ComposerAgentModelGroup,
  type ComposerEffectiveSelections,
  type ComposerModelOption,
  type ComposerQueuedSubmissionPresentation,
  type ComposerSelectionCatalog,
  type ComposerShortcutCommand,
  type Suggestion,
} from "@opencraft/composer-editor";
import {
  suggestionIconName,
  suggestionToAtomicInline,
  useValdiModelPickerModel,
} from "@opencraft/composer-editor/valdi-composer";
import { isTouchPresentation, subscribeTouchPresentation } from "@opencraft/design-system-web/input-presentation";
import type {
  ChatValdiApprovalDecision,
  ChatValdiInteractionModel,
  ChatValdiResourceCard,
  ComposerAttachmentCardItem,
  ComposerContextChipItem,
  ComposerFocusCommand,
  ComposerInlineTokenSpan,
  ComposerPermissionItem,
  ComposerServerQueuedItem,
  ComposerSuggestionItem,
  ComposerSuggestionsViewModel,
  MobileNativeChatComposerData,
  MobileNativeChatHeaderModel,
  MobileNativeChatLabels,
  MobileNativeChatSurfaceProps,
  MobileNativeChatTimelineItem,
} from "@opencraft/design-system-web/valdi";
import { useIntl } from "@opencraft/i18n/react";
import {
  type ChangeEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  DEFAULT_TOOL_ACTIVITY_PRESENTERS,
  type ConversationInteractionAction,
} from "../components/conversation-renderers/render-contexts";
import {
  interactionDraftIdentity,
  type InteractionDraftStore,
} from "../components/conversation-renderers/interaction/interaction-drafts";
import { formatConversationSentTimestamp } from "../components/conversation/message-timestamp";
import { useShellPresentation } from "../components/shell-presentation";
import { mobileContainer } from "./mobile-container";
import { useMobileNativeChatEnabled } from "./use-mobile-native-chat";

const DEFAULT_TURN_WINDOW = 24;
const TURN_WINDOW_STEP = 24;

let nextNativeChatSessionSequence = 0;

export interface MobileNativeChatStageRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CachedNativeTurnProjection {
  readonly cacheKey: string;
  readonly items: readonly MobileNativeChatTimelineItem[];
  readonly diffs: readonly (readonly [string, TurnDiffTimelineBlock])[];
}

export interface MobileNativeChatProjectionInput {
  readonly timeline: TimelineSnapshot | null;
  readonly turnLimit?: number;
  readonly readOnlyTurnIds?: ReadonlySet<string>;
  readonly continuableTurnId?: TurnId | null;
  readonly canForkTurn?: boolean;
  readonly canReviewTurnDiff?: boolean;
  readonly detailLevel?: ConversationDetailLevel;
  readonly locale?: string;
  readonly toolRegistry?: ToolActivityPresenterRegistry;
  readonly streamingSessions?: Map<string, ChatDocumentStreamingSession>;
  readonly settledTurnCache?: WeakMap<object, CachedNativeTurnProjection>;
  readonly asyncQuestionDrafts?: Readonly<
    Record<string, { readonly selectedIndex: number | null; readonly otherText: string }>
  >;
  readonly asyncQuestionSubmittingIds?: ReadonlySet<string>;
  readonly asyncQuestionErrors?: Readonly<Record<string, string>>;
  readonly queuedAsyncQuestionIds?: ReadonlySet<string>;
  readonly canAnswerAsyncQuestions?: boolean;
  readonly intl: ReturnType<typeof useIntl>;
}

export interface MobileNativeChatProjectionResult {
  readonly items: readonly MobileNativeChatTimelineItem[];
  readonly activeTodo: ChatValdiResourceCard | null;
  readonly hasHiddenLocalTurns: boolean;
  readonly turnDiffBlocksById: ReadonlyMap<string, TurnDiffTimelineBlock>;
  readonly asyncQuestionsById: ReadonlyMap<string, AsyncQuestion>;
}

const turnGrouperBySettledCache = new WeakMap<
  WeakMap<object, CachedNativeTurnProjection>,
  ReturnType<typeof createTimelineTurnGrouper>
>();

function resolveTurnGrouper(
  settledTurnCache?: WeakMap<object, CachedNativeTurnProjection>,
): ReturnType<typeof createTimelineTurnGrouper> {
  if (!settledTurnCache) {
    return createTimelineTurnGrouper();
  }
  let grouper = turnGrouperBySettledCache.get(settledTurnCache);
  if (!grouper) {
    grouper = createTimelineTurnGrouper();
    turnGrouperBySettledCache.set(settledTurnCache, grouper);
  }
  return grouper;
}

export function projectTimelineForMobileNativeChat({
  timeline,
  turnLimit = DEFAULT_TURN_WINDOW,
  readOnlyTurnIds,
  continuableTurnId,
  canForkTurn = false,
  canReviewTurnDiff = false,
  detailLevel = "STEPS_PROSE",
  locale = "en-US",
  toolRegistry = DEFAULT_TOOL_ACTIVITY_PRESENTERS,
  streamingSessions,
  settledTurnCache,
  asyncQuestionDrafts,
  asyncQuestionSubmittingIds,
  asyncQuestionErrors,
  queuedAsyncQuestionIds,
  canAnswerAsyncQuestions = false,
  intl,
}: MobileNativeChatProjectionInput): MobileNativeChatProjectionResult {
  const turnDiffBlocksById = new Map<string, TurnDiffTimelineBlock>();
  const asyncQuestionsById = new Map<string, AsyncQuestion>();
  if (!timeline || timeline.frames.length === 0) {
    return {
      items: [],
      activeTodo: null,
      hasHiddenLocalTurns: false,
      turnDiffBlocksById,
      asyncQuestionsById,
    };
  }

  const grouper = resolveTurnGrouper(settledTurnCache);
  const allTurns = grouper(timeline);
  if (allTurns.length === 0) {
    return {
      items: [],
      activeTodo: null,
      hasHiddenLocalTurns: false,
      turnDiffBlocksById,
      asyncQuestionsById,
    };
  }

  const asyncPresentation = deriveAsyncQuestionPresentation(timeline);
  const safeLimit = Math.max(1, turnLimit);
  const startIndex = Math.max(0, allTurns.length - safeLimit);
  const visibleTurns = startIndex > 0 ? allTurns.slice(startIndex) : allTurns;
  const items: MobileNativeChatTimelineItem[] = [];
  let latestActiveTodo: ChatValdiResourceCard | null = null;

  const copyLabel = intl.formatMessage({ id: "chat.message.copy", defaultMessage: "Copy message" });
  const copiedLabel = intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" });
  const retryLabel = intl.formatMessage({ id: "chat.continueResponse", defaultMessage: "Continue" });
  const viewChangesLabel = intl.formatMessage({
    id: "chat.timeline.viewChanges",
    defaultMessage: "View changes",
  });
  const collapseFilesLabel = intl.formatMessage({
    id: "chat.timeline.showFewerFiles",
    defaultMessage: "Show fewer files",
  });
  const planStreamingLabel = intl.formatMessage({
    id: "chat.timeline.writingPlan",
    defaultMessage: "Writing plan…",
  });
  const planCopyLabel = intl.formatMessage({
    id: "chat.timeline.copyPlan",
    defaultMessage: "Copy plan",
  });
  const planDownloadLabel = intl.formatMessage({
    id: "chat.timeline.downloadPlan",
    defaultMessage: "Download plan",
  });
  const planExpandLabel = intl.formatMessage({
    id: "chat.timeline.expandPlan",
    defaultMessage: "Expand plan",
  });
  const planCollapseLabel = intl.formatMessage({
    id: "chat.timeline.collapsePlan",
    defaultMessage: "Collapse",
  });
  const awaitingApprovalLabel = intl.formatMessage({
    id: "chat.timeline.awaitingApproval",
    defaultMessage: "Awaiting approval",
  });
  const thinkingLabel = intl.formatMessage({
    id: "chat.thinking",
    defaultMessage: "Thinking",
  });

  for (let i = 0; i < visibleTurns.length; i += 1) {
    const turn = visibleTurns[i]!;
    const isMostRecentTurn = startIndex + i === allTurns.length - 1;
    const turnKey = String(turn.turnId);
    const readOnly = Boolean(readOnlyTurnIds?.has(turnKey));
    const canRetryTurn = Boolean(
      !readOnly && continuableTurnId && turn.turnId === continuableTurnId,
    );
    const settled = isTimelineTurnSettled(turn.status);
    const cacheKey = `${readOnly ? 1 : 0}|${canForkTurn ? 1 : 0}|${canReviewTurnDiff ? 1 : 0}|${canRetryTurn ? 1 : 0}|${detailLevel}|${locale}`;

    if (settled && !isMostRecentTurn && settledTurnCache) {
      const cached = settledTurnCache.get(turn);
      if (cached && cached.cacheKey === cacheKey) {
        items.push(...cached.items);
        for (const [diffId, diffBlock] of cached.diffs) {
          turnDiffBlocksById.set(diffId, diffBlock);
        }
        continue;
      }
    }

    const turnItems: MobileNativeChatTimelineItem[] = [];
    const turnDiffs: Array<readonly [string, TurnDiffTimelineBlock]> = [];
    let turnHasAsyncQuestion = false;

    const plan = createTimelineTurnPresentationPlan(turn, toolRegistry, {
      isMostRecentTurn,
    });

    if (isMostRecentTurn && plan.activeTodo) {
      latestActiveTodo = projectTimelineResourceBlockToValdi(plan.activeTodo, {
        compactTodo: true,
      });
    }

    for (const frame of plan.userFrames) {
      const sentAtMs = "sentAtMs" in frame && typeof frame.sentAtMs === "number" ? frame.sentAtMs : null;
      const ts = formatConversationSentTimestamp(sentAtMs, intl);
      for (const block of frame.blocks) {
        if (block.type === "user-message") {
          const msg = projectUserMessageBlockToValdi(block, {
            copyLabel,
            copiedLabel,
            timestampText: ts?.text,
          });
          turnItems.push({
            kind: "user-message",
            key: `user:${frame.id}:${block.id}`,
            id: block.id,
            blocks: msg.blocks,
            attachments: msg.attachments,
            mediaItems: msg.mediaItems,
            timestampText: msg.timestampText,
            copyText: msg.copyText,
          });
        }
      }
    }

    if (plan.assistant) {
      for (const slot of plan.assistant.slots) {
        if (slot.type === "agent-activity") {
          const model = projectAgentActivityUnitToValdi(slot, {
            persistedCollapsed: settled ? true : false,
            innerCollapsedById: {},
            registry: toolRegistry,
            detailLevel,
            locale,
          });
          turnItems.push({
            kind: "activity",
            key: `act:${turnKey}:${slot.id}`,
            id: model.id,
            showOuterToggle: model.showOuterToggle,
            initialOuterOpen: model.outerOpen,
            outerWorking: model.outerWorking,
            outerHeaderLabel: model.outerHeaderLabel,
            preToggleGroups: model.preToggleGroups,
            bodyGroups: model.bodyGroups,
            inlineSubagentRow: model.inlineSubagentRow,
          });
        } else if (slot.type === "subagent-activity") {
          const row = projectSubagentGroupToValdi(slot);
          turnItems.push({
            kind: "activity",
            key: `sub:${turnKey}:${slot.id}`,
            id: slot.id,
            showOuterToggle: false,
            initialOuterOpen: true,
            outerWorking: row.state === "running",
            outerHeaderLabel: null,
            preToggleGroups: [],
            bodyGroups: [],
            inlineSubagentRow: row,
          });
        } else if (slot.type === "reasoning") {
          const rsn = projectStandaloneReasoningToValdi(slot);
          turnItems.push({
            kind: "reasoning",
            key: `rsn:${turnKey}:${slot.id}`,
            id: slot.id,
            active: slot.active,
            header: rsn.title,
            bodyBlocks: rsn.bodyBlocks,
            canExpand: rsn.canExpand,
            initialOpen: false,
          });
        } else if (slot.type === "assistant-content") {
          const block = slot.block;
          if (block.type === "text") {
            let session: ChatDocumentStreamingSession | undefined;
            if (streamingSessions) {
              session = streamingSessions.get(block.id);
              if (!session) {
                session = new ChatDocumentStreamingSession(block.id);
                streamingSessions.set(block.id, session);
              }
            }
            const msg = projectAssistantTextBlockToValdi(block, session ? { session } : undefined);
            if (msg.blocks.length > 0) {
              turnItems.push({
                kind: "assistant-text",
                key: `txt:${turnKey}:${block.id}`,
                id: block.id,
                blocks: msg.blocks,
              });
            }
            if (block.asyncQuestions && block.asyncQuestions.length > 0) {
              turnHasAsyncQuestion = true;
              for (const question of block.asyncQuestions) {
                asyncQuestionsById.set(question.id, question);
                const rawStatus = asyncPresentation.states.get(question.id) ?? "pending";
                const status: "pending" | "answered" | "expired" =
                  rawStatus === "answered"
                    ? "answered"
                    : rawStatus === "dismissed"
                      ? "expired"
                      : "pending";
                const answeredValue = asyncPresentation.answers.get(question.id) ?? null;
                const queued = Boolean(queuedAsyncQuestionIds?.has(question.id));
                const submitting =
                  Boolean(asyncQuestionSubmittingIds?.has(question.id)) || rawStatus === "sending";
                const error = asyncQuestionErrors?.[question.id] ?? null;
                const draft = asyncQuestionDrafts?.[question.id] ?? {
                  selectedIndex: null,
                  otherText: "",
                };
                const card = projectAsyncQuestionToValdi(question, {
                  status,
                  answeredValue,
                  queued,
                  submitting,
                  selectedIndex: draft.selectedIndex,
                  otherText: draft.otherText,
                  error,
                  canAnswer: rawStatus === "pending" && !queued && canAnswerAsyncQuestions,
                });
                turnItems.push({
                  kind: "interaction",
                  key: `aq:${turnKey}:${question.id}`,
                  id: question.id,
                  card,
                });
              }
            }
          } else if (block.type === "user-message") {
            const msg = projectUserMessageBlockToValdi(block, { copyLabel, copiedLabel });
            turnItems.push({
              kind: "user-message",
              key: `ublk:${turnKey}:${block.id}`,
              id: block.id,
              blocks: msg.blocks,
              attachments: msg.attachments,
              mediaItems: msg.mediaItems,
              copyText: msg.copyText,
            });
          } else if (
            block.type === "approval" ||
            block.type === "question" ||
            block.type === "option-picker" ||
            block.type === "elicitation"
          ) {
            if (block.type === "approval" && block.state === "pending") {
              turnItems.push({
                kind: "thinking-placeholder",
                key: `apr:${turnKey}:${block.id}`,
                id: block.id,
                label: awaitingApprovalLabel,
              });
            }
          } else {
            if (block.type === "turn-diff") {
              turnDiffBlocksById.set(block.id, block);
              turnDiffs.push([block.id, block]);
            }
            const hiddenDiffCount =
              block.type === "turn-diff" ? Math.max(0, block.files.length - 3) : 0;
            const card = projectTimelineResourceBlockToValdi(block, {
              canRetry: block.type === "error" && canRetryTurn,
              retryLabel,
              canReviewTurnDiff:
                block.type === "turn-diff" &&
                canReviewTurnDiff &&
                block.contentAvailable !== false,
              viewChangesLabel,
              showMoreFilesLabel:
                hiddenDiffCount > 0
                  ? intl.formatMessage(
                      {
                        id: "chat.timeline.showMoreFiles",
                        defaultMessage:
                          "Show {count} more {count, plural, one {file} other {files}}",
                      },
                      { count: hiddenDiffCount },
                    )
                  : undefined,
              collapseFilesLabel,
              planStreamingLabel,
              planCopyLabel,
              planCopiedLabel: copiedLabel,
              planDownloadLabel,
              planExpandLabel,
              planCollapseLabel,
            });
            if (card) {
              turnItems.push({
                kind: "resource",
                key: `res:${turnKey}:${block.id}`,
                id: block.id,
                turnId: turnKey,
                card,
              });
            }
          }
        }
      }

      if (plan.assistant.changeSummary) {
        const diffBlock = plan.assistant.changeSummary;
        turnDiffBlocksById.set(diffBlock.id, diffBlock);
        turnDiffs.push([diffBlock.id, diffBlock]);
        const hiddenDiffCount = Math.max(0, diffBlock.files.length - 3);
        const card = projectTimelineResourceBlockToValdi(diffBlock, {
          canReviewTurnDiff: canReviewTurnDiff && diffBlock.contentAvailable !== false,
          viewChangesLabel,
          showMoreFilesLabel:
            hiddenDiffCount > 0
              ? intl.formatMessage(
                  {
                    id: "chat.timeline.showMoreFiles",
                    defaultMessage:
                      "Show {count} more {count, plural, one {file} other {files}}",
                  },
                  { count: hiddenDiffCount },
                )
              : undefined,
          collapseFilesLabel,
        });
        if (card) {
          turnItems.push({
            kind: "resource",
            key: `chg:${turnKey}:${diffBlock.id}`,
            id: diffBlock.id,
            turnId: turnKey,
            card,
          });
        }
      }
    }

    if (plan.thinkingOwner.type === "turn") {
      turnItems.push({
        kind: "thinking-placeholder",
        key: plan.thinkingOwner.placeholderId,
        id: plan.thinkingOwner.placeholderId,
        label: thinkingLabel,
      });
    }

    if (plan.assistantFrame) {
      const actions = assistantMessageActions(plan.assistantFrame);
      const copyText = actions?.copyText ?? "";
      const sentAtMs =
        "sentAtMs" in plan.assistantFrame && typeof plan.assistantFrame.sentAtMs === "number"
          ? plan.assistantFrame.sentAtMs
          : null;
      const formattedTime = formatConversationSentTimestamp(sentAtMs, intl);
      turnItems.push({
        kind: "turn-actions",
        key: `actbar:${turnKey}:${plan.assistantFrame.id}`,
        id: plan.assistantFrame.id,
        turnId: turnKey,
        visible: settled && (copyText.length > 0 || canForkTurn || canRetryTurn),
        canCopy: copyText.length > 0,
        copyText,
        showFork: Boolean(canForkTurn && !readOnly),
        forkDisabled: !canForkTurn || readOnly,
        showRetry: canRetryTurn,
        showHookStats: false,
        timestampText: formattedTime?.text ?? null,
      });
    }

    if (settled && !isMostRecentTurn && !turnHasAsyncQuestion && settledTurnCache) {
      settledTurnCache.set(turn, {
        cacheKey,
        items: turnItems,
        diffs: turnDiffs,
      });
    }
    items.push(...turnItems);
  }

  return {
    items,
    activeTodo: latestActiveTodo,
    hasHiddenLocalTurns: startIndex > 0,
    turnDiffBlocksById,
    asyncQuestionsById,
  };
}

function useTouchPresentationFlag(): boolean {
  return useSyncExternalStore(
    (onChange) =>
      typeof document === "undefined"
        ? () => {}
        : subscribeTouchPresentation(document, onChange),
    () => (typeof document === "undefined" ? true : isTouchPresentation(document)),
    () => true,
  );
}

function useAnyWebDialogOpen(enabled: boolean): boolean {
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    if (!enabled || typeof document === "undefined") {
      setDialogOpen(false);
      return;
    }
    const check = () => {
      const candidates = document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alertdialog"]',
      );
      let anyVisible = false;
      for (const el of candidates) {
        if (
          el.hasAttribute("hidden") ||
          el.getAttribute("aria-hidden") === "true" ||
          el.hasAttribute("inert") ||
          el.closest('[inert], [aria-hidden="true"], [hidden]') !== null
        ) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width > 4 && rect.height > 4) {
          anyVisible = true;
          break;
        }
      }
      setDialogOpen((prev) => (prev === anyVisible ? prev : anyVisible));
    };

    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "aria-hidden", "inert", "data-state", "open"],
    });
    return () => observer.disconnect();
  }, [enabled]);

  return dialogOpen;
}

export interface NativeValdiChatSyncProps {
  readonly active: boolean;
  readonly conversationKey: string;
  readonly dark: boolean;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly isStreaming: boolean;
  readonly isRecovering?: boolean;
  readonly isReconnecting?: boolean;
  readonly isUnstable?: boolean;
  readonly isStopping?: boolean;
  readonly showRightPanelButton?: boolean;
  readonly isNewThreadDraft: boolean;
  readonly emptyHeading?: string;
  readonly emptyDescription?: string | null;
  readonly workspaceLabel?: string | null;
  readonly hostLabel?: string | null;
  readonly bannerMessage?: string | null;
  readonly bannerTone?: "neutral" | "warning" | "danger";
  readonly timeline: TimelineSnapshot | null;
  readonly historyHasOlder?: boolean;
  readonly historyLoadingOlder?: boolean;
  readonly readOnlyTurnIds?: ReadonlySet<string>;
  readonly continuableTurnId?: TurnId | null;
  readonly canForkTurn?: boolean;
  readonly canReviewTurnDiff?: boolean;
  readonly cwd?: string | null;
  readonly pendingInteraction: AttachedInteractionTimelineBlock | null;
  readonly interactionDraftStore?: InteractionDraftStore;
  readonly interactionDraftScope?: string;
  readonly pendingInteractionTurnId?: TurnId | null;
  readonly queuedAsyncQuestionIds?: readonly string[];
  readonly onAnswerAsyncQuestion?: (question: AsyncQuestion, answer: string) => Promise<void>;
  readonly composerController: ComposerController;
  readonly composerVisible: boolean;
  readonly composerDisabled?: boolean;
  readonly submissionDisabled?: boolean;
  readonly placeholder?: string;
  readonly placeholderPending?: boolean;
  readonly defaultFollowUpAction: ComposerFollowUpAction;
  readonly availableFollowUpActions?: readonly ComposerFollowUpAction[];
  readonly modelSelectionPolicy?: "user" | "session" | "display-only" | "host-default";
  readonly selectionCatalog?: ComposerSelectionCatalog;
  readonly catalog?: ComposerCatalog;
  readonly shortcutCommands?: readonly ComposerShortcutCommand[];
  readonly effectiveSelections?: ComposerEffectiveSelections;
  readonly queuedSubmissions?: readonly ComposerQueuedSubmissionPresentation[];
  readonly onNewChat: () => void;
  readonly onOpenSearch: () => void;
  readonly onOpenWorkspacePicker?: () => void;
  readonly onLoadOlder?: () => void;
  readonly onContinueTurn?: (turnId: TurnId) => void;
  readonly onForkTurn?: (turnId: TurnId) => Promise<void>;
  readonly onOpenResource?: (
    target: NonNullable<ReturnType<typeof resolveStandardChatResource>["target"]>,
    decision: ReturnType<typeof resolveStandardChatResource>,
  ) => void;
  readonly onReviewTurnDiff?: (block: TurnDiffTimelineBlock, path?: string) => void;
  readonly onOpenSubagent?: (threadId: string, name?: string) => void;
  readonly onRespondInteraction?: (
    requestId: string,
    action: ConversationInteractionAction,
  ) => Promise<void>;
  readonly onSubmit: (
    intent: SubmitIntent,
    context: { readonly followUpAction: ComposerFollowUpAction | null },
  ) => boolean | ComposerSubmissionSettlement | Promise<boolean | ComposerSubmissionSettlement>;
  readonly onCancelStream?: () => void;
  readonly onWithdrawQueuedSubmission?: (id: string) => void;
  readonly onRetryLocalQueuedSubmission?: (id: string) => void;
  readonly onDeleteQueuedSubmission?: (id: string) => void;
  readonly onSteerQueuedSubmission?: (id: string) => void;
  readonly onResumeQueuedSubmissions?: () => void;
  readonly onResolveAttachment?: AttachmentResolver;
  readonly onRemoveAttachment?: (attachment: ComposerAttachment) => void | Promise<void>;
}

export function NativeValdiChatSync(props: NativeValdiChatSyncProps): ReactElement | null {
  const nativeChatPrefEnabled = useMobileNativeChatEnabled();
  const shell = useShellPresentation();
  const intl = useIntl();
  const touch = useTouchPresentationFlag();
  const webDialogOpen = useAnyWebDialogOpen(nativeChatPrefEnabled && props.active);

  const [turnLimit, setTurnLimit] = useState(DEFAULT_TURN_WINDOW);
  const [scrollSeq, setScrollSeq] = useState(0);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [embeddedPreview, setEmbeddedPreview] = useState<{
    readonly title: string;
    readonly rawSource: string;
  } | null>(null);
  const [switchingAgentId, setSwitchingAgentId] = useState<string | null>(null);
  const [agentSelectionError, setAgentSelectionError] = useState<{
    id: string;
    message: string;
  } | null>(null);

  // Interaction local state for multi-step questions / option pickers
  const [interactionSubmitting, setInteractionSubmitting] = useState(false);
  const [interactionError, setInteractionError] = useState<string | null>(null);
  const [questionStepIndex, setQuestionStepIndex] = useState(0);
  const [questionDraftsById, setQuestionDraftsById] = useState<
    Readonly<Record<string, UserInputQuestionDraft>>
  >({});
  const [optionSelectedIds, setOptionSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [optionOtherText, setOptionOtherText] = useState("");
  const [asyncQuestionDrafts, setAsyncQuestionDrafts] = useState<
    Readonly<Record<string, { readonly selectedIndex: number | null; readonly otherText: string }>>
  >({});
  const [asyncQuestionSubmittingIds, setAsyncQuestionSubmittingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [asyncQuestionErrors, setAsyncQuestionErrors] = useState<Readonly<Record<string, string>>>({});

  const streamingSessionsRef = useRef<Map<string, ChatDocumentStreamingSession>>(new Map());
  const settledTurnCacheRef = useRef<WeakMap<object, CachedNativeTurnProjection>>(new WeakMap());

  const interactionIdentity =
    props.pendingInteraction === null
      ? null
      : JSON.stringify([props.pendingInteractionTurnId, interactionDraftIdentity(props.pendingInteraction)]);
  const sharedDraftEntry = useMemo(
    () =>
      interactionIdentity === null || props.interactionDraftScope === undefined
        ? undefined
        : props.interactionDraftStore?.prepare(props.interactionDraftScope, interactionIdentity),
    [interactionIdentity, props.interactionDraftScope, props.interactionDraftStore],
  );
  useEffect(() => {
    if (sharedDraftEntry !== undefined && props.interactionDraftScope !== undefined) {
      props.interactionDraftStore?.retain(props.interactionDraftScope, sharedDraftEntry);
    }
  }, [props.interactionDraftScope, props.interactionDraftStore, sharedDraftEntry]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const conversationReferences = useConversationReferences();
  const focusSeqRef = useRef(0);
  const [focusRequest, setFocusRequest] = useState<ComposerFocusCommand | undefined>(undefined);
  const requestNativeComposerFocus = useCallback((focused = true) => {
    focusSeqRef.current += 1;
    setFocusRequest({ seq: focusSeqRef.current, focused });
  }, []);

  const [suggestionQuery, setSuggestionQuery] = useState<ComposerTriggerMatch | null>(null);
  const suggestionQueryRef = useRef<ComposerTriggerMatch | null>(null);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [catalogResult, setCatalogResult] = useState<{
    readonly key: string;
    readonly items: readonly Suggestion[];
    readonly phase: "loading" | "ready" | "error";
    readonly error: string | null;
  } | null>(null);
  const [referenceResult, setReferenceResult] = useState<{
    readonly key: string;
    readonly items: readonly Suggestion[];
    readonly error: boolean;
  } | null>(null);

  useEffect(() => {
    setTurnLimit(DEFAULT_TURN_WINDOW);
    setPermissionsOpen(false);
    setModelPickerOpen(false);
    setEmbeddedPreview(null);
    suggestionQueryRef.current = null;
    setSuggestionQuery(null);
    streamingSessionsRef.current.clear();
    setAsyncQuestionDrafts({});
    setAsyncQuestionErrors({});
    setAsyncQuestionSubmittingIds(new Set());
  }, [props.conversationKey]);

  const pendingRequestId = props.pendingInteraction?.requestId ?? null;
  useEffect(() => {
    setInteractionSubmitting(false);
    setInteractionError(null);
    const block = props.pendingInteraction;
    const savedStep =
      typeof sharedDraftEntry?.values.get("questionIndex") === "number"
        ? (sharedDraftEntry.values.get("questionIndex") as number)
        : 0;
    setQuestionStepIndex(savedStep);
    if (block?.type === "question") {
      const savedList = sharedDraftEntry?.values.get("questions") as
        | readonly UserInputQuestionDraft[]
        | undefined;
      const byId: Record<string, UserInputQuestionDraft> = {};
      if (Array.isArray(savedList)) {
        block.questions.forEach((q, idx) => {
          const d = savedList[idx];
          if (d) byId[q.id] = d;
        });
      }
      setQuestionDraftsById(byId);
    } else {
      setQuestionDraftsById({});
    }
    if (block?.type === "option-picker") {
      const savedLabels = sharedDraftEntry?.values.get("selectedOptions") as
        | readonly string[]
        | undefined;
      const idSet = new Set<string>();
      if (Array.isArray(savedLabels)) {
        for (const lbl of savedLabels) {
          const opt = block.options.find((o) => o.label === lbl || o.id === lbl);
          if (opt) idSet.add(opt.id);
        }
      }
      setOptionSelectedIds(idSet);
      setOptionOtherText(
        typeof sharedDraftEntry?.values.get("freeformText") === "string"
          ? (sharedDraftEntry.values.get("freeformText") as string)
          : "",
      );
    } else {
      setOptionSelectedIds(new Set());
      setOptionOtherText("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRequestId, sharedDraftEntry]);

  const composerSnapshot = useSyncExternalStore(
    props.composerController.subscribe,
    props.composerController.getSnapshot,
    props.composerController.getSnapshot,
  );

  const projectionRef = useRef<ComposerTextProjectionSession | null>(null);
  if (projectionRef.current === null) {
    projectionRef.current = new ComposerTextProjectionSession(
      composerSnapshot.draft.id,
      composerSnapshot.draft.document,
    );
  }
  const bufferSeqRef = useRef(1);
  const externallyChanged = projectionRef.current.syncExternalDraft(
    composerSnapshot.draft.id,
    composerSnapshot.draft.document,
  );
  if (externallyChanged) {
    bufferSeqRef.current += 1;
  }
  const currentProjection = projectionRef.current.projection;

  const isSupportedToolApprovalElicitation =
    props.pendingInteraction?.type === "elicitation" &&
    props.pendingInteraction.interactionKind === "tool-approval" &&
    props.pendingInteraction.toolApproval !== null;

  const unsupportedWebInteraction =
    props.pendingInteraction !== null &&
    props.pendingInteraction.type !== "approval" &&
    props.pendingInteraction.type !== "question" &&
    props.pendingInteraction.type !== "option-picker" &&
    !isSupportedToolApprovalElicitation;

  const sidebarDrawerBlocking = Boolean(shell?.sidebarFloating);
  const rightPanelFullWidthBlocking = Boolean(shell?.rightPanelOpen && shell?.rightPanelFullWidth);

  const shouldPresent =
    nativeChatPrefEnabled &&
    props.active &&
    !sidebarDrawerBlocking &&
    !rightPanelFullWidthBlocking &&
    !webDialogOpen &&
    embeddedPreview === null &&
    !unsupportedWebInteraction;

  // Model & permission resolution (shared with ValdiOpenCraftComposer)
  const catalogModels = props.selectionCatalog?.models ?? [];
  const displayModels = props.selectionCatalog?.displayModels ?? catalogModels;
  const catalogPermissions = props.selectionCatalog?.permissionProfiles ?? [];
  const modelDisplayOnly = props.modelSelectionPolicy === "display-only";
  const isSessionPolicy = props.modelSelectionPolicy === "session";
  const existingConversation = composerSnapshot.draft.target.type !== "new-thread";

  const effectiveModelId = props.effectiveSelections?.model ?? null;
  const requestedModelId = modelDisplayOnly
    ? effectiveModelId
    : (composerSnapshot.draft.selections.model ?? effectiveModelId);
  const resolvedModelEntry = resolveModelSelection(catalogModels, requestedModelId);
  const selectedModel =
    resolvedModelEntry ??
    displayModels.find((m) => m.value === requestedModelId || m.id === requestedModelId) ??
    null;

  const effectiveEffort = props.effectiveSelections?.effort ?? null;
  const requestedEffort = modelDisplayOnly
    ? effectiveEffort
    : (composerSnapshot.draft.selections.effort ?? effectiveEffort);
  const selectedEffortValue = selectedModel
    ? resolveReasoningEffort(
        reasoningCapability(
          selectedModel.efforts.map((e) => e.value),
          selectedModel.efforts.some((e) => e.value === selectedModel.defaultEffort)
            ? selectedModel.defaultEffort
            : null,
        ),
        requestedEffort ?? undefined,
      )
    : requestedEffort;
  const selectedEffortOption =
    selectedModel?.efforts.find((e) => e.value === selectedEffortValue) ?? null;

  const requestedServiceTier =
    composerSnapshot.draft.selections.serviceTier !== undefined
      ? composerSnapshot.draft.selections.serviceTier
      : (props.effectiveSelections?.serviceTier ?? null);
  const selectedServiceTier = selectedModel?.serviceTiers?.some(
    (tier) => tier.id === requestedServiceTier,
  )
    ? (requestedServiceTier ?? null)
    : null;

  const selectModel = useCallback(
    (model: ComposerModelOption, group?: ComposerAgentModelGroup) => {
      const applyLocal = () => {
        if (isSessionPolicy) {
          props.composerController.dispatch({
            type: "set-selections",
            patch: { model: model.value, effort: undefined },
          });
          return;
        }
        const effort = resolveReasoningEffort(
          reasoningCapability(
            model.efforts.map((e) => e.value),
            model.efforts.some((e) => e.value === model.defaultEffort) ? model.defaultEffort : null,
          ),
          model.efforts.some((e) => e.value === selectedEffortValue)
            ? (selectedEffortValue ?? undefined)
            : undefined,
        );
        const serviceTier = model.serviceTiers?.some((t) => t.id === requestedServiceTier)
          ? (requestedServiceTier ?? null)
          : null;
        props.composerController.dispatch({
          type: "set-selections",
          patch: {
            model: model.value,
            effort,
            ...(!isSessionPolicy ? { serviceTier } : {}),
          },
        });
        props.selectionCatalog?.onRememberModelDefaults?.({
          model: model.value,
          effort: effort ?? null,
          serviceTier,
        });
      };

      if (group && group.select) {
        setSwitchingAgentId(group.id);
        setAgentSelectionError(null);
        void Promise.resolve(group.select(model))
          .then((res) => {
            if (res?.selection !== "handled" && group.active) {
              applyLocal();
            }
          })
          .catch((err) => {
            setAgentSelectionError({
              id: group.id,
              message: err instanceof Error ? err.message : String(err),
            });
          })
          .finally(() => {
            setSwitchingAgentId(null);
          });
      } else {
        applyLocal();
      }
    },
    [
      isSessionPolicy,
      props.composerController,
      props.selectionCatalog,
      requestedServiceTier,
      selectedEffortValue,
    ],
  );

  const handleEffortChange = useCallback(
    (effortValue: string) => {
      props.composerController.dispatch({
        type: "set-selections",
        patch: {
          effort: effortValue,
          ...(!isSessionPolicy && selectedModel
            ? { model: selectedModel.value, serviceTier: selectedServiceTier }
            : {}),
        },
      });
      if (selectedModel) {
        props.selectionCatalog?.onRememberModelDefaults?.({
          model: selectedModel.value,
          effort: effortValue,
          serviceTier: selectedServiceTier,
        });
      }
    },
    [
      isSessionPolicy,
      props.composerController,
      props.selectionCatalog,
      selectedModel,
      selectedServiceTier,
    ],
  );

  const handleServiceTierChange = useCallback(
    (serviceTier: string | null) => {
      if (!selectedModel) return;
      props.composerController.dispatch({
        type: "set-selections",
        patch: {
          model: selectedModel.value,
          effort: selectedEffortValue ?? undefined,
          serviceTier,
        },
      });
      props.selectionCatalog?.onRememberModelDefaults?.({
        model: selectedModel.value,
        effort: selectedEffortValue ?? null,
        serviceTier,
      });
    },
    [
      props.composerController,
      props.selectionCatalog,
      selectedEffortValue,
      selectedModel,
    ],
  );

  // Native iOS `ValdiModelPickerSheetController` integration
  useValdiModelPickerModel({
    open: shouldPresent && modelPickerOpen,
    catalog: props.selectionCatalog,
    selected: selectedModel?.value ?? requestedModelId,
    onSelect: selectModel,
    effort: selectedEffortValue ?? null,
    onEffortChange: handleEffortChange,
    serviceTier: selectedServiceTier,
    onServiceTierChange: handleServiceTierChange,
    switchingAgentId,
    agentSelectionError,
    onConfigure: props.selectionCatalog?.onConfigureModels,
    preferEffortLayer: existingConversation,
    sessionOnly: isSessionPolicy,
    onRequestClose: () => setModelPickerOpen(false),
  });

  const queuedAsyncSet = useMemo(
    () => new Set(props.queuedAsyncQuestionIds ?? []),
    [props.queuedAsyncQuestionIds],
  );

  const timelineProjection = useMemo(
    () =>
      projectTimelineForMobileNativeChat({
        timeline: props.timeline,
        turnLimit,
        readOnlyTurnIds: props.readOnlyTurnIds,
        continuableTurnId: props.continuableTurnId,
        canForkTurn: props.canForkTurn,
        canReviewTurnDiff: props.canReviewTurnDiff,
        locale: intl.locale,
        streamingSessions: streamingSessionsRef.current,
        settledTurnCache: settledTurnCacheRef.current,
        asyncQuestionDrafts,
        asyncQuestionSubmittingIds,
        asyncQuestionErrors,
        queuedAsyncQuestionIds: queuedAsyncSet,
        canAnswerAsyncQuestions: props.onAnswerAsyncQuestion !== undefined,
        intl,
      }),
    [
      asyncQuestionDrafts,
      asyncQuestionErrors,
      asyncQuestionSubmittingIds,
      intl,
      props.canForkTurn,
      props.canReviewTurnDiff,
      props.continuableTurnId,
      props.onAnswerAsyncQuestion,
      props.readOnlyTurnIds,
      props.timeline,
      queuedAsyncSet,
      turnLimit,
    ],
  );

  const pendingInteractionModel = useMemo<ChatValdiInteractionModel | null>(() => {
    const block = props.pendingInteraction;
    if (!block) return null;
    const disabled =
      block.canRespond === false ||
      block.responseState === "responding" ||
      block.responseState === "unconfirmed";
    const submitting = interactionSubmitting || block.responseState === "responding";
    if (block.type === "approval") {
      return projectApprovalBlockToValdi(block, {
        disabled,
        submitting,
        error: interactionError,
      });
    }
    if (
      block.type === "elicitation" &&
      block.interactionKind === "tool-approval" &&
      block.toolApproval !== null
    ) {
      const approval = block.toolApproval;
      const toolName = approval.toolTitle ?? approval.toolName ?? null;
      const title =
        block.message.trim().length > 0
          ? block.message
          : toolName
            ? `Run ${toolName}?`
            : "Approve tool call?";
      return {
        kind: "approval",
        id: block.id,
        requestId: block.requestId,
        identityLabel: "Ask permission",
        title,
        commandSubtitle: toolName ?? approval.connectorName ?? block.serverName ?? null,
        description: null,
        details: [],
        state:
          block.state === "pending"
            ? "pending"
            : block.state === "cancelled"
              ? "cancelled"
              : "accepted",
        disabled,
        submitting,
        error: interactionError,
        allowOnce: true,
        allowDeny: true,
        allowAlways: false,
        approveLabel: intl.formatMessage({ id: "chat.continueResponse", defaultMessage: "Continue" }),
        scopedLabel: null,
        leadingNetworkLabel: null,
      };
    }
    if (block.type === "question") {
      const currentQ = block.questions[questionStepIndex] ?? block.questions[0];
      const draft = currentQ ? questionDraftsById[currentQ.id] : undefined;
      return projectQuestionBlockToValdi(block, {
        questionIndex: questionStepIndex,
        draft,
        disabled,
        submitting,
        error: interactionError,
      });
    }
    if (block.type === "option-picker") {
      return projectOptionPickerBlockToValdi(block, {
        selectedIds: optionSelectedIds,
        otherValue: optionOtherText,
        disabled,
        submitting,
        error: interactionError,
      });
    }
    return null;
  }, [
    interactionError,
    interactionSubmitting,
    intl,
    optionOtherText,
    optionSelectedIds,
    props.pendingInteraction,
    questionDraftsById,
    questionStepIndex,
  ]);

  const labels = useMemo<MobileNativeChatLabels>(
    () => ({
      sidebarButton: intl.formatMessage({ id: "navigation.showSidebar", defaultMessage: "Show sidebar" }),
      newChatButton: intl.formatMessage({ id: "composer.commands.new", defaultMessage: "New chat" }),
      searchButton: intl.formatMessage({ id: "sidebar.search", defaultMessage: "Search conversations" }),
      rightPanelButton: intl.formatMessage({ id: "panel.overview", defaultMessage: "Tab overview" }),
      loadOlder: intl.formatMessage({ id: "chat.restore.loading", defaultMessage: "Loading conversation history…" }),
      loadingOlder: intl.formatMessage({ id: "common.loading", defaultMessage: "Loading…" }),
      backToLatest: intl.formatMessage({ id: "chat.backToLatest", defaultMessage: "Back to latest" }),
      copyCode: intl.formatMessage({ id: "browser.menu.copy", defaultMessage: "Copy" }),
      copied: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
      copyCommand: intl.formatMessage({ id: "chat.timeline.copyCommand", defaultMessage: "Copy command" }),
      copyOutput: intl.formatMessage({ id: "chat.timeline.copyOutput", defaultMessage: "Copy output" }),
      copyResponse: intl.formatMessage({ id: "chat.response.copy", defaultMessage: "Copy response" }),
      copyMessage: intl.formatMessage({ id: "chat.message.copy", defaultMessage: "Copy message" }),
      forkTurn: intl.formatMessage({ id: "conversation.forkFromTurn", defaultMessage: "Branch from here" }),
      retryTurn: intl.formatMessage({ id: "common.retry", defaultMessage: "Try again" }),
      hooksLabel: intl.formatMessage({ id: "conversation.hooks.label", defaultMessage: "Hooks" }),
      hooksSummary: intl.formatMessage({ id: "conversation.hooks.summary", defaultMessage: "Hooks summary" }),
      reviewDiff: intl.formatMessage({ id: "chat.timeline.viewChanges", defaultMessage: "View changes" }),
      showMoreFiles: intl.formatMessage(
        {
          id: "chat.timeline.showMoreFiles",
          defaultMessage: "Show {count} more {count, plural, one {file} other {files}}",
        },
        { count: 1 },
      ),
      showFewerFiles: intl.formatMessage({
        id: "chat.timeline.showFewerFiles",
        defaultMessage: "Show fewer files",
      }),
      writingPlan: intl.formatMessage({ id: "chat.timeline.writingPlan", defaultMessage: "Writing plan…" }),
      copyPlan: intl.formatMessage({ id: "chat.timeline.copyPlan", defaultMessage: "Copy plan" }),
      expandPlan: intl.formatMessage({ id: "chat.timeline.expandPlan", defaultMessage: "Expand plan" }),
      collapsePlan: intl.formatMessage({ id: "chat.timeline.collapsePlan", defaultMessage: "Collapse" }),
      denyApproval: intl.formatMessage({ id: "chat.interaction.deny", defaultMessage: "Deny" }),
      otherOptionPlaceholder: intl.formatMessage({
        id: "chat.interaction.otherPlaceholder",
        defaultMessage: "Other…",
      }),
      sendAnswer: intl.formatMessage({ id: "chat.interaction.sendAnswer", defaultMessage: "Send answer" }),
      closePreview: intl.formatMessage({ id: "common.close", defaultMessage: "Close" }),
      openOriginal: intl.formatMessage({ id: "chat.image.open", defaultMessage: "Open attached image" }),
      cancelAction: intl.formatMessage({ id: "common.cancel", defaultMessage: "Cancel" }),
      quoteReply: intl.formatMessage({ id: "chat.addSelectionToChat", defaultMessage: "Add to chat" }),
      openEmbedPreview: intl.formatMessage({ id: "chat.visualization.title", defaultMessage: "Visualization" }),
    }),
    [intl],
  );

  const syncSuggestionsFromProjection = useCallback(() => {
    const sess = projectionRef.current;
    if (!sess) return;
    const candidate = queryComposerTrigger(sess.projection, sess.selection);
    const next =
      candidate?.kind === "mention" && !props.catalog && !conversationReferences
        ? null
        : candidate;
    const prev = suggestionQueryRef.current;
    if (
      next?.kind === prev?.kind &&
      next?.query === prev?.query &&
      next?.from === prev?.from &&
      next?.to === prev?.to
    ) {
      return;
    }
    suggestionQueryRef.current = next;
    setSuggestionQuery(next);
  }, [conversationReferences, props.catalog]);

  const catalogQueryKind =
    suggestionQuery?.kind === "skill" || suggestionQuery?.kind === "mention"
      ? suggestionQuery.kind
      : null;
  const catalogQueryText =
    catalogQueryKind === null ? "" : (suggestionQuery?.query.trim() ?? "");
  const catalogTargetKey = encodeComposerTarget(composerSnapshot.draft.target);
  const catalogModel =
    catalogQueryKind === "skill" && props.isNewThreadDraft
      ? (selectedModel?.value ?? requestedModelId ?? undefined)
      : undefined;
  const catalogSearchActive =
    catalogQueryKind !== null && shouldSearchComposerCatalog(catalogQueryKind, catalogQueryText);
  const catalogRequestKey = JSON.stringify([
    catalogTargetKey,
    catalogModel,
    catalogQueryKind,
    catalogQueryText,
    catalogRetry,
  ]);
  const referencesActive = catalogQueryKind === "mention" && conversationReferences !== null;

  useEffect(() => {
    if (!props.catalog || catalogQueryKind === null || !catalogSearchActive) {
      setCatalogResult(null);
      return;
    }
    const catalog = props.catalog;
    const abortController = new AbortController();
    let active = true;
    setCatalogResult({ key: catalogRequestKey, items: [], phase: "loading", error: null });
    const timer = setTimeout(
      () => {
        if (abortController.signal.aborted) return;
        void Promise.resolve()
          .then(() =>
            catalog.search(
              {
                kind: catalogQueryKind,
                query: catalogQueryText,
                target: composerSnapshot.draft.target,
                model: catalogModel,
                limit: catalogQueryKind === "skill" ? 80 : 40,
              },
              abortController.signal,
            ),
          )
          .then(
            (entries) => {
              if (!active) return;
              setCatalogResult({
                key: catalogRequestKey,
                items: entries.map(catalogSuggestion),
                phase: "ready",
                error: null,
              });
            },
            (err: unknown) => {
              if (!active || abortController.signal.aborted) return;
              setCatalogResult({
                key: catalogRequestKey,
                items: [],
                phase: "error",
                error: err instanceof Error ? err.message : String(err),
              });
            },
          );
      },
      catalogQueryKind === "mention" ? 150 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
      abortController.abort();
    };
  }, [
    catalogModel,
    catalogQueryKind,
    catalogQueryText,
    catalogRequestKey,
    catalogSearchActive,
    composerSnapshot.draft.target,
    props.catalog,
  ]);

  useEffect(() => {
    if (!referencesActive || !conversationReferences) {
      setReferenceResult(null);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(
      () => {
        if (abort.signal.aborted) return;
        void conversationReferences
          .search(
            {
              kind: "mention",
              query: catalogQueryText,
              target: composerSnapshot.draft.target,
              limit: 20,
            },
            abort.signal,
          )
          .then(
            (entries) => {
              if (!abort.signal.aborted) {
                setReferenceResult({
                  key: catalogRequestKey,
                  items: entries.map(catalogSuggestion),
                  error: false,
                });
              }
            },
            () => {
              if (!abort.signal.aborted) {
                setReferenceResult({ key: catalogRequestKey, items: [], error: true });
              }
            },
          );
      },
      catalogQueryText ? 150 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [
    catalogQueryText,
    catalogRequestKey,
    composerSnapshot.draft.target,
    conversationReferences,
    referencesActive,
  ]);

  const commandSuggestions: readonly Suggestion[] = useMemo(
    () =>
      props.shortcutCommands?.map((command) => ({
        id: `cmd-${command.name}`,
        kind: "command",
        label: command.name,
        detail: command.description,
        submitOnSelect: command.submitOnSelect,
      })) ?? localCommandSuggestions,
    [props.shortcutCommands],
  );

  const activeSuggestionsRef = useRef<readonly Suggestion[]>([]);
  const suggestionsViewModel = useMemo<ComposerSuggestionsViewModel | null>(() => {
    if (suggestionQuery === null) {
      activeSuggestionsRef.current = [];
      return null;
    }
    const currentCatalog = catalogResult?.key === catalogRequestKey ? catalogResult : null;
    const currentRefs = referenceResult?.key === catalogRequestKey ? referenceResult : null;
    const catalogItems = currentCatalog?.phase === "ready" ? currentCatalog.items : [];
    const refItems = referencesActive ? (currentRefs?.items ?? []) : [];
    const filtered: readonly Suggestion[] =
      suggestionQuery.kind === "command"
        ? commandSuggestions.filter((s) =>
            s.label.toLowerCase().includes(suggestionQuery.query.toLowerCase()),
          )
        : [...refItems, ...(catalogSearchActive ? catalogItems : [])];

    activeSuggestionsRef.current = filtered;
    const catalogLoading =
      catalogSearchActive && Boolean(props.catalog) && (!currentCatalog || currentCatalog.phase === "loading");
    const refsLoading = referencesActive && currentRefs === null;

    if (
      filtered.length === 0 &&
      suggestionQuery.kind === "command"
    ) {
      return null;
    }

    const heading =
      suggestionQuery.kind === "command"
        ? "Commands"
        : suggestionQuery.kind === "skill"
          ? intl.formatMessage({ id: "composer.skills.title", defaultMessage: "Skills" })
          : intl.formatMessage({ id: "composer.context.title", defaultMessage: "Conversations and files" });

    let statusText: string | undefined;
    let isError = false;
    if (currentCatalog?.phase === "error") {
      isError = true;
      statusText =
        suggestionQuery.kind === "mention"
          ? intl.formatMessage({ id: "composer.context.filesFailed", defaultMessage: "File search unavailable" })
          : intl.formatMessage({ id: "composer.skills.unavailable", defaultMessage: "Skills unavailable" });
    } else if ((catalogLoading || refsLoading) && filtered.length === 0) {
      statusText =
        suggestionQuery.kind === "mention"
          ? intl.formatMessage({ id: "composer.context.filesLoading", defaultMessage: "Searching files…" })
          : intl.formatMessage({ id: "composer.skills.loading", defaultMessage: "Loading skills…" });
    } else if (suggestionQuery.kind === "mention" && catalogQueryText.length === 0 && filtered.length === 0) {
      statusText = intl.formatMessage({ id: "composer.context.hint", defaultMessage: "Type to search for files" });
    } else if (!catalogLoading && !refsLoading && filtered.length === 0) {
      statusText =
        suggestionQuery.kind === "skill"
          ? intl.formatMessage({ id: "composer.skills.empty", defaultMessage: "No skills found" })
          : intl.formatMessage({ id: "composer.context.empty", defaultMessage: "No conversations found" });
    }

    const items: ComposerSuggestionItem[] = filtered.map((suggestion, index) => {
      const showGroupHeader =
        suggestionQuery.kind === "mention" &&
        (index === 0 ||
          (suggestion.metadata?.mentionKind === "thread") !==
            (filtered[index - 1]?.metadata?.mentionKind === "thread"));
      const sectionHeading = showGroupHeader
        ? suggestion.metadata?.mentionKind === "thread"
          ? intl.formatMessage({ id: "composer.context.conversations", defaultMessage: "Conversations" })
          : intl.formatMessage({ id: "composer.context.files", defaultMessage: "Files" })
        : undefined;
      return {
        id: suggestion.id,
        kind: suggestion.kind,
        prefix: suggestion.kind === "command" ? "/" : suggestion.kind === "skill" ? "" : "@",
        label: suggestion.label,
        detail: suggestion.detail || undefined,
        icon: suggestionIconName(suggestion),
        sectionHeading,
      };
    });

    return {
      kind: suggestionQuery.kind,
      ariaLabel: `${suggestionQuery.kind} suggestions`,
      heading,
      statusText,
      isError,
      retryLabel: isError
        ? intl.formatMessage({ id: "composer.skills.retry", defaultMessage: "Retry" })
        : undefined,
      selectedIndex: 0,
      items,
    };
  }, [
    catalogQueryText.length,
    catalogRequestKey,
    catalogResult,
    catalogSearchActive,
    commandSuggestions,
    intl,
    props.catalog,
    referenceResult,
    referencesActive,
    suggestionQuery,
  ]);

  const composerData = useMemo<MobileNativeChatComposerData>(() => {
    const inlineSpans: ComposerInlineTokenSpan[] = currentProjection.atomicSpans.flatMap((span) => {
      if (span.inline.type === "resource") return [];
      return [
        {
          start: span.start,
          end: span.end,
          kind: span.inline.type === "mention" ? "mention" : "command",
        },
      ];
    });

    const canSubmitNow =
      composerSnapshot.canSubmit && !props.submissionDisabled && !props.composerDisabled;
    const trailing = composerTrailingControls({
      isResponseInProgress: props.isStreaming,
      canSubmit: canSubmitNow,
      defaultFollowUpAction: props.defaultFollowUpAction,
      availableFollowUpActions: props.availableFollowUpActions,
    });

    const primaryAction =
      trailing.primary === "steer"
        ? "steer"
        : trailing.primary === "queue"
          ? "queue"
          : "send";

    const primaryActionLabel =
      primaryAction === "steer"
        ? intl.formatMessage({ id: "chat.steerActiveResponse", defaultMessage: "Steer active response" })
        : primaryAction === "queue"
          ? intl.formatMessage({ id: "chat.queueFollowUp", defaultMessage: "Queue follow-up" })
          : intl.formatMessage({ id: "chat.send", defaultMessage: "Send message" });

    const modelLabel = selectedModel
      ? compactModelLabel(selectedModel.label)
      : requestedModelId
        ? (readableModelIdentifier(requestedModelId) ?? requestedModelId)
        : intl.formatMessage({ id: "chat.model", defaultMessage: "Model" });

    const effortLabel = selectedEffortOption
      ? modelEffortLabel(intl, selectedEffortOption.value, selectedEffortOption.label)
      : undefined;

    const fastActive = Boolean(
      selectedServiceTier === "fast" ||
        selectedModel?.serviceTiers?.some(
          (t) => t.id === selectedServiceTier && t.name.toLowerCase() === "fast",
        ),
    );

    const requestedPerm =
      composerSnapshot.draft.selections.permissionProfile ??
      props.effectiveSelections?.permissionProfile ??
      null;
    const selectedPerm =
      catalogPermissions.find(
        (p) => p.value === requestedPerm || p.nativeProfileId === requestedPerm,
      ) ?? catalogPermissions[0];
    const showPermissions = hasPermissionProfileChoices(catalogPermissions);
    const permissionItems: ComposerPermissionItem[] = catalogPermissions.map((p) => ({
      id: p.value,
      label: displayPermissionLabel(p, intl),
      description: displayPermissionDescription(p, intl) ?? undefined,
      selected: p.value === selectedPerm?.value,
      disabled: p.disabled,
      dangerous: p.mode === "full",
    }));

    const attachments: ComposerAttachmentCardItem[] = composerSnapshot.draft.attachments.map((a) => ({
      id: a.id,
      name: a.name,
      isImage: a.mimeType.startsWith("image/"),
      previewUrl: a.mimeType.startsWith("image/") && a.uri ? a.uri : undefined,
      statusLabel:
        a.lifecycle === "uploading" || a.lifecycle === "processing" || a.lifecycle === "pending"
          ? intl.formatMessage({ id: "common.loading", defaultMessage: "Loading…" })
          : a.lifecycle === "failed"
            ? intl.formatMessage({ id: "common.retry", defaultMessage: "Try again" })
            : "",
      lifecycle: a.lifecycle,
      removeLabel: intl.formatMessage(
        { id: "composer.context.remove", defaultMessage: "Remove context: {title}" },
        { title: a.name },
      ),
    }));

    const contextChips: ComposerContextChipItem[] = composerSnapshot.draft.context.map((ctx) => ({
      id: ctx.id,
      title: ctx.title,
      subtitle: ctx.uri ?? ctx.kind,
      removeLabel: intl.formatMessage(
        { id: "composer.contextChip.remove", defaultMessage: "Remove {title}" },
        { title: ctx.title },
      ),
    }));

    const queuedItems: ComposerServerQueuedItem[] = (props.queuedSubmissions ?? []).map((q) => ({
      id: q.id,
      preview: q.preview,
      senderName: q.sender?.name,
      stateLabel: q.error ?? undefined,
      isError: Boolean(q.error),
      canSteer: Boolean(q.actionable && props.onSteerQueuedSubmission),
      canEdit: false,
      canDelete: Boolean(q.actionable && props.onDeleteQueuedSubmission),
      canWithdraw: Boolean(!q.actionable && props.onWithdrawQueuedSubmission),
      steerLabel: intl.formatMessage({ id: "chat.queue.steer", defaultMessage: "Steer with queued message" }),
      deleteLabel: intl.formatMessage({ id: "chat.queue.delete", defaultMessage: "Delete queued message" }),
      withdrawLabel: intl.formatMessage({ id: "common.cancel", defaultMessage: "Cancel" }),
    }));

    const selectionTuple = projectionRef.current?.selection ?? [
      currentProjection.text.length,
      currentProjection.text.length,
    ];

    return {
      visible: props.composerVisible,
      presentation: "workbench",
      value: currentProjection.text,
      inlineSpans: inlineSpans.length > 0 ? inlineSpans : undefined,
      bufferSync: {
        seq: bufferSeqRef.current,
        text: currentProjection.text,
        selection: selectionTuple,
      },
      focusRequest,
      placeholder:
        props.placeholder ??
        intl.formatMessage({
          id: "chat.companionPlaceholder",
          defaultMessage: "Share your thoughts, or ask me to help with something",
        }),
      placeholderPending: props.placeholderPending,
      returnSubmits: false,
      isStreaming: props.isStreaming,
      isRecovering: props.isRecovering,
      isUnstable: props.isUnstable,
      isStopping: props.isStopping,
      disabled: props.composerDisabled,
      submissionDisabled: props.submissionDisabled,
      draftError:
        composerSnapshot.draft.lifecycle.phase === "failed"
          ? (composerSnapshot.draft.lifecycle.error ?? undefined)
          : undefined,
      dismissErrorLabel: intl.formatMessage({ id: "common.close", defaultMessage: "Close" }),
      queuedItems: queuedItems.length > 0 ? queuedItems : undefined,
      queueHeaderLabel:
        queuedItems.length > 0
          ? intl.formatMessage({
              id: "chat.queue.followUps",
              defaultMessage: "Queued follow-ups",
            })
          : undefined,
      contextChips: contextChips.length > 0 ? contextChips : undefined,
      attachments: attachments.length > 0 ? attachments : undefined,
      suggestions: suggestionsViewModel,
      attachmentsEnabled: Boolean(props.onResolveAttachment),
      addLabel: intl.formatMessage({ id: "composer.add", defaultMessage: "Add" }),
      attachFilesLabel: intl.formatMessage({ id: "chat.attach", defaultMessage: "Attach files" }),
      executionHostLabel: props.isNewThreadDraft ? (props.hostLabel ?? undefined) : undefined,
      modelDisplayOnly,
      modelLabel,
      effortLabel,
      fastActive,
      modelTriggerTitle: modelLabel,
      showPermissions,
      permissionsLabel: selectedPerm ? displayPermissionLabel(selectedPerm, intl) : undefined,
      permissionsAriaLabel: intl.formatMessage({
        id: "composer.permissions",
        defaultMessage: "Permissions",
      }),
      permissionsOpen,
      permissionItems: showPermissions ? permissionItems : undefined,
      mentionSuggestionsEnabled: Boolean(props.catalog || conversationReferences),
      mentionButtonLabel: intl.formatMessage({ id: "composer.context.title", defaultMessage: "Conversations and files" }),
      stopVisible: trailing.stop,
      primaryAction,
      primaryActionLabel,
      stopLabel: intl.formatMessage({ id: "chat.stopResponse", defaultMessage: "Stop response" }),
      primaryDisabled: trailing.primary === null || !canSubmitNow,
    };
  }, [
    catalogPermissions,
    composerSnapshot.canSubmit,
    composerSnapshot.draft.attachments,
    composerSnapshot.draft.context,
    composerSnapshot.draft.lifecycle,
    composerSnapshot.draft.selections.permissionProfile,
    conversationReferences,
    currentProjection.atomicSpans,
    currentProjection.text,
    focusRequest,
    intl,
    modelDisplayOnly,
    permissionsOpen,
    props.availableFollowUpActions,
    props.catalog,
    props.composerDisabled,
    props.composerVisible,
    props.defaultFollowUpAction,
    props.effectiveSelections?.permissionProfile,
    props.hostLabel,
    props.isNewThreadDraft,
    props.isRecovering,
    props.isStopping,
    props.isStreaming,
    props.isUnstable,
    props.onDeleteQueuedSubmission,
    props.onResolveAttachment,
    props.onSteerQueuedSubmission,
    props.onWithdrawQueuedSubmission,
    props.placeholder,
    props.placeholderPending,
    props.queuedSubmissions,
    props.submissionDisabled,
    requestedModelId,
    selectedEffortOption,
    selectedModel,
    selectedServiceTier,
    suggestionsViewModel,
  ]);

  const headerModel = useMemo<MobileNativeChatHeaderModel>(
    () => ({
      title: props.title,
      subtitle: props.subtitle ?? null,
      isStreaming: props.isStreaming,
      isReconnecting: props.isReconnecting,
      showSidebarButton: Boolean(shell?.mobileSidebar || !shell?.sidebarOpen),
      showSearchButton: true,
      showNewChatButton: !props.isNewThreadDraft,
      showRightPanelButton: Boolean(props.showRightPanelButton),
      rightPanelActive: Boolean(shell?.rightPanelOpen),
    }),
    [
      props.isNewThreadDraft,
      props.isReconnecting,
      props.isStreaming,
      props.showRightPanelButton,
      props.subtitle,
      props.title,
      shell?.mobileSidebar,
      shell?.rightPanelOpen,
      shell?.sidebarOpen,
    ],
  );

  const viewModel = useMemo<Omit<MobileNativeChatSurfaceProps, "onAction" | "onHaptic">>(
    () => ({
      conversationKey: props.conversationKey,
      dark: props.dark,
      touch,
      scrollToBottomSeq: scrollSeq,
      hasOlderHistory:
        timelineProjection.hasHiddenLocalTurns || Boolean(props.historyHasOlder),
      loadingOlderHistory: Boolean(props.historyLoadingOlder),
      bannerMessage: props.bannerMessage ?? null,
      bannerTone: props.bannerTone,
      header: headerModel,
      emptyState:
        timelineProjection.items.length === 0
          ? {
              heading:
                props.emptyHeading ??
                intl.formatMessage({
                  id: "chat.companionHeading",
                  defaultMessage: "What would you like to do together today?",
                }),
              description: props.emptyDescription ?? null,
              workspaceLabel: props.workspaceLabel ?? null,
              hostLabel: props.hostLabel ?? null,
            }
          : null,
      items: timelineProjection.items,
      activeTodo: timelineProjection.activeTodo,
      pendingInteraction: pendingInteractionModel,
      composer: composerData,
      labels,
    }),
    [
      composerData,
      headerModel,
      intl,
      labels,
      pendingInteractionModel,
      props.bannerMessage,
      props.bannerTone,
      props.conversationKey,
      props.dark,
      props.emptyDescription,
      props.emptyHeading,
      props.historyHasOlder,
      props.historyLoadingOlder,
      props.hostLabel,
      props.workspaceLabel,
      scrollSeq,
      timelineProjection.activeTodo,
      timelineProjection.hasHiddenLocalTurns,
      timelineProjection.items,
      touch,
    ],
  );

  const computeStageRect = useCallback((): MobileNativeChatStageRect | undefined => {
    if (typeof window === "undefined") return undefined;
    if (!shell || shell.mobileSidebar || !shell.sceneBounds) return undefined;
    const hasDockedSidePanels =
      shell.sidebarOpen || (shell.rightPanelOpen && !shell.rightPanelFullWidth);
    if (!hasDockedSidePanels) return undefined;
    const bounds = shell.sceneBounds("primary");
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return undefined;
    return {
      x: Math.max(0, Math.round(bounds.x)),
      y: 0,
      width: Math.round(bounds.width),
      height: Math.round(window.innerHeight),
    };
  }, [shell]);

  const submitDraft = useCallback(async () => {
    const controller = props.composerController;
    const snap = controller.getSnapshot();
    if (
      props.composerDisabled ||
      props.submissionDisabled ||
      !snap.canSubmit ||
      snap.draft.lifecycle.phase === "submitting"
    ) {
      return;
    }
    if (projectionRef.current) {
      controller.dispatch({
        type: "set-document",
        document: projectionRef.current.projection.document,
      });
    }

    const admittedFollowUp = resolveComposerFollowUpAction(
      props.defaultFollowUpAction,
      props.availableFollowUpActions,
    );
    if (props.isStreaming && !snap.draft.handoff && admittedFollowUp === null) {
      return;
    }

    let intent: SubmitIntent;
    try {
      intent = controller.createSubmitIntent();
      if (!modelDisplayOnly && selectedModel && !props.isStreaming) {
        intent = {
          ...intent,
          selections: {
            ...intent.selections,
            model: selectedModel.value,
            ...(!isSessionPolicy && requestedServiceTier !== null
              ? { serviceTier: selectedServiceTier }
              : {}),
            ...(selectedEffortValue ? { effort: selectedEffortValue } : {}),
          },
        };
      }
    } catch {
      return;
    }

    const submittedDraftId = snap.draft.id;
    controller.dispatch({ type: "set-lifecycle", phase: "submitting" });
    try {
      const followUpAction = props.isStreaming && !intent.handoff ? admittedFollowUp : null;
      const accepted = await props.onSubmit(intent, { followUpAction });
      const settlement = typeof accepted === "object"
        ? accepted : { status: accepted === false ? "rejected" : "accepted" } as const;
      controller.settleSubmission(submittedDraftId, intent, settlement);
      if (settlement.status === "accepted") {
        setScrollSeq((v) => v + 1);
      }
    } catch {
      controller.settleSubmission(submittedDraftId, intent, { status: "rejected" });
    }
  }, [
    isSessionPolicy,
    modelDisplayOnly,
    props,
    requestedServiceTier,
    selectedEffortValue,
    selectedModel,
    selectedServiceTier,
  ]);

  const handleInboundActionRef = useRef<(action: string, payloadJson: string) => void>(() => {});
  handleInboundActionRef.current = (action: string, payloadJson: string) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = payloadJson ? (JSON.parse(payloadJson) as Record<string, unknown>) : {};
    } catch {
      payload = {};
    }

    switch (action) {
      case "open-sidebar": {
        shell?.toggleSidebar();
        break;
      }
      case "new-chat": {
        props.onNewChat();
        break;
      }
      case "open-search": {
        props.onOpenSearch();
        break;
      }
      case "toggle-right-panel": {
        shell?.toggleRightPanel();
        break;
      }
      case "open-workspace-picker": {
        props.onOpenWorkspacePicker?.();
        break;
      }
      case "load-older": {
        if (timelineProjection.hasHiddenLocalTurns) {
          setTurnLimit((prev) => prev + TURN_WINDOW_STEP);
        } else {
          props.onLoadOlder?.();
        }
        break;
      }
      case "copy-text":
      case "turn-copy": {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (text) {
          void writeTextToClipboard(text);
        }
        break;
      }
      case "turn-fork": {
        const turnId = typeof payload.turnId === "string" ? (payload.turnId as TurnId) : null;
        if (turnId && props.onForkTurn) {
          void props.onForkTurn(turnId).catch(() => undefined);
        }
        break;
      }
      case "continue-turn": {
        const turnId = typeof payload.turnId === "string" ? (payload.turnId as TurnId) : null;
        if (turnId && props.onContinueTurn) {
          props.onContinueTurn(turnId);
        }
        break;
      }
      case "open-file":
      case "open-link":
      case "open-attachment": {
        const rawTarget =
          typeof payload.path === "string"
            ? payload.path
            : typeof payload.href === "string"
              ? payload.href
              : typeof payload.target === "string"
                ? payload.target
                : "";
        if (rawTarget) {
          const decision = resolveStandardChatResource(rawTarget, {
            cwd: props.cwd ?? null,
            externalResourcePolicy: "allow",
          });
          if (decision.allowed && decision.target !== null) {
            props.onOpenResource?.(decision.target, decision);
          }
        }
        break;
      }
      case "review-diff": {
        const blockId = typeof payload.blockId === "string" ? payload.blockId : "";
        const path = typeof payload.path === "string" ? payload.path : undefined;
        const diffBlock = timelineProjection.turnDiffBlocksById.get(blockId);
        if (diffBlock && props.onReviewTurnDiff) {
          props.onReviewTurnDiff(diffBlock, path);
        }
        break;
      }
      case "open-subagent": {
        const threadId = typeof payload.threadId === "string" ? payload.threadId : "";
        const name = typeof payload.name === "string" ? payload.name : undefined;
        if (threadId) {
          props.onOpenSubagent?.(threadId, name);
        }
        break;
      }
      case "open-embedded-capability": {
        const rawSource = typeof payload.rawSource === "string" ? payload.rawSource : "";
        const title =
          typeof payload.title === "string" && payload.title.trim().length > 0
            ? payload.title.trim()
            : intl.formatMessage({ id: "chat.visualization.title", defaultMessage: "Visualization" });
        if (payload.kind === "mermaid-diagram" && rawSource && typeof document !== "undefined") {
          const blocks = document.querySelectorAll<HTMLElement>(
            ".workbench-conversation-route .chat-mermaid-block",
          );
          let openedExistingPreview = false;
          for (const blockEl of blocks) {
            const copyText = blockEl.getAttribute("data-markdown-copy-text") ?? "";
            if (copyText.includes(rawSource.trim())) {
              const expandBtn = blockEl.querySelector<HTMLButtonElement>(
                'button[aria-label="Expand Mermaid diagram"]',
              );
              if (expandBtn) {
                expandBtn.click();
                openedExistingPreview = true;
                break;
              }
            }
          }
          if (openedExistingPreview) {
            break;
          }
        }
        if (rawSource) {
          setEmbeddedPreview({ title, rawSource });
        }
        break;
      }
      case "composer-text-change": {
        const text = typeof payload.text === "string" ? payload.text : "";
        const selStart =
          typeof payload.selectionStart === "number" ? payload.selectionStart : text.length;
        const selEnd =
          typeof payload.selectionEnd === "number" ? payload.selectionEnd : selStart;
        if (projectionRef.current) {
          const edit = projectionRef.current.applyUserTextEdit(text, [selStart, selEnd]);
          if (edit.rewroteBuffer) {
            bufferSeqRef.current += 1;
          }
          props.composerController.dispatch({
            type: "set-document",
            document: edit.projection.document,
          });
          syncSuggestionsFromProjection();
        }
        break;
      }
      case "composer-selection-change": {
        const selStart = typeof payload.selectionStart === "number" ? payload.selectionStart : 0;
        const selEnd = typeof payload.selectionEnd === "number" ? payload.selectionEnd : selStart;
        projectionRef.current?.setSelection([selStart, selEnd]);
        syncSuggestionsFromProjection();
        break;
      }
      case "composer-primary-action": {
        void submitDraft();
        break;
      }
      case "composer-stop": {
        props.onCancelStream?.();
        break;
      }
      case "composer-dismiss-error": {
        props.composerController.dispatch({ type: "set-lifecycle", phase: "editing", error: null });
        break;
      }
      case "composer-open-model-picker": {
        setPermissionsOpen(false);
        props.selectionCatalog?.onModelMenuOpen?.();
        setModelPickerOpen(true);
        break;
      }
      case "composer-toggle-permissions": {
        setPermissionsOpen((prev) => !prev);
        break;
      }
      case "composer-select-permission": {
        const permId = typeof payload.id === "string" ? payload.id : null;
        props.composerController.dispatch({
          type: "set-selections",
          patch: { permissionProfile: permId },
        });
        setPermissionsOpen(false);
        break;
      }
      case "composer-insert-mention": {
        const sess = projectionRef.current;
        if (sess) {
          const [caret] = sess.selection;
          const prevChar = caret > 0 ? sess.projection.text[caret - 1] : "";
          const triggerPrefix = prevChar && !/\s/u.test(prevChar) ? " @" : "@";
          const edit = sess.insertText(triggerPrefix);
          bufferSeqRef.current += 1;
          props.composerController.dispatch({
            type: "set-document",
            document: edit.projection.document,
          });
          syncSuggestionsFromProjection();
          requestNativeComposerFocus(true);
        }
        break;
      }
      case "composer-select-suggestion": {
        const id = typeof payload.id === "string" ? payload.id : "";
        const sess = projectionRef.current;
        const query = suggestionQueryRef.current;
        const suggestion = activeSuggestionsRef.current.find((s) => s.id === id);
        if (sess && query && suggestion) {
          const snap = props.composerController.getSnapshot();
          if (suggestion.kind === "command" && suggestion.submitOnSelect) {
            const replaced = sess.applyUserTextEdit(
              sess.projection.text.slice(0, query.from) +
                `/${suggestion.label}` +
                sess.projection.text.slice(query.to),
              [query.from + suggestion.label.length + 1, query.from + suggestion.label.length + 1],
            );
            if (
              replaced.projection.document.blocks.length === 1 &&
              replaced.projection.document.blocks[0]?.type === "paragraph" &&
              composerDocumentToPlainText(replaced.projection.document).trim() ===
                `/${suggestion.label}` &&
              snap.draft.attachments.length === 0 &&
              snap.draft.context.length === 0
            ) {
              bufferSeqRef.current += 1;
              props.composerController.dispatch({
                type: "set-document",
                document: replaced.projection.document,
              });
              suggestionQueryRef.current = null;
              setSuggestionQuery(null);
              void submitDraft();
              break;
            }
          }
          const atomic = suggestionToAtomicInline(suggestion);
          const inserted = sess.insertAtomicInline(atomic, [query.from, query.to], {
            trailingSpace: true,
          });
          bufferSeqRef.current += 1;
          props.composerController.dispatch({
            type: "set-document",
            document: inserted.projection.document,
          });
          suggestionQueryRef.current = null;
          setSuggestionQuery(null);
          requestNativeComposerFocus(true);
        }
        break;
      }
      case "composer-retry-suggestions": {
        setCatalogRetry((r) => r + 1);
        break;
      }
      case "composer-quote-text": {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (text && projectionRef.current) {
          const quoted = projectionRef.current.appendQuote(text);
          bufferSeqRef.current += 1;
          props.composerController.dispatch({
            type: "set-document",
            document: quoted.projection.document,
          });
          syncSuggestionsFromProjection();
          requestNativeComposerFocus(true);
        }
        break;
      }
      case "composer-open-attachment": {
        const id = typeof payload.id === "string" ? payload.id : "";
        const att = props.composerController
          .getSnapshot()
          .draft.attachments.find((a) => a.id === id);
        if (att?.uri) {
          const decision = resolveStandardChatResource(att.uri, {
            cwd: props.cwd ?? null,
            externalResourcePolicy: "allow",
          });
          if (decision.allowed && decision.target !== null) {
            props.onOpenResource?.(decision.target, decision);
          }
        }
        break;
      }
      case "composer-attach": {
        fileInputRef.current?.click();
        break;
      }
      case "composer-remove-attachment": {
        const id = typeof payload.id === "string" ? payload.id : "";
        if (id) {
          const existing = props.composerController
            .getSnapshot()
            .draft.attachments.find((a) => a.id === id);
          props.composerController.dispatch({ type: "remove-attachment", id });
          if (existing) {
            void props.onRemoveAttachment?.(existing);
          }
        }
        break;
      }
      case "composer-remove-context": {
        const id = typeof payload.id === "string" ? payload.id : "";
        if (id) {
          props.composerController.dispatch({ type: "remove-context", id });
        }
        break;
      }
      case "composer-cancel-handoff": {
        props.composerController.dispatch({ type: "cancel-agent-handoff" });
        break;
      }
      case "composer-withdraw-queued": {
        const id = typeof payload.id === "string" ? payload.id : "";
        if (id) props.onWithdrawQueuedSubmission?.(id);
        break;
      }
      case "composer-retry-local-queued": {
        const id = typeof payload.id === "string" ? payload.id : "";
        if (id) props.onRetryLocalQueuedSubmission?.(id);
        break;
      }
      case "composer-delete-queued": {
        const id = typeof payload.id === "string" ? payload.id : "";
        if (id) props.onDeleteQueuedSubmission?.(id);
        break;
      }
      case "composer-steer-queued": {
        const id = typeof payload.id === "string" ? payload.id : "";
        if (id) props.onSteerQueuedSubmission?.(id);
        break;
      }
      case "composer-resume-queue": {
        props.onResumeQueuedSubmissions?.();
        break;
      }
      case "interaction-approval": {
        const block = props.pendingInteraction;
        if (!block || !props.onRespondInteraction) break;
        const decision = payload.decision as ChatValdiApprovalDecision | undefined;
        let mappedAction: ConversationInteractionAction | null = null;
        if (block.type === "elicitation" && block.interactionKind === "tool-approval") {
          if (decision === "approve-once") {
            mappedAction = { type: "accept-elicitation" };
          } else if (decision === "decline") {
            mappedAction = { type: "decline" };
          }
        } else if (block.type === "approval") {
          const pres = presentApprovalRequest(block);
          if (decision === "approve-once") {
            mappedAction = { type: "approve-once" };
          } else if (decision === "approve-always") {
            mappedAction = { type: "approve-always" };
          } else if (decision === "approve-scoped" && pres.scopedApproval) {
            mappedAction =
              pres.scopedApproval.kind === "exec-policy"
                ? { type: "approve-similar" }
                : { type: "approve-session" };
          } else if (decision === "approve-network-host") {
            mappedAction = { type: "approve-network-host" };
          } else if (decision === "decline") {
            mappedAction = { type: "decline" };
          }
        }
        if (mappedAction) {
          setInteractionSubmitting(true);
          setInteractionError(null);
          void props
            .onRespondInteraction(block.requestId, mappedAction)
            .then(() => {
              if (sharedDraftEntry !== undefined && props.interactionDraftScope !== undefined) {
                props.interactionDraftStore?.release(props.interactionDraftScope, sharedDraftEntry);
              }
            })
            .catch((err) => {
              setInteractionError(err instanceof Error ? err.message : String(err));
            })
            .finally(() => setInteractionSubmitting(false));
        }
        break;
      }
      case "interaction-question-select": {
        const block = props.pendingInteraction;
        const optionId = typeof payload.optionId === "string" ? payload.optionId : "";
        if (!block || !optionId) break;
        if (block.type === "question") {
          const q = block.questions[questionStepIndex] ?? block.questions[0];
          if (!q) break;
          setQuestionDraftsById((prev) => {
            const cur: UserInputQuestionDraft = prev[q.id] ?? {
              selectedOptionId: null,
              selectedOptionIds: [],
              freeformText: "",
            };
            const nextDraft: UserInputQuestionDraft = q.multiSelect
              ? {
                  ...cur,
                  selectedOptionIds: (cur.selectedOptionIds ?? []).includes(optionId)
                    ? (cur.selectedOptionIds ?? []).filter((x) => x !== optionId)
                    : [...(cur.selectedOptionIds ?? []), optionId],
                }
              : {
                  ...cur,
                  selectedOptionId: cur.selectedOptionId === optionId ? null : optionId,
                  freeformText: "",
                };
            const nextMap = { ...prev, [q.id]: nextDraft };
            if (sharedDraftEntry) {
              const defaults = createUserInputQuestionDrafts(block.questions);
              sharedDraftEntry.values.set(
                "questions",
                block.questions.map((item, idx) => nextMap[item.id] ?? defaults[idx]!),
              );
            }
            return nextMap;
          });
        } else if (block.type === "option-picker") {
          setOptionSelectedIds((prev) => {
            const next = new Set(prev);
            if (block.allowMultiple) {
              if (next.has(optionId)) next.delete(optionId);
              else next.add(optionId);
            } else {
              next.clear();
              next.add(optionId);
              setOptionOtherText("");
              sharedDraftEntry?.values.set("freeformText", "");
            }
            if (sharedDraftEntry) {
              const labelsList = Array.from(next).map(
                (id) => block.options.find((o) => o.id === id)?.label ?? id,
              );
              sharedDraftEntry.values.set("selectedOptions", labelsList);
            }
            return next;
          });
        }
        break;
      }
      case "interaction-question-other": {
        const block = props.pendingInteraction;
        const val = typeof payload.value === "string" ? payload.value : "";
        if (!block) break;
        if (block.type === "question") {
          const q = block.questions[questionStepIndex] ?? block.questions[0];
          if (!q) break;
          setQuestionDraftsById((prev) => {
            const cur: UserInputQuestionDraft = prev[q.id] ?? {
              selectedOptionId: null,
              selectedOptionIds: [],
              freeformText: "",
            };
            const nextDraft: UserInputQuestionDraft = {
              ...cur,
              ...(q.multiSelect ? {} : { selectedOptionId: null }),
              freeformText: val,
            };
            const nextMap = { ...prev, [q.id]: nextDraft };
            if (sharedDraftEntry) {
              const defaults = createUserInputQuestionDrafts(block.questions);
              sharedDraftEntry.values.set(
                "questions",
                block.questions.map((item, idx) => nextMap[item.id] ?? defaults[idx]!),
              );
            }
            return nextMap;
          });
        } else if (block.type === "option-picker") {
          setOptionOtherText(val);
          sharedDraftEntry?.values.set("freeformText", val);
          if (!block.allowMultiple && val.trim().length > 0) {
            setOptionSelectedIds(new Set());
            sharedDraftEntry?.values.set("selectedOptions", []);
          }
        }
        break;
      }
      case "interaction-question-back": {
        setQuestionStepIndex((prev) => {
          const next = Math.max(0, prev - 1);
          sharedDraftEntry?.values.set("questionIndex", next);
          return next;
        });
        break;
      }
      case "interaction-question-skip": {
        const block = props.pendingInteraction;
        if (!block || !props.onRespondInteraction) break;
        setInteractionSubmitting(true);
        setInteractionError(null);
        void props
          .onRespondInteraction(block.requestId, { type: "cancel" })
          .then(() => {
            if (sharedDraftEntry !== undefined && props.interactionDraftScope !== undefined) {
              props.interactionDraftStore?.release(props.interactionDraftScope, sharedDraftEntry);
            }
          })
          .catch((err) => setInteractionError(err instanceof Error ? err.message : String(err)))
          .finally(() => setInteractionSubmitting(false));
        break;
      }
      case "interaction-question-submit": {
        const block = props.pendingInteraction;
        if (!block || !props.onRespondInteraction) break;
        if (block.type === "question") {
          if (questionStepIndex < block.questions.length - 1) {
            setQuestionStepIndex((prev) => {
              const next = prev + 1;
              sharedDraftEntry?.values.set("questionIndex", next);
              return next;
            });
            break;
          }
          const answers: Record<string, readonly string[]> = {};
          for (const q of block.questions) {
            const d = questionDraftsById[q.id];
            const picked: string[] = [];
            if (q.multiSelect) {
              for (const id of d?.selectedOptionIds ?? []) {
                const opt = q.options.find((o) => o.id === id);
                if (opt) picked.push(opt.label);
              }
            } else if (d?.selectedOptionId) {
              const opt = q.options.find((o) => o.id === d.selectedOptionId);
              if (opt) picked.push(opt.label);
            }
            if (d?.freeformText?.trim()) {
              picked.push(d.freeformText.trim());
            }
            answers[q.id] = picked;
          }
          const submitAction: ConversationInteractionAction =
            block.method === "mcpServer/elicitation/request"
              ? { type: "answer", values: Object.values(answers).flat() }
              : { type: "answer-questions", answers };
          setInteractionSubmitting(true);
          setInteractionError(null);
          void props
            .onRespondInteraction(block.requestId, submitAction)
            .then(() => {
              if (sharedDraftEntry !== undefined && props.interactionDraftScope !== undefined) {
                props.interactionDraftStore?.release(props.interactionDraftScope, sharedDraftEntry);
              }
            })
            .catch((err) => setInteractionError(err instanceof Error ? err.message : String(err)))
            .finally(() => setInteractionSubmitting(false));
        } else if (block.type === "option-picker") {
          const picked: string[] = [];
          for (const id of optionSelectedIds) {
            const opt = block.options.find((o) => o.id === id);
            picked.push(opt ? opt.label : id);
          }
          setInteractionSubmitting(true);
          setInteractionError(null);
          void props
            .onRespondInteraction(block.requestId, {
              type: "submit-option-picker",
              action: "submit",
              selectedOptions: picked,
              freeformAnswer: optionOtherText.trim() || null,
            })
            .then(() => {
              if (sharedDraftEntry !== undefined && props.interactionDraftScope !== undefined) {
                props.interactionDraftStore?.release(props.interactionDraftScope, sharedDraftEntry);
              }
            })
            .catch((err) => setInteractionError(err instanceof Error ? err.message : String(err)))
            .finally(() => setInteractionSubmitting(false));
        }
        break;
      }
      case "interaction-async-select": {
        const questionId = typeof payload.questionId === "string" ? payload.questionId : "";
        const index = typeof payload.index === "number" ? payload.index : -1;
        if (!questionId || index < 0) break;
        setAsyncQuestionDrafts((prev) => {
          const cur = prev[questionId] ?? { selectedIndex: null, otherText: "" };
          return {
            ...prev,
            [questionId]: {
              selectedIndex: cur.selectedIndex === index ? null : index,
              otherText: "",
            },
          };
        });
        break;
      }
      case "interaction-async-other": {
        const questionId = typeof payload.questionId === "string" ? payload.questionId : "";
        const val = typeof payload.value === "string" ? payload.value : "";
        if (!questionId) break;
        setAsyncQuestionDrafts((prev) => ({
          ...prev,
          [questionId]: { selectedIndex: null, otherText: val },
        }));
        break;
      }
      case "interaction-async-submit": {
        const questionId = typeof payload.questionId === "string" ? payload.questionId : "";
        const question = timelineProjection.asyncQuestionsById.get(questionId);
        if (!question || !props.onAnswerAsyncQuestion) break;
        const draft = asyncQuestionDrafts[questionId] ?? { selectedIndex: null, otherText: "" };
        const answerText =
          draft.selectedIndex !== null
            ? (question.options[draft.selectedIndex] ?? "").trim()
            : draft.otherText.trim();
        if (!answerText) break;
        setAsyncQuestionSubmittingIds((prev) => new Set([...prev, questionId]));
        setAsyncQuestionErrors((prev) => {
          const next = { ...prev };
          delete next[questionId];
          return next;
        });
        void props
          .onAnswerAsyncQuestion(question, answerText)
          .catch((err) => {
            setAsyncQuestionErrors((prev) => ({
              ...prev,
              [questionId]: err instanceof Error ? err.message : String(err),
            }));
          })
          .finally(() => {
            setAsyncQuestionSubmittingIds((prev) => {
              const next = new Set(prev);
              next.delete(questionId);
              return next;
            });
          });
        break;
      }
    }
  };

  // Bridge session lifecycle (`native-chat-present` / `native-chat-update` / `native-chat-dismiss`)
  const sessionIdRef = useRef<string | null>(null);
  const latestPayloadRef = useRef<{
    viewModel: Record<string, unknown>;
    stageRect: MobileNativeChatStageRect | undefined;
  } | null>(null);
  const lastSentRef = useRef<{
    sessionId: string;
    viewModel: Record<string, unknown>;
    stageRectKey: string;
  } | null>(null);
  const rafRef = useRef<number | null>(null);

  latestPayloadRef.current = {
    viewModel: viewModel as unknown as Record<string, unknown>,
    stageRect: computeStageRect(),
  };

  useEffect(() => {
    if (!shouldPresent || typeof window === "undefined") {
      if (sessionIdRef.current !== null && typeof window !== "undefined") {
        const identity = mobileContainer(window);
        const transport = resolveMobileContainerTransport(window);
        if (identity && transport) {
          const dismissReq: MobileContainerRequest = {
            ...identity,
            type: "native-chat-dismiss",
            sessionId: sessionIdRef.current,
          };
          transport.postMessage(JSON.stringify(dismissReq));
        }
        sessionIdRef.current = null;
        lastSentRef.current = null;
      }
      return;
    }

    const identity = mobileContainer(window);
    const transport = resolveMobileContainerTransport(window);
    if (!identity || !transport || identity.capabilities?.valdiNativeChat !== true) {
      return;
    }

    const sessionId = String(++nextNativeChatSessionSequence);
    sessionIdRef.current = sessionId;
    const initial = latestPayloadRef.current!;

    const onMobileEvent = (event: Event) => {
      const detail: unknown = (event as CustomEvent).detail;
      if (!isMobileContainerEvent(detail, identity.runtimeId)) return;
      if (detail.type === "native-chat-action" && detail.sessionId === sessionId) {
        handleInboundActionRef.current(detail.action, detail.payloadJson);
      }
    };

    window.addEventListener("opencraft-mobile", onMobileEvent);
    const presentReq: MobileContainerRequest = {
      ...identity,
      type: "native-chat-present",
      sessionId,
      ...(initial.stageRect ? { stageRect: initial.stageRect } : {}),
      viewModel: initial.viewModel,
    };
    const initialRectKey = initial.stageRect
      ? `${initial.stageRect.x},${initial.stageRect.y},${initial.stageRect.width},${initial.stageRect.height}`
      : "";
    lastSentRef.current = {
      sessionId,
      viewModel: initial.viewModel,
      stageRectKey: initialRectKey,
    };
    transport.postMessage(JSON.stringify(presentReq));

    const handleResize = () => {
      if (sessionIdRef.current !== sessionId || !latestPayloadRef.current) return;
      const nextRect = computeStageRect();
      const nextRectKey = nextRect
        ? `${nextRect.x},${nextRect.y},${nextRect.width},${nextRect.height}`
        : "";
      lastSentRef.current = {
        sessionId,
        viewModel: latestPayloadRef.current.viewModel,
        stageRectKey: nextRectKey,
      };
      const updateReq: MobileContainerRequest = {
        ...identity,
        type: "native-chat-update",
        sessionId,
        ...(nextRect ? { stageRect: nextRect } : {}),
        viewModel: latestPayloadRef.current.viewModel,
      };
      transport.postMessage(JSON.stringify(updateReq));
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("opencraft-mobile", onMobileEvent);
      window.removeEventListener("resize", handleResize);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (sessionIdRef.current === sessionId) {
        sessionIdRef.current = null;
        lastSentRef.current = null;
        const dismissReq: MobileContainerRequest = {
          ...identity,
          type: "native-chat-dismiss",
          sessionId,
        };
        transport.postMessage(JSON.stringify(dismissReq));
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldPresent]);

  useEffect(() => {
    const sessionId = sessionIdRef.current;
    if (!shouldPresent || !sessionId || typeof window === "undefined") return;
    const currentSnapshot = latestPayloadRef.current;
    if (currentSnapshot) {
      const rectKey = currentSnapshot.stageRect
        ? `${currentSnapshot.stageRect.x},${currentSnapshot.stageRect.y},${currentSnapshot.stageRect.width},${currentSnapshot.stageRect.height}`
        : "";
      const prevSent = lastSentRef.current;
      if (
        prevSent &&
        prevSent.sessionId === sessionId &&
        prevSent.viewModel === currentSnapshot.viewModel &&
        prevSent.stageRectKey === rectKey
      ) {
        return;
      }
    }
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const activeSession = sessionIdRef.current;
      const current = latestPayloadRef.current;
      if (!activeSession || !current) return;
      const rectKey = current.stageRect
        ? `${current.stageRect.x},${current.stageRect.y},${current.stageRect.width},${current.stageRect.height}`
        : "";
      const prevSent = lastSentRef.current;
      if (
        prevSent &&
        prevSent.sessionId === activeSession &&
        prevSent.viewModel === current.viewModel &&
        prevSent.stageRectKey === rectKey
      ) {
        return;
      }
      const identity = mobileContainer(window);
      const transport = resolveMobileContainerTransport(window);
      if (!identity || !transport) return;
      lastSentRef.current = {
        sessionId: activeSession,
        viewModel: current.viewModel,
        stageRectKey: rectKey,
      };
      const updateReq: MobileContainerRequest = {
        ...identity,
        type: "native-chat-update",
        sessionId: activeSession,
        ...(current.stageRect ? { stageRect: current.stageRect } : {}),
        viewModel: current.viewModel,
      };
      transport.postMessage(JSON.stringify(updateReq));
    });
  });

  const handleFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      const resolver = props.onResolveAttachment;
      if (!resolver || files.length === 0) return;
      for (const file of files) {
        const attachmentId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const draftId = props.composerController.getSnapshot().draft.id;
        const pending: ComposerAttachment = {
          id: attachmentId,
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          uri: null,
          lifecycle: "uploading",
          error: null,
        };
        props.composerController.dispatch({
          type: "add-attachment",
          attachment: pending,
        });
        void Promise.resolve(resolver(file, pending))
          .then((resolved) => {
            if (props.composerController.getSnapshot().draft.id !== draftId) return;
            props.composerController.dispatch({
              type: "update-attachment",
              id: attachmentId,
              patch: {
                name: resolved.name,
                mimeType: resolved.mimeType,
                size: resolved.size,
                uri: resolved.uri,
                lifecycle: resolved.lifecycle,
                error: resolved.error,
                metadata: resolved.metadata,
              },
            });
          })
          .catch((err) => {
            if (props.composerController.getSnapshot().draft.id !== draftId) return;
            props.composerController.dispatch({
              type: "update-attachment",
              id: attachmentId,
              patch: {
                lifecycle: "failed",
                error: err instanceof Error ? err.message : String(err),
              },
            });
          });
      }
    },
    [props.composerController, props.onResolveAttachment],
  );

  if (!nativeChatPrefEnabled) return null;

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={handleFileChange}
      />
      {embeddedPreview !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={embeddedPreview.title}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            backgroundColor: "rgba(0, 0, 0, 0.65)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={() => setEmbeddedPreview(null)}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 720,
              maxHeight: "82vh",
              display: "flex",
              flexDirection: "column",
              borderRadius: 14,
              backgroundColor: "var(--color-background-surface, #1e1e22)",
              color: "var(--color-text-primary, #f4f4f6)",
              border: "1px solid var(--color-border-subtle, rgba(255,255,255,0.12))",
              overflow: "hidden",
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "12px 16px",
                borderBottom: "1px solid var(--color-border-subtle, rgba(255,255,255,0.1))",
              }}
            >
              <strong>{embeddedPreview.title}</strong>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => void writeTextToClipboard(embeddedPreview.rawSource)}
                >
                  {intl.formatMessage({ id: "browser.menu.copy", defaultMessage: "Copy" })}
                </button>
                <button type="button" onClick={() => setEmbeddedPreview(null)}>
                  {intl.formatMessage({ id: "common.close", defaultMessage: "Close" })}
                </button>
              </div>
            </div>
            <pre
              style={{
                margin: 0,
                padding: 16,
                overflow: "auto",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              <code>{embeddedPreview.rawSource}</code>
            </pre>
          </div>
        </div>
      ) : null}
    </>
  );
}

