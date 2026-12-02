import {
  type AgentActivityRenderUnit,
  type AsyncQuestion,
  type ConversationDetailLevel,
  type HookStats,
  type ReasoningRenderUnit,
  type SubagentActivityRenderUnit,
  type TextTimelineBlock,
  type TimelineBlock,
  type UserMessageTimelineBlock,
  collectAgentActivityImageSources,
  formatHookEventName,
  formatHookSource,
  projectAgentActivityUnitToValdi,
  projectAssistantTextBlockToValdi,
  projectAsyncQuestionToValdi,
  projectStandaloneReasoningToValdi,
  projectSubagentGroupToValdi,
  projectTimelineResourceBlockToValdi,
  projectUserMessageBlockToValdi,
  type ValdiDocBlock,
} from "@opencraft/chat-core";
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
import {
  ChatActivitySurface,
  type ChatActivitySurfaceProps,
  ChatInteractionSurface,
  type ChatInteractionSurfaceProps,
  ChatMessageSurface,
  type ChatMessageSurfaceProps,
  ChatResourceSurface,
  type ChatResourceSurfaceProps,
  ChatThinkingSurface,
  type ChatThinkingSurfaceProps,
  ChatTurnActionsSurface,
  type ChatTurnActionsSurfaceProps,
  type ChatValdiHookStatRow,
  ValdiSurface,
} from "@opencraft/design-system-web/valdi";
import { createDeferredView } from "@opencraft/extension-react";
import { useIntl } from "@opencraft/i18n/react";
import {
  type ReactNode,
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
import { observeChatMediaDiagnostic } from "../../runtime/media-diagnostics";
import {
  ActivityDisclosureStateContext,
  AsyncQuestionContext,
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
): readonly [boolean, (next: boolean) => void] {
  const choices = useContext(ActivityDisclosureStateContext);
  const [value, setValueState] = useState<boolean>(
    () => choices?.get(restoreKey)?.settledExpanded ?? defaultValue,
  );
  const setValue = useCallback(
    (next: boolean) => {
      choices?.set(restoreKey, {
        runningCollapsed: !next,
        settledExpanded: next,
      });
      setValueState(next);
    },
    [choices, restoreKey],
  );
  return [value, setValue];
}

function usePersistedValdiRowMap(
  prefix: string,
): readonly [Readonly<Record<string, boolean>>, (rowId: string, expanded: boolean) => void] {
  const choices = useContext(ActivityDisclosureStateContext);
  const [expandedById, setExpandedById] = useState<Readonly<Record<string, boolean>>>(() => {
    if (!choices) return {};
    const initial: Record<string, boolean> = {};
    for (const [key, entry] of choices.entries()) {
      if (key.startsWith(prefix)) {
        initial[key.slice(prefix.length)] = entry.settledExpanded;
      }
    }
    return initial;
  });
  const toggleRow = useCallback(
    (rowId: string, expanded: boolean) => {
      choices?.set(`${prefix}${rowId}`, {
        runningCollapsed: !expanded,
        settledExpanded: expanded,
      });
      setExpandedById((prev) => (prev[rowId] === expanded ? prev : { ...prev, [rowId]: expanded }));
    },
    [choices, prefix],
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
  const [expanded, setExpanded] = usePersistedValdiFlag(`valdi:user-expanded:${block.id}`, false);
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
      <ValdiSurface
        component={ChatMessageSurface}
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
      </ValdiSurface>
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

  return (
    <ValdiSurface
      component={ChatInteractionSurface}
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
      hasWebEmbedSlots,
      onCopy: COPY_CLIPBOARD_HANDLER,
      onOpenLink: openResourcePath,
      onOpenReference: openResourcePath,
      onOpenImage: handleOpenImage,
    }),
    [handleOpenImage, hasWebEmbedSlots, isDark, model, openResourcePath, touch],
  );

  return (
    <>
      {model.blocks.length > 0 && (
        <div className="opencraft-chat-document opencraft-chat-document--valdi">
          <ValdiSurface
            component={ChatMessageSurface}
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
          </ValdiSurface>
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
          <ValdiSurface
            component={ChatActivitySurface}
            style={FULL_WIDTH_AUTO_STYLE}
            viewModel={viewModel}
          />
        ) : (
          <ConversationContentBoundary
            id={`valdi-activity:${unit.id}`}
            className="thread-agent-activity__unit"
            activity
            contentAvailable={unit.contentAvailable !== false}
            keepMounted={keepActivityMounted}
            estimateHeightPx={32}
          >
            {() => (
              <ValdiSurface
                component={ChatActivitySurface}
                style={FULL_WIDTH_AUTO_STYLE}
                viewModel={viewModel}
              />
            )}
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

  return (
    <ValdiSurface
      component={ChatActivitySurface}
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

  return (
    <ValdiSurface
      component={ChatActivitySurface}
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
  return (
    <ValdiSurface
      component={ChatThinkingSurface}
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
  const [diffOpen, setDiffOpen] = usePersistedValdiFlag(`valdi:diff:${block.id}`, false);
  const [allFilesOpen, setAllFilesOpen] = usePersistedValdiFlag(`valdi:files:${block.id}`, false);
  const [planExpanded, setPlanExpanded] = usePersistedValdiFlag(`valdi:plan:${block.id}`, false);
  const [todoPopupOpen, setTodoPopupOpen] = usePersistedValdiFlag(`valdi:todo:${block.id}`, false);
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

  if (sessionBusy && documentContext.onForkConversation) {
    return <>{webFallback}</>;
  }

  if (viewModel) {
    return (
      <div data-valdi-chat-selectable="">
        <ValdiSurface
          component={ChatResourceSurface}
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
    const html = getCopyHtml?.();
    if (html) {
      void writeToClipboard({ "text/plain": copyText, "text/html": html });
    } else {
      void writeTextToClipboard(copyText);
    }
  }, [copyText, getCopyHtml]);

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
      hasContributedSlot,
      hookRows,
      hookStats,
      id,
      intl,
      isDark,
      onFork,
      onRetry,
      showFork,
      touch,
      visible,
    ],
  );

  return (
    <ValdiSurface
      component={ChatTurnActionsSurface}
      style={FULL_WIDTH_AUTO_STYLE}
      viewModel={viewModel}
    >
      {visible && hasContributedSlot ? (
        <div slot="contributed-actions">{contributedActions}</div>
      ) : null}
    </ValdiSurface>
  );
});
