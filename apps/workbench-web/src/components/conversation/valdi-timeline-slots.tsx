import {
  type AgentActivityRenderUnit,
  type AsyncQuestion,
  type ConversationDetailLevel,
  type HookStats,
  type ReasoningRenderUnit,
  type SubagentActivityRenderUnit,
  type TextTimelineBlock,
  type TimelineBlock,
  type TimelineTurnPresentationPlan,
  type UserInputQuestion,
  type UserInputQuestionDraft,
  type UserMessageTimelineBlock,
  aggregateUserInputQuestionAnswers,
  createUserInputQuestionDrafts,
  formatHookEventName,
  formatHookSource,
  presentApprovalRequest,
  selectUserInputQuestionOption,
} from "@opencraft/chat-core";
import {
  collectAgentActivityImageSources,
  compileMarkdownToValdiBlocks,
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
  renderValdiBlocksToHtml,
  type ValdiDocBlock,
} from "@opencraft/chat-core/valdi-timeline-projection";

export {
  projectApprovalBlockToValdi,
  projectOptionPickerBlockToValdi,
  projectQuestionBlockToValdi,
};
import { ChatDocumentStreamingSession } from "@opencraft/chat-document";
import {
  ImagePreview,
  WebChatDocument,
  resolveStandardChatResource,
  writeTextToClipboard,
  writeToClipboard,
} from "@opencraft/chat-render-web";
import { downloadBlob } from "@opencraft/design-system-web/download";
import { isTouchPresentation, subscribeTouchPresentation } from "@opencraft/design-system-web/input-presentation";
import { useValdiRuntimeModule } from "@opencraft/design-system-web/timeline-engine";
import type {
  ChatActivitySurfaceProps,
  ChatInteractionSurfaceProps,
  ChatMessageSurfaceProps,
  ChatResourceSurfaceProps,
  ChatThinkingSurfaceProps,
  ChatTurnActionsSurfaceProps,
  ChatTurnSegment,
  ChatTurnSurfaceProps,
  ChatValdiHookStatRow,
} from "@opencraft/design-system-web/valdi";
import { createDeferredView } from "@opencraft/extension-react";
import { useIntl } from "@opencraft/i18n/react";
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ConversationInteractionContext,
  type ConversationInteractionAction,
} from "../conversation-renderers/render-contexts";
import { observeChatMediaDiagnostic } from "../../runtime/media-diagnostics";
import {
  ActivityDisclosureStateContext,
  AsyncQuestionContext,
  CommandViewStateContext,
  ConversationDetailContext,
  HistoryItemDetailContext,
  SubagentNavigationContext,
  ToolActivityPresenterContext,
  ToolCallContentRendererContext,
  presentToolActivityForCheck,
  useLatestTurnFollowContentRef,
} from "./valdi-timeline-helpers";
import { ConversationContentBoundary } from "./content-window";
import { useConversationMediaSource } from "./conversation-media-source";
import { ConversationDocumentContext } from "./document-context";
import { ConversationEntryMotionContext } from "./entry-motion";
import { blockItemIds, useRevealSearchItem } from "./search-target";
import { formatConversationSentTimestamp } from "./message-timestamp";
import { playSendFlight, takeSendOrigin } from "./send-flight";

const FULL_WIDTH_AUTO_STYLE = { width: "100%", height: "auto" } as const;
const EMPTY_ACTIVITY_GROUPS: readonly never[] = [];
const NOOP_RETURN_FOCUS = () => null;
const COPY_CLIPBOARD_HANDLER = (text: string) => {
  void writeTextToClipboard(text);
};
const DOWNLOAD_PLAN_HANDLER = (rawText: string, planTitle: string) => {
  const slug =
    planTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-|-$/gu, "") || "plan";
  downloadBlob(new Blob([rawText], { type: "text/markdown;charset=utf-8" }), `${slug}.md`);
};

const SubmissionRecoveryNotice = createDeferredView(
  async () => (await import("../submission-recovery-notice")).SubmissionRecoveryNotice,
);

function usePersistedValdiFlag(
  restoreKey: string,
  defaultValue = false,
  legacyKey?: string,
): readonly [boolean, (next: boolean) => void] {
  const choices = useContext(ActivityDisclosureStateContext);
  const [value, setValueState] = useState<boolean>(
    () =>
      choices?.get(restoreKey)?.settledExpanded ??
      (legacyKey ? choices?.get(legacyKey)?.settledExpanded : undefined) ??
      defaultValue,
  );
  const setValue = useCallback(
    (next: boolean) => {
      const entry = {
        runningCollapsed: !next,
        settledExpanded: next,
      };
      choices?.set(restoreKey, entry);
      if (legacyKey) choices?.set(legacyKey, entry);
      setValueState(next);
    },
    [choices, legacyKey, restoreKey],
  );
  return [value, setValue];
}

function usePersistedValdiRowMap(
  prefix: string,
): readonly [Readonly<Record<string, boolean>>, (rowId: string, expanded: boolean) => void] {
  const choices = useContext(ActivityDisclosureStateContext);
  const commandViews = useContext(CommandViewStateContext);
  const [expandedById, setExpandedById] = useState<Readonly<Record<string, boolean>>>(() => {
    const initial: Record<string, boolean> = {};
    if (commandViews) {
      for (const [cmdId, state] of commandViews.entries()) {
        if (state.open) initial[cmdId] = true;
      }
    }
    if (choices) {
      for (const [key, entry] of choices.entries()) {
        if (key.startsWith("tool:")) {
          initial[key.slice(5)] = entry.settledExpanded;
        } else if (key.startsWith(prefix)) {
          initial[key.slice(prefix.length)] = entry.settledExpanded;
        }
      }
    }
    return initial;
  });
  const toggleRow = useCallback(
    (rowId: string, expanded: boolean) => {
      const entry = {
        runningCollapsed: !expanded,
        settledExpanded: expanded,
      };
      choices?.set(`${prefix}${rowId}`, entry);
      choices?.set(`tool:${rowId}`, entry);
      commandViews?.set(rowId, { open: expanded, scrollTop: 0, scrollLeft: 0, followOutput: true });
      setExpandedById((prev) => (prev[rowId] === expanded ? prev : { ...prev, [rowId]: expanded }));
    },
    [choices, commandViews, prefix],
  );
  return [expandedById, toggleRow];
}

export function useValdiTimelineTouch(): boolean {
  return useSyncExternalStore(
    (onChange) => (typeof document === "undefined" ? () => {} : subscribeTouchPresentation(document, onChange)),
    () => (typeof document === "undefined" ? false : isTouchPresentation(document)),
    () => false,
  );
}

export function collectValdiEmbedBlocks(
  blocks: readonly ValdiDocBlock[],
): readonly Extract<ValdiDocBlock, { kind: "embed" }>[] {
  const out: Extract<ValdiDocBlock, { kind: "embed" }>[] = [];
  const walk = (list: readonly ValdiDocBlock[]) => {
    for (const block of list) {
      if (block.kind === "embed") {
        out.push(block);
      } else if (block.kind === "blockquote") {
        walk(block.blocks);
      } else if (block.kind === "list") {
        for (const item of block.items) walk(item.blocks);
      }
    }
  };
  walk(blocks);
  return out;
}

function UserImageResolverProbe({
  documentId,
  local,
  source,
  onResolved,
}: {
  readonly documentId: string;
  readonly local: boolean;
  readonly source: string;
  readonly onResolved: (source: string, resolved: string | null) => void;
}) {
  const documentContext = useContext(ConversationDocumentContext);
  const media = useConversationMediaSource(
    source,
    documentId,
    local ? documentContext.resolveImageSource : undefined,
  );
  useEffect(() => {
    onResolved(source, media.source);
  }, [media.source, onResolved, source]);
  return null;
}

export const ValdiUserMessageSlot = memo(function ValdiUserMessageSlot({
  block,
  hookStatsAccessory,
}: {
  readonly block: UserMessageTimelineBlock;
  readonly hookStatsAccessory?: ReactNode;
}) {
  const intl = useIntl();
  const touch = useValdiTimelineTouch();
  const documentContext = useContext(ConversationDocumentContext);
  const isDark = documentContext.theme === "dark";
  const [expanded, setExpanded] = usePersistedValdiFlag(
    `user-expanded:${block.id}`,
    false,
    `valdi:user-expanded:${block.id}`,
  );
  const collapsed = !expanded;
  const [resolvedSources, setResolvedSources] = useState<Readonly<Record<string, string | null>>>({});
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);

  const imageParts = useMemo(
    () =>
      block.content.filter(
        (p): p is Extract<UserMessageTimelineBlock["content"][number], { type: "image" | "local-image" }> =>
          p.type === "image" || p.type === "local-image",
      ),
    [block.content],
  );

  const handleResolvedImage = useCallback((rawSource: string, resolved: string | null) => {
    setResolvedSources((prev) => (prev[rawSource] === resolved ? prev : { ...prev, [rawSource]: resolved }));
  }, []);

  const openResourcePath = useCallback(
    (path: string) => {
      const decision = resolveStandardChatResource(path, {
        cwd: documentContext.cwd,
        externalResourcePolicy: "allow",
      });
      if (decision.allowed && decision.target !== null) {
        documentContext.onOpenResource?.(decision.target, decision);
      }
    },
    [documentContext],
  );

  const handleOpenAttachment = useCallback(
    (_id: string, target?: string | null) => {
      if (target) openResourcePath(target);
    },
    [openResourcePath],
  );

  const handleToggleCollapse = useCallback(() => {
    setExpanded(!expanded);
  }, [expanded, setExpanded]);

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setPreviewImage({ src, alt });
  }, []);

  const handleClosePreview = useCallback(() => {
    setPreviewImage(null);
  }, []);

  const timestampText = useMemo(
    () =>
      block.sentAtMs != null && Number.isFinite(block.sentAtMs)
        ? intl.formatTime(block.sentAtMs)
        : undefined,
    [block.sentAtMs, intl],
  );

  const model = useMemo(
    () =>
      projectUserMessageBlockToValdi(block, {
        collapsed,
        showMoreLabel: intl.formatMessage({ id: "chat.message.showMore", defaultMessage: "Show more" }),
        showLessLabel: intl.formatMessage({ id: "chat.message.showLess", defaultMessage: "Show less" }),
        scheduledLabel: intl.formatMessage({ id: "schedules.title", defaultMessage: "Scheduled task" }),
        copyLabel: intl.formatMessage({ id: "chat.message.copy", defaultMessage: "Copy message" }),
        copiedLabel: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
        timestampText,
        resolvedImageSources: resolvedSources,
      }),
    [block, collapsed, intl, resolvedSources, timestampText],
  );

  const handleOpenMedia = useCallback(
    (mediaId: string) => {
      const found = model.mediaItems?.find((m) => m.id === mediaId);
      if (found?.src) setPreviewImage({ src: found.src, alt: found.alt });
    },
    [model.mediaItems],
  );

  const embeds = useMemo(() => collectValdiEmbedBlocks(model.blocks), [model.blocks]);
  const hasWebEmbedSlots = embeds.length > 0;

  const viewModel = useMemo<ChatMessageSurfaceProps>(
    () => ({
      ...model,
      dark: isDark,
      touch,
      hasWebEmbedSlots,
      onToggleCollapse: handleToggleCollapse,
      onCopy: COPY_CLIPBOARD_HANDLER,
      onOpenLink: openResourcePath,
      onOpenReference: openResourcePath,
      onOpenAttachment: handleOpenAttachment,
      onOpenMedia: handleOpenMedia,
      onOpenImage: handleOpenImage,
    }),
    [
      handleOpenAttachment,
      handleOpenImage,
      handleOpenMedia,
      handleToggleCollapse,
      hasWebEmbedSlots,
      isDark,
      model,
      openResourcePath,
      touch,
    ],
  );

  const recovery = documentContext.submissionRecovery;
  const submission = block.clientId === null ? undefined : recovery?.byClientId.get(block.clientId);
  const allowEntryMotion = useContext(ConversationEntryMotionContext);
  const bubbleRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!allowEntryMotion || !bubbleRef.current) return;
    playSendFlight(bubbleRef.current, takeSendOrigin(block.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const valdiMod = useValdiRuntimeModule(true);
  return (
    <div
      ref={bubbleRef}
      className="thread-user-message thread-user-message--valdi"
      data-valdi-chat-selectable=""
      data-message-kind={block.messageKind}
    >
      {imageParts.map((part, idx) => (
        <UserImageResolverProbe
          key={`${block.id}:probe:${part.source}:${idx}`}
          documentId={`${block.id}:probe:${idx}`}
          local={part.type === "local-image"}
          source={part.source}
          onResolved={handleResolvedImage}
        />
      ))}
      {valdiMod ? (
        <valdiMod.ValdiSurface
          component={valdiMod.ChatMessageSurface}
          style={FULL_WIDTH_AUTO_STYLE}
          viewModel={viewModel}
        >
          {embeds.map((embed) => (
            <div key={embed.key} slot={embed.slotName}>
              <WebChatDocument
                conversationId={documentContext.conversationId}
                cwd={documentContext.cwd}
                documentId={`${block.id}:embed:${embed.key}`}
                hostId={documentContext.hostId}
                loadMediaSource={documentContext.loadMediaSource}
                onMediaDiagnostic={observeChatMediaDiagnostic}
                onMeasurementRequest={documentContext.onMeasurementRequest}
                onOpenResource={documentContext.onOpenResource}
                source={embed.rawSource}
                theme={documentContext.theme}
              />
            </div>
          ))}
        </valdiMod.ValdiSurface>
      ) : null}
      {(submission && recovery) || hookStatsAccessory ? (
        <div className="thread-user-message__status-row">
          {submission && recovery ? (
            <SubmissionRecoveryNotice
              submission={submission}
              onAbandon={recovery.onAbandon}
              onRetry={recovery.onRetry}
            />
          ) : null}
          {hookStatsAccessory}
        </div>
      ) : null}
      {previewImage && (
        <ImagePreview
          className="thread-user-image-lightbox"
          image={{ id: `${block.id}:preview`, source: previewImage.src, alt: previewImage.alt }}
          onClose={handleClosePreview}
          returnFocus={NOOP_RETURN_FOCUS}
        />
      )}
    </div>
  );
});

