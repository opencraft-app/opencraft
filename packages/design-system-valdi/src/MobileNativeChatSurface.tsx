import { StatefulComponent } from "valdi_core/src/Component";
import { ElementRef } from "valdi_core/src/ElementRef";
import { systemSemiboldFont } from "valdi_core/src/SystemFont";
import type { ScrollViewInteractive } from "valdi_tsx/src/NativeTemplateElements";
import { BrandMark } from "./BrandMark";
import {
  ChatActivitySurface,
  ChatResourceSurface,
  ChatThinkingSurface,
  type ChatValdiActivityGroup,
  type ChatValdiActivityRow,
  type ChatValdiResourceCard,
} from "./ChatActivitySurface";
import {
  ChatScrollToBottomSurface,
  ChatTurnActionsSurface,
  type ChatValdiHookStatRow,
} from "./ChatChromeSurface";
import {
  ChatDocumentView,
  chatDocTypography,
  type ChatValdiAttachmentChip,
  type ChatValdiDocBlock,
  type ChatValdiMediaItem,
  type ChatValdiReplyQuote,
} from "./ChatDocumentView";
import {
  ChatInteractionSurface,
  type ChatValdiApprovalDecision,
  type ChatValdiInteractionModel,
} from "./ChatInteractionSurface";
import { ChatMessageSurface } from "./ChatMessageSurface";
import {
  ComposerSurface,
  type ComposerAttachmentCardItem,
  type ComposerBufferSyncCommand,
  type ComposerContextCardItem,
  type ComposerContextChipItem,
  type ComposerDictationViewModel,
  type ComposerFocusCommand,
  type ComposerInlineTokenSpan,
  type ComposerLocalQueuedItem,
  type ComposerPermissionItem,
  type ComposerPrimaryActionKind,
  type ComposerReplyBannerViewModel,
  type ComposerServerQueuedItem,
  type ComposerSuggestionsViewModel,
  type ComposerSurfaceProps,
} from "./ComposerSurface";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { resolveStageHeaderPadding } from "./SafeArea";
import {
  EdgeFadeScrim,
  GlassActionGroupPill,
  GlassIconPill,
  type GlassActionGroupItem,
} from "./FloatingChrome";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon } from "./Icon";
import { MediaLightbox, type MediaLightboxItem } from "./MediaLightbox";
import { NewThreadDraftSurface, type NewThreadStarterPromptItem } from "./NewThreadDraftSurface";
import { PopoverMenu, type PopoverMenuItem } from "./PopoverMenu";

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

export interface MobileNativeChatLabels {
  readonly sidebarButton: string;
  readonly newChatButton: string;
  readonly searchButton: string;
  readonly rightPanelButton: string;
  readonly loadOlder: string;
  readonly loadingOlder: string;
  readonly backToLatest: string;
  readonly copyCode: string;
  readonly copied: string;
  readonly copyCommand: string;
  readonly copyOutput: string;
  readonly copyResponse: string;
  readonly copyMessage: string;
  readonly forkTurn: string;
  readonly retryTurn: string;
  readonly hooksLabel: string;
  readonly hooksSummary: string;
  readonly reviewDiff: string;
  readonly showMoreFiles: string;
  readonly showFewerFiles: string;
  readonly writingPlan: string;
  readonly copyPlan: string;
  readonly expandPlan: string;
  readonly collapsePlan: string;
  readonly denyApproval: string;
  readonly otherOptionPlaceholder: string;
  readonly sendAnswer: string;
  readonly closePreview?: string;
  readonly openOriginal?: string;
  readonly cancelAction?: string;
  readonly quoteReply?: string;
  readonly openEmbedPreview?: string;
}

export interface MobileNativeChatHeaderModel {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly isStreaming?: boolean;
  readonly isReconnecting?: boolean;
  readonly showSidebarButton?: boolean;
  readonly showSearchButton?: boolean;
  readonly showNewChatButton?: boolean;
  readonly showRightPanelButton?: boolean;
  readonly rightPanelActive?: boolean;
}

export interface MobileNativeChatEmptyModel {
  readonly heading: string;
  readonly description?: string | null;
  readonly workspaceLabel?: string | null;
  readonly hostLabel?: string | null;
  readonly hostRole?: "local" | "server" | "cloud";
  readonly hostStatusTone?: "ready" | "connecting" | "offline";
  readonly starterPrompts?: readonly NewThreadStarterPromptItem[];
}

export type MobileNativeChatTimelineItem =
  | {
      readonly kind: "user-message";
      readonly key: string;
      readonly id: string;
      readonly blocks: readonly ChatValdiDocBlock[];
      readonly attachments?: readonly ChatValdiAttachmentChip[];
      readonly mediaItems?: readonly ChatValdiMediaItem[];
      readonly replyQuote?: ChatValdiReplyQuote;
      readonly timestampText?: string;
      readonly statusBadge?: { readonly label: string; readonly tone: "neutral" | "accent" | "warning" | "danger" };
      readonly copyText?: string;
    }
  | {
      readonly kind: "activity";
      readonly key: string;
      readonly id: string;
      readonly showOuterToggle: boolean;
      readonly initialOuterOpen: boolean;
      readonly outerWorking: boolean;
      readonly outerHeaderLabel: string | null;
      readonly preToggleGroups: readonly ChatValdiActivityGroup[];
      readonly bodyGroups: readonly ChatValdiActivityGroup[];
      readonly inlineSubagentRow: Extract<ChatValdiActivityRow, { readonly kind: "subagent" }> | null;
    }
  | {
      readonly kind: "reasoning";
      readonly key: string;
      readonly id: string;
      readonly active: boolean;
      readonly header: string;
      readonly bodyBlocks: readonly ChatValdiDocBlock[];
      readonly canExpand: boolean;
      readonly initialOpen?: boolean;
    }
  | {
      readonly kind: "assistant-text";
      readonly key: string;
      readonly id: string;
      readonly blocks: readonly ChatValdiDocBlock[];
    }
  | {
      readonly kind: "resource";
      readonly key: string;
      readonly id: string;
      readonly turnId?: string;
      readonly card: ChatValdiResourceCard;
    }
  | {
      readonly kind: "interaction";
      readonly key: string;
      readonly id: string;
      readonly card: ChatValdiInteractionModel;
    }
  | {
      readonly kind: "thinking-placeholder";
      readonly key: string;
      readonly id: string;
      readonly label: string;
    }
  | {
      readonly kind: "turn-actions";
      readonly key: string;
      readonly id: string;
      readonly turnId: string;
      readonly visible: boolean;
      readonly canCopy: boolean;
      readonly copyText: string;
      readonly showFork: boolean;
      readonly forkDisabled?: boolean;
      readonly forkBusy?: boolean;
      readonly forkError?: string | null;
      readonly showRetry: boolean;
      readonly showHookStats: boolean;
      readonly hookBusy?: boolean;
      readonly hookRows?: readonly ChatValdiHookStatRow[];
      readonly timestampText?: string | null;
    };