export const ValdiAsyncQuestionSlot = memo(function ValdiAsyncQuestionSlot({
  question,
}: {
  readonly question: AsyncQuestion;
}) {
  const intl = useIntl();
  const touch = useValdiTimelineTouch();
  const documentContext = useContext(ConversationDocumentContext);
  const asyncCtx = useContext(AsyncQuestionContext);
  const rawStatus = asyncCtx.states.get(question.id) ?? "pending";
  const status: "pending" | "answered" | "expired" =
    rawStatus === "answered" ? "answered" : rawStatus === "dismissed" ? "expired" : "pending";
  const answeredValue = asyncCtx.answers.get(question.id) ?? null;
  const queued = asyncCtx.queuedIds.has(question.id);
  const submitting = asyncCtx.submittingIds.has(question.id) || rawStatus === "sending";
  const error = asyncCtx.errors[question.id] ?? null;
  const draft = asyncCtx.drafts[question.id] ?? { selectedIndex: null, otherText: "" };
  const canAnswer = rawStatus === "pending" && !queued && asyncCtx.answer !== null;

  const card = useMemo(
    () =>
      projectAsyncQuestionToValdi(question, {
        status,
        answeredValue,
        queued,
        submitting,
        selectedIndex: draft.selectedIndex,
        otherText: draft.otherText,
        error,
        canAnswer,
      }),
    [answeredValue, canAnswer, draft.otherText, draft.selectedIndex, error, question, queued, status, submitting],
  );

  const handleSelectOption = useCallback(
    (index: number) => {
      asyncCtx.updateDraft(question.id, {
        selectedIndex: draft.selectedIndex === index ? null : index,
        otherText: "",
      });
    },
    [asyncCtx, draft.selectedIndex, question.id],
  );

  const handleChangeOther = useCallback(
    (value: string) => {
      asyncCtx.updateDraft(question.id, {
        selectedIndex: null,
        otherText: value,
      });
    },
    [asyncCtx, question.id],
  );

  const handleSubmit = useCallback(() => {
    if (!asyncCtx.answer) return;
    const answerText =
      draft.selectedIndex !== null
        ? (question.options[draft.selectedIndex] ?? "").trim()
        : draft.otherText.trim();
    if (answerText) {
      void asyncCtx.answer(question, answerText);
    }
  }, [asyncCtx, draft.otherText, draft.selectedIndex, question]);

  const isDark = documentContext.theme === "dark";
  const viewModel = useMemo<ChatInteractionSurfaceProps>(
    () => ({
      dark: isDark,
      touch,
      card,
      customAnswerPlaceholder: intl.formatMessage({
        id: "chat.interaction.otherPlaceholder",
        defaultMessage: "Other…",
      }),
      sendAnswerLabel: intl.formatMessage({
        id: "chat.interaction.sendAnswer",
        defaultMessage: "Send answer",
      }),
      onSelectAsyncOption: handleSelectOption,
      onChangeAsyncOther: handleChangeOther,
      onSubmitAsyncAnswer: handleSubmit,
    }),
    [card, handleChangeOther, handleSelectOption, handleSubmit, intl, isDark, touch],
  );

  const valdiMod = useValdiRuntimeModule(true);
  if (!valdiMod) return null;
  return (
    <valdiMod.ValdiSurface
      component={valdiMod.ChatInteractionSurface}
      style={FULL_WIDTH_AUTO_STYLE}
      viewModel={viewModel}
    />
  );
});

export const ValdiAssistantTextSlot = memo(function ValdiAssistantTextSlot({
  block,
}: {
  readonly block: TextTimelineBlock;
}) {
  const intl = useIntl();
  const touch = useValdiTimelineTouch();
  const documentContext = useContext(ConversationDocumentContext);
  const session = useMemo(() => new ChatDocumentStreamingSession(block.id), [block.id]);
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);

  const openResourcePath = useCallback(
    (path: string) => {
      const decision = resolveStandardChatResource(path, {
        cwd: documentContext.cwd,
        externalResourcePolicy: "allow",
      });
      if (decision.allowed && decision.target !== null) {
        documentContext.onOpenResource?.(decision.target, decision);
      }
    },
    [documentContext],
  );

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setPreviewImage({ src, alt });
  }, []);

  const handleClosePreview = useCallback(() => {
    setPreviewImage(null);
  }, []);

  const model = useMemo(
    () =>
      projectAssistantTextBlockToValdi(block, {
        session,
        copyLabel: intl.formatMessage({ id: "browser.menu.copy", defaultMessage: "Copy" }),
        copiedLabel: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
      }),
    [block, intl, session],
  );

  const embeds = useMemo(() => collectValdiEmbedBlocks(model.blocks), [model.blocks]);
  const hasWebEmbedSlots = embeds.length > 0;
  const isDark = documentContext.theme === "dark";

  const viewModel = useMemo<ChatMessageSurfaceProps>(
    () => ({
      ...model,
      dark: isDark,
      touch,
      streaming: block.streaming,
      hasWebEmbedSlots,
      onCopy: COPY_CLIPBOARD_HANDLER,
      onOpenLink: openResourcePath,
      onOpenReference: openResourcePath,
      onOpenImage: handleOpenImage,
    }),
    [block.streaming, handleOpenImage, hasWebEmbedSlots, isDark, model, openResourcePath, touch],
  );

  const valdiMod = useValdiRuntimeModule(true);
  return (
    <>
      {model.blocks.length > 0 && valdiMod && (
        <div className="opencraft-chat-document opencraft-chat-document--valdi">
          <valdiMod.ValdiSurface
            component={valdiMod.ChatMessageSurface}
            style={FULL_WIDTH_AUTO_STYLE}
            viewModel={viewModel}
          >
            {embeds.map((embed) => (
              <div key={embed.key} slot={embed.slotName}>
                <WebChatDocument
                  conversationId={documentContext.conversationId}
                  cwd={documentContext.cwd}
                  documentId={`${block.id}:embed:${embed.key}`}
                  hostId={documentContext.hostId}
                  loadMediaSource={documentContext.loadMediaSource}
                  onMediaDiagnostic={observeChatMediaDiagnostic}
                  onMeasurementRequest={documentContext.onMeasurementRequest}
                  onOpenResource={documentContext.onOpenResource}
                  source={embed.rawSource}
                  streaming={block.streaming}
                  theme={documentContext.theme}
                />
              </div>
            ))}
          </valdiMod.ValdiSurface>
        </div>
      )}
      {block.asyncQuestions?.map((question) => (
        <ValdiAsyncQuestionSlot key={question.id} question={question} />
      ))}
      {previewImage && (
        <ImagePreview
          className="thread-user-image-lightbox"
          image={{ id: `${block.id}:img`, source: previewImage.src, alt: previewImage.alt }}
          onClose={handleClosePreview}
          returnFocus={NOOP_RETURN_FOCUS}
        />
      )}
    </>
  );
});

export const ValdiAgentActivitySlot = memo(
  function ValdiAgentActivitySlot({
    unit,
    persistedCollapsed,
    onCollapsedChange,
    innerCollapsedById,
    onInnerCollapsedChange,
    webFallback,
  }: {
    readonly unit: AgentActivityRenderUnit;
    readonly persistedCollapsed: boolean | undefined;
    readonly onCollapsedChange?: (collapsed: boolean) => void;
    readonly innerCollapsedById: Readonly<Record<string, boolean>>;
    readonly onInnerCollapsedChange: (id: string, collapsed: boolean) => void;
    readonly webFallback: ReactNode;
  }) {
    const intl = useIntl();
    const touch = useValdiTimelineTouch();
    const documentContext = useContext(ConversationDocumentContext);
    const detailLevel = useContext(ConversationDetailContext);
    const registry = useContext(ToolActivityPresenterContext);
    const registryVersion = useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot);
    const subagentNav = useContext(SubagentNavigationContext);
    const loadItemDetails = useContext(HistoryItemDetailContext);
    const renderToolCallContent = useContext(ToolCallContentRendererContext);
    const followContentRef = useLatestTurnFollowContentRef();
    const [expandedRowIds, handleToggleRow] = usePersistedValdiRowMap(`valdi:row:${unit.id}:`);
    const [resolvedToolImages, setResolvedToolImages] = useState<Readonly<Record<string, string | null>>>({});
    const [forceExpandedRowIds, setForceExpandedRowIds] = useState<Readonly<Record<string, boolean>>>({});
    const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);

    const setOuterCollapsed = useCallback(
      (collapsed: boolean) => {
        if (onCollapsedChange) {
          onCollapsedChange(collapsed);
        } else {
          onInnerCollapsedChange(unit.id, collapsed);
        }
      },
      [onCollapsedChange, onInnerCollapsedChange, unit.id],
    );

    const allItemIds = useMemo(() => blockItemIds(unit.blocks), [unit.blocks]);
    const searchUnitKeysJson = useMemo(() => JSON.stringify(allItemIds), [allItemIds]);
    const localToolImageSources = useMemo(() => collectAgentActivityImageSources(unit), [unit]);

    const handleResolvedToolImage = useCallback((rawSource: string, resolved: string | null) => {
      setResolvedToolImages((prev) =>
        prev[rawSource] === resolved ? prev : { ...prev, [rawSource]: resolved },
      );
    }, []);

    useRevealSearchItem(allItemIds, (itemId) => {
      setOuterCollapsed(false);
      for (const cu of unit.contentUnits) {
        if (cu.type === "group" && blockItemIds(cu.blocks).includes(itemId)) {
          onInnerCollapsedChange(cu.id, false);
        } else if (cu.type === "reasoning" && cu.block.sourceItemIds.some((id) => id === itemId)) {
          onInnerCollapsedChange(cu.id, false);
        }
      }
      const matchedBlocks = unit.blocks.filter((b) => b.sourceItemIds.some((id) => id === itemId));
      if (matchedBlocks.length > 0) {
        setForceExpandedRowIds((prev) => {
          const next = { ...prev };
          for (const b of matchedBlocks) {
            next[b.id] = true;
          }
          return next;
        });
      }
    });

    const pinnedBlockIds = useMemo(() => {
      const keys = Object.keys(forceExpandedRowIds);
      return keys.length > 0 ? new Set(keys) : undefined;
    }, [forceExpandedRowIds]);

    const hasWebOnlyToolCard = useMemo(
      () =>
        unit.blocks.some((b) => {
          if (b.type !== "tool-call") return false;
          if (b.appResourceUri && documentContext.mcpApps) return true;
          if (renderToolCallContent) {
            const pres = presentToolActivityForCheck(b, registry);
            if (renderToolCallContent(b, pres) !== undefined) return true;
          }
          return false;
        }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [documentContext.mcpApps, registry, registryVersion, renderToolCallContent, unit.blocks],
    );

    const model = useMemo(
      () =>
        projectAgentActivityUnitToValdi(unit, {
          persistedCollapsed,
          innerCollapsedById,
          registry,
          detailLevel,
          locale: intl.locale,
          resolvedImageSources: resolvedToolImages,
          pinnedBlockIds,
        }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [
        detailLevel,
        innerCollapsedById,
        intl.locale,
        persistedCollapsed,
        pinnedBlockIds,
        registry,
        registryVersion,
        resolvedToolImages,
        unit,
      ],
    );

    const openResourcePath = useCallback(
      (path: string) => {
        const decision = resolveStandardChatResource(path, {
          cwd: documentContext.cwd,
          externalResourcePolicy: "allow",
        });
        if (decision.allowed && decision.target !== null) {
          documentContext.onOpenResource?.(decision.target, decision);
        }
      },
      [documentContext],
    );

    const handleInspectRow = useCallback(
      (rowId: string) => {
        if (!loadItemDetails) return;
        const matched = unit.blocks.find((b) => b.id === rowId || rowId.startsWith(`${b.id}:`));
        if (matched?.historyDetail && matched.sourceItemIds.length > 0) {
          const ctrl = new AbortController();
          void loadItemDetails(matched.sourceItemIds, ctrl.signal).catch(() => undefined);
        }
      },
      [loadItemDetails, unit.blocks],
    );

    const handleToggleOuter = useCallback(
      (currentlyOpen: boolean) => {
        setOuterCollapsed(currentlyOpen);
      },
      [setOuterCollapsed],
    );

    const handleToggleGroup = useCallback(
      (groupId: string, currentlyOpen: boolean) => {
        onInnerCollapsedChange(groupId, currentlyOpen);
      },
      [onInnerCollapsedChange],
    );

    const openSubagentFn = subagentNav.open;
    const handleOpenSubagent = useMemo(
      () => (openSubagentFn ? (threadId: string, name: string) => openSubagentFn(threadId, name) : undefined),
      [openSubagentFn],
    );

    const handleOpenImage = useCallback((src: string, alt: string) => {
      setPreviewImage({ src, alt });
    }, []);

    const handleClosePreview = useCallback(() => {
      setPreviewImage(null);
    }, []);

    const isDark = documentContext.theme === "dark";
    const viewModel = useMemo<ChatActivitySurfaceProps>(
      () => ({
        id: model.id,
        dark: isDark,
        touch,
        showOuterToggle: model.showOuterToggle,
        outerOpen: model.outerOpen,
        outerWorking: model.outerWorking,
        outerHeaderLabel: model.outerHeaderLabel,
        preToggleGroups: model.preToggleGroups,
        bodyGroups: model.bodyGroups,
        inlineSubagentRow: model.inlineSubagentRow,
        expandedRowIds,
        forceExpandedRowIds,
        copyCommandLabel: intl.formatMessage({
          id: "chat.timeline.copyCommand",
          defaultMessage: "Copy command",
        }),
        copyOutputLabel: intl.formatMessage({
          id: "chat.timeline.copyOutput",
          defaultMessage: "Copy output",
        }),
        copiedLabel: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
        onToggleOuter: handleToggleOuter,
        onToggleGroup: handleToggleGroup,
        onToggleRow: handleToggleRow,
        onOpenFile: openResourcePath,
        onOpenSubagent: handleOpenSubagent,
        onInspectRow: handleInspectRow,
        onCopyText: COPY_CLIPBOARD_HANDLER,
        onOpenImage: handleOpenImage,
      }),
      [
        expandedRowIds,
        forceExpandedRowIds,
        handleInspectRow,
        handleOpenImage,
        handleOpenSubagent,
        handleToggleGroup,
        handleToggleOuter,
        handleToggleRow,
        intl,
        isDark,
        model,
        openResourcePath,
        touch,
      ],
    );

    const valdiMod = useValdiRuntimeModule(true);
    if (hasWebOnlyToolCard) {
      return <>{webFallback}</>;
    }

    const keepActivityMounted =
      unit.blocks.length < 60 ||
      followContentRef !== undefined ||
      model.outerWorking ||
      pinnedBlockIds !== undefined;

    return (
      <div
        ref={followContentRef}
        className="thread-agent-activity thread-agent-activity--valdi"
        data-valdi-chat-selectable=""
        data-content-search-unit-keys={searchUnitKeysJson}
      >
        {localToolImageSources.map((src, idx) => (
          <UserImageResolverProbe
            key={`${unit.id}:tool-img:${src}:${idx}`}
            documentId={`${unit.id}:tool-img:${idx}`}
            local={true}
            source={src}
            onResolved={handleResolvedToolImage}
          />
        ))}
        {keepActivityMounted && unit.contentAvailable !== false ? (
          valdiMod ? (
            <valdiMod.ValdiSurface
              component={valdiMod.ChatActivitySurface}
              style={FULL_WIDTH_AUTO_STYLE}
              viewModel={viewModel}
            />
          ) : null
        ) : (
          <ConversationContentBoundary
            id={`valdi-activity:${unit.id}`}
            className="thread-agent-activity__unit"
            activity
            contentAvailable={unit.contentAvailable !== false}
            keepMounted={keepActivityMounted}
            estimateHeightPx={32}
          >
            {() =>
              valdiMod ? (
                <valdiMod.ValdiSurface
                  component={valdiMod.ChatActivitySurface}
                  style={FULL_WIDTH_AUTO_STYLE}
                  viewModel={viewModel}
                />
              ) : null
            }
          </ConversationContentBoundary>
        )}
        {previewImage && (
          <ImagePreview
            className="thread-user-image-lightbox"
            image={{ id: `${unit.id}:tool-preview`, source: previewImage.src, alt: previewImage.alt }}
            onClose={handleClosePreview}
            returnFocus={NOOP_RETURN_FOCUS}
          />
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.unit === next.unit &&
    prev.persistedCollapsed === next.persistedCollapsed &&
    prev.onCollapsedChange === next.onCollapsedChange &&
    prev.innerCollapsedById === next.innerCollapsedById &&
    prev.onInnerCollapsedChange === next.onInnerCollapsedChange,
);

export const ValdiSubagentUnitSlot = memo(function ValdiSubagentUnitSlot({
  unit,
}: {
  readonly unit: SubagentActivityRenderUnit;
}) {
  const touch = useValdiTimelineTouch();
  const documentContext = useContext(ConversationDocumentContext);
  const subagentNav = useContext(SubagentNavigationContext);
  const [expandedRowIds, handleToggleRow] = usePersistedValdiRowMap(`valdi:subagent-row:${unit.id}:`);
  const row = useMemo(() => projectSubagentGroupToValdi(unit), [unit]);
  const openSubagentFn = subagentNav.open;
  const handleOpenSubagent = useMemo(
    () => (openSubagentFn ? (threadId: string, name: string) => openSubagentFn(threadId, name) : undefined),
    [openSubagentFn],
  );
  const isDark = documentContext.theme === "dark";
  const viewModel = useMemo<ChatActivitySurfaceProps>(
    () => ({
      id: unit.id,
      dark: isDark,
      touch,
      showOuterToggle: false,
      outerOpen: true,
      outerWorking: row.state === "running",
      outerHeaderLabel: null,
      preToggleGroups: EMPTY_ACTIVITY_GROUPS,
      bodyGroups: EMPTY_ACTIVITY_GROUPS,
      inlineSubagentRow: row,
      expandedRowIds,
      onToggleRow: handleToggleRow,
      onOpenSubagent: handleOpenSubagent,
    }),
    [expandedRowIds, handleOpenSubagent, handleToggleRow, isDark, row, touch, unit.id],
  );

  const valdiMod = useValdiRuntimeModule(true);
  if (!valdiMod) return null;
  return (
    <valdiMod.ValdiSurface
      component={valdiMod.ChatActivitySurface}
      style={FULL_WIDTH_AUTO_STYLE}
      viewModel={viewModel}
    />
  );
});

export const ValdiReasoningUnitSlot = memo(function ValdiReasoningUnitSlot({
  unit,
  collapsed,
  onCollapsedChange,
  onInnerCollapsedChange,
}: {
  readonly unit: ReasoningRenderUnit;
  readonly collapsed: boolean;
  readonly onCollapsedChange?: (collapsed: boolean) => void;
  readonly onInnerCollapsedChange?: (id: string, collapsed: boolean) => void;
}) {
  const touch = useValdiTimelineTouch();
  const documentContext = useContext(ConversationDocumentContext);
  const rsn = useMemo(() => projectStandaloneReasoningToValdi(unit), [unit]);
  const handleToggleGroup = useCallback(
    (_groupId: string, currentlyOpen: boolean) => {
      if (onCollapsedChange) {
        onCollapsedChange(currentlyOpen);
      } else {
        onInnerCollapsedChange?.(unit.id, currentlyOpen);
      }
    },
    [onCollapsedChange, onInnerCollapsedChange, unit.id],
  );
  const isDark = documentContext.theme === "dark";
  const bodyGroups = useMemo(
    () => [
      {
        id: unit.id,
        standalone: false,
        headerText: rsn.title,
        icon: "thinking" as const,
        running: unit.active,
        canExpand: rsn.canExpand,
        open: !collapsed,
        rows: [rsn],
      },
    ],
    [collapsed, rsn, unit.active, unit.id],
  );

  const viewModel = useMemo<ChatActivitySurfaceProps>(
    () => ({
      id: unit.id,
      dark: isDark,
      touch,
      showOuterToggle: false,
      outerOpen: true,
      outerWorking: unit.active,
      outerHeaderLabel: null,
      preToggleGroups: EMPTY_ACTIVITY_GROUPS,
      bodyGroups,
      onToggleGroup: handleToggleGroup,
    }),
    [bodyGroups, handleToggleGroup, isDark, touch, unit.active, unit.id],
  );

  const valdiMod = useValdiRuntimeModule(true);
  if (!valdiMod) return null;
  return (
    <valdiMod.ValdiSurface
      component={valdiMod.ChatActivitySurface}
      style={FULL_WIDTH_AUTO_STYLE}
      viewModel={viewModel}
    />
  );
});

export const ValdiThinkingPlaceholderSlot = memo(function ValdiThinkingPlaceholderSlot({
  label,
}: {
  readonly label: string;
}) {
  const touch = useValdiTimelineTouch();
  const documentContext = useContext(ConversationDocumentContext);
  const isDark = documentContext.theme === "dark";
  const viewModel = useMemo<ChatThinkingSurfaceProps>(
    () => ({
      dark: isDark,
      touch,
      label,
    }),
    [isDark, label, touch],
  );
  const valdiMod = useValdiRuntimeModule(true);
  if (!valdiMod) return null;
  return (
    <valdiMod.ValdiSurface
      component={valdiMod.ChatThinkingSurface}
      style={FULL_WIDTH_AUTO_STYLE}
      viewModel={viewModel}
    />
  );
});

const ValdiResourceBlockCardSlot = memo(function ValdiResourceBlockCardSlot({
  block,
  compactTodo,
  onRetry,
  webFallback,
}: {
  readonly block: TimelineBlock;
  readonly compactTodo?: boolean;
  readonly onRetry?: () => void;
  readonly webFallback: ReactNode;
}) {
  const intl = useIntl();
  const touch = useValdiTimelineTouch();
  const documentContext = useContext(ConversationDocumentContext);
  const [diffOpen, setDiffOpen] = usePersistedValdiFlag(`diff:${block.id}`, false, `valdi:diff:${block.id}`);
  const [allFilesOpen, setAllFilesOpen] = usePersistedValdiFlag(`files:${block.id}`, false, `valdi:files:${block.id}`);
  const [planExpanded, setPlanExpanded] = usePersistedValdiFlag(
    JSON.stringify(["plan", block.id]),
    false,
    `valdi:plan:${block.id}`,
  );
  const [todoPopupOpen, setTodoPopupOpen] = usePersistedValdiFlag(`todo:${block.id}`, false, `valdi:todo:${block.id}`);
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);

  const openResourcePath = useCallback(
    (path: string) => {
      const decision = resolveStandardChatResource(path, {
        cwd: documentContext.cwd,
        externalResourcePolicy: "allow",
      });
      if (decision.allowed && decision.target !== null) {
        documentContext.onOpenResource?.(decision.target, decision);
      }
    },
    [documentContext],
  );

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setPreviewImage({ src, alt });
  }, []);

  const handleClosePreview = useCallback(() => {
    setPreviewImage(null);
  }, []);

  const sessionBusy =
    block.type === "error" &&
    /This Codex session is in use by another Codex client/u.test(block.message);

  const errorOverride =
    block.type === "error"
      ? block.code === "acpAuthRequired"
        ? intl.formatMessage({
            id: "chat.agentAuthRequired",
            defaultMessage:
              "This Agent's sign-in expired or was rejected (401). Sign in again in Agent settings, then continue.",
          })
        : block.code === "acpPromptFailed"
          ? intl.formatMessage({
              id: "chat.agentRequestFailed",
              defaultMessage: "The Agent could not complete this response. You can continue to try again.",
            })
          : block.code === "acpPromptUnconfirmed"
            ? intl.formatMessage({
                id: "chat.agentRequestUnconfirmed",
                defaultMessage:
                  "The Agent connection was interrupted and the response outcome is unknown. Check the conversation before trying again.",
              })
            : block.message
      : undefined;

  const canRetry =
    block.type === "error" &&
    onRetry !== undefined &&
    !sessionBusy &&
    block.code !== "acpPromptUnconfirmed";

  const canReviewTurnDiff =
    block.type === "turn-diff" &&
    documentContext.onReviewTurnDiff !== undefined &&
    documentContext.turnActions?.reviewDiff !== false &&
    block.contentAvailable !== false;

  const hiddenTurnDiffCount = block.type === "turn-diff" ? Math.max(0, block.files.length - 3) : 0;

  const resourceCard = useMemo(
    () =>
      projectTimelineResourceBlockToValdi(block, {
        canRetry,
        retryLabel: intl.formatMessage({ id: "chat.continueResponse", defaultMessage: "Continue" }),
        errorMessageOverride: errorOverride,
        canOpenAutomation: documentContext.onOpenAutomation !== undefined,
        canReviewTurnDiff,
        viewChangesLabel: intl.formatMessage({
          id: "chat.timeline.viewChanges",
          defaultMessage: "View changes",
        }),
        showMoreFilesLabel:
          hiddenTurnDiffCount > 0
            ? intl.formatMessage(
                {
                  id: "chat.timeline.showMoreFiles",
                  defaultMessage: "Show {count} more {count, plural, one {file} other {files}}",
                },
                { count: hiddenTurnDiffCount },
              )
            : undefined,
        collapseFilesLabel: intl.formatMessage({
          id: "chat.timeline.showFewerFiles",
          defaultMessage: "Show fewer files",
        }),
        planStreamingLabel: intl.formatMessage({
          id: "chat.timeline.writingPlan",
          defaultMessage: "Writing plan…",
        }),
        planCopyLabel: intl.formatMessage({
          id: "chat.timeline.copyPlan",
          defaultMessage: "Copy plan",
        }),
        planCopiedLabel: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
        planDownloadLabel: intl.formatMessage({
          id: "chat.timeline.downloadPlan",
          defaultMessage: "Download plan",
        }),
        planExpandLabel: intl.formatMessage({
          id: "chat.timeline.expandPlan",
          defaultMessage: "Expand plan",
        }),
        planCollapseLabel: intl.formatMessage({
          id: "chat.timeline.collapsePlan",
          defaultMessage: "Collapse",
        }),
        compactTodo,
      }),
    [
      block,
      canRetry,
      canReviewTurnDiff,
      compactTodo,
      documentContext.onOpenAutomation,
      errorOverride,
      hiddenTurnDiffCount,
      intl,
    ],
  );

  const onReviewTurnDiffFn = documentContext.onReviewTurnDiff;
  const handleReviewTurnDiff = useMemo(
    () =>
      block.type === "turn-diff" && canReviewTurnDiff && onReviewTurnDiffFn
        ? (path?: string) => onReviewTurnDiffFn(block, path)
        : undefined,
    [block, canReviewTurnDiff, onReviewTurnDiffFn],
  );

  const onOpenAutomationFn = documentContext.onOpenAutomation;
  const handleOpenAutomation = useMemo(
    () =>
      block.type === "automation-update" && onOpenAutomationFn
        ? () => onOpenAutomationFn(block)
        : undefined,
    [block, onOpenAutomationFn],
  );

  const isDark = documentContext.theme === "dark";
  const viewModel = useMemo<ChatResourceSurfaceProps | null>(
    () =>
      resourceCard
        ? {
            dark: isDark,
            touch,
            card: resourceCard,
            diffOpen,
            onToggleDiff: setDiffOpen,
            allFilesOpen,
            onToggleAllFiles: setAllFilesOpen,
            planExpanded,
            onTogglePlanExpanded: setPlanExpanded,
            todoPopupOpen,
            onToggleTodoPopup: setTodoPopupOpen,
            onOpenFile: openResourcePath,
            onReviewTurnDiff: handleReviewTurnDiff,
            onCopyText: COPY_CLIPBOARD_HANDLER,
            onDownloadPlan: DOWNLOAD_PLAN_HANDLER,
            onRetry: canRetry ? onRetry : undefined,
            onOpenAutomation: handleOpenAutomation,
            onOpenImage: handleOpenImage,
          }
        : null,
    [
      allFilesOpen,
      canRetry,
      diffOpen,
      handleOpenAutomation,
      handleOpenImage,
      handleReviewTurnDiff,
      isDark,
      onRetry,
      openResourcePath,
      planExpanded,
      resourceCard,
      setAllFilesOpen,
      setDiffOpen,
      setPlanExpanded,
      setTodoPopupOpen,
      todoPopupOpen,
      touch,
    ],
  );

  const valdiMod = useValdiRuntimeModule(true);
  if (sessionBusy && documentContext.onForkConversation) {
    return <>{webFallback}</>;
  }

  if (viewModel && valdiMod) {
    return (
      <div data-valdi-chat-selectable="">
        <valdiMod.ValdiSurface
          component={valdiMod.ChatResourceSurface}
          style={FULL_WIDTH_AUTO_STYLE}
          viewModel={viewModel}
        />
        {previewImage && (
          <ImagePreview
            className="thread-user-image-lightbox"
            image={{ id: `${block.id}:gen-img`, source: previewImage.src, alt: previewImage.alt }}
            onClose={handleClosePreview}
            returnFocus={NOOP_RETURN_FOCUS}
          />
        )}
      </div>
    );
  }

  return <>{webFallback}</>;
});

export const ValdiTimelineBlockSlot = memo(
  function ValdiTimelineBlockSlot({
    block,
    compactTodo,
    onRetry,
    webFallback,
  }: {
    readonly block: TimelineBlock;
    readonly compactTodo?: boolean;
    readonly onRetry?: () => void;
    readonly webFallback: ReactNode;
  }) {
    const intl = useIntl();

    if (block.type === "text") {
      return <ValdiAssistantTextSlot block={block} />;
    }
    if (block.type === "user-message") {
      return <ValdiUserMessageSlot block={block} />;
    }
    if (
      block.type === "approval" ||
      block.type === "question" ||
      block.type === "option-picker" ||
      block.type === "elicitation"
    ) {
      if (block.type === "question" || block.type === "option-picker") {
        return null;
      }
      if (block.state === "pending") {
        return (
          <ValdiThinkingPlaceholderSlot
            label={intl.formatMessage({
              id: "chat.timeline.awaitingApproval",
              defaultMessage: "Awaiting approval",
            })}
          />
        );
      }
      return <>{webFallback}</>;
    }

    return (
      <ValdiResourceBlockCardSlot
        block={block}
        compactTodo={compactTodo}
        onRetry={onRetry}
        webFallback={webFallback}
      />
    );
  },
  (prev, next) =>
    prev.block === next.block &&
    prev.compactTodo === next.compactTodo &&
    prev.onRetry === next.onRetry,
);

function projectHookStatsRows(
  stats: HookStats | null | undefined,
  detailLevel: ConversationDetailLevel,
  intl: ReturnType<typeof useIntl>,
): readonly ChatValdiHookStatRow[] {
  if (!stats || stats.contentAvailable === false) return [];
  const detailed = detailLevel !== "STEPS_PROSE";
  if (detailed && stats.runs.length > 0) {
    return stats.runs.map((run) => {
      const hasError = run.entries.some((entry) => entry.tone === "error");
      const sourceText = formatHookSource(run.source);
      const countText =
        run.count > 1
          ? `${sourceText} · ${String(run.count)}`
          : sourceText;
      return {
        id: run.id,
        name: formatHookEventName(run.eventName),
        statusLabel: run.statusMessage ?? countText,
        durationLabel: run.statusMessage ? countText : undefined,
        failed: hasError,
      };
    });
  }

  const rows: ChatValdiHookStatRow[] = [
    {
      id: "summary:ran",
      name: intl.formatMessage({ id: "conversation.hooks.ran", defaultMessage: "Ran" }),
      statusLabel: String(stats.count),
    },
  ];
  if (stats.blockedCount > 0) {
    rows.push({
      id: "summary:blocked",
      name: intl.formatMessage({ id: "conversation.hooks.blocked", defaultMessage: "Blocked" }),
      statusLabel: String(stats.blockedCount),
      failed: true,
    });
  }
  if (stats.errorCount > 0) {
    rows.push({
      id: "summary:errors",
      name: intl.formatMessage({ id: "conversation.hooks.errors", defaultMessage: "Errors" }),
      statusLabel: String(stats.errorCount),
      failed: true,
    });
  }
  for (let i = 0; i < stats.entries.length; i += 1) {
    const entry = stats.entries[i];
    if (!entry) continue;
    rows.push({
      id: `entry:${i}`,
      name: entry.text,
      statusLabel: entry.kind,
      failed: entry.kind === "error" || entry.kind === "stop",
    });
  }
  return rows;
}

export const ValdiTurnActionsSlot = memo(function ValdiTurnActionsSlot({
  id,
  visible,
  contributedActions,
  copyText,
  getCopyHtml,
  getCopyMarkdowns,
  showFork,
  onFork,
  onRetry,
  hookStats,
  detailLevel,
  sentAtMs,
}: {
  readonly id: string;
  readonly visible: boolean;
  readonly contributedActions?: ReactNode;
  readonly copyText: string;
  readonly getCopyHtml?: () => string | null;
  readonly getCopyMarkdowns?: () => readonly string[];
  readonly showFork: boolean;
  readonly onFork?: () => Promise<void>;
  readonly onRetry?: () => void;
  readonly hookStats?: HookStats | null;
  readonly detailLevel: ConversationDetailLevel;
  readonly sentAtMs?: number | null;
}) {
  const intl = useIntl();
  const documentContext = useContext(ConversationDocumentContext);
  const touch = useValdiTimelineTouch();
  const isDark = documentContext.theme === "dark";

  const forkPendingRef = useRef(false);
  const [forkBusy, setForkBusy] = useState(false);
  const [forkError, setForkError] = useState<string | null>(null);

  const handleCopy = useCallback(() => {
    if (!copyText) return;
    let html = getCopyHtml?.() ?? null;
    if (!html && getCopyMarkdowns) {
      const htmlParts = getCopyMarkdowns()
        .map((md) => renderValdiBlocksToHtml(compileMarkdownToValdiBlocks(md, { dialect: "assistant" })))
        .filter((h) => h.length > 0);
      html = htmlParts.length > 0 ? htmlParts.join("\n") : null;
    }
    if (html) {
      void writeToClipboard({ "text/plain": copyText, "text/html": html });
    } else {
      void writeTextToClipboard(copyText);
    }
  }, [copyText, getCopyHtml, getCopyMarkdowns]);

  const handleFork = useCallback(() => {
    if (forkPendingRef.current || onFork === undefined) return;
    forkPendingRef.current = true;
    setForkBusy(true);
    setForkError(null);
    void Promise.resolve()
      .then(onFork)
      .catch((reason) => {
        setForkError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        forkPendingRef.current = false;
        setForkBusy(false);
      });
  }, [onFork]);

  const formattedTime = useMemo(
    () => formatConversationSentTimestamp(sentAtMs, intl),
    [intl, sentAtMs],
  );

  const hookRows = useMemo(
    () => projectHookStatsRows(hookStats, detailLevel, intl),
    [detailLevel, hookStats, intl],
  );

  const hasContributedSlot = contributedActions != null && contributedActions !== false;
  const quoteToChat = documentContext.onQuoteToChat;
  const handleQuote = useCallback(() => {
    if (copyText.length > 0 && quoteToChat) {
      quoteToChat(copyText);
    }
  }, [copyText, quoteToChat]);

  const viewModel = useMemo<ChatTurnActionsSurfaceProps>(
    () => ({
      id,
      dark: isDark,
      touch,
      visible,
      reserveSpace: true,
      hasContributedSlot,
      canCopy: copyText.length > 0,
      copyLabel: intl.formatMessage({ id: "chat.response.copy", defaultMessage: "Copy response" }),
      copiedLabel: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
      showQuote: copyText.length > 0 && quoteToChat !== undefined,
      quoteLabel: intl.formatMessage({ id: "chat.addSelectionToChat", defaultMessage: "Add to chat" }),
      showFork,
      forkDisabled: onFork === undefined,
      forkBusy,
      forkLabel: intl.formatMessage({ id: "conversation.forkFromTurn", defaultMessage: "Branch from here" }),
      forkError,
      showRetry: onRetry !== undefined,
      retryLabel: intl.formatMessage({ id: "common.retry", defaultMessage: "Try again" }),
      showHookStats: hookStats != null,
      hookBusy: hookStats?.contentAvailable === false,
      hookLabel: intl.formatMessage({ id: "conversation.hooks.label", defaultMessage: "Hooks" }),
      hookSummaryTitle: intl.formatMessage({ id: "conversation.hooks.summary", defaultMessage: "Hooks summary" }),
      hookRows,
      timestampText: formattedTime?.text ?? null,
      timestampTooltip: formattedTime?.tooltip,
      onCopy: copyText.length > 0 ? handleCopy : undefined,
      onQuote: copyText.length > 0 && quoteToChat !== undefined ? handleQuote : undefined,
      onFork: showFork && onFork !== undefined ? handleFork : undefined,
      onRetry,
    }),
    [
      copyText.length,
      forkBusy,
      forkError,
      formattedTime,
      handleCopy,
      handleFork,
      handleQuote,
      hasContributedSlot,
      hookRows,
      hookStats,
      id,
      intl,
      isDark,
      onFork,
      onRetry,
      quoteToChat,
      showFork,
      touch,
      visible,
    ],
  );

  const valdiMod = useValdiRuntimeModule(true);
  if (!valdiMod) return null;
  return (
    <valdiMod.ValdiSurface
      component={valdiMod.ChatTurnActionsSurface}
      style={FULL_WIDTH_AUTO_STYLE}
      viewModel={viewModel}
    >
      {visible && hasContributedSlot ? (
        <div slot="contributed-actions">{contributedActions}</div>
      ) : null}
    </valdiMod.ValdiSurface>
  );
});

function useValdiInteractionDraftState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const { drafts } = useContext(ConversationInteractionContext);
  const [value, setValue] = useState<T>(() =>
    drafts?.has(key)
      ? (drafts.get(key) as T)
      : typeof initial === "function"
        ? (initial as () => T)()
        : initial,
  );
  const current = useRef(value);
  current.current = value;
  const update = useCallback<Dispatch<SetStateAction<T>>>(
    (action) => {
      const next = typeof action === "function" ? (action as (value: T) => T)(current.current) : action;
      current.current = next;
      drafts?.set(key, next);
      setValue(next);
    },
    [drafts, key],
  );
  return [value, update];
}