export interface MobileNativeChatComposerData {
  readonly visible: boolean;
  readonly presentation?: "workbench" | "message";
  readonly value: string;
  readonly inlineSpans?: readonly ComposerInlineTokenSpan[];
  readonly bufferSync?: ComposerBufferSyncCommand;
  readonly focusRequest?: ComposerFocusCommand;
  readonly placeholder?: string;
  readonly placeholderPending?: boolean;
  readonly returnSubmits?: boolean;
  readonly isStreaming: boolean;
  readonly isRecovering?: boolean;
  readonly isUnstable?: boolean;
  readonly isStopping?: boolean;
  readonly disabled?: boolean;
  readonly submissionDisabled?: boolean;
  readonly draftError?: string;
  readonly dismissErrorLabel?: string;
  readonly replyBanner?: ComposerReplyBannerViewModel | null;
  readonly localQueuedItems?: readonly ComposerLocalQueuedItem[];
  readonly queuedItems?: readonly ComposerServerQueuedItem[];
  readonly queueHeaderLabel?: string;
  readonly queuePaused?: boolean;
  readonly queueResumeLabel?: string;
  readonly contextChips?: readonly ComposerContextChipItem[];
  readonly contextChipsAriaLabel?: string;
  readonly handoffCard?: ComposerSurfaceProps["handoffCard"];
  readonly contextCards?: readonly ComposerContextCardItem[];
  readonly attachments?: readonly ComposerAttachmentCardItem[];
  readonly attachmentsAriaLabel?: string;
  readonly suggestions?: ComposerSuggestionsViewModel | null;
  readonly dictation?: ComposerDictationViewModel | null;
  readonly attachmentsEnabled?: boolean;
  readonly addLabel?: string;
  readonly attachFilesLabel?: string;
  readonly executionHostLabel?: string;
  readonly modelDisplayOnly?: boolean;
  readonly modelLabel?: string;
  readonly effortLabel?: string;
  readonly fastActive?: boolean;
  readonly modelSelectionError?: boolean;
  readonly modelTriggerTitle?: string;
  readonly showPermissions?: boolean;
  readonly permissionsLabel?: string;
  readonly permissionsTitle?: string;
  readonly permissionsAriaLabel?: string;
  readonly permissionsOpen?: boolean;
  readonly permissionItems?: readonly ComposerPermissionItem[];
  readonly permissionsStatusText?: string;
  readonly permissionsStatusError?: boolean;
  readonly mentionSuggestionsEnabled?: boolean;
  readonly mentionButtonLabel?: string;
  readonly stopVisible?: boolean;
  readonly primaryAction: ComposerPrimaryActionKind;
  readonly primaryActionLabel: string;
  readonly stopLabel?: string;
  readonly primaryDisabled: boolean;
}

export interface MobileNativeChatSurfaceProps {
  readonly conversationKey: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly transparentStage?: boolean;
  readonly safeAreaTop?: number;
  readonly safeAreaRight?: number;
  readonly safeAreaBottom?: number;
  readonly safeAreaLeft?: number;
  readonly safeHeaderLeft?: number;
  readonly safeHeaderRight?: number;
  readonly safeHeaderTop?: number;
  readonly keyboardHeight?: number;
  readonly scrollToBottomSeq?: number;
  readonly hasOlderHistory?: boolean;
  readonly loadingOlderHistory?: boolean;
  readonly bannerMessage?: string | null;
  readonly bannerTone?: "neutral" | "warning" | "danger";
  readonly header: MobileNativeChatHeaderModel;
  readonly emptyState?: MobileNativeChatEmptyModel | null;
  readonly items: readonly MobileNativeChatTimelineItem[];
  readonly activeTodo?: ChatValdiResourceCard | null;
  readonly pendingInteraction?: ChatValdiInteractionModel | null;
  readonly composer: MobileNativeChatComposerData;
  readonly labels: MobileNativeChatLabels;
  readonly onAction?: (action: string, payloadJson: string) => void;
  readonly onHaptic?: (style: string) => void;
}

type ContextSheetTarget = {
  readonly previewText: string;
  readonly copyText?: string;
  readonly copyLabel: string;
  readonly quoteText?: string;
  readonly turnId?: string;
  readonly canFork?: boolean;
  readonly canRetry?: boolean;
};

type NativeChatState = {
  localComposerText: string;
  lastAppliedBufferSeq: number;
  scrolledFromTop: boolean;
  stickToBottom: boolean;
  distanceFromBottom: number;
  headerOverlayHeight: number;
  dockOverlayHeight: number;
  lightboxItems: readonly MediaLightboxItem[];
  lightboxIndex: number;
  contextSheet: ContextSheetTarget | null;
  outerOpenById: Readonly<Record<string, boolean>>;
  groupOpenById: Readonly<Record<string, boolean>>;
  rowOpenById: Readonly<Record<string, boolean>>;
  reasoningOpenById: Readonly<Record<string, boolean>>;
  resourceOpenById: Readonly<Record<string, boolean>>;
  diffAllFilesById: Readonly<Record<string, boolean>>;
  virtualScrollBucket: number;
};

type DisclosureSnapshot = {
  readonly outerOpenById: Readonly<Record<string, boolean>>;
  readonly groupOpenById: Readonly<Record<string, boolean>>;
  readonly rowOpenById: Readonly<Record<string, boolean>>;
  readonly reasoningOpenById: Readonly<Record<string, boolean>>;
  readonly resourceOpenById: Readonly<Record<string, boolean>>;
  readonly diffAllFilesById: Readonly<Record<string, boolean>>;
};

const MAX_DISCLOSURE_CACHE_ENTRIES = 16;
const disclosureCacheByConversation = new Map<string, DisclosureSnapshot>();

function saveConversationDisclosures(conversationKey: string, state: NativeChatState): void {
  if (!conversationKey) return;
  disclosureCacheByConversation.delete(conversationKey);
  disclosureCacheByConversation.set(conversationKey, {
    outerOpenById: state.outerOpenById,
    groupOpenById: state.groupOpenById,
    rowOpenById: state.rowOpenById,
    reasoningOpenById: state.reasoningOpenById,
    resourceOpenById: state.resourceOpenById,
    diffAllFilesById: state.diffAllFilesById,
  });
  if (disclosureCacheByConversation.size > MAX_DISCLOSURE_CACHE_ENTRIES) {
    const oldestKey = disclosureCacheByConversation.keys().next().value;
    if (oldestKey !== undefined) {
      disclosureCacheByConversation.delete(oldestKey);
    }
  }
}

function loadConversationDisclosures(conversationKey: string): DisclosureSnapshot {
  const cached = conversationKey ? disclosureCacheByConversation.get(conversationKey) : undefined;
  if (cached) {
    disclosureCacheByConversation.delete(conversationKey);
    disclosureCacheByConversation.set(conversationKey, cached);
    return cached;
  }
  return {
    outerOpenById: {},
    groupOpenById: {},
    rowOpenById: {},
    reasoningOpenById: {},
    resourceOpenById: {},
    diffAllFilesById: {},
  };
}

const VIRTUALIZATION_ITEM_THRESHOLD = 40;
const VIRTUALIZATION_OVERSCAN_PX = 1200;

function estimateTimelineItemHeight(item: MobileNativeChatTimelineItem): number {
  switch (item.kind) {
    case "user-message":
      return 84;
    case "assistant-text":
      return Math.max(72, item.blocks.length * 52);
    case "activity":
      return 56;
    case "reasoning":
      return 48;
    case "resource":
    case "interaction":
      return 120;
    case "thinking-placeholder":
    case "turn-actions":
      return 40;
  }
}

function extractPlainTextFromBlocks(blocks: readonly ChatValdiDocBlock[]): string {
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.kind === "paragraph" || b.kind === "heading") {
      parts.push(b.spans.map((s) => s.text).join(""));
    } else if (b.kind === "code-fence") {
      parts.push(b.code);
    } else if (b.kind === "blockquote") {
      parts.push(extractPlainTextFromBlocks(b.blocks));
    } else if (b.kind === "list") {
      for (const li of b.items) {
        parts.push(extractPlainTextFromBlocks(li.blocks));
      }
    }
  }
  return parts.filter((x) => x.trim().length > 0).join("\n");
}

export class MobileNativeChatSurface extends StatefulComponent<
  MobileNativeChatSurfaceProps,
  NativeChatState
> {
  state: NativeChatState = {
    localComposerText: "",
    lastAppliedBufferSeq: -1,
    scrolledFromTop: false,
    stickToBottom: true,
    distanceFromBottom: 0,
    headerOverlayHeight: 68,
    dockOverlayHeight: 112,
    lightboxItems: [],
    lightboxIndex: 0,
    contextSheet: null,
    outerOpenById: {},
    groupOpenById: {},
    rowOpenById: {},
    reasoningOpenById: {},
    resourceOpenById: {},
    diffAllFilesById: {},
    virtualScrollBucket: 0,
  };

  private readonly scrollRef = new ElementRef<ScrollViewInteractive>();
  private lastConversationKey = "";
  private lastScrollCommandSeq = -1;
  private viewportHeight = 0;
  private contentHeight = 0;
  private scrollY = 0;
  private requestedOlderForHeight = -1;
  private firstItemKey = "";
  private prevItemCount = 0;
  private pendingPrependPrevHeight: number | null = null;
  private measuredItemHeights = new Map<string, number>();

  onCreate(): void {
    this.syncEnvironment();
    const vm = this.viewModel;
    this.lastConversationKey = vm.conversationKey;
    this.lastScrollCommandSeq = vm.scrollToBottomSeq ?? -1;
    this.firstItemKey = vm.items[0]?.key ?? "";
    this.prevItemCount = vm.items.length;
    const restoredDisclosures = loadConversationDisclosures(vm.conversationKey);
    const initSeq = vm.composer.bufferSync?.seq ?? 0;
    const initText = vm.composer.bufferSync?.text ?? vm.composer.value ?? "";
    this.setState({
      localComposerText: initText,
      lastAppliedBufferSeq: initSeq,
      stickToBottom: true,
      distanceFromBottom: 0,
      ...restoredDisclosures,
    });
  }

  onDestroy(): void {
    saveConversationDisclosures(this.lastConversationKey, this.state);
  }

  onViewModelUpdate(): void {
    this.syncEnvironment();
    const vm = this.viewModel;
    let nextText = this.state.localComposerText;
    let nextSeq = this.state.lastAppliedBufferSeq;
    let resetConversation = false;
    let restoredDisclosures: DisclosureSnapshot | null = null;

    if (vm.conversationKey !== this.lastConversationKey) {
      saveConversationDisclosures(this.lastConversationKey, this.state);
      this.lastConversationKey = vm.conversationKey;
      restoredDisclosures = loadConversationDisclosures(vm.conversationKey);
      this.requestedOlderForHeight = -1;
      this.firstItemKey = vm.items[0]?.key ?? "";
      this.prevItemCount = vm.items.length;
      this.pendingPrependPrevHeight = null;
      this.measuredItemHeights.clear();
      resetConversation = true;
      nextText = vm.composer.bufferSync?.text ?? vm.composer.value ?? "";
      nextSeq = vm.composer.bufferSync?.seq ?? nextSeq;
    } else {
      if (vm.composer.bufferSync && vm.composer.bufferSync.seq !== this.state.lastAppliedBufferSeq) {
        nextSeq = vm.composer.bufferSync.seq;
        nextText = vm.composer.bufferSync.text;
      }
      const nextFirstKey = vm.items[0]?.key ?? "";
      if (
        this.prevItemCount > 0 &&
        vm.items.length > this.prevItemCount &&
        nextFirstKey !== "" &&
        nextFirstKey !== this.firstItemKey &&
        !this.state.stickToBottom &&
        this.contentHeight > 0
      ) {
        this.pendingPrependPrevHeight = this.contentHeight;
      }
      this.firstItemKey = nextFirstKey;
      this.prevItemCount = vm.items.length;
    }

    if (
      resetConversation ||
      nextText !== this.state.localComposerText ||
      nextSeq !== this.state.lastAppliedBufferSeq
    ) {
      this.setState({
        localComposerText: nextText,
        lastAppliedBufferSeq: nextSeq,
        ...(resetConversation
          ? {
              stickToBottom: true,
              distanceFromBottom: 0,
              virtualScrollBucket: 0,
              lightboxItems: [],
              lightboxIndex: 0,
              contextSheet: null,
              ...(restoredDisclosures ?? loadConversationDisclosures(vm.conversationKey)),
            }
          : {}),
      });
    }

    const cmdSeq = vm.scrollToBottomSeq ?? -1;
    if (resetConversation || (cmdSeq >= 0 && cmdSeq !== this.lastScrollCommandSeq)) {
      this.lastScrollCommandSeq = cmdSeq;
      this.scrollToBottom(cmdSeq >= 0 && !resetConversation);
    }
  }

  private syncEnvironment(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    provideValdiEnvironment(this, {
      touch: vm.touch ?? true,
      dark: Boolean(vm.dark),
    });
  }

  private emit(action: string, payload?: Record<string, unknown>): void {
    this.viewModel.onAction?.(action, payload ? JSON.stringify(payload) : "{}");
  }

  private scrollToBottom = (animated: boolean): void => {
    if (this.viewportHeight <= 0) return;
    const maxOffset = Math.max(0, this.contentHeight - this.viewportHeight);
    this.scrollY = maxOffset;
    this.scrollRef.setAttribute("contentOffsetAnimated", animated);
    this.scrollRef.setAttribute("contentOffsetY", maxOffset);
    if (!this.state.stickToBottom || this.state.distanceFromBottom !== 0) {
      this.setState({ stickToBottom: true, distanceFromBottom: 0 });
    }
  };

  private handleScroll = (y: number): void => {
    this.scrollY = y;
    if (this.viewportHeight <= 0) return;
    const maxOffset = Math.max(0, this.contentHeight - this.viewportHeight);
    const dist = Math.max(0, maxOffset - y);
    const nearBottom = dist <= 72;
    const scrolledFromTop = y > 4;

    if (
      y <= 140 &&
      this.viewModel.hasOlderHistory &&
      !this.viewModel.loadingOlderHistory &&
      this.contentHeight > this.viewportHeight &&
      this.requestedOlderForHeight !== Math.round(this.contentHeight)
    ) {
      this.requestedOlderForHeight = Math.round(this.contentHeight);
      this.emit("load-older");
    }

    const nextVirtBucket =
      this.viewModel.items.length > VIRTUALIZATION_ITEM_THRESHOLD
        ? Math.floor(Math.max(0, y) / 320)
        : this.state.virtualScrollBucket;

    if (
      scrolledFromTop !== this.state.scrolledFromTop ||
      nearBottom !== this.state.stickToBottom ||
      Math.abs(dist - this.state.distanceFromBottom) > 36 ||
      nextVirtBucket !== this.state.virtualScrollBucket
    ) {
      this.setState({
        scrolledFromTop,
        stickToBottom: nearBottom,
        distanceFromBottom: dist,
        virtualScrollBucket: nextVirtBucket,
      });
    }
  };

  private recordItemHeight(itemKey: string, height: number): void {
    if (height > 0) {
      this.measuredItemHeights.set(itemKey, height);
    }
  }

  private handleViewportLayout = (height: number): void => {
    const prevHeight = this.viewportHeight;
    this.viewportHeight = height;
    if (
      this.state.stickToBottom &&
      height > 0 &&
      this.contentHeight > 0 &&
      Math.abs(height - prevHeight) > 0.5
    ) {
      const maxOffset = Math.max(0, this.contentHeight - height);
      this.scrollY = maxOffset;
      this.scrollRef.setAttribute("contentOffsetAnimated", false);
      this.scrollRef.setAttribute("contentOffsetY", maxOffset);
    }
  };

  private handleContentSizeChange = (height: number): void => {
    const prevHeight = this.contentHeight;
    this.contentHeight = height;
    if (this.pendingPrependPrevHeight !== null) {
      const delta = height - this.pendingPrependPrevHeight;
      this.pendingPrependPrevHeight = null;
      if (delta > 0) {
        this.scrollY = Math.max(0, this.scrollY + delta);
        this.scrollRef.setAttribute("contentOffsetAnimated", false);
        this.scrollRef.setAttribute("contentOffsetY", this.scrollY);
        return;
      }
    }
    if (this.viewportHeight <= 0) return;
    if (this.state.stickToBottom && height > prevHeight) {
      const maxOffset = Math.max(0, height - this.viewportHeight);
      this.scrollY = maxOffset;
      this.scrollRef.setAttribute("contentOffsetAnimated", false);
      this.scrollRef.setAttribute("contentOffsetY", maxOffset);
    }
  };

  private handleHeaderLayout = (height: number): void => {
    if (height > 20 && Math.abs(height - this.state.headerOverlayHeight) > 1) {
      this.setState({ headerOverlayHeight: Math.round(height) });
    }
  };

  private handleDockLayout = (height: number): void => {
    if (this.viewModel.composer.suggestions) return;
    if (height > 32 && Math.abs(height - this.state.dockOverlayHeight) > 1) {
      this.setState({ dockOverlayHeight: Math.round(height) });
    }
  };

  private openMediaLightbox(items: readonly MediaLightboxItem[], activeIndex = 0): void {
    if (items.length === 0) return;
    triggerHaptic("light");
    this.setState({
      lightboxItems: items,
      lightboxIndex: Math.max(0, Math.min(items.length - 1, activeIndex)),
    });
  }

  private renderFloatingHeader(): void {
    const vm = this.viewModel;
    const h = vm.header;
    const { dark, safeArea, c, m } = resolveEnvironment(this);
    const tokens = chatDocTypography(m.touch);
    const headerPad = resolveStageHeaderPadding(safeArea, {
      baseInsetX: 18,
      baseTop: 10,
      baseBottom: 8,
      buttonHeight: m.touch ? 42 : 32,
    });

    const trailingItems: GlassActionGroupItem[] = [];
    if (h.showSearchButton) {
      trailingItems.push({
        id: "oc-native-chat-search-btn",
        label: vm.labels.searchButton,
        icon: "search",
        haptic: "selection",
        onPress: () => this.emit("open-search"),
      });
    }
    if (h.showRightPanelButton) {
      trailingItems.push({
        id: "oc-native-chat-panel-btn",
        label: vm.labels.rightPanelButton,
        icon: h.rightPanelActive ? "panelRightOpen" : "panelRight",
        selected: Boolean(h.rightPanelActive),
        haptic: "light",
        onPress: () => this.emit("toggle-right-panel"),
      });
    }
    if (h.showNewChatButton !== false) {
      trailingItems.push({
        id: "oc-native-chat-new-btn",
        label: vm.labels.newChatButton,
        icon: "compose",
        haptic: "light",
        onPress: () => this.emit("new-chat"),
      });
    }

    <layout
      position="absolute"
      top={0}
      left={0}
      right={0}
      zIndex={20}
      onLayout={(frame) => this.handleHeaderLayout(frame.height)}
    >
      {(!vm.transparentStage || this.state.scrolledFromTop) && (
        <EdgeFadeScrim
          edge="top"
          dark={dark}
          tone={dark ? "canvas" : "surface"}
          height={this.state.headerOverlayHeight + 20}
        />
      )}

      <layout
        width="100%"
        paddingTop={headerPad.paddingTop}
        paddingBottom={headerPad.paddingBottom}
        paddingLeft={headerPad.paddingLeft}
        paddingRight={headerPad.paddingRight}
      >
        <layout width="100%" flexDirection="row" alignItems="center" justifyContent="space-between" gap={10}>
          <layout flexDirection="row" alignItems="center" gap={10} flexGrow={1} flexShrink={1} minWidth={0}>
            {h.showSidebarButton !== false && (
              <GlassIconPill
                id="oc-native-chat-sidebar-btn"
                label={vm.labels.sidebarButton}
                icon="sidebarLeft"
                onPress={() => this.emit("open-sidebar")}
              />
            )}

            <layout flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
              <layout flexDirection="row" alignItems="center" gap={6} minWidth={0}>
                <label
                  value={h.title}
                  font={systemSemiboldFont(m.touch ? 17 : 15)}
                  color={c.ink}
                  numberOfLines={1}
                  flexShrink={1}
                  accessibilityCategory="header"
                />
                {(h.isStreaming || h.isReconnecting) && (
                  <view
                    width={7}
                    height={7}
                    borderRadius={3.5}
                    backgroundColor={h.isReconnecting ? c.warning : c.accent}
                    flexShrink={0}
                    touchEnabled={false}
                  />
                )}
              </layout>
              {h.subtitle && (
                <label value={h.subtitle} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />
              )}
            </layout>
          </layout>

          {trailingItems.length > 0 && (
            <GlassActionGroupPill
              id="oc-native-chat-header-actions"
              items={trailingItems}
            />
          )}
        </layout>
      </layout>

      {vm.bannerMessage && (
        <view
          width="100%"
          paddingTop={7}
          paddingBottom={7}
          paddingLeft={14}
          paddingRight={14}
          backgroundColor={
            vm.bannerTone === "danger"
              ? c.dangerSurface
              : vm.bannerTone === "warning"
                ? c.warningSurface
                : c.recessed
          }
          flexDirection="row"
          alignItems="center"
          gap={8}
        >
          <Icon
            name={vm.bannerTone === "danger" || vm.bannerTone === "warning" ? "warning" : "info"}
            size={14}
            color={
              vm.bannerTone === "danger"
                ? c.danger
                : vm.bannerTone === "warning"
                  ? c.warning
                  : c.muted
            }
          />
          <label
            value={vm.bannerMessage}
            font={tokens.fonts.meta}
            color={
              vm.bannerTone === "danger"
                ? c.danger
                : vm.bannerTone === "warning"
                  ? c.warning
                  : c.ink
            }
            numberOfLines={2}
            flexShrink={1}
          />
        </view>
      )}
    </layout>;
  }

  private renderEmptyState(): void {
    const vm = this.viewModel;
    const empty = vm.emptyState;
    if (!empty) return;
    const { touch, dark } = resolveEnvironment(this);

    <view
      width="100%"
      paddingTop={56}
      paddingBottom={32}
      paddingLeft={20}
      paddingRight={20}
      alignItems="center"
      justifyContent="center"
      gap={16}
      accessibilityId="oc-native-chat-empty"
    >
      <BrandMark size={48} dark={dark} />
      <NewThreadDraftSurface
        dark={dark}
        touch={touch}
        heading={empty.heading}
        subtitle={empty.description ?? undefined}
        hostLabel={empty.hostLabel ?? undefined}
        hostRole={empty.hostRole}
        hostStatusTone={empty.hostStatusTone}
        workspaceLabel={empty.workspaceLabel ?? undefined}
        showExecutionPills={Boolean(empty.hostLabel || empty.workspaceLabel)}
        starterPrompts={empty.starterPrompts}
        onTapHostPill={() => this.emit("open-host-picker")}
        onTapWorkspacePill={() => this.emit("open-workspace-picker")}
        onSelectStarter={(prompt) => this.emit("select-starter", { prompt })}
        onHaptic={vm.onHaptic}
      />
    </view>;
  }

  private renderTimelineItem(item: MobileNativeChatTimelineItem, itemIndex: number): void {
    const vm = this.viewModel;
    const { touch, dark } = resolveEnvironment(this);
    const labels = vm.labels;

    switch (item.kind) {
      case "user-message": {
        const plainText = item.copyText || extractPlainTextFromBlocks(item.blocks);
        <view key={item.key} width="100%" paddingTop={8} paddingBottom={6}>
          <ChatMessageSurface
            id={item.id}
            dark={dark}
            touch={touch}
            appearance="user-bubble"
            blocks={item.blocks}
            attachments={item.attachments}
            mediaItems={item.mediaItems}
            replyQuote={item.replyQuote}
            timestampText={item.timestampText}
            statusBadge={item.statusBadge}
            copyText={item.copyText}
            copyLabel={labels.copyMessage}
            copiedLabel={labels.copied}
            openEmbedPreviewLabel={labels.openEmbedPreview}
            onCopy={
              item.copyText
                ? (txt) => this.emit("copy-text", { text: txt })
                : undefined
            }
            onOpenEmbeddedCapability={(req) =>
              this.emit("open-embedded-capability", {
                slotId: req.slotId,
                kind: req.kind,
                title: req.title ?? null,
                rawSource: req.rawSource ?? null,
              })
            }
            onLongPress={
              plainText.length > 0
                ? () => {
                    this.setState({
                      contextSheet: {
                        previewText: plainText,
                        copyText: plainText,
                        copyLabel: labels.copyMessage,
                        quoteText: plainText,
                      },
                    });
                  }
                : undefined
            }
            onOpenLink={(href) => this.emit("open-link", { href })}
            onOpenReference={(path) => this.emit("open-file", { path })}
            onOpenAttachment={(id, target) => this.emit("open-attachment", { id, target })}
            onOpenImage={(src, alt) => this.openMediaLightbox([{ id: src, src, alt }], 0)}
            onOpenMedia={(id) => {
              const mediaList = item.mediaItems ?? [];
              const lightboxList: MediaLightboxItem[] = mediaList
                .filter((m) => Boolean(m.src))
                .map((m) => ({ id: m.id, src: m.src!, alt: m.alt }));
              const idx = lightboxList.findIndex((m) => m.id === id);
              if (lightboxList.length > 0) {
                this.openMediaLightbox(lightboxList, idx >= 0 ? idx : 0);
              }
              this.emit("open-media", { id });
            }}
          />
        </view>;
        return;
      }

      case "activity": {
        const outerOpen = this.state.outerOpenById[item.id] ?? item.initialOuterOpen;
        const bodyGroups = item.bodyGroups.map((g) => ({
          ...g,
          open: this.state.groupOpenById[g.id] ?? g.open,
        }));
        const preGroups = item.preToggleGroups.map((g) => ({
          ...g,
          open: this.state.groupOpenById[g.id] ?? g.open,
        }));
        <view key={item.key} width="100%" paddingTop={4} paddingBottom={4}>
          <ChatActivitySurface
            id={item.id}
            dark={dark}
            touch={touch}
            showOuterToggle={item.showOuterToggle}
            outerOpen={outerOpen}
            outerWorking={item.outerWorking}
            outerHeaderLabel={item.outerHeaderLabel}
            preToggleGroups={preGroups}
            bodyGroups={bodyGroups}
            inlineSubagentRow={item.inlineSubagentRow}
            expandedRowIds={this.state.rowOpenById}
            copyCommandLabel={labels.copyCommand}
            copyOutputLabel={labels.copyOutput}
            copiedLabel={labels.copied}
            onToggleOuter={(currentlyOpen) => {
              this.setState({
                outerOpenById: { ...this.state.outerOpenById, [item.id]: !currentlyOpen },
              });
            }}
            onToggleGroup={(groupId, currentlyOpen) => {
              this.setState({
                groupOpenById: { ...this.state.groupOpenById, [groupId]: !currentlyOpen },
              });
            }}
            onToggleRow={(rowId, nextExpanded) => {
              this.setState({
                rowOpenById: { ...this.state.rowOpenById, [rowId]: nextExpanded },
              });
              if (nextExpanded) {
                this.emit("activity-inspect-row", { rowId });
              }
            }}
            onOpenFile={(path) => this.emit("open-file", { path })}
            onOpenSubagent={(threadId, name) => this.emit("open-subagent", { threadId, name })}
            onCopyText={(text) => this.emit("copy-text", { text })}
          />
        </view>;
        return;
      }

      case "reasoning": {
        const open = this.state.reasoningOpenById[item.id] ?? Boolean(item.initialOpen);
        const reasoningRow: ChatValdiActivityRow = {
          kind: "reasoning",
          id: item.id,
          active: item.active,
          title: item.header,
          bodyBlocks: item.bodyBlocks,
          canExpand: item.canExpand,
        };
        const reasoningGroups: readonly ChatValdiActivityGroup[] = [
          {
            id: item.id,
            standalone: false,
            headerText: item.header,
            icon: "thinking",
            running: item.active,
            canExpand: item.canExpand,
            open,
            rows: [reasoningRow],
          },
        ];
        <view key={item.key} width="100%" paddingTop={3} paddingBottom={3}>
          <ChatActivitySurface
            id={item.id}
            dark={dark}
            touch={touch}
            showOuterToggle={false}
            outerOpen={true}
            outerWorking={item.active}
            outerHeaderLabel={null}
            preToggleGroups={[]}
            bodyGroups={reasoningGroups}
            onToggleGroup={
              item.canExpand
                ? (_groupId, currentlyOpen) => {
                    this.setState({
                      reasoningOpenById: { ...this.state.reasoningOpenById, [item.id]: !currentlyOpen },
                    });
                  }
                : undefined
            }
            onOpenFile={(path) => this.emit("open-file", { path })}
            onCopyText={(text) => this.emit("copy-text", { text })}
          />
        </view>;
        return;
      }

      case "assistant-text": {
        let linkedTurnActions: Extract<MobileNativeChatTimelineItem, { readonly kind: "turn-actions" }> | null = null;
        for (let scan = itemIndex + 1; scan < vm.items.length; scan += 1) {
          const candidate = vm.items[scan]!;
          if (candidate.kind === "user-message") break;
          if (candidate.kind === "turn-actions") {
            linkedTurnActions = candidate;
            break;
          }
        }
        const assistantPlain = linkedTurnActions?.copyText || extractPlainTextFromBlocks(item.blocks);
        <view
          key={item.key}
          width="100%"
          paddingTop={4}
          paddingBottom={4}
          onLongPress={
            assistantPlain.length > 0 || linkedTurnActions !== null
              ? () => {
                  triggerHaptic("medium");
                  this.setState({
                    contextSheet: {
                      previewText: assistantPlain,
                      copyText: assistantPlain.length > 0 ? assistantPlain : undefined,
                      copyLabel: labels.copyResponse,
                      quoteText: assistantPlain.length > 0 ? assistantPlain : undefined,
                      turnId: linkedTurnActions?.turnId,
                      canFork: Boolean(linkedTurnActions?.showFork && !linkedTurnActions?.forkDisabled),
                      canRetry: Boolean(linkedTurnActions?.showRetry),
                    },
                  });
                }
              : undefined
          }
        >
          <ChatDocumentView
            dark={dark}
            touch={touch}
            blocks={item.blocks}
            copyLabel={labels.copyCode}
            copiedLabel={labels.copied}
            openEmbedPreviewLabel={labels.openEmbedPreview}
            onOpenLink={(href) => this.emit("open-link", { href })}
            onOpenReference={(path) => this.emit("open-file", { path })}
            onOpenImage={(src, alt) => this.openMediaLightbox([{ id: src, src, alt }], 0)}
            onCopyText={(code) => this.emit("copy-text", { text: code })}
            onOpenEmbeddedCapability={(req) =>
              this.emit("open-embedded-capability", {
                slotId: req.slotId,
                kind: req.kind,
                title: req.title ?? null,
                rawSource: req.rawSource ?? null,
              })
            }
          />
        </view>;
        return;
      }

      case "resource": {
        const card = item.card;
        const openState = this.state.resourceOpenById[item.id];
        const allFilesState = this.state.diffAllFilesById[item.id];
        <view key={item.key} width="100%" paddingTop={4} paddingBottom={4}>
          <ChatResourceSurface
            dark={dark}
            touch={touch}
            card={card}
            diffOpen={openState}
            onToggleDiff={(open) => {
              this.setState({
                resourceOpenById: { ...this.state.resourceOpenById, [item.id]: open },
              });
            }}
            allFilesOpen={allFilesState}
            onToggleAllFiles={(open) => {
              this.setState({
                diffAllFilesById: { ...this.state.diffAllFilesById, [item.id]: open },
              });
            }}
            planExpanded={openState}
            onTogglePlanExpanded={(open) => {
              this.setState({
                resourceOpenById: { ...this.state.resourceOpenById, [item.id]: open },
              });
            }}
            onReviewTurnDiff={(path) =>
              this.emit("review-diff", {
                blockId: item.id,
                turnId: item.turnId ?? null,
                path: path ?? null,
              })
            }
            onOpenFile={(path) => this.emit("open-file", { path })}
            onCopyText={(text) => this.emit("copy-text", { text })}
            onRetry={
              item.turnId
                ? () => this.emit("continue-turn", { turnId: item.turnId })
                : undefined
            }
          />
        </view>;
        return;
      }

      case "thinking-placeholder": {
        <view key={item.key} width="100%" paddingTop={4} paddingBottom={4}>
          <ChatThinkingSurface
            dark={dark}
            touch={touch}
            label={item.label}
          />
        </view>;
        return;
      }

      case "interaction": {
        <view key={item.key} width="100%" paddingTop={4} paddingBottom={4}>
          <ChatInteractionSurface
            dark={dark}
            touch={touch}
            card={item.card}
            denyLabel={labels.denyApproval}
            otherPlaceholder={labels.otherOptionPlaceholder}
            customAnswerPlaceholder={labels.otherOptionPlaceholder}
            sendAnswerLabel={labels.sendAnswer}
            onSelectAsyncOption={(index) =>
              this.emit("interaction-async-select", { questionId: item.id, index })
            }
            onChangeAsyncOther={(value) =>
              this.emit("interaction-async-other", { questionId: item.id, value })
            }
            onSubmitAsyncAnswer={() =>
              this.emit("interaction-async-submit", { questionId: item.id })
            }
          />
        </view>;
        return;
      }

      case "turn-actions": {
        <view key={item.key} width="100%" paddingBottom={8}>
          <ChatTurnActionsSurface
            id={item.id}
            dark={dark}
            touch={touch}
            visible={item.visible}
            reserveSpace={true}
            canCopy={item.canCopy}
            copyLabel={labels.copyResponse}
            copiedLabel={labels.copied}
            showQuote={Boolean(item.canCopy && item.copyText && labels.quoteReply)}
            quoteLabel={labels.quoteReply}
            showFork={item.showFork}
            forkDisabled={item.forkDisabled}
            forkBusy={item.forkBusy}
            forkLabel={labels.forkTurn}
            forkError={item.forkError}
            showRetry={item.showRetry}
            retryLabel={labels.retryTurn}
            showHookStats={item.showHookStats}
            hookBusy={item.hookBusy}
            hookLabel={labels.hooksLabel}
            hookSummaryTitle={labels.hooksSummary}
            hookRows={item.hookRows}
            timestampText={item.timestampText}
            onCopy={
              item.canCopy
                ? () => this.emit("turn-copy", { turnId: item.turnId, frameId: item.id, text: item.copyText })
                : undefined
            }
            onQuote={
              item.canCopy && item.copyText && labels.quoteReply
                ? () => this.emit("composer-quote-text", { text: item.copyText })
                : undefined
            }
            onFork={
              item.showFork && !item.forkDisabled
                ? () => this.emit("turn-fork", { turnId: item.turnId })
                : undefined
            }
            onRetry={
              item.showRetry
                ? () => this.emit("continue-turn", { turnId: item.turnId })
                : undefined
            }
          />
        </view>;
        return;
      }
    }
  }

  private renderFloatingDock(): void {
    const vm = this.viewModel;
    const comp = vm.composer;
    const { touch, dark, safeArea } = resolveEnvironment(this);
    const keyboard = vm.keyboardHeight ?? 0;
    const bottomPad = keyboard > 0 ? keyboard + 6 : Math.max(10, safeArea.edge.bottom + 4);
    const showScrollPill = !this.state.stickToBottom && this.state.distanceFromBottom > 110;

    <layout
      position="absolute"
      bottom={0}
      left={0}
      right={0}
      zIndex={20}
      onLayout={(frame) => this.handleDockLayout(frame.height)}
    >
      <EdgeFadeScrim
        edge="bottom"
        dark={dark}
        tone={dark ? "canvas" : "surface"}
        height={Math.min(128, Math.max(72, this.state.dockOverlayHeight + 18))}
      />

      <layout
        width="100%"
        paddingLeft={12 + safeArea.edge.left}
        paddingRight={12 + safeArea.edge.right}
        paddingTop={6}
        paddingBottom={bottomPad}
        position="relative"
      >
        {showScrollPill && (
          <layout
            position="absolute"
            top={-44}
            left={0}
            right={0}
            alignItems="center"
            justifyContent="center"
            zIndex={30}
          >
            <ChatScrollToBottomSurface
              dark={dark}
              touch={touch}
              show={true}
              label={vm.labels.backToLatest}
              showWorkingDots={Boolean(vm.header.isStreaming)}
              onPress={() => this.scrollToBottom(true)}
            />
          </layout>
        )}

        <layout width="100%" maxWidth={760} alignSelf="center" gap={8}>
          {vm.activeTodo && (
            <ChatResourceSurface
              dark={dark}
              touch={touch}
              card={vm.activeTodo}
            />
          )}

          {vm.pendingInteraction ? (
            <ChatInteractionSurface
              dark={dark}
              touch={touch}
              card={vm.pendingInteraction}
              denyLabel={vm.labels.denyApproval}
              otherPlaceholder={vm.labels.otherOptionPlaceholder}
              customAnswerPlaceholder={vm.labels.otherOptionPlaceholder}
              sendAnswerLabel={vm.labels.sendAnswer}
              onApprovalDecision={(decision: ChatValdiApprovalDecision) =>
                this.emit("interaction-approval", { decision })
              }
              onSelectQuestionOption={(optionId) =>
                this.emit("interaction-question-select", { optionId })
              }
              onChangeQuestionOther={(value) =>
                this.emit("interaction-question-other", { value })
              }
              onBackQuestion={() => this.emit("interaction-question-back")}
              onSkipQuestion={() => this.emit("interaction-question-skip")}
              onSubmitQuestion={() => this.emit("interaction-question-submit")}
              onSelectAsyncOption={(index) =>
                this.emit("interaction-async-select", { index })
              }
              onChangeAsyncOther={(value) =>
                this.emit("interaction-async-other", { value })
              }
              onSubmitAsyncAnswer={() => this.emit("interaction-async-submit")}
            />
          ) : (
            comp.visible && (
              <ComposerSurface
                dark={dark}
                touch={touch}
                presentation={comp.presentation ?? "workbench"}
                value={this.state.localComposerText}
                inlineSpans={comp.inlineSpans}
                bufferSync={comp.bufferSync}
                focusRequest={comp.focusRequest}
                placeholder={comp.placeholder}
                placeholderPending={comp.placeholderPending}
                inputAriaLabel={comp.placeholder}
                returnSubmits={comp.returnSubmits}
                isStreaming={comp.isStreaming}
                isRecovering={comp.isRecovering}
                isUnstable={comp.isUnstable}
                isStopping={comp.isStopping}
                disabled={comp.disabled}
                submissionDisabled={comp.submissionDisabled}
                draftError={comp.draftError}
                dismissErrorLabel={comp.dismissErrorLabel}
                replyBanner={comp.replyBanner}
                onCancelReply={() => this.emit("composer-cancel-reply")}
                localQueuedItems={comp.localQueuedItems}
                queuedItems={comp.queuedItems}
                queueHeaderLabel={comp.queueHeaderLabel}
                queuePaused={comp.queuePaused}
                queueResumeLabel={comp.queueResumeLabel}
                contextChips={comp.contextChips}
                contextChipsAriaLabel={comp.contextChipsAriaLabel}
                handoffCard={comp.handoffCard}
                contextCards={comp.contextCards}
                attachments={comp.attachments}
                attachmentsAriaLabel={comp.attachmentsAriaLabel}
                suggestions={comp.suggestions}
                dictation={comp.dictation}
                attachmentsEnabled={comp.attachmentsEnabled}
                addLabel={comp.addLabel}
                attachFilesLabel={comp.attachFilesLabel}
                executionHostLabel={comp.executionHostLabel}
                modelDisplayOnly={comp.modelDisplayOnly}
                modelLabel={comp.modelLabel}
                effortLabel={comp.effortLabel}
                fastActive={comp.fastActive}
                modelButtonAriaLabel={comp.modelTriggerTitle}
                permissionsVisible={comp.showPermissions}
                permissionLabel={comp.permissionsLabel}
                permissionsAriaLabel={comp.permissionsAriaLabel}
                permissionsOpen={comp.permissionsOpen}
                permissionItems={comp.permissionItems}
                permissionsStatusText={comp.permissionsStatusText}
                permissionsStatusError={comp.permissionsStatusError}
                mentionSuggestionsEnabled={comp.mentionSuggestionsEnabled}
                mentionButtonLabel={comp.mentionButtonLabel}
                stopVisible={Boolean(comp.stopVisible)}
                primaryAction={comp.primaryAction}
                primaryActionLabel={comp.primaryActionLabel}
                stopLabel={comp.stopLabel ?? "Stop"}
                primaryDisabled={comp.primaryDisabled}
                onTextChange={(text, selectionStart, selectionEnd) => {
                  this.setState({ localComposerText: text });
                  this.emit("composer-text-change", { text, selectionStart, selectionEnd });
                }}
                onSelectionChange={(selectionStart, selectionEnd) => {
                  this.emit("composer-selection-change", { selectionStart, selectionEnd });
                }}
                onFocusChange={(focused) => {
                  this.emit("composer-focus-change", { focused });
                }}
                onReturnSubmit={() => this.emit("composer-primary-action")}
                onPrimaryAction={() => this.emit("composer-primary-action")}
                onStopAction={() => this.emit("composer-stop")}
                onDismissError={() => this.emit("composer-dismiss-error")}
                onPressAdd={() => this.emit("composer-attach")}
                onAttachFiles={() => this.emit("composer-attach")}
                onToggleModelPicker={() => this.emit("composer-open-model-picker")}
                onTogglePermissions={() => this.emit("composer-toggle-permissions")}
                onSelectPermission={(id) => this.emit("composer-select-permission", { id })}
                onInsertMentionTrigger={() => this.emit("composer-insert-mention")}
                onSelectSuggestion={(id) => this.emit("composer-select-suggestion", { id })}
                onRetrySuggestions={() => this.emit("composer-retry-suggestions")}
                onRemoveContext={(id) => this.emit("composer-remove-context", { id })}
                onCancelHandoff={() => this.emit("composer-cancel-handoff")}
                onOpenAttachment={(id) => this.emit("composer-open-attachment", { id })}
                onRetryAttachment={(id) => this.emit("composer-retry-attachment", { id })}
                onRemoveAttachment={(id) => this.emit("composer-remove-attachment", { id })}
                onWithdrawQueued={(id) => this.emit("composer-withdraw-queued", { id })}
                onRetryLocalQueued={(id) => this.emit("composer-retry-local-queued", { id })}
                onRetryUnconfirmedQueued={(id) => this.emit("composer-retry-unconfirmed", { id })}
                onMoveQueued={(id, direction) => this.emit("composer-move-queued", { id, direction })}
                onDeleteQueued={(id) => this.emit("composer-delete-queued", { id })}
                onEditQueued={(id) => this.emit("composer-edit-queued", { id })}
                onCancelQueueEdit={() => this.emit("composer-cancel-queue-edit")}
                onSteerQueued={(id) => this.emit("composer-steer-queued", { id })}
                onResumeQueue={() => this.emit("composer-resume-queue")}
                onDictationCancel={() => this.emit("composer-dictation-cancel")}
                onDictationSend={() => this.emit("composer-primary-action")}
                onDictationRetry={() => this.emit("composer-dictation-retry")}
              />
            )
          )}
        </layout>
      </layout>
    </layout>;
  }

  private renderContextSheet(): void {
    const ctx = this.state.contextSheet;
    if (!ctx) return;
    const vm = this.viewModel;
    const labels = vm.labels;
    const items: PopoverMenuItem[] = [];

    if (ctx.copyText) {
      items.push({
        id: "copy",
        label: ctx.copyLabel,
        icon: "copy",
      });
    }
    if (ctx.quoteText && labels.quoteReply) {
      items.push({
        id: "quote",
        label: labels.quoteReply,
        icon: "reply",
      });
    }
    if (ctx.canFork && ctx.turnId) {
      items.push({
        id: "fork",
        label: labels.forkTurn,
        icon: "fork",
      });
    }
    if (ctx.canRetry && ctx.turnId) {
      items.push({
        id: "retry",
        label: labels.retryTurn,
        icon: "refresh",
      });
    }

    const { touch, dark } = resolveEnvironment(this);

    <PopoverMenu
      open={items.length > 0}
      dark={dark}
      touch={touch}
      presentation="auto"
      previewText={ctx.previewText}
      items={items}
      safeAreaBottom={vm.safeAreaBottom}
      cancelLabel={labels.cancelAction}
      onDismiss={() => this.setState({ contextSheet: null })}
      onSelect={(actionId) => {
        this.setState({ contextSheet: null });
        if (actionId === "copy" && ctx.copyText) {
          this.emit("copy-text", { text: ctx.copyText });
        } else if (actionId === "quote" && ctx.quoteText) {
          this.emit("composer-quote-text", { text: ctx.quoteText });
        } else if (actionId === "fork" && ctx.turnId) {
          this.emit("turn-fork", { turnId: ctx.turnId });
        } else if (actionId === "retry" && ctx.turnId) {
          this.emit("continue-turn", { turnId: ctx.turnId });
        }
      }}
    />;
  }

  onRender(): void {
    const vm = this.viewModel;
    provideValdiEnvironment(this, {
      touch: vm.touch ?? true,
      dark: Boolean(vm.dark),
    });
    const { touch, dark, c } = resolveEnvironment(this);
    const tokens = chatDocTypography(touch);
    const readingBg = dark ? c.canvas : c.surface;
    const topScrollInset = Math.max(64, this.state.headerOverlayHeight + 10);
    const bottomScrollInset = Math.max(96, this.state.dockOverlayHeight + 16);

    <view
      width="100%"
      height="100%"
      position="relative"
      backgroundColor={vm.transparentStage ? undefined : readingBg}
      accessibilityId="oc-mobile-native-chat-root"
    >
      <scroll
        ref={this.scrollRef}
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        bounces={true}
        dismissKeyboardOnDrag={true}
        dismissKeyboardOnDragMode={isWeb ? undefined : "touch-exit-below"}
        viewportExtensionTop={520}
        viewportExtensionBottom={520}
        onLayout={(frame) => {
          this.handleViewportLayout(frame.height);
        }}
        onScroll={(e) => this.handleScroll(e.y)}
        onContentSizeChange={(e) => this.handleContentSizeChange(e.height)}
      >
        <view
          width="100%"
          maxWidth={760}
          alignSelf="center"
          paddingLeft={16}
          paddingRight={16}
          paddingTop={topScrollInset}
          paddingBottom={bottomScrollInset}
        >
          {vm.hasOlderHistory && (
            <view width="100%" paddingBottom={12} alignItems="center">
              <view
                accessibilityId="oc-native-chat-load-older"
                accessibilityLabel={vm.loadingOlderHistory ? vm.labels.loadingOlder : vm.labels.loadOlder}
                accessibilityCategory="button"
                accessibilityStateDisabled={Boolean(vm.loadingOlderHistory)}
                onTap={
                  !vm.loadingOlderHistory
                    ? () => {
                        triggerHaptic("selection");
                        this.emit("load-older");
                      }
                    : undefined
                }
                flexDirection="row"
                alignItems="center"
                gap={6}
                paddingTop={6}
                paddingBottom={6}
                paddingLeft={14}
                paddingRight={14}
                borderRadius={999}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
              >
                {vm.loadingOlderHistory && <Icon name="spinner" size={13} color={c.muted} />}
                <label
                  value={vm.loadingOlderHistory ? vm.labels.loadingOlder : vm.labels.loadOlder}
                  font={tokens.fonts.control}
                  color={c.muted}
                />
              </view>
            </view>
          )}

          {vm.items.length === 0 && vm.emptyState && this.renderEmptyState()}
          {(() => {
            const totalItems = vm.items.length;
            if (totalItems <= VIRTUALIZATION_ITEM_THRESHOLD || this.viewportHeight <= 0) {
              vm.items.forEach((item, idx) => {
                this.renderTimelineItem(item, idx);
              });
              return;
            }
            const winTop = Math.max(0, this.scrollY - VIRTUALIZATION_OVERSCAN_PX);
            const winBottom = this.scrollY + this.viewportHeight + VIRTUALIZATION_OVERSCAN_PX;
            let cursorY = topScrollInset;
            let startIdx = 0;
            let endIdx = totalItems - 1;
            let foundStart = false;
            let topPad = 0;
            let bottomPad = 0;
            const heights = new Array<number>(totalItems);
            for (let i = 0; i < totalItems; i += 1) {
              const it = vm.items[i]!;
              const h = this.measuredItemHeights.get(it.key) ?? estimateTimelineItemHeight(it);
              heights[i] = h;
              const itemBottom = cursorY + h;
              if (!foundStart) {
                if (itemBottom >= winTop) {
                  foundStart = true;
                  startIdx = i;
                } else {
                  topPad += h;
                }
              } else if (cursorY > winBottom) {
                endIdx = Math.min(endIdx, i - 1);
                bottomPad += h;
              }
              cursorY = itemBottom;
            }
            if ((vm.header.isStreaming || this.state.stickToBottom) && endIdx < totalItems - 1) {
              const forcedStart = Math.max(0, totalItems - 6);
              if (startIdx > forcedStart) {
                startIdx = forcedStart;
                topPad = 0;
                for (let k = 0; k < startIdx; k += 1) topPad += heights[k]!;
              }
              endIdx = totalItems - 1;
              bottomPad = 0;
            }
            if (topPad > 0) {
              <view key="oc-virt-top-spacer" width="100%" height={topPad} />;
            }
            for (let idx = startIdx; idx <= endIdx; idx += 1) {
              const item = vm.items[idx]!;
              <view
                key={`virt-wrap-${item.key}`}
                width="100%"
                onLayout={(frame) => this.recordItemHeight(item.key, frame.height)}
              >
                {this.renderTimelineItem(item, idx)}
              </view>;
            }
            if (bottomPad > 0) {
              <view key="oc-virt-bottom-spacer" width="100%" height={bottomPad} />;
            }
          })()}
        </view>
      </scroll>

      {this.renderFloatingHeader()}
      {this.renderFloatingDock()}
      {this.renderContextSheet()}

      <MediaLightbox
        open={this.state.lightboxItems.length > 0}
        items={this.state.lightboxItems}
        activeIndex={this.state.lightboxIndex}
        safeAreaTop={vm.safeAreaTop}
        safeAreaBottom={vm.safeAreaBottom}
        closeLabel={vm.labels.closePreview ?? vm.labels.cancelAction ?? ""}
        openExternalLabel={vm.labels.openOriginal}
        onChangeIndex={(idx) => this.setState({ lightboxIndex: idx })}
        onOpenExternal={(src) => this.emit("open-link", { href: src })}
        onDismiss={() => this.setState({ lightboxItems: [], lightboxIndex: 0 })}
      />
    </view>;
  }
}