function useValdiInteractionSubmission(requestId: string) {
  const { respond, responseState, canRespond } = useContext(ConversationInteractionContext);
  const [state, setState] = useState<"idle" | "submitting" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (responseState === undefined || responseState === "pending") {
      setState("idle");
      setError(null);
    }
  }, [requestId, responseState, canRespond]);
  const submit = useCallback(
    async (action: ConversationInteractionAction) => {
      if (
        respond === null ||
        canRespond === false ||
        (responseState !== undefined && responseState !== "pending") ||
        state === "submitting"
      ) {
        return;
      }
      setState("submitting");
      setError(null);
      try {
        await respond(requestId, action);
      } catch (cause) {
        setState("failed");
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [requestId, respond, state, responseState, canRespond],
  );
  return {
    disabled:
      respond === null ||
      canRespond === false ||
      (responseState !== undefined && responseState !== "pending") ||
      state === "submitting",
    error,
    state,
    submit,
  };
}

function isEditableInteractionTarget(event: KeyboardEvent): boolean {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
  for (const node of path) {
    if (node instanceof HTMLElement) {
      const tag = node.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || node.isContentEditable) return true;
    }
  }
  return false;
}

function isInteractiveButtonTarget(event: KeyboardEvent): boolean {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
  for (const node of path) {
    if (node instanceof HTMLElement) {
      const tag = node.tagName;
      const role = node.getAttribute("role");
      if (tag === "BUTTON" || tag === "A" || tag === "SUMMARY" || role === "button" || role === "menuitem") {
        return true;
      }
    }
  }
  return false;
}

export function ValdiApprovalCard({ block }: { readonly block: Extract<TimelineBlock, { type: "approval" }> }) {
  const intl = useIntl();
  const touch = useValdiTimelineTouch();
  const submission = useValdiInteractionSubmission(block.requestId);
  const presentation = presentApprovalRequest(block);
  const pending = block.state === "pending";
  const scopedAction: ConversationInteractionAction | null =
    presentation.scopedApproval === null
      ? null
      : presentation.scopedApproval.kind === "exec-policy"
        ? { type: "approve-similar" }
        : { type: "approve-session" };

  useEffect(() => {
    if (!pending || submission.disabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableInteractionTarget(event)) return;
      if (event.key === "Enter" && isInteractiveButtonTarget(event)) return;
      if (event.key === "Enter" && presentation.allowOnce) {
        event.preventDefault();
        void submission.submit({ type: "approve-once" });
      } else if (event.key === "Escape" && presentation.allowDeny) {
        event.preventDefault();
        void submission.submit({ type: "decline" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending, presentation.allowDeny, presentation.allowOnce, submission]);

  const valdiMod = useValdiRuntimeModule(true);
  const card = useMemo(
    () =>
      projectApprovalBlockToValdi(block, {
        disabled: submission.disabled,
        submitting: submission.state === "submitting",
        error: submission.error,
      }),
    [block, submission.disabled, submission.error, submission.state],
  );
  if (!valdiMod) return null;
  return (
    <section
      className="thread-interaction-card thread-approval-request thread-interaction-card--valdi"
      data-approval-kind={block.approvalKind}
      data-interaction-kind="approval"
      data-state={block.state}
    >
      <valdiMod.ValdiSurface
        component={valdiMod.ChatInteractionSurface}
        style={FULL_WIDTH_AUTO_STYLE}
        viewModel={{
          touch,
          card,
          denyLabel: intl.formatMessage({ id: "chat.interaction.deny", defaultMessage: "Deny" }),
          onApprovalDecision: (decision) => {
            if (decision === "approve-once") {
              void submission.submit({ type: "approve-once" });
            } else if (decision === "approve-scoped" && scopedAction) {
              void submission.submit(scopedAction);
            } else if (decision === "approve-always") {
              void submission.submit({ type: "approve-always" });
            } else if (decision === "approve-network-host") {
              void submission.submit({ type: "approve-network-host" });
            } else if (decision === "decline") {
              void submission.submit({ type: "decline" });
            }
          },
        }}
      />
    </section>
  );
}

export function ValdiQuestionCard({ block }: { readonly block: Extract<TimelineBlock, { type: "question" }> }) {
  const intl = useIntl();
  const touch = useValdiTimelineTouch();
  const submission = useValdiInteractionSubmission(block.requestId);
  const questionsJson = JSON.stringify(block.questions);
  const questions = useMemo<readonly UserInputQuestion[]>(() => JSON.parse(questionsJson), [questionsJson]);
  const [questionIndex, setQuestionIndex] = useValdiInteractionDraftState("questionIndex", 0);
  const [drafts, setDrafts] = useValdiInteractionDraftState<readonly UserInputQuestionDraft[]>("questions", () =>
    createUserInputQuestionDrafts(questions),
  );
  const question = questions[questionIndex] ?? questions[0];
  const draft = drafts[questionIndex];
  const isLastQuestion = questionIndex >= questions.length - 1;

  const submitDrafts = useCallback(
    (nextDrafts: readonly UserInputQuestionDraft[]) => {
      const answers = aggregateUserInputQuestionAnswers(questions, nextDrafts);
      if (block.method === "mcpServer/elicitation/request") {
        void submission.submit({ type: "answer", values: Object.values(answers).flat() });
        return;
      }
      void submission.submit({ type: "answer-questions", answers });
    },
    [block.method, questions, submission],
  );

  const completeCurrentQuestion = useCallback(
    (nextDrafts: readonly UserInputQuestionDraft[]) => {
      if (!isLastQuestion) {
        setQuestionIndex((current) => Math.min(current + 1, questions.length - 1));
        return;
      }
      submitDrafts(nextDrafts);
    },
    [isLastQuestion, questions.length, setQuestionIndex, submitDrafts],
  );

  const updateDraft = useCallback(
    (nextDraft: UserInputQuestionDraft): readonly UserInputQuestionDraft[] => {
      const nextDrafts = [...drafts];
      nextDrafts[questionIndex] = nextDraft;
      setDrafts(nextDrafts);
      return nextDrafts;
    },
    [drafts, questionIndex, setDrafts],
  );

  const selectOption = useCallback(
    (optionId: string, advance = true) => {
      if (!question) return;
      const nextDrafts = updateDraft(selectUserInputQuestionOption(question, draft, optionId));
      if (advance && !question.multiSelect) completeCurrentQuestion(nextDrafts);
    },
    [completeCurrentQuestion, draft, question, updateDraft],
  );

  const pending = block.state === "pending";
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (pending) cardRef.current?.focus();
  }, [pending, questions, block.requestId]);

  useEffect(() => {
    if (!pending || submission.disabled || !question) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const editable = isEditableInteractionTarget(event);
      if (editable) {
        const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
        const insideCard = cardRef.current !== null && path.includes(cardRef.current);
        if (!insideCard) return;
        if (event.key === "Escape") {
          event.preventDefault();
          void submission.submit({ type: "cancel" });
        } else if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          completeCurrentQuestion(drafts);
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        void submission.submit({ type: "cancel" });
        return;
      }
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && questions.length > 1) {
        event.preventDefault();
        setQuestionIndex((current) =>
          Math.max(0, Math.min(questions.length - 1, current + (event.key === "ArrowRight" ? 1 : -1))),
        );
        return;
      }
      if (event.key >= "1" && event.key <= "9") {
        const opt = question.options[Number(event.key) - 1];
        if (opt !== undefined) {
          event.preventDefault();
          selectOption(opt.id);
        }
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (question.options.length === 0) return;
        event.preventDefault();
        const curIdx = Math.max(
          0,
          question.options.findIndex((o) => o.id === draft?.selectedOptionId),
        );
        const nextIdx = Math.max(
          0,
          Math.min(question.options.length - 1, curIdx + (event.key === "ArrowDown" ? 1 : -1)),
        );
        const opt = question.options[nextIdx];
        if (opt !== undefined && !question.multiSelect) {
          selectOption(opt.id, false);
        }
        return;
      }
      if (event.key === "Enter" && !isInteractiveButtonTarget(event)) {
        event.preventDefault();
        completeCurrentQuestion(drafts);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    completeCurrentQuestion,
    draft?.selectedOptionId,
    drafts,
    pending,
    question,
    questions.length,
    selectOption,
    setQuestionIndex,
    submission,
  ]);

  const card = useMemo(
    () =>
      projectQuestionBlockToValdi(block, {
        questionIndex,
        draft,
        disabled: submission.disabled,
        submitting: submission.state === "submitting",
        error: submission.error,
      }),
    [block, draft, questionIndex, submission.disabled, submission.error, submission.state],
  );

  const valdiMod = useValdiRuntimeModule(true);
  if (!question || !card || !valdiMod) return null;

  return (
    <section
      ref={cardRef}
      tabIndex={pending ? 0 : -1}
      className="thread-interaction-card thread-question-request thread-interaction-card--valdi"
      data-interaction-kind="question"
      data-state={block.state}
    >
      <valdiMod.ValdiSurface
        component={valdiMod.ChatInteractionSurface}
        style={FULL_WIDTH_AUTO_STYLE}
        viewModel={{
          touch,
          card,
          otherPlaceholder: intl.formatMessage({
            id: "chat.interaction.otherPlaceholder",
            defaultMessage: "Other…",
          }),
          onSelectQuestionOption: (optionId) => {
            selectOption(optionId);
          },
          onChangeQuestionOther: (value) => {
            updateDraft({
              ...(draft ?? { selectedOptionId: null, selectedOptionIds: [], freeformText: "" }),
              selectedOptionId: null,
              freeformText: value,
            });
          },
          onBackQuestion: () => setQuestionIndex((c) => Math.max(0, c - 1)),
          onSkipQuestion: () => void submission.submit({ type: "cancel" }),
          onSubmitQuestion: () => completeCurrentQuestion(drafts),
        }}
      />
    </section>
  );
}

export function ValdiOptionPickerCard({ block }: { readonly block: Extract<TimelineBlock, { type: "option-picker" }> }) {
  const intl = useIntl();
  const touch = useValdiTimelineTouch();
  const submission = useValdiInteractionSubmission(block.requestId);
  const [selectedOptions, setSelectedOptions] = useValdiInteractionDraftState<readonly string[]>("options", []);
  const [freeformText, setFreeformText] = useValdiInteractionDraftState("freeform", "");
  const trimmedFreeform = freeformText.trim();

  const reply = useCallback(
    (action: "submit" | "skip" | "dismiss") => {
      void submission.submit({
        type: "submit-option-picker",
        action,
        selectedOptions,
        freeformAnswer: trimmedFreeform.length > 0 ? trimmedFreeform : null,
      });
    },
    [selectedOptions, submission, trimmedFreeform],
  );

  const selectedSet = useMemo(() => new Set(selectedOptions), [selectedOptions]);
  const card = useMemo(
    () =>
      projectOptionPickerBlockToValdi(block, {
        selectedIds: selectedSet,
        allowOther: true,
        otherValue: freeformText,
        disabled: submission.disabled,
        submitting: submission.state === "submitting",
        error: submission.error,
      }),
    [block, freeformText, selectedSet, submission.disabled, submission.error, submission.state],
  );

  const valdiMod = useValdiRuntimeModule(true);
  if (!valdiMod) return null;

  return (
    <section
      className="thread-interaction-card thread-option-picker thread-interaction-card--valdi"
      data-interaction-kind="option-picker"
      data-state={block.state}
    >
      <valdiMod.ValdiSurface
        component={valdiMod.ChatInteractionSurface}
        style={FULL_WIDTH_AUTO_STYLE}
        viewModel={{
          touch,
          card,
          otherPlaceholder: intl.formatMessage({
            id: "chat.interaction.otherPlaceholder",
            defaultMessage: "Other…",
          }),
          onSelectQuestionOption: (optionId) => {
            const matched = block.options.find((o) => o.id === optionId);
            const label = matched?.label ?? optionId;
            setSelectedOptions((current) =>
              current.includes(label)
                ? current.filter((c) => c !== label)
                : block.allowMultiple
                  ? [...current, label]
                  : [label],
            );
          },
          onChangeQuestionOther: (value) => setFreeformText(value),
          onSkipQuestion: () => reply("skip"),
          onSubmitQuestion: () => reply("submit"),
        }}
      />
    </section>
  );
}

type TimelineSlotUnit = NonNullable<TimelineTurnPresentationPlan["assistant"]>["slots"][number];

function usePersistedResourceFlagMap(): readonly [
  (key: string, defaultVal?: boolean) => boolean,
  (key: string, next: boolean) => void,
  number,
] {
  const choices = useContext(ActivityDisclosureStateContext);
  const [rev, setRev] = useState(0);
  const readFlag = useCallback(
    (key: string, defaultVal = false): boolean => {
      return choices?.get(key)?.settledExpanded ?? defaultVal;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [choices, rev],
  );
  const writeFlag = useCallback(
    (key: string, next: boolean) => {
      choices?.set(key, { runningCollapsed: !next, settledExpanded: next });
      setRev((r) => r + 1);
    },
    [choices],
  );
  return [readFlag, writeFlag, rev];
}

export const ValdiAssistantFrameSlot = memo(function ValdiAssistantFrameSlot({
  frameId,
  units,
  changeSummary,
  thinkingLabel,
  activityCollapsedById,
  onActivityCollapsedChange,
  onRetry,
  virtualizeSingleSlot,
  renderWebUnitFallback,
  renderWebBlockFallback,
  webFallback,
}: {
  readonly frameId: string;
  readonly units: readonly TimelineSlotUnit[];
  readonly changeSummary: TimelineBlock | null;
  readonly thinkingLabel: string | null;
  readonly activityCollapsedById: Readonly<Record<string, boolean>>;
  readonly onActivityCollapsedChange: (id: string, collapsed: boolean) => void;
  readonly onRetry?: () => void;
  readonly virtualizeSingleSlot?: boolean;
  readonly renderWebUnitFallback: (unit: TimelineSlotUnit) => ReactNode;
  readonly renderWebBlockFallback: (block: TimelineBlock) => ReactNode;
  readonly webFallback: ReactNode;
}) {
  const intl = useIntl();
  const touch = useValdiTimelineTouch();
  const documentContext = useContext(ConversationDocumentContext);
  const detailLevel = useContext(ConversationDetailContext);
  const registry = useContext(ToolActivityPresenterContext);
  const registryVersion = useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot);
  const subagentNav = useContext(SubagentNavigationContext);
  const loadItemDetails = useContext(HistoryItemDetailContext);
  const renderToolCallContent = useContext(ToolCallContentRendererContext);
  const asyncCtx = useContext(AsyncQuestionContext);
  const followContentRef = useLatestTurnFollowContentRef();

  const [expandedRowIds, handleToggleRow] = usePersistedValdiRowMap(`row:${frameId}:`);
  const [readResFlag, writeResFlag, resFlagRev] = usePersistedResourceFlagMap();
  const [resolvedToolImages, setResolvedToolImages] = useState<Readonly<Record<string, string | null>>>({});
  const [forceExpandedRowIds, setForceExpandedRowIds] = useState<Readonly<Record<string, boolean>>>({});
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);
  const sessionsRef = useRef<Map<string, ChatDocumentStreamingSession>>(new Map());

  const allFrameItemIds = useMemo(() => {
    const ids: string[] = [];
    for (const unit of units) {
      if (unit.type === "agent-activity" || unit.type === "subagent-activity") {
        ids.push(...blockItemIds(unit.blocks));
      } else {
        ids.push(...unit.block.sourceItemIds);
      }
    }
    if (changeSummary) {
      ids.push(...changeSummary.sourceItemIds);
    }
    return ids;
  }, [changeSummary, units]);

  useRevealSearchItem(allFrameItemIds, (itemId) => {
    for (const unit of units) {
      if (unit.type === "agent-activity" && blockItemIds(unit.blocks).includes(itemId)) {
        onActivityCollapsedChange(unit.id, false);
        for (const cu of unit.contentUnits) {
          if (cu.type === "group" && blockItemIds(cu.blocks).includes(itemId)) {
            onActivityCollapsedChange(cu.id, false);
          } else if (cu.type === "reasoning" && cu.block.sourceItemIds.some((id) => id === itemId)) {
            onActivityCollapsedChange(cu.id, false);
          }
        }
        const matchedBlocks = unit.blocks.filter((b) => b.sourceItemIds.some((id) => id === itemId));
        if (matchedBlocks.length > 0) {
          setForceExpandedRowIds((prev) => {
            const next = { ...prev };
            for (const b of matchedBlocks) next[b.id] = true;
            return next;
          });
        }
      } else if (unit.type === "reasoning" && unit.block.sourceItemIds.some((id) => id === itemId)) {
        onActivityCollapsedChange(unit.id, false);
      }
    }
  });

  const pinnedBlockIds = useMemo(() => {
    const keys = Object.keys(forceExpandedRowIds);
    return keys.length > 0 ? new Set(keys) : undefined;
  }, [forceExpandedRowIds]);

  const localToolImageSources = useMemo(() => {
    const out: string[] = [];
    for (const unit of units) {
      if (unit.type === "agent-activity") {
        out.push(...collectAgentActivityImageSources(unit));
      }
    }
    return out;
  }, [units]);

  const handleResolvedToolImage = useCallback((rawSource: string, resolved: string | null) => {
    setResolvedToolImages((prev) =>
      prev[rawSource] === resolved ? prev : { ...prev, [rawSource]: resolved },
    );
  }, []);

  const openResourcePath = useCallback(
    (path: string) => {
      const decision = resolveStandardChatResource(path, {
        cwd: documentContext.cwd,
        externalResourcePolicy: "allow",
      });
      if (decision.allowed && decision.target !== null) {
        documentContext.onOpenResource?.(decision.target, decision);
      }
    },
    [documentContext],
  );

  const openSubagentFn = subagentNav.open;
  const handleOpenSubagent = useMemo(
    () => (openSubagentFn ? (threadId: string, name: string) => openSubagentFn(threadId, name) : undefined),
    [openSubagentFn],
  );

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setPreviewImage({ src, alt });
  }, []);

  const handleClosePreview = useCallback(() => {
    setPreviewImage(null);
  }, []);

  const handleInspectRow = useCallback(
    (rowId: string) => {
      if (!loadItemDetails) return;
      for (const unit of units) {
        if (unit.type !== "agent-activity") continue;
        const matched = unit.blocks.find((b) => b.id === rowId || rowId.startsWith(`${b.id}:`));
        if (matched?.historyDetail && matched.sourceItemIds.length > 0) {
          const ctrl = new AbortController();
          void loadItemDetails(matched.sourceItemIds, ctrl.signal).catch(() => undefined);
          return;
        }
      }
    },
    [loadItemDetails, units],
  );

  const isDark = documentContext.theme === "dark";

  const { segments, slotNodes } = useMemo(() => {
    const builtSegments: ChatTurnSegment[] = [];
    const builtSlots: ReactNode[] = [];

    const buildResourceProps = (block: TimelineBlock, compactTodo?: boolean): ChatResourceSurfaceProps | null => {
      const sessionBusy =
        block.type === "error" &&
        /This Codex session is in use by another Codex client/u.test(block.message);
      if (sessionBusy && documentContext.onForkConversation) return null;

      const errorOverride =
        block.type === "error"
          ? block.code === "acpAuthRequired"
            ? intl.formatMessage({
                id: "chat.agentAuthRequired",
                defaultMessage:
                  "This Agent's sign-in expired or was rejected (401). Sign in again in Agent settings, then continue.",
              })
            : block.code === "acpPromptFailed"
              ? intl.formatMessage({
                  id: "chat.agentRequestFailed",
                  defaultMessage: "The Agent could not complete this response. You can continue to try again.",
                })
              : block.code === "acpPromptUnconfirmed"
                ? intl.formatMessage({
                    id: "chat.agentRequestUnconfirmed",
                    defaultMessage:
                      "The Agent connection was interrupted and the response outcome is unknown. Check the conversation before trying again.",
                  })
                : block.message
          : undefined;

      const canRetryBlock =
        block.type === "error" &&
        onRetry !== undefined &&
        !sessionBusy &&
        block.code !== "acpPromptUnconfirmed";

      const canReviewTurnDiff =
        block.type === "turn-diff" &&
        documentContext.onReviewTurnDiff !== undefined &&
        documentContext.turnActions?.reviewDiff !== false &&
        block.contentAvailable !== false;

      const hiddenTurnDiffCount = block.type === "turn-diff" ? Math.max(0, block.files.length - 3) : 0;
      const card = projectTimelineResourceBlockToValdi(block, {
        canRetry: canRetryBlock,
        retryLabel: intl.formatMessage({ id: "chat.continueResponse", defaultMessage: "Continue" }),
        errorMessageOverride: errorOverride,
        canOpenAutomation: documentContext.onOpenAutomation !== undefined,
        canReviewTurnDiff,
        viewChangesLabel: intl.formatMessage({
          id: "chat.timeline.viewChanges",
          defaultMessage: "View changes",
        }),
        showMoreFilesLabel:
          hiddenTurnDiffCount > 0
            ? intl.formatMessage(
                {
                  id: "chat.timeline.showMoreFiles",
                  defaultMessage: "Show {count} more {count, plural, one {file} other {files}}",
                },
                { count: hiddenTurnDiffCount },
              )
            : undefined,
        collapseFilesLabel: intl.formatMessage({
          id: "chat.timeline.showFewerFiles",
          defaultMessage: "Show fewer files",
        }),
        planStreamingLabel: intl.formatMessage({
          id: "chat.timeline.writingPlan",
          defaultMessage: "Writing plan…",
        }),
        planCopyLabel: intl.formatMessage({
          id: "chat.timeline.copyPlan",
          defaultMessage: "Copy plan",
        }),
        planCopiedLabel: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
        planDownloadLabel: intl.formatMessage({
          id: "chat.timeline.downloadPlan",
          defaultMessage: "Download plan",
        }),
        planExpandLabel: intl.formatMessage({
          id: "chat.timeline.expandPlan",
          defaultMessage: "Expand plan",
        }),
        planCollapseLabel: intl.formatMessage({
          id: "chat.timeline.collapsePlan",
          defaultMessage: "Collapse",
        }),
        compactTodo,
      });
      if (!card) return null;

      const planKey = JSON.stringify(["plan", block.id]);
      const diffKey = `diff:${block.id}`;
      const filesKey = `files:${block.id}`;
      const todoKey = `todo:${block.id}`;
      const onReviewFn = documentContext.onReviewTurnDiff;
      const onAutoFn = documentContext.onOpenAutomation;

      return {
        dark: isDark,
        touch,
        card,
        diffOpen: readResFlag(diffKey, false),
        onToggleDiff: (next) => writeResFlag(diffKey, next),
        allFilesOpen: readResFlag(filesKey, false),
        onToggleAllFiles: (next) => writeResFlag(filesKey, next),
        planExpanded: readResFlag(planKey, false),
        onTogglePlanExpanded: (next) => writeResFlag(planKey, next),
        todoPopupOpen: readResFlag(todoKey, false),
        onToggleTodoPopup: (next) => writeResFlag(todoKey, next),
        onOpenFile: openResourcePath,
        onReviewTurnDiff:
          block.type === "turn-diff" && canReviewTurnDiff && onReviewFn
            ? (path?: string) => onReviewFn(block, path)
            : undefined,
        onCopyText: COPY_CLIPBOARD_HANDLER,
        onDownloadPlan: DOWNLOAD_PLAN_HANDLER,
        onRetry: canRetryBlock ? onRetry : undefined,
        onOpenAutomation:
          block.type === "automation-update" && onAutoFn ? () => onAutoFn(block) : undefined,
        onOpenImage: handleOpenImage,
      };
    };

    const buildAsyncQuestionProps = (question: AsyncQuestion): ChatInteractionSurfaceProps => {
      const rawStatus = asyncCtx.states.get(question.id) ?? "pending";
      const status: "pending" | "answered" | "expired" =
        rawStatus === "answered" ? "answered" : rawStatus === "dismissed" ? "expired" : "pending";
      const answeredValue = asyncCtx.answers.get(question.id) ?? null;
      const queued = asyncCtx.queuedIds.has(question.id);
      const submitting = asyncCtx.submittingIds.has(question.id) || rawStatus === "sending";
      const error = asyncCtx.errors[question.id] ?? null;
      const draft = asyncCtx.drafts[question.id] ?? { selectedIndex: null, otherText: "" };
      const canAnswer = rawStatus === "pending" && !queued && asyncCtx.answer !== null;

      const card = projectAsyncQuestionToValdi(question, {
        status,
        answeredValue,
        queued,
        submitting,
        selectedIndex: draft.selectedIndex,
        otherText: draft.otherText,
        error,
        canAnswer,
      });

      return {
        dark: isDark,
        touch,
        card,
        customAnswerPlaceholder: intl.formatMessage({
          id: "chat.interaction.otherPlaceholder",
          defaultMessage: "Other…",
        }),
        sendAnswerLabel: intl.formatMessage({
          id: "chat.interaction.sendAnswer",
          defaultMessage: "Send answer",
        }),
        onSelectAsyncOption: (index: number) => {
          asyncCtx.updateDraft(question.id, {
            selectedIndex: draft.selectedIndex === index ? null : index,
            otherText: "",
          });
        },
        onChangeAsyncOther: (value: string) => {
          asyncCtx.updateDraft(question.id, {
            selectedIndex: null,
            otherText: value,
          });
        },
        onSubmitAsyncAnswer: () => {
          if (!asyncCtx.answer) return;
          const answerText =
            draft.selectedIndex !== null
              ? (question.options[draft.selectedIndex] ?? "").trim()
              : draft.otherText.trim();
          if (answerText) {
            void asyncCtx.answer(question, answerText);
          }
        },
      };
    };

    for (const unit of units) {
      if (unit.type === "agent-activity") {
        const unitSearchIds = blockItemIds(unit.blocks);
        const hasWebToolCard =
          unit.contentAvailable === false ||
          unit.blocks.some((b) => {
            if (b.type !== "tool-call") return false;
            if (b.appResourceUri && documentContext.mcpApps) return true;
            if (renderToolCallContent) {
              const pres = presentToolActivityForCheck(b, registry);
              if (renderToolCallContent(b, pres) !== undefined) return true;
            }
            return false;
          });
        if (hasWebToolCard) {
          const slotName = `unit-slot-${unit.id}`;
          builtSlots.push(
            <div key={slotName} slot={slotName}>
              {renderWebUnitFallback(unit)}
            </div>,
          );
          builtSegments.push({
            kind: "web-slot",
            key: unit.id,
            anchorId: `oc-turn-seg-${unit.id}`,
            searchItemIds: unitSearchIds,
            slotName,
          });
          continue;
        }
        const model = projectAgentActivityUnitToValdi(unit, {
          persistedCollapsed: activityCollapsedById[unit.id],
          innerCollapsedById: activityCollapsedById,
          registry,
          detailLevel,
          locale: intl.locale,
          resolvedImageSources: resolvedToolImages,
          pinnedBlockIds,
        });
        builtSegments.push({
          kind: "activity",
          key: unit.id,
          anchorId: `oc-turn-seg-${unit.id}`,
          searchItemIds: unitSearchIds,
          props: {
            id: model.id,
            dark: isDark,
            touch,
            showOuterToggle: model.showOuterToggle,
            outerOpen: model.outerOpen,
            outerWorking: model.outerWorking,
            outerHeaderLabel: model.outerHeaderLabel,
            preToggleGroups: model.preToggleGroups,
            bodyGroups: model.bodyGroups,
            inlineSubagentRow: model.inlineSubagentRow,
            expandedRowIds,
            forceExpandedRowIds,
            copyCommandLabel: intl.formatMessage({
              id: "chat.timeline.copyCommand",
              defaultMessage: "Copy command",
            }),
            copyOutputLabel: intl.formatMessage({
              id: "chat.timeline.copyOutput",
              defaultMessage: "Copy output",
            }),
            copiedLabel: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
            onToggleOuter: (currentlyOpen) => onActivityCollapsedChange(unit.id, currentlyOpen),
            onToggleGroup: (groupId, currentlyOpen) => onActivityCollapsedChange(groupId, currentlyOpen),
            onToggleRow: handleToggleRow,
            onOpenFile: openResourcePath,
            onOpenSubagent: handleOpenSubagent,
            onInspectRow: handleInspectRow,
            onCopyText: COPY_CLIPBOARD_HANDLER,
            onOpenImage: handleOpenImage,
          },
        });
      } else if (unit.type === "subagent-activity") {
        const row = projectSubagentGroupToValdi(unit);
        builtSegments.push({
          kind: "activity",
          key: unit.id,
          anchorId: `oc-turn-seg-${unit.id}`,
          searchItemIds: blockItemIds(unit.blocks),
          props: {
            id: unit.id,
            dark: isDark,
            touch,
            showOuterToggle: false,
            outerOpen: true,
            outerWorking: row.state === "running",
            outerHeaderLabel: null,
            preToggleGroups: EMPTY_ACTIVITY_GROUPS,
            bodyGroups: EMPTY_ACTIVITY_GROUPS,
            inlineSubagentRow: row,
            expandedRowIds,
            onToggleRow: handleToggleRow,
            onOpenSubagent: handleOpenSubagent,
          },
        });
      } else if (unit.type === "reasoning") {
        const rsn = projectStandaloneReasoningToValdi(unit);
        const collapsed = activityCollapsedById[unit.id] ?? true;
        builtSegments.push({
          kind: "activity",
          key: unit.id,
          anchorId: `oc-turn-seg-${unit.id}`,
          searchItemIds: unit.block.sourceItemIds,
          props: {
            id: unit.id,
            dark: isDark,
            touch,
            showOuterToggle: false,
            outerOpen: true,
            outerWorking: unit.active,
            outerHeaderLabel: null,
            preToggleGroups: EMPTY_ACTIVITY_GROUPS,
            bodyGroups: [
              {
                id: unit.id,
                standalone: false,
                headerText: rsn.title,
                icon: "thinking",
                running: unit.active,
                canExpand: rsn.canExpand,
                open: !collapsed,
                rows: [rsn],
              },
            ],
            onToggleGroup: (_groupId, currentlyOpen) =>
              onActivityCollapsedChange(unit.id, currentlyOpen),
          },
        });
      } else {
        const block = unit.block;
        if (block.type === "text") {
          let session = sessionsRef.current.get(block.id);
          if (!session) {
            session = new ChatDocumentStreamingSession(block.id);
            sessionsRef.current.set(block.id, session);
          }
          const model = projectAssistantTextBlockToValdi(block, {
            session,
            copyLabel: intl.formatMessage({ id: "browser.menu.copy", defaultMessage: "Copy" }),
            copiedLabel: intl.formatMessage({ id: "common.copied", defaultMessage: "Copied" }),
          });
          const embeds = collectValdiEmbedBlocks(model.blocks);
          for (const embed of embeds) {
            builtSlots.push(
              <div key={embed.key} slot={embed.slotName}>
                <WebChatDocument
                  conversationId={documentContext.conversationId}
                  cwd={documentContext.cwd}
                  documentId={`${block.id}:embed:${embed.key}`}
                  hostId={documentContext.hostId}
                  loadMediaSource={documentContext.loadMediaSource}
                  onMediaDiagnostic={observeChatMediaDiagnostic}
                  onMeasurementRequest={documentContext.onMeasurementRequest}
                  onOpenResource={documentContext.onOpenResource}
                  source={embed.rawSource}
                  streaming={block.streaming}
                  theme={documentContext.theme}
                />
              </div>,
            );
          }
          if (model.blocks.length > 0) {
            builtSegments.push({
              kind: "message",
              key: unit.id,
              anchorId: `oc-turn-seg-${unit.id}`,
              searchItemIds: block.sourceItemIds,
              props: {
                ...model,
                dark: isDark,
                touch,
                streaming: block.streaming,
                hasWebEmbedSlots: embeds.length > 0,
                onCopy: COPY_CLIPBOARD_HANDLER,
                onOpenLink: openResourcePath,
                onOpenReference: openResourcePath,
                onOpenImage: handleOpenImage,
              },
            });
          }
          if (block.asyncQuestions && block.asyncQuestions.length > 0) {
            for (const question of block.asyncQuestions) {
              builtSegments.push({
                kind: "interaction",
                key: `${unit.id}:aq:${question.id}`,
                anchorId: `oc-turn-seg-aq-${question.id}`,
                searchItemIds: block.sourceItemIds,
                props: buildAsyncQuestionProps(question),
              });
            }
          }
        } else if (
          block.type === "approval" ||
          block.type === "question" ||
          block.type === "option-picker" ||
          block.type === "elicitation"
        ) {
          if (block.type === "question" || block.type === "option-picker") {
            continue;
          }
          if (block.state === "pending") {
            builtSegments.push({
              kind: "thinking",
              key: unit.id,
              anchorId: `oc-turn-seg-${unit.id}`,
              searchItemIds: block.sourceItemIds,
              props: {
                dark: isDark,
                touch,
                label: intl.formatMessage({
                  id: "chat.timeline.awaitingApproval",
                  defaultMessage: "Awaiting approval",
                }),
              },
            });
          } else {
            const slotName = `unit-slot-${unit.id}`;
            builtSlots.push(
              <div key={slotName} slot={slotName}>
                {renderWebUnitFallback(unit)}
              </div>,
            );
            builtSegments.push({
              kind: "web-slot",
              key: unit.id,
              anchorId: `oc-turn-seg-${unit.id}`,
              searchItemIds: block.sourceItemIds,
              slotName,
            });
          }
        } else {
          const resProps = buildResourceProps(block);
          if (resProps) {
            builtSegments.push({
              kind: "resource",
              key: unit.id,
              anchorId: `oc-turn-seg-${unit.id}`,
              searchItemIds: block.sourceItemIds,
              props: resProps,
            });
          } else {
            const slotName = `unit-slot-${unit.id}`;
            builtSlots.push(
              <div key={slotName} slot={slotName}>
                {renderWebUnitFallback(unit)}
              </div>,
            );
            builtSegments.push({
              kind: "web-slot",
              key: unit.id,
              anchorId: `oc-turn-seg-${unit.id}`,
              searchItemIds: block.sourceItemIds,
              slotName,
            });
          }
        }
      }
    }

    if (changeSummary !== null) {
      const csProps = buildResourceProps(changeSummary);
      if (csProps) {
        builtSegments.push({
          kind: "resource",
          key: `cs:${changeSummary.id}`,
          anchorId: `oc-turn-seg-cs-${changeSummary.id}`,
          searchItemIds: changeSummary.sourceItemIds,
          props: csProps,
        });
      } else {
        const slotName = `cs-slot-${changeSummary.id}`;
        builtSlots.push(
          <div key={slotName} slot={slotName}>
            {renderWebBlockFallback(changeSummary)}
          </div>,
        );
        builtSegments.push({
          kind: "web-slot",
          key: `cs:${changeSummary.id}`,
          anchorId: `oc-turn-seg-cs-${changeSummary.id}`,
          searchItemIds: changeSummary.sourceItemIds,
          slotName,
        });
      }
    }

    if (thinkingLabel !== null) {
      builtSegments.push({
        kind: "thinking",
        key: `thinking:${frameId}`,
        anchorId: `oc-turn-seg-thinking-${frameId}`,
        props: {
          dark: isDark,
          touch,
          label: thinkingLabel,
        },
      });
    }

    return { segments: builtSegments, slotNodes: builtSlots };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activityCollapsedById,
    asyncCtx,
    changeSummary,
    detailLevel,
    documentContext,
    expandedRowIds,
    forceExpandedRowIds,
    frameId,
    handleInspectRow,
    handleOpenImage,
    handleOpenSubagent,
    handleToggleRow,
    intl,
    isDark,
    onActivityCollapsedChange,
    onRetry,
    openResourcePath,
    pinnedBlockIds,
    readResFlag,
    registry,
    registryVersion,
    renderToolCallContent,
    renderWebBlockFallback,
    renderWebUnitFallback,
    resFlagRev,
    resolvedToolImages,
    thinkingLabel,
    touch,
    units,
    writeResFlag,
  ]);

  const turnViewModel = useMemo<ChatTurnSurfaceProps>(
    () => ({
      id: frameId,
      dark: isDark,
      touch,
      gap: 12,
      segments,
    }),
    [frameId, isDark, segments, touch],
  );

  const valdiMod = useValdiRuntimeModule(true);
  if (segments.length === 0) return null;
  if (!valdiMod) return <>{webFallback}</>;

  return (
    <div
      ref={followContentRef}
      className="thread-frame__slot opencraft-chat-document opencraft-chat-document--valdi"
      data-valdi-chat-selectable=""
      data-virtualized-turn-content={virtualizeSingleSlot ? "" : undefined}
    >
      {localToolImageSources.map((src, idx) => (
        <UserImageResolverProbe
          key={`${frameId}:tool-img:${src}:${idx}`}
          documentId={`${frameId}:tool-img:${idx}`}
          local={true}
          source={src}
          onResolved={handleResolvedToolImage}
        />
      ))}
      <valdiMod.ValdiSurface
        component={valdiMod.ChatTurnSurface}
        style={FULL_WIDTH_AUTO_STYLE}
        viewModel={turnViewModel}
      >
        {slotNodes}
      </valdiMod.ValdiSurface>
      {previewImage && (
        <ImagePreview
          className="thread-user-image-lightbox"
          image={{ id: `${frameId}:turn-preview`, source: previewImage.src, alt: previewImage.alt }}
          onClose={handleClosePreview}
          returnFocus={NOOP_RETURN_FOCUS}
        />
      )}
    </div>
  );
});
