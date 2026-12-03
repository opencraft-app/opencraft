import { StatefulComponent } from "valdi_core/src/Component";
import { ElementRef } from "valdi_core/src/ElementRef";
import { systemFont, systemMediumFont, systemSemiboldFont } from "valdi_core/src/SystemFont";
import { AttributedTextBuilder, type AttributedText } from "valdi_core/src/utils/AttributedTextBuilder";
import type { ScrollViewInteractive, TextViewInteractive } from "valdi_tsx/src/NativeTemplateElements";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { ModelPickerSurface, type ModelPickerSurfaceProps } from "./ModelPickerSurface";
import { themeColors } from "./tokens";

export type ComposerPrimaryActionKind = "send" | "stop" | "queue" | "steer";

export type ComposerInlineTokenSpan = {
  readonly start: number;
  readonly end: number;
  readonly kind: "mention" | "command" | "skill";
  readonly clickableUri?: string;
};

export type ComposerBufferSyncCommand = {
  readonly seq: number;
  readonly text: string;
  readonly selection: readonly [number, number];
};

export type ComposerFocusCommand = {
  readonly seq: number;
  readonly focused: boolean;
};

export type ComposerLocalQueuedItem = {
  readonly id: string;
  readonly preview: string;
  readonly statusLabel?: string;
  readonly canWithdraw?: boolean;
  readonly withdrawLabel?: string;
  readonly canRetry?: boolean;
  readonly retryLabel?: string;
  readonly canCancel?: boolean;
  readonly cancelLabel?: string;
};

export type ComposerServerQueuedItem = {
  readonly id: string;
  readonly preview: string;
  readonly senderLabel?: string;
  readonly imageUrls?: readonly string[];
  readonly extraImageCount?: number;
  readonly hasUnresolvedImages?: boolean;
  readonly deliveryStatusLabel?: string;
  readonly canRetryUnconfirmed?: boolean;
  readonly retryUnconfirmedLabel?: string;
  readonly retryBusy?: boolean;
  readonly canMoveUp?: boolean;
  readonly moveUpLabel?: string;
  readonly canMoveDown?: boolean;
  readonly moveDownLabel?: string;
  readonly editing?: boolean;
  readonly editLabel?: string;
  readonly cancelEditLabel?: string;
  readonly steerable?: boolean;
  readonly steerLabel?: string;
  readonly deletable?: boolean;
  readonly deleteLabel?: string;
};

export type ComposerContextChipItem = {
  readonly id: string;
  readonly badge?: string;
  readonly title: string;
  readonly removeLabel: string;
};

export type ComposerContextCardItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly removeLabel: string;
  readonly disabled?: boolean;
};

export type ComposerAttachmentCardItem = {
  readonly id: string;
  readonly name: string;
  readonly isImage: boolean;
  readonly previewUrl?: string;
  readonly statusLabel: string;
  readonly lifecycle: "pending" | "uploading" | "processing" | "ready" | "failed";
  readonly canRetry?: boolean;
  readonly retryLabel?: string;
  readonly removeLabel: string;
  readonly openLabel?: string;
};

export type ComposerSuggestionItem = {
  readonly id: string;
  readonly kind: "command" | "skill" | "mention";
  readonly prefix: string;
  readonly label: string;
  readonly detail?: string;
  readonly icon: IconName;
  readonly sectionHeading?: string;
};

export type ComposerSuggestionsViewModel = {
  readonly kind: "command" | "skill" | "mention";
  readonly ariaLabel: string;
  readonly heading: string;
  readonly statusText?: string;
  readonly isError?: boolean;
  readonly retryLabel?: string;
  readonly selectedIndex: number;
  readonly items: readonly ComposerSuggestionItem[];
};

export type ComposerPermissionItem = {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly sectionHeading?: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly dangerous?: boolean;
};

export type ComposerReplyBannerViewModel = {
  readonly authorLabel: string;
  readonly preview: string;
  readonly cancelLabel: string;
};

export type ComposerDictationViewModel = {
  readonly phase: "starting" | "listening" | "transcribing" | "failed";
  readonly statusLabel: string;
  readonly level: number;
  readonly canSend: boolean;
  readonly cancelLabel: string;
  readonly sendLabel: string;
  readonly retryLabel?: string;
};

export type ComposerSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly compactOverlay?: boolean;
  readonly presentation?: "workbench" | "message";
  readonly value: string;
  readonly inlineSpans?: readonly ComposerInlineTokenSpan[];
  readonly composing?: boolean;
  readonly bufferSync?: ComposerBufferSyncCommand;
  readonly focusRequest?: ComposerFocusCommand;
  readonly placeholder?: string;
  readonly placeholderPending?: boolean;
  readonly inputAriaLabel?: string;
  readonly returnSubmits?: boolean;
  readonly isStreaming?: boolean;
  readonly isRecovering?: boolean;
  readonly isUnstable?: boolean;
  readonly isStopping?: boolean;
  readonly disabled?: boolean;
  readonly submissionDisabled?: boolean;
  readonly draftError?: string;
  readonly dismissErrorLabel?: string;
  // Attached & queued rails
  readonly localQueuedItems?: readonly ComposerLocalQueuedItem[];
  readonly queuedItems?: readonly ComposerServerQueuedItem[];
  readonly queueHeaderLabel?: string;
  readonly queuePaused?: boolean;
  readonly queueResumeLabel?: string;
  // Context & attachments
  readonly contextChips?: readonly ComposerContextChipItem[];
  readonly contextChipsAriaLabel?: string;
  readonly handoffCard?: ComposerContextCardItem;
  readonly contextCards?: readonly ComposerContextCardItem[];
  readonly attachments?: readonly ComposerAttachmentCardItem[];
  readonly attachmentsAriaLabel?: string;
  // Suggestions
  readonly suggestions?: ComposerSuggestionsViewModel | null;
  // Reply quote banner (native Valdi replacement for IM/chat reply header)
  readonly replyBanner?: ComposerReplyBannerViewModel | null;
  // Dictation
  readonly dictation?: ComposerDictationViewModel | null;
  // Footer controls & overlays
  readonly attachmentsEnabled?: boolean;
  readonly addLabel?: string;
  readonly addMenuOpen?: boolean;
  readonly attachFilesLabel?: string;
  readonly hasWebAddMenuSlot?: boolean;
  readonly executionHostLabel?: string;
  readonly modelDisplayOnly?: boolean;
  readonly modelLabel?: string;
  readonly effortLabel?: string;
  readonly fastActive?: boolean;
  readonly modelButtonAriaLabel?: string;
  readonly modelDisabled?: boolean;
  readonly modelPickerOpen?: boolean;
  readonly modelPickerProps?: ModelPickerSurfaceProps | null;
  readonly permissionsVisible?: boolean;
  readonly permissionLabel?: string;
  readonly permissionsAriaLabel?: string;
  readonly permissionsOpen?: boolean;
  readonly permissionItems?: readonly ComposerPermissionItem[];
  readonly permissionsStatusText?: string;
  readonly permissionsStatusError?: boolean;
  readonly mentionSuggestionsEnabled?: boolean;
  readonly mentionButtonLabel?: string;
  // Named host DOM slots (Web/Electron integration, ignored on pure native)
  readonly hasWebFloatingSlot?: boolean;
  readonly hasWebHeaderSlot?: boolean;
  readonly hasWebAttachedSlot?: boolean;
  readonly hasWebLeadingEntrySlot?: boolean;
  readonly hasWebEntrySlot?: boolean;
  readonly hasWebEndSlot?: boolean;
  readonly hasWebNavigationSlot?: boolean;
  // Primary trailing actions
  readonly stopVisible: boolean;
  readonly primaryAction: ComposerPrimaryActionKind | null;
  readonly primaryActionLabel: string;
  readonly stopLabel: string;
  readonly primaryDisabled: boolean;
  // Callbacks
  readonly onTextChange: (text: string, selectionStart: number, selectionEnd: number) => void;
  readonly onWillChangeSelection?: (selectionStart: number, selectionEnd: number) => void;
  readonly onSelectionChange?: (selectionStart: number, selectionEnd: number) => void;
  readonly onOpenInlineUri?: (uri: string) => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly onReturnSubmit?: () => void;
  readonly onPrimaryAction: () => void;
  readonly onStopAction: () => void;
  readonly onDismissError?: () => void;
  readonly onPressAdd?: () => void;
  readonly onAttachFiles?: () => void;
  readonly onCloseOverlays?: () => void;
  readonly onToggleModelPicker?: () => void;
  readonly onTogglePermissions?: () => void;
  readonly onSelectPermission?: (id: string) => void;
  readonly onInsertMentionTrigger?: () => void;
  readonly onSelectSuggestion?: (id: string) => void;
  readonly onRetrySuggestions?: () => void;
  readonly onRemoveContext?: (id: string) => void;
  readonly onCancelHandoff?: () => void;
  readonly onOpenAttachment?: (id: string) => void;
  readonly onRetryAttachment?: (id: string) => void;
  readonly onRemoveAttachment?: (id: string) => void;
  readonly onWithdrawQueued?: (id: string) => void;
  readonly onRetryLocalQueued?: (id: string) => void;
  readonly onRetryUnconfirmedQueued?: (id: string) => void;
  readonly onMoveQueued?: (id: string, direction: -1 | 1) => void;
  readonly onDeleteQueued?: (id: string) => void;
  readonly onEditQueued?: (id: string) => void;
  readonly onCancelQueueEdit?: () => void;
  readonly onSteerQueued?: (id: string) => void;
  readonly onResumeQueue?: () => void;
  readonly onDictationCancel?: () => void;
  readonly onDictationSend?: () => void;
  readonly onDictationRetry?: () => void;
  readonly onCancelReply?: () => void;
  readonly onHaptic?: (style: string) => void;
};

type State = {
  focused: boolean;
};

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";
const MAX_EDITOR_ROWS = 6;
const SUGGESTIONS_SCROLL_MAX_HEIGHT = 216;
const SUGGESTION_ROW_STRIDE = 38;
const SUGGESTION_SECTION_HEADER_HEIGHT = 24;

/**
 * Cross-platform OpenCraft Valdi Composer Surface.
 * Shares `@opencraft/composer-core` (`ComposerController`, `ComposerDocument`, `SubmitIntent`)
 * with the Web ProseMirror composer while rendering natively on UIKit (`SCValdiRuntime`) and Web.
 */
export class ComposerSurface extends StatefulComponent<ComposerSurfaceProps, State> {
  state: State = { focused: false };
  private readonly inputRef = new ElementRef<TextViewInteractive>();
  private readonly suggestionsScrollRef = new ElementRef<ScrollViewInteractive>();
  private lastBufferSyncSeq = -1;
  private lastFocusSeq = -1;
  private suggestionsScrollOffsetY = 0;
  private lastSuggestionsKind: string | null = null;
  private lastSuggestionSelectedIndex = -1;

  onCreate(): void {
    this.syncEnvironment();
    this.applyImperativeCommands();
    this.syncSuggestionScroll();
  }

  onViewModelUpdate(): void {
    this.syncEnvironment();
    this.applyImperativeCommands();
    this.syncSuggestionScroll();
  }

  private syncEnvironment(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
  }

  private buildEditorValue(text: string): string | AttributedText {
    const vm = this.viewModel;
    const spans = vm.inlineSpans;
    if (!spans || spans.length === 0 || vm.composing || text.length === 0) {
      return text;
    }
    const { c, m: tokens } = resolveEnvironment(this);
    const builder = new AttributedTextBuilder();
    let cursor = 0;
    let appliedAny = false;

    for (const span of spans) {
      if (span.start < cursor || span.end <= span.start || span.end > text.length) {
        continue;
      }
      if (span.start > cursor) {
        builder.appendText(text.slice(cursor, span.start));
      }
      const clickableUri = span.clickableUri;
      const isSkill = span.kind === "skill";
      builder.append(text.slice(span.start, span.end), {
        color: isSkill ? c.skill : c.accent,
        backgroundColor: isSkill ? c.skillSurface : c.accentSoft,
        backgroundPadding: { top: 1, bottom: 1, left: 5, right: 5 },
        backgroundBorderRadius: 6,
        font: tokens.fonts.rowTitle,
        ...(clickableUri && vm.onOpenInlineUri
          ? {
              onTap: () => {
                triggerHaptic("selection");
                vm.onOpenInlineUri?.(clickableUri);
              },
            }
          : {}),
      });
      cursor = span.end;
      appliedAny = true;
    }

    if (!appliedAny) return text;
    if (cursor < text.length) {
      builder.appendText(text.slice(cursor));
    }
    return builder.build();
  }

  private syncSuggestionScroll(): void {
    const suggestions = this.viewModel.suggestions;
    if (!suggestions || suggestions.items.length === 0) {
      this.lastSuggestionsKind = null;
      this.lastSuggestionSelectedIndex = -1;
      this.suggestionsScrollOffsetY = 0;
      return;
    }
    const kindKey = `${suggestions.kind}:${suggestions.items.length}`;
    if (this.lastSuggestionsKind !== kindKey) {
      this.lastSuggestionsKind = kindKey;
      this.lastSuggestionSelectedIndex = -1;
      this.suggestionsScrollOffsetY = 0;
    }
    const idx = suggestions.selectedIndex;
    if (idx === this.lastSuggestionSelectedIndex || idx < 0 || idx >= suggestions.items.length) {
      return;
    }
    this.lastSuggestionSelectedIndex = idx;

    let itemTop = 0;
    for (let i = 0; i < idx; i++) {
      if (suggestions.items[i]?.sectionHeading) {
        itemTop += SUGGESTION_SECTION_HEADER_HEIGHT;
      }
      itemTop += SUGGESTION_ROW_STRIDE;
    }
    if (suggestions.items[idx]?.sectionHeading) {
      itemTop += SUGGESTION_SECTION_HEADER_HEIGHT;
    }
    const itemBottom = itemTop + SUGGESTION_ROW_STRIDE;

    let nextOffset: number | null = null;
    if (idx === 0) {
      nextOffset = 0;
    } else if (itemTop < this.suggestionsScrollOffsetY) {
      nextOffset = Math.max(0, itemTop - 4);
    } else if (itemBottom > this.suggestionsScrollOffsetY + SUGGESTIONS_SCROLL_MAX_HEIGHT) {
      nextOffset = itemBottom - SUGGESTIONS_SCROLL_MAX_HEIGHT + 4;
    }

    if (nextOffset !== null && nextOffset !== this.suggestionsScrollOffsetY) {
      this.suggestionsScrollOffsetY = nextOffset;
      const targetOffset = nextOffset;
      setTimeout(() => {
        if (this.isDestroyed()) return;
        this.suggestionsScrollRef.setAttribute("contentOffsetY", targetOffset);
      }, 0);
    }
  }

  private applyImperativeCommands(): void {
    const vm = this.viewModel;
    if (vm.bufferSync && vm.bufferSync.seq !== this.lastBufferSyncSeq) {
      this.lastBufferSyncSeq = vm.bufferSync.seq;
      const sync = vm.bufferSync;
      setTimeout(() => {
        if (this.isDestroyed()) return;
        const el = this.inputRef.single();
        if (!el) return;
        el.setAttribute("value", this.buildEditorValue(sync.text));
        el.setAttribute("selection", [sync.selection[0], sync.selection[1]]);
      }, 0);
    }
    if (vm.focusRequest && vm.focusRequest.seq !== this.lastFocusSeq) {
      this.lastFocusSeq = vm.focusRequest.seq;
      const shouldFocus = vm.focusRequest.focused;
      setTimeout(() => {
        if (this.isDestroyed()) return;
        this.inputRef.setAttribute("focused", shouldFocus);
      }, 0);
    }
  }

  private focusEditor = (): void => {
    this.inputRef.setAttribute("focused", true);
  };

  private handleEditBegin = (): void => {
    if (!this.state.focused) {
      this.setState({ focused: true });
    }
    this.viewModel.onFocusChange?.(true);
  };

  private handleEditEnd = (): void => {
    if (this.state.focused) {
      this.setState({ focused: false });
    }
    this.viewModel.onFocusChange?.(false);
  };

  private renderLocalQueued(): void {
    const vm = this.viewModel;
    const items = vm.localQueuedItems;
    if (!items || items.length === 0) return;
    const c = themeColors(Boolean(vm.dark));

    <view gap={6} width="100%" accessibilityId="oc-valdi-local-queued">
      {items.forEach((item) => {
        <view
          key={item.id}
          flexDirection="row"
          alignItems="center"
          alignSelf="flex-end"
          maxWidth="84%"
          gap={8}
          paddingTop={7}
          paddingBottom={7}
          paddingLeft={12}
          paddingRight={10}
          borderRadius={16}
          backgroundColor={c.recessed}
          borderWidth={0.5}
          borderColor={c.border}
        >
          <view flexShrink={1} minWidth={0} gap={2}>
            <label value={item.preview} font={systemFont(13.5)} color={c.ink} numberOfLines={2} />
            {item.statusLabel && (
              <label value={item.statusLabel} font={systemFont(11.5)} color={c.muted} numberOfLines={1} />
            )}
          </view>
          {item.canWithdraw && (
            <view
              class="oc-ghost-button oc-composer-keep-focus"
              accessibilityId={`oc-local-withdraw-${item.id}`}
              accessibilityLabel={item.withdrawLabel}
              accessibilityCategory="button"
              onTap={() => vm.onWithdrawQueued?.(item.id)}
              width={26}
              height={26}
              alignItems="center"
              justifyContent="center"
            >
              <Icon name="edit" size={14} color={c.muted} />
            </view>
          )}
          {item.canRetry && (
            <view
              class="oc-ghost-button oc-composer-keep-focus"
              accessibilityId={`oc-local-retry-${item.id}`}
              accessibilityLabel={item.retryLabel}
              accessibilityCategory="button"
              onTap={() => vm.onRetryLocalQueued?.(item.id)}
              width={26}
              height={26}
              alignItems="center"
              justifyContent="center"
            >
              <Icon name="refresh" size={14} color={c.ink} />
            </view>
          )}
          {item.canCancel && (
            <view
              class="oc-ghost-button oc-composer-keep-focus"
              accessibilityId={`oc-local-cancel-${item.id}`}
              accessibilityLabel={item.cancelLabel}
              accessibilityCategory="button"
              onTap={() => vm.onDeleteQueued?.(item.id)}
              width={26}
              height={26}
              alignItems="center"
              justifyContent="center"
            >
              <Icon name="close" size={13} color={c.muted} />
            </view>
          )}
        </view>;
      })}
    </view>;
  }

  private renderQueueTray(): void {
    const vm = this.viewModel;
    const items = vm.queuedItems;
    if ((!items || items.length === 0) && !vm.hasWebAttachedSlot) return;
    const { c, m } = resolveEnvironment(this);
    const rowHeight = m.touch ? 36 : 28;
    const shellRadius = m.touch ? 24 : 16;

    <view
      width="100%"
      borderRadius={shellRadius}
      backgroundColor={c.recessed}
      borderWidth={0.5}
      borderColor={c.border}
      paddingTop={6}
      paddingBottom={6}
      paddingLeft={10}
      paddingRight={10}
      gap={4}
      accessibilityId="oc-valdi-queue-tray"
    >
      {(vm.queueHeaderLabel || (vm.queuePaused && vm.queueResumeLabel)) && (
        <view flexDirection="row" alignItems="center" justifyContent="space-between" minHeight={22}>
          {vm.queueHeaderLabel && (
            <label value={vm.queueHeaderLabel} font={systemMediumFont(11.5)} color={c.muted} numberOfLines={1} />
          )}
          {vm.queuePaused && vm.queueResumeLabel && (
            <view
              class="oc-ghost-button oc-composer-keep-focus"
              accessibilityId="oc-queue-resume"
              accessibilityLabel={vm.queueResumeLabel}
              accessibilityCategory="button"
              onTap={() => vm.onResumeQueue?.()}
              paddingLeft={8}
              paddingRight={8}
              minHeight={22}
              alignItems="center"
              justifyContent="center"
            >
              <label value={vm.queueResumeLabel} font={systemMediumFont(11.5)} color={c.accent} />
            </view>
          )}
        </view>
      )}
      {items && items.length > 0 && (
        <scroll maxHeight={rowHeight * 3 + 8} showsVerticalScrollIndicator={true}>
          <view gap={2}>
            {items.forEach((item) => {
              <view
                key={item.id}
                flexDirection="row"
                alignItems="center"
                minHeight={rowHeight}
                gap={6}
                paddingLeft={4}
                paddingRight={4}
                borderRadius={8}
                backgroundColor={item.editing ? c.accentSoft : undefined}
                accessibilityId={`oc-queue-row-${item.id}`}
              >
                {(item.canMoveUp || item.canMoveDown) && (
                  <view flexDirection="row" alignItems="center" gap={1}>
                    {item.canMoveUp && (
                      <view
                        class="oc-ghost-button oc-composer-keep-focus"
                        accessibilityId={`oc-queue-move-up-${item.id}`}
                        accessibilityLabel={item.moveUpLabel}
                        accessibilityCategory="button"
                        onTap={() => vm.onMoveQueued?.(item.id, -1)}
                        width={20}
                        height={22}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Icon name="chevronUp" size={11} color={c.muted} />
                      </view>
                    )}
                    {item.canMoveDown && (
                      <view
                        class="oc-ghost-button oc-composer-keep-focus"
                        accessibilityId={`oc-queue-move-down-${item.id}`}
                        accessibilityLabel={item.moveDownLabel}
                        accessibilityCategory="button"
                        onTap={() => vm.onMoveQueued?.(item.id, 1)}
                        width={20}
                        height={22}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Icon name="chevronDown" size={11} color={c.muted} />
                      </view>
                    )}
                  </view>
                )}
                <Icon name="clock" size={13} color={c.muted} />
                {(Boolean(item.imageUrls && item.imageUrls.length > 0) || item.hasUnresolvedImages) && (
                  <view flexDirection="row" alignItems="center" gap={3} accessibilityId={`oc-queue-images-${item.id}`}>
                    {item.imageUrls &&
                      item.imageUrls.forEach((imgUrl, imgIdx) => {
                        <view
                          key={`img-${imgIdx}`}
                          width={20}
                          height={20}
                          borderRadius={5}
                          backgroundColor={c.trackSoft}
                          slowClipping={true}
                        >
                          <image src={imgUrl} width="100%" height="100%" objectFit="cover" borderRadius={5} />
                        </view>;
                      })}
                    {item.hasUnresolvedImages && (!item.imageUrls || item.imageUrls.length === 0) && (
                      <view
                        width={20}
                        height={20}
                        borderRadius={5}
                        backgroundColor={c.trackSoft}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Icon name="image" size={12} color={c.muted} />
                      </view>
                    )}
                    {item.extraImageCount !== undefined && item.extraImageCount > 0 && (
                      <label value={`+${item.extraImageCount}`} font={systemMediumFont(11)} color={c.muted} />
                    )}
                  </view>
                )}
                <label
                  value={item.preview}
                  font={systemFont(13)}
                  color={c.ink}
                  numberOfLines={1}
                  flexGrow={1}
                  flexShrink={1}
                  flexBasis={0}
                />
                {item.deliveryStatusLabel ? (
                  <view flexDirection="row" alignItems="center" gap={6}>
                    <label
                      value={item.deliveryStatusLabel}
                      font={systemFont(11.5)}
                      color={c.warning}
                      numberOfLines={1}
                      accessibilityId={`oc-queue-delivery-status-${item.id}`}
                    />
                    {item.canRetryUnconfirmed && item.retryUnconfirmedLabel && (
                      <view
                        class="oc-ghost-button oc-composer-keep-focus"
                        accessibilityId={`oc-queue-retry-unconfirmed-${item.id}`}
                        accessibilityLabel={item.retryUnconfirmedLabel}
                        accessibilityCategory="button"
                        accessibilityStateDisabled={item.retryBusy}
                        onTap={item.retryBusy ? undefined : () => vm.onRetryUnconfirmedQueued?.(item.id)}
                        paddingLeft={8}
                        paddingRight={8}
                        minHeight={24}
                        borderRadius={6}
                        backgroundColor={c.trackSoft}
                        alignItems="center"
                        justifyContent="center"
                        opacity={item.retryBusy ? 0.55 : 1}
                      >
                        <label value={item.retryUnconfirmedLabel} font={systemMediumFont(11.5)} color={c.ink} />
                      </view>
                    )}
                  </view>
                ) : (
                  <view flexDirection="row" alignItems="center" gap={2}>
                    {item.steerable && (
                      <view
                        class="oc-ghost-button oc-composer-keep-focus"
                        accessibilityId={`oc-queue-steer-${item.id}`}
                        accessibilityLabel={item.steerLabel}
                        accessibilityCategory="button"
                        onTap={() => vm.onSteerQueued?.(item.id)}
                        paddingLeft={6}
                        paddingRight={6}
                        minHeight={24}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Icon name="arrowUp" size={13} color={c.accent} />
                      </view>
                    )}
                    {(item.editLabel || item.editing) && (
                      <view
                        class="oc-ghost-button oc-composer-keep-focus"
                        accessibilityId={`oc-queue-edit-${item.id}`}
                        accessibilityLabel={item.editing ? item.cancelEditLabel : item.editLabel}
                        accessibilityCategory="button"
                        onTap={() => (item.editing ? vm.onCancelQueueEdit?.() : vm.onEditQueued?.(item.id))}
                        width={24}
                        height={24}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Icon name={item.editing ? "close" : "edit"} size={13} color={c.muted} />
                      </view>
                    )}
                    {item.deletable && (
                      <view
                        class="oc-ghost-button oc-composer-keep-focus"
                        accessibilityId={`oc-queue-delete-${item.id}`}
                        accessibilityLabel={item.deleteLabel}
                        accessibilityCategory="button"
                        onTap={() => vm.onDeleteQueued?.(item.id)}
                        width={24}
                        height={24}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Icon name="trash" size={13} color={c.muted} />
                      </view>
                    )}
                  </view>
                )}
              </view>;
            })}
          </view>
        </scroll>
      )}
      {isWeb && vm.hasWebAttachedSlot && <custom-view webClass="OpenCraftNamedSlot" name="attached-content" />}
    </view>;
  }

  private renderContextAndAttachments(): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const chips = vm.contextChips ?? [];
    const attachments = vm.attachments ?? [];
    const cards = vm.contextCards ?? [];

    if (chips.length > 0) {
      <view
        flexDirection="row"
        flexWrap="wrap"
        gap={6}
        paddingTop={10}
        paddingLeft={12}
        paddingRight={12}
        accessibilityId="oc-valdi-context-chips"
        accessibilityLabel={vm.contextChipsAriaLabel}
      >
        {chips.forEach((chip) => {
          <view
            key={chip.id}
            flexDirection="row"
            alignItems="center"
            gap={5}
            paddingTop={4}
            paddingBottom={4}
            paddingLeft={8}
            paddingRight={6}
            borderRadius={999}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
          >
            {chip.badge && <label value={chip.badge} font={systemSemiboldFont(11)} color={c.accent} />}
            <label value={chip.title} font={systemMediumFont(12)} color={c.ink} numberOfLines={1} maxWidth={180} />
            <view
              class="oc-ghost-button oc-composer-keep-focus"
              accessibilityId={`oc-remove-chip-${chip.id}`}
              accessibilityLabel={chip.removeLabel}
              accessibilityCategory="button"
              onTap={() => vm.onRemoveContext?.(chip.id)}
              width={18}
              height={18}
              alignItems="center"
              justifyContent="center"
            >
              <Icon name="close" size={11} color={c.muted} />
            </view>
          </view>;
        })}
      </view>;
    }

    if (attachments.length > 0 || vm.handoffCard || cards.length > 0) {
      <scroll
        horizontal={true}
        showsHorizontalScrollIndicator={false}
        width="100%"
        accessibilityId="oc-valdi-attachments"
        accessibilityLabel={vm.attachmentsAriaLabel}
      >
        <view flexDirection="row" alignItems="center" gap={8} paddingTop={10} paddingLeft={12} paddingRight={12}>
          {attachments.forEach((att) => {
            const failed = att.lifecycle === "failed";
            const busy = att.lifecycle === "pending" || att.lifecycle === "uploading" || att.lifecycle === "processing";
            if (att.isImage) {
              <view
                key={att.id}
                width={68}
                height={68}
                borderRadius={14}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={failed ? c.danger : c.border}
                alignItems="center"
                justifyContent="center"
                slowClipping={true}
                accessibilityId={`oc-attachment-${att.id}`}
              >
                {att.previewUrl ? (
                  <view
                    position="absolute"
                    top={0}
                    right={0}
                    bottom={0}
                    left={0}
                    accessibilityCategory="button"
                    accessibilityLabel={att.openLabel ?? att.name}
                    onTap={vm.onOpenAttachment ? () => vm.onOpenAttachment?.(att.id) : undefined}
                  >
                    <image src={att.previewUrl} width="100%" height="100%" objectFit="cover" borderRadius={14} />
                  </view>
                ) : (
                  <Icon name="image" size={20} color={c.muted} />
                )}
                {busy && (
                  <view
                    position="absolute"
                    top={0}
                    right={0}
                    bottom={0}
                    left={0}
                    backgroundColor="rgba(0, 0, 0, 0.34)"
                    alignItems="center"
                    justifyContent="center"
                  >
                    <view class="oc-spin-ring">
                      <Icon name="spinner" size={18} color="#ffffff" />
                    </view>
                  </view>
                )}
                {failed && att.canRetry && (
                  <view
                    class="oc-composer-keep-focus"
                    position="absolute"
                    bottom={4}
                    left={4}
                    width={22}
                    height={22}
                    borderRadius={11}
                    backgroundColor="rgba(0, 0, 0, 0.62)"
                    alignItems="center"
                    justifyContent="center"
                    accessibilityId={`oc-retry-attachment-${att.id}`}
                    accessibilityLabel={att.retryLabel}
                    accessibilityCategory="button"
                    onTap={() => vm.onRetryAttachment?.(att.id)}
                  >
                    <Icon name="refresh" size={12} color="#ffffff" />
                  </view>
                )}
                <view
                  class="oc-composer-keep-focus"
                  position="absolute"
                  top={4}
                  right={4}
                  width={20}
                  height={20}
                  borderRadius={10}
                  backgroundColor="rgba(0, 0, 0, 0.56)"
                  alignItems="center"
                  justifyContent="center"
                  accessibilityId={`oc-remove-attachment-${att.id}`}
                  accessibilityLabel={att.removeLabel}
                  accessibilityCategory="button"
                  onTap={() => vm.onRemoveAttachment?.(att.id)}
                >
                  <Icon name="close" size={11} color="#ffffff" />
                </view>
              </view>;
            } else {
              <view
                key={att.id}
                flexDirection="row"
                alignItems="center"
                gap={8}
                paddingTop={6}
                paddingBottom={6}
                paddingLeft={8}
                paddingRight={8}
                maxWidth={220}
                borderRadius={12}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={failed ? c.danger : c.border}
                accessibilityId={`oc-attachment-${att.id}`}
              >
                <view
                  width={28}
                  height={28}
                  borderRadius={8}
                  backgroundColor={c.trackSoft}
                  alignItems="center"
                  justifyContent="center"
                >
                  <Icon name={busy ? "spinner" : "file"} size={15} color={failed ? c.danger : c.ink} />
                </view>
                <view flexShrink={1} minWidth={0} gap={1}>
                  <label value={att.name} font={systemMediumFont(12)} color={c.ink} numberOfLines={1} />
                  <label
                    value={att.statusLabel}
                    font={systemFont(11)}
                    color={failed ? c.danger : c.muted}
                    numberOfLines={1}
                  />
                </view>
                {failed && att.canRetry && (
                  <view
                    class="oc-ghost-button oc-composer-keep-focus"
                    accessibilityId={`oc-retry-attachment-${att.id}`}
                    accessibilityLabel={att.retryLabel}
                    accessibilityCategory="button"
                    onTap={() => vm.onRetryAttachment?.(att.id)}
                    width={22}
                    height={22}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <Icon name="refresh" size={12} color={c.ink} />
                  </view>
                )}
                <view
                  class="oc-ghost-button oc-composer-keep-focus"
                  accessibilityId={`oc-remove-attachment-${att.id}`}
                  accessibilityLabel={att.removeLabel}
                  accessibilityCategory="button"
                  onTap={() => vm.onRemoveAttachment?.(att.id)}
                  width={22}
                  height={22}
                  alignItems="center"
                  justifyContent="center"
                >
                  <Icon name="close" size={12} color={c.muted} />
                </view>
              </view>;
            }
          })}

          {vm.handoffCard && (
            <view
              flexDirection="row"
              alignItems="center"
              gap={8}
              paddingTop={6}
              paddingBottom={6}
              paddingLeft={10}
              paddingRight={8}
              maxWidth={260}
              borderRadius={12}
              backgroundColor={c.infoSurface}
              borderWidth={0.5}
              borderColor={c.border}
              accessibilityId="oc-valdi-handoff-card"
            >
              <Icon name="fork" size={15} color={c.info} />
              <view flexShrink={1} minWidth={0} gap={1}>
                <label value={vm.handoffCard.title} font={systemMediumFont(12)} color={c.ink} numberOfLines={1} />
                <label value={vm.handoffCard.subtitle} font={systemFont(11)} color={c.muted} numberOfLines={1} />
              </view>
              <view
                class="oc-ghost-button oc-composer-keep-focus"
                accessibilityId="oc-cancel-handoff"
                accessibilityLabel={vm.handoffCard.removeLabel}
                accessibilityCategory="button"
                accessibilityStateDisabled={vm.handoffCard.disabled}
                onTap={vm.handoffCard.disabled ? undefined : () => vm.onCancelHandoff?.()}
                width={22}
                height={22}
                alignItems="center"
                justifyContent="center"
              >
                <Icon name="close" size={12} color={c.muted} />
              </view>
            </view>
          )}

          {cards.forEach((card) => {
            <view
              key={card.id}
              flexDirection="row"
              alignItems="center"
              gap={8}
              paddingTop={6}
              paddingBottom={6}
              paddingLeft={10}
              paddingRight={8}
              maxWidth={240}
              borderRadius={12}
              backgroundColor={c.recessed}
              borderWidth={0.5}
              borderColor={c.border}
            >
              <Icon name="file" size={14} color={c.muted} />
              <view flexShrink={1} minWidth={0} gap={1}>
                <label value={card.title} font={systemMediumFont(12)} color={c.ink} numberOfLines={1} />
                <label value={card.subtitle} font={systemFont(11)} color={c.muted} numberOfLines={1} />
              </view>
              <view
                class="oc-ghost-button oc-composer-keep-focus"
                accessibilityId={`oc-remove-context-${card.id}`}
                accessibilityLabel={card.removeLabel}
                accessibilityCategory="button"
                onTap={() => vm.onRemoveContext?.(card.id)}
                width={22}
                height={22}
                alignItems="center"
                justifyContent="center"
              >
                <Icon name="close" size={12} color={c.muted} />
              </view>
            </view>;
          })}
        </view>
      </scroll>;
    }
  }

  private renderSuggestions(): void {
    const vm = this.viewModel;
    const suggestions = vm.suggestions;
    if (!suggestions) return;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);

    <view
      class="oc-composer-popover oc-composer-suggestions"
      width="100%"
      paddingTop={8}
      paddingBottom={6}
      borderRadius={14}
      backgroundColor={c.alert}
      borderWidth={0.5}
      borderColor={c.glassBorder}
      boxShadow={dark ? "complex 0 12 32 rgba(0, 0, 0, 0.42)" : "complex 0 10 28 rgba(24, 24, 28, 0.14)"}
      accessibilityId="oc-valdi-composer-suggestions"
      accessibilityLabel={suggestions.ariaLabel}
    >
      <view paddingLeft={14} paddingRight={14} paddingBottom={4}>
        <label value={suggestions.heading} font={systemSemiboldFont(11.5)} color={c.muted} />
      </view>
      {suggestions.statusText && (
        <view
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          paddingLeft={14}
          paddingRight={14}
          paddingTop={6}
          paddingBottom={6}
        >
          <label
            value={suggestions.statusText}
            font={systemFont(12.5)}
            color={suggestions.isError ? c.danger : c.muted}
          />
          {suggestions.retryLabel && vm.onRetrySuggestions && (
            <view
              class="oc-ghost-button oc-composer-keep-focus"
              accessibilityId="oc-suggestions-retry"
              accessibilityLabel={suggestions.retryLabel}
              accessibilityCategory="button"
              onTap={() => vm.onRetrySuggestions?.()}
              paddingLeft={8}
              paddingRight={8}
              minHeight={24}
              alignItems="center"
              justifyContent="center"
            >
              <label value={suggestions.retryLabel} font={systemMediumFont(12)} color={c.accent} />
            </view>
          )}
        </view>
      )}
      {suggestions.items.length > 0 && (
        <scroll
          ref={this.suggestionsScrollRef}
          maxHeight={SUGGESTIONS_SCROLL_MAX_HEIGHT}
          showsVerticalScrollIndicator={true}
          onScroll={(event) => {
            this.suggestionsScrollOffsetY = event.y;
          }}
        >
          <view paddingLeft={6} paddingRight={6} gap={2}>
            {suggestions.items.forEach((item, index) => {
              const selected = index === suggestions.selectedIndex;
              {
                item.sectionHeading && (
                  <view key={`hdr-${item.id}`} paddingLeft={8} paddingRight={8} paddingTop={6} paddingBottom={2}>
                    <label value={item.sectionHeading} font={systemSemiboldFont(11)} color={c.muted} />
                  </view>
                );
              }
              <view
                key={item.id}
                class={
                  selected
                    ? "oc-composer-suggestion-item oc-composer-keep-focus is-selected"
                    : "oc-composer-suggestion-item oc-composer-keep-focus"
                }
                accessibilityId={`oc-suggestion-${item.id}`}
                accessibilityLabel={`${item.prefix}${item.label}`}
                accessibilityCategory="button"
                accessibilityStateSelected={selected}
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onSelectSuggestion?.(item.id);
                }}
                flexDirection="row"
                alignItems="center"
                gap={9}
                minHeight={36}
                paddingLeft={10}
                paddingRight={10}
                paddingTop={5}
                paddingBottom={5}
                borderRadius={8}
                backgroundColor={selected ? c.navCurrent : undefined}
              >
                <Icon name={item.icon} size={15} color={c.muted} />
                <view flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} gap={1}>
                  <label
                    value={`${item.prefix}${item.label}`}
                    font={systemMediumFont(13)}
                    color={c.ink}
                    numberOfLines={1}
                  />
                  {item.detail && (
                    <label value={item.detail} font={systemFont(11.5)} color={c.muted} numberOfLines={1} />
                  )}
                </view>
              </view>;
            })}
          </view>
        </scroll>
      )}
    </view>;
  }

  private renderFloatingMenus(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);

    {
      this.renderSuggestions();
    }

    if (vm.addMenuOpen) {
      <view
        class="oc-composer-popover"
        alignSelf="flex-start"
        minWidth={200}
        maxWidth={280}
        borderRadius={14}
        backgroundColor={c.alert}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 12 32 rgba(0, 0, 0, 0.42)" : "complex 0 10 28 rgba(24, 24, 28, 0.14)"}
        padding={6}
        gap={2}
        accessibilityId="oc-valdi-add-menu"
      >
        <view
          class="oc-ghost-button oc-composer-keep-focus"
          accessibilityId="oc-valdi-attach-files"
          accessibilityLabel={vm.attachFilesLabel}
          accessibilityCategory="button"
          onTap={() => {
            triggerHaptic("selection");
            vm.onAttachFiles?.();
          }}
          flexDirection="row"
          alignItems="center"
          gap={9}
          minHeight={36}
          paddingLeft={10}
          paddingRight={10}
          borderRadius={8}
        >
          <Icon name="attachment" size={15} color={c.ink} />
          <label value={vm.attachFilesLabel ?? ""} font={systemMediumFont(13)} color={c.ink} />
        </view>
        {isWeb && vm.hasWebAddMenuSlot && <custom-view webClass="OpenCraftNamedSlot" name="add-menu-content" />}
      </view>;
    }

    if (vm.modelPickerOpen && vm.modelPickerProps) {
      const pickerCompact = vm.modelPickerProps.presentation === "popover" && !vm.touch;
      <view
        class="oc-composer-popover"
        alignSelf="flex-start"
        width="100%"
        maxWidth={vm.modelPickerProps.layer === "effort" ? (pickerCompact ? 296 : 308) : pickerCompact ? 320 : 348}
        borderRadius={pickerCompact ? 13 : 18}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 16 40 rgba(0, 0, 0, 0.48)" : "complex 0 14 34 rgba(24, 24, 28, 0.16)"}
        slowClipping={true}
        accessibilityId="oc-valdi-model-popover"
      >
        <ModelPickerSurface {...vm.modelPickerProps} />
      </view>;
    }

    if (vm.permissionsOpen && vm.permissionItems) {
      <view
        class="oc-composer-popover"
        alignSelf="flex-start"
        minWidth={240}
        maxWidth={340}
        borderRadius={14}
        backgroundColor={c.alert}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 12 32 rgba(0, 0, 0, 0.42)" : "complex 0 10 28 rgba(24, 24, 28, 0.14)"}
        padding={6}
        gap={2}
        accessibilityId="oc-valdi-permissions-menu"
        accessibilityLabel={vm.permissionsAriaLabel}
      >
        {vm.permissionItems.forEach((perm) => {
          {
            perm.sectionHeading && (
              <view key={`sec-${perm.id}`} paddingLeft={10} paddingRight={10} paddingTop={6} paddingBottom={2}>
                <label value={perm.sectionHeading} font={systemSemiboldFont(11)} color={c.muted} />
              </view>
            );
          }
          <view
            key={perm.id}
            class="oc-ghost-button oc-composer-keep-focus"
            accessibilityId={`oc-permission-${perm.id}`}
            accessibilityLabel={perm.label}
            accessibilityCategory="button"
            accessibilityStateSelected={perm.selected}
            accessibilityStateDisabled={perm.disabled}
            onTap={
              perm.disabled
                ? undefined
                : () => {
                    triggerHaptic("selection");
                    vm.onSelectPermission?.(perm.id);
                  }
            }
            flexDirection="row"
            alignItems="center"
            gap={9}
            minHeight={38}
            paddingLeft={10}
            paddingRight={10}
            paddingTop={6}
            paddingBottom={6}
            borderRadius={8}
            opacity={perm.disabled ? 0.45 : 1}
          >
            <Icon name="shield" size={15} color={perm.dangerous ? c.danger : c.ink} />
            <view flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} gap={1}>
              <label
                value={perm.label}
                font={systemMediumFont(13)}
                color={perm.dangerous ? c.danger : c.ink}
                numberOfLines={1}
              />
              {perm.description && (
                <label value={perm.description} font={systemFont(11.5)} color={c.muted} numberOfLines={2} />
              )}
            </view>
            {perm.selected && <Icon name="check" size={15} color={c.accent} />}
          </view>;
        })}
        {vm.permissionsStatusText && (
          <view paddingLeft={10} paddingRight={10} paddingTop={6} paddingBottom={6}>
            <label
              value={vm.permissionsStatusText}
              font={systemFont(12)}
              color={vm.permissionsStatusError ? c.danger : c.muted}
              numberOfLines={0}
            />
          </view>
        )}
      </view>;
    }
  }

  private renderDictationControls(): void {
    const vm = this.viewModel;
    const dictation = vm.dictation;
    if (!dictation) return;
    const { c, m } = resolveEnvironment(this);
    const btnSize = m.touch ? 36 : 30;
    const barScale = Math.max(0.25, Math.min(1, dictation.level));

    <view
      key="dictation-active-bar"
      flexDirection="row"
      alignItems="center"
      gap={10}
      flexGrow={1}
      flexShrink={1}
      minWidth={0}
      paddingTop={8}
      paddingBottom={8}
      paddingLeft={12}
      paddingRight={10}
      minHeight={44}
      accessibilityId="oc-valdi-dictation-bar"
    >
      <view
        class="oc-ghost-button oc-composer-keep-focus"
        accessibilityId="oc-dictation-cancel"
        accessibilityLabel={dictation.cancelLabel}
        accessibilityCategory="button"
        onTap={() => vm.onDictationCancel?.()}
        width={btnSize}
        height={btnSize}
        borderRadius={btnSize / 2}
        alignItems="center"
        justifyContent="center"
      >
        <Icon name="close" size={15} color={c.muted} />
      </view>
      <view flexDirection="row" alignItems="center" gap={3} height={20}>
        <view width={3} height={Math.round(8 + 10 * barScale)} borderRadius={2} backgroundColor={c.accent} />
        <view width={3} height={Math.round(6 + 14 * barScale)} borderRadius={2} backgroundColor={c.accent} />
        <view width={3} height={Math.round(9 + 9 * barScale)} borderRadius={2} backgroundColor={c.accent} />
      </view>
      <label
        value={dictation.statusLabel}
        font={systemMediumFont(13)}
        color={dictation.phase === "failed" ? c.danger : c.ink}
        flexGrow={1}
        flexShrink={1}
        numberOfLines={1}
      />
      {dictation.phase === "failed" && dictation.retryLabel && (
        <view
          class="oc-ghost-button oc-composer-keep-focus"
          accessibilityId="oc-dictation-retry"
          accessibilityLabel={dictation.retryLabel}
          accessibilityCategory="button"
          onTap={() => vm.onDictationRetry?.()}
          paddingLeft={8}
          paddingRight={8}
          minHeight={btnSize}
          alignItems="center"
          justifyContent="center"
        >
          <Icon name="refresh" size={15} color={c.ink} />
        </view>
      )}
      <view
        class="oc-pill-button oc-composer-keep-focus"
        accessibilityId="oc-dictation-send"
        accessibilityLabel={dictation.sendLabel}
        accessibilityCategory="button"
        accessibilityStateDisabled={!dictation.canSend}
        onTap={dictation.canSend ? () => vm.onDictationSend?.() : undefined}
        width={btnSize}
        height={btnSize}
        borderRadius={btnSize / 2}
        backgroundColor={dictation.canSend ? c.primaryButton : c.trackSoft}
        alignItems="center"
        justifyContent="center"
      >
        <Icon name="arrowUp" size={16} color={dictation.canSend ? c.primaryButtonForeground : c.disabled} />
      </view>
    </view>;
  }

  onRender(): void {
    const vm = this.viewModel;
    const { dark, c, m } = resolveEnvironment(this);
    const isMessageMode = vm.presentation === "message";
    const hasExtraContent =
      vm.value.length > 0 ||
      Boolean(vm.replyBanner) ||
      (vm.attachments?.length ?? 0) > 0 ||
      (vm.contextChips?.length ?? 0) > 0 ||
      (vm.contextCards?.length ?? 0) > 0 ||
      Boolean(vm.handoffCard) ||
      Boolean(vm.draftError);
    const compactSingleLine =
      (m.touch || Boolean(vm.compactOverlay)) &&
      !isMessageMode &&
      !vm.hasWebHeaderSlot &&
      !this.state.focused &&
      !hasExtraContent &&
      !vm.dictation &&
      !vm.modelPickerOpen &&
      !vm.permissionsOpen &&
      !vm.addMenuOpen;
    const isInlineRow = (compactSingleLine || isMessageMode) && !vm.dictation;

    const shellRadius = isMessageMode ? 22 : m.touch ? 26 : 16;
    const lineHeight = m.touch ? 22 : 21;
    const fontSize = m.touch ? 16 : 14.5;
    const plusSize = m.touch ? 36 : 30;
    const btnSize = m.touch ? 36 : 30;
    const primaryAction = vm.primaryAction ?? "stop";
    const anyOverlayOpen = Boolean(vm.addMenuOpen || vm.modelPickerOpen || vm.permissionsOpen);
    const hasFloatingPopover = anyOverlayOpen || Boolean(vm.suggestions);
    const hasTopRails =
      Boolean(isWeb && vm.hasWebFloatingSlot) ||
      (vm.localQueuedItems?.length ?? 0) > 0 ||
      (vm.queuedItems?.length ?? 0) > 0 ||
      Boolean(vm.hasWebAttachedSlot);

    <view width="100%" accessibilityId="oc-valdi-composer-root">
      {/* Fixed child [0]: in-flow attached rails (queue tray, local queued, host floating-content) */}
      <view key="composer-top-rails" width="100%" gap={8} marginBottom={hasTopRails ? 8 : 0}>
        {isWeb && vm.hasWebFloatingSlot && <custom-view webClass="OpenCraftNamedSlot" name="floating-content" />}
        {this.renderLocalQueued()}
        {this.renderQueueTray()}
      </view>

      {/* Fixed child [1]: floating popover region
          - Web DOM (`isWeb`): zero-height out-of-flow anchor (`overflow: visible`) so virtualizer / FLIP row heights never shift.
          - Native UIKit (`!isWeb`): in-flow stack inside the floating dock so `UIView.hitTest` / `pointInside:` and `<scroll>` work natively. */}
      <view
        key="composer-floating-anchor"
        width="100%"
        height={isWeb ? 0 : undefined}
        marginBottom={!isWeb && hasFloatingPopover ? 8 : 0}
        zIndex={30}
      >
        {hasFloatingPopover && (
          <view
            key="composer-floating-stack"
            position={isWeb ? "absolute" : "relative"}
            left={isWeb ? 0 : undefined}
            right={isWeb ? 0 : undefined}
            bottom={isWeb ? 8 : undefined}
            gap={6}
            alignItems="stretch"
          >
            {this.renderFloatingMenus()}
          </view>
        )}
      </view>

      {/* Fixed child [2]: main composer row */}
      <view key="composer-main-row" flexDirection="row" alignItems="flex-end" gap={8} width="100%">
        <glass
          key="composer-glass"
          class={
            m.touch
              ? dark
                ? "oc-liquid-glass oc-dark oc-valdi-composer-shell"
                : "oc-liquid-glass oc-valdi-composer-shell"
              : "oc-valdi-composer-shell"
          }
          accessibilityId="oc-valdi-composer-shell"
          flexGrow={1}
          flexShrink={1}
          flexBasis={0}
          minWidth={0}
          borderRadius={shellRadius}
          glassStyle="regular"
          backgroundColor={m.touch ? c.glassTint : c.surface}
          glassTintColor={c.glassTint}
          borderWidth={vm.isUnstable ? 1 : 0.5}
          borderColor={vm.isUnstable ? c.warning : c.border}
          boxShadow={dark ? "complex 0 8 26 rgba(0, 0, 0, 0.28)" : "complex 0 6 20 rgba(24, 24, 28, 0.07)"}
        >
          {/* Fixed child [0] of <glass>: dynamic header/error/attachment chrome */}
          <view key="shell-top-region" width="100%">
            {vm.isRecovering && !vm.isUnstable && (
              <view
                class="oc-goal-pulse"
                width="100%"
                height={2}
                backgroundColor={c.accent}
                opacity={0.65}
                accessibilityNavigation="ignored"
              />
            )}

            {vm.replyBanner && (
              <view
                flexDirection="row"
                alignItems="center"
                justifyContent="space-between"
                gap={8}
                marginTop={8}
                marginLeft={10}
                marginRight={10}
                paddingTop={6}
                paddingBottom={6}
                paddingLeft={10}
                paddingRight={6}
                borderRadius={10}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
                accessibilityId="oc-valdi-composer-reply"
              >
                <view flexDirection="row" alignItems="stretch" gap={8} flexGrow={1} flexShrink={1} minWidth={0}>
                  <view width={3} borderRadius={2} backgroundColor={c.accent} flexShrink={0} />
                  <view gap={1} flexGrow={1} flexShrink={1} minWidth={0}>
                    <label
                      value={vm.replyBanner.authorLabel}
                      font={systemSemiboldFont(12)}
                      color={c.accent}
                      numberOfLines={1}
                    />
                    <label value={vm.replyBanner.preview} font={systemFont(12.5)} color={c.muted} numberOfLines={1} />
                  </view>
                </view>
                <view
                  class="oc-ghost-button oc-composer-keep-focus"
                  accessibilityId="oc-composer-cancel-reply"
                  accessibilityLabel={vm.replyBanner.cancelLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("selection");
                    vm.onCancelReply?.();
                  }}
                  width={26}
                  height={26}
                  borderRadius={13}
                  alignItems="center"
                  justifyContent="center"
                  flexShrink={0}
                >
                  <Icon name="close" size={13} color={c.muted} />
                </view>
              </view>
            )}

            {isWeb && vm.hasWebHeaderSlot && <custom-view webClass="OpenCraftNamedSlot" name="chrome-header" />}

            {vm.draftError && (
              <view
                flexDirection="row"
                alignItems="center"
                justifyContent="space-between"
                gap={8}
                marginTop={8}
                marginLeft={10}
                marginRight={10}
                paddingTop={6}
                paddingBottom={6}
                paddingLeft={10}
                paddingRight={8}
                borderRadius={10}
                backgroundColor={c.dangerSurface}
                accessibilityId="oc-valdi-composer-error"
                accessibilityStateLiveRegion={true}
              >
                <label
                  value={vm.draftError}
                  font={systemFont(12.5)}
                  color={c.danger}
                  flexGrow={1}
                  flexShrink={1}
                  numberOfLines={2}
                />
                <view
                  class="oc-ghost-button oc-composer-keep-focus"
                  accessibilityId="oc-composer-dismiss-error"
                  accessibilityLabel={vm.dismissErrorLabel}
                  accessibilityCategory="button"
                  onTap={() => vm.onDismissError?.()}
                  width={22}
                  height={22}
                  alignItems="center"
                  justifyContent="center"
                >
                  <Icon name="close" size={12} color={c.danger} />
                </view>
              </view>
            )}

            {this.renderContextAndAttachments()}
          </view>

          {/* Fixed child [1] of <glass>: editor & controls region with invariant 3-slot child order */}
          <view
            key="shell-body-region"
            flexDirection={isInlineRow ? "row" : "column"}
            alignItems={
              compactSingleLine && !vm.dictation ? "center" : isMessageMode && !vm.dictation ? "flex-end" : "stretch"
            }
            minHeight={compactSingleLine && !vm.dictation ? 46 : isMessageMode && !vm.dictation ? 44 : undefined}
            paddingLeft={isInlineRow ? 6 : 0}
            paddingRight={isInlineRow ? 6 : 0}
            paddingTop={isInlineRow ? 4 : 0}
            paddingBottom={isInlineRow ? 4 : 0}
          >
            {/* Fixed child [0] of body: inline leading controls (compact touch preview OR message inline leading) */}
            <view
              key="compact-leading-slot"
              flexDirection="row"
              alignItems="center"
              gap={isMessageMode && !vm.dictation ? 4 : 0}
              flexGrow={compactSingleLine && !vm.dictation ? 1 : 0}
              flexShrink={compactSingleLine && !vm.dictation ? 1 : 0}
              minWidth={0}
              width={isInlineRow ? undefined : 0}
              height={isInlineRow ? undefined : 0}
              paddingBottom={isMessageMode && !vm.dictation && !m.touch ? 3 : 0}
            >
              {isMessageMode && !vm.dictation && isWeb && vm.hasWebLeadingEntrySlot && (
                <custom-view webClass="OpenCraftNamedSlot" name="leading-entry-actions" />
              )}

              {isInlineRow && vm.attachmentsEnabled !== false && (
                <view
                  class="oc-ghost-button oc-composer-keep-focus"
                  accessibilityId="oc-composer-add"
                  accessibilityLabel={vm.addLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("light");
                    vm.onPressAdd?.();
                  }}
                  width={plusSize}
                  height={plusSize}
                  borderRadius={plusSize / 2}
                  alignItems="center"
                  justifyContent="center"
                >
                  <Icon name="plus" size={m.touch ? 20 : 18} color={c.ink} />
                </view>
              )}

              {isMessageMode && !vm.dictation && isWeb && vm.hasWebEntrySlot && (
                <custom-view webClass="OpenCraftNamedSlot" name="entry-actions" />
              )}

              {compactSingleLine && !vm.dictation && (
                <view
                  accessibilityId="oc-composer-compact-preview"
                  accessibilityLabel={vm.placeholder}
                  accessibilityCategory="button"
                  onTap={this.focusEditor}
                  flexGrow={1}
                  flexShrink={1}
                  flexBasis={0}
                  minWidth={0}
                  minHeight={38}
                  paddingLeft={6}
                  paddingRight={6}
                  justifyContent="center"
                >
                  <label
                    class={vm.placeholderPending ? "oc-goal-pulse" : undefined}
                    value={vm.placeholder ?? ""}
                    font={systemFont(fontSize)}
                    color={c.disabled}
                    numberOfLines={1}
                    accessibilityNavigation="ignored"
                  />
                </view>
              )}
            </view>

            {/* Fixed child [1] of body: <textview> NEVER changes parent or child index */}
            <view
              key="editor-slot"
              flexGrow={isMessageMode && !vm.dictation ? 1 : 0}
              flexShrink={isMessageMode && !vm.dictation ? 1 : 0}
              flexBasis={isMessageMode && !vm.dictation ? 0 : undefined}
              minWidth={0}
              width={compactSingleLine || vm.dictation ? 1 : isMessageMode ? undefined : "100%"}
              height={vm.dictation ? 1 : undefined}
              position={compactSingleLine || vm.dictation ? "absolute" : "relative"}
              opacity={compactSingleLine || vm.dictation ? 0 : 1}
              touchEnabled={!compactSingleLine && !vm.dictation && !vm.disabled}
              paddingTop={compactSingleLine || vm.dictation ? 0 : isMessageMode ? (m.touch ? 8 : 7) : 12}
              paddingBottom={compactSingleLine || vm.dictation ? 0 : isMessageMode ? (m.touch ? 8 : 7) : 6}
              paddingLeft={compactSingleLine || vm.dictation ? 0 : isMessageMode ? 6 : 14}
              paddingRight={compactSingleLine || vm.dictation ? 0 : isMessageMode ? 6 : 14}
            >
              <textview
                ref={this.inputRef}
                class={
                  vm.placeholderPending && vm.value.length === 0
                    ? "oc-valdi-composer-input oc-placeholder-shimmer"
                    : "oc-valdi-composer-input"
                }
                accessibilityId="oc-valdi-composer-input"
                accessibilityLabel={vm.inputAriaLabel ?? vm.placeholder}
                value={this.buildEditorValue(vm.value)}
                placeholder={vm.placeholder}
                placeholderColor={c.disabled}
                tintColor={c.accent}
                color={c.ink}
                font={systemFont(fontSize)}
                lineHeightAbsolute={lineHeight}
                minHeight={lineHeight}
                maxHeight={lineHeight * MAX_EDITOR_ROWS}
                width="100%"
                enabled={!vm.disabled}
                returnType={vm.returnSubmits ? "send" : "linereturn"}
                closesWhenReturnKeyPressed={false}
                onEditBegin={this.handleEditBegin}
                onEditEnd={this.handleEditEnd}
                onWillChange={
                  vm.onWillChangeSelection
                    ? (event) => {
                        vm.onWillChangeSelection?.(
                          event.selectionStart ?? event.text.length,
                          event.selectionEnd ?? event.text.length,
                        );
                        return undefined;
                      }
                    : undefined
                }
                onChange={(event) =>
                  vm.onTextChange(
                    event.text,
                    event.selectionStart ?? event.text.length,
                    event.selectionEnd ?? event.text.length,
                  )
                }
                onSelectionChange={
                  vm.onSelectionChange
                    ? (event) => vm.onSelectionChange?.(event.selectionStart, event.selectionEnd)
                    : undefined
                }
                onReturn={vm.returnSubmits ? () => vm.onReturnSubmit?.() : undefined}
              />
            </view>

            {/* Fixed child [2] of body: unified controls bar preserving <slot name="end-actions"> across all modes */}
            <view
              key="controls-slot"
              width={isInlineRow ? undefined : "100%"}
              flexShrink={0}
              paddingBottom={isMessageMode && !vm.dictation && !m.touch ? 3 : 0}
            >
              <view
                key="controls-bar"
                flexDirection="row"
                alignItems="center"
                justifyContent={isInlineRow ? "flex-end" : "flex-start"}
                gap={!isInlineRow && !vm.dictation ? 6 : 0}
                paddingLeft={!isInlineRow && !vm.dictation ? 8 : 0}
                paddingRight={!isInlineRow && !vm.dictation ? 8 : 0}
                paddingBottom={!isInlineRow && !vm.dictation ? 8 : 0}
                paddingTop={!isInlineRow && !vm.dictation ? 2 : 0}
                minHeight={!isInlineRow && !vm.dictation ? (m.touch ? 42 : 36) : undefined}
                accessibilityId={!isInlineRow && !vm.dictation ? "oc-valdi-composer-footer" : undefined}
              >
                <view
                  key="dictation-bar-region"
                  position={vm.dictation ? "relative" : "absolute"}
                  flexGrow={vm.dictation ? 1 : 0}
                  flexShrink={vm.dictation ? 1 : 0}
                  minWidth={0}
                  width={vm.dictation ? undefined : 0}
                  height={vm.dictation ? undefined : 0}
                >
                  {this.renderDictationControls()}
                </view>

                <view
                  key="footer-leading-region"
                  position={!isInlineRow && !vm.dictation ? "relative" : "absolute"}
                  flexDirection="row"
                  alignItems="center"
                  gap={4}
                  flexGrow={!isInlineRow && !vm.dictation ? 1 : 0}
                  flexShrink={!isInlineRow && !vm.dictation ? 1 : 0}
                  minWidth={0}
                  width={!isInlineRow && !vm.dictation ? undefined : 0}
                  height={!isInlineRow && !vm.dictation ? undefined : 0}
                >
                  {!isInlineRow && !vm.dictation && isWeb && vm.hasWebLeadingEntrySlot && (
                    <custom-view webClass="OpenCraftNamedSlot" name="leading-entry-actions" />
                  )}
                  {!isInlineRow && !vm.dictation && vm.attachmentsEnabled !== false && (
                    <view
                      class="oc-ghost-button oc-composer-keep-focus"
                      accessibilityId="oc-composer-add"
                      accessibilityLabel={vm.addLabel}
                      accessibilityCategory="button"
                      onTap={() => {
                        triggerHaptic("light");
                        vm.onPressAdd?.();
                      }}
                      width={plusSize}
                      height={plusSize}
                      borderRadius={plusSize / 2}
                      alignItems="center"
                      justifyContent="center"
                    >
                      <Icon name="plus" size={m.touch ? 20 : 18} color={c.ink} />
                    </view>
                  )}
                  {!isInlineRow && !vm.dictation && isWeb && vm.hasWebEntrySlot && (
                    <custom-view webClass="OpenCraftNamedSlot" name="entry-actions" />
                  )}

                  {!isInlineRow && !vm.dictation && vm.executionHostLabel && (
                    <view
                      paddingLeft={7}
                      paddingRight={7}
                      minHeight={26}
                      borderRadius={7}
                      backgroundColor={c.trackSubtle}
                      justifyContent="center"
                    >
                      <label
                        value={vm.executionHostLabel}
                        font={systemMediumFont(12)}
                        color={c.muted}
                        numberOfLines={1}
                      />
                    </view>
                  )}

                  {!isInlineRow && !vm.dictation && vm.modelLabel && (
                    <view
                      class="oc-ghost-button oc-composer-keep-focus"
                      accessibilityId="oc-composer-model-trigger"
                      accessibilityLabel={vm.modelButtonAriaLabel ?? vm.modelLabel}
                      accessibilityCategory={vm.modelDisplayOnly ? "text" : "button"}
                      accessibilityStateDisabled={vm.modelDisabled}
                      onTap={
                        vm.modelDisplayOnly || vm.modelDisabled
                          ? undefined
                          : () => {
                              triggerHaptic("selection");
                              vm.onToggleModelPicker?.();
                            }
                      }
                      flexDirection="row"
                      alignItems="center"
                      gap={5}
                      minHeight={m.touch ? 32 : 28}
                      paddingLeft={8}
                      paddingRight={8}
                      borderRadius={8}
                      flexShrink={1}
                      minWidth={0}
                      opacity={vm.modelDisabled ? 0.5 : 1}
                    >
                      {vm.fastActive && <Icon name="lightning" size={13} color={c.warning} />}
                      <label
                        value={vm.modelLabel}
                        font={systemMediumFont(m.touch ? 13 : 12.5)}
                        color={c.ink}
                        numberOfLines={1}
                        flexShrink={1}
                      />
                      {vm.effortLabel && (
                        <label
                          value={vm.effortLabel}
                          font={systemFont(m.touch ? 12.5 : 12)}
                          color={c.muted}
                          numberOfLines={1}
                        />
                      )}
                      {!vm.modelDisplayOnly && <Icon name="chevronDown" size={12} color={c.muted} />}
                    </view>
                  )}

                  {!isInlineRow && !vm.dictation && vm.permissionsVisible && vm.permissionLabel && (
                    <view
                      class="oc-ghost-button oc-composer-keep-focus"
                      accessibilityId="oc-composer-permissions-trigger"
                      accessibilityLabel={vm.permissionsAriaLabel ?? vm.permissionLabel}
                      accessibilityCategory="button"
                      accessibilityStateDisabled={vm.disabled}
                      onTap={
                        vm.disabled
                          ? undefined
                          : () => {
                              triggerHaptic("selection");
                              vm.onTogglePermissions?.();
                            }
                      }
                      flexDirection="row"
                      alignItems="center"
                      gap={4}
                      minHeight={m.touch ? 32 : 28}
                      paddingLeft={7}
                      paddingRight={7}
                      borderRadius={8}
                      flexShrink={1}
                      minWidth={0}
                    >
                      <Icon name="shield" size={14} color={c.muted} />
                      <label
                        value={vm.permissionLabel}
                        font={systemMediumFont(m.touch ? 12.5 : 12)}
                        color={c.muted}
                        numberOfLines={1}
                        flexShrink={1}
                      />
                      <Icon name="chevronDown" size={12} color={c.muted} />
                    </view>
                  )}
                </view>

                <view key="controls-trailing" flexDirection="row" alignItems="center" gap={6} flexShrink={0}>
                  {!vm.dictation && vm.fastActive && compactSingleLine && (
                    <Icon key="fast-compact" name="lightning" size={15} color={c.warning} />
                  )}

                  {/* Invariant <slot name="end-actions"> mount: never detaches during press-and-hold dictation */}
                  <view
                    key="end-actions-slot-wrap"
                    width={vm.dictation ? 0 : undefined}
                    height={vm.dictation ? 0 : undefined}
                    opacity={vm.dictation ? 0 : 1}
                  >
                    {isWeb && vm.hasWebEndSlot && (
                      <custom-view key="end-slot" webClass="OpenCraftNamedSlot" name="end-actions" />
                    )}
                  </view>

                  {!vm.dictation && !compactSingleLine && vm.mentionSuggestionsEnabled && (
                    <view
                      key="mention-btn"
                      class="oc-ghost-button oc-composer-keep-focus"
                      accessibilityId="oc-composer-mention-btn"
                      accessibilityLabel={vm.mentionButtonLabel}
                      accessibilityCategory="button"
                      onTap={() => {
                        triggerHaptic("light");
                        vm.onInsertMentionTrigger?.();
                      }}
                      width={btnSize}
                      height={btnSize}
                      borderRadius={btnSize / 2}
                      alignItems="center"
                      justifyContent="center"
                    >
                      <Icon name="at" size={16} color={c.muted} />
                    </view>
                  )}

                  {!vm.dictation && vm.stopVisible && vm.primaryAction !== null && vm.primaryAction !== "stop" && (
                    <view
                      key="secondary-stop-btn"
                      class="oc-pill-button oc-composer-keep-focus"
                      accessibilityId="oc-composer-stop"
                      accessibilityLabel={vm.stopLabel}
                      accessibilityCategory="button"
                      accessibilityStateDisabled={vm.isStopping}
                      onTap={
                        vm.isStopping
                          ? undefined
                          : () => {
                              triggerHaptic("medium");
                              vm.onStopAction();
                            }
                      }
                      width={btnSize}
                      height={btnSize}
                      borderRadius={btnSize / 2}
                      backgroundColor={c.trackSoft}
                      alignItems="center"
                      justifyContent="center"
                      opacity={vm.isStopping ? 0.55 : 1}
                    >
                      <view class={vm.isStopping ? "oc-spin-ring" : undefined}>
                        <Icon name={vm.isStopping ? "spinner" : "stop"} size={14} color={c.ink} />
                      </view>
                    </view>
                  )}

                  {!vm.dictation &&
                    (primaryAction === "stop" ? (
                      <view
                        key="primary-stop-btn"
                        class="oc-pill-button oc-composer-keep-focus oc-composer-submit is-stop"
                        accessibilityId="oc-composer-primary-stop"
                        accessibilityLabel={vm.primaryActionLabel}
                        accessibilityCategory="button"
                        accessibilityStateDisabled={vm.isStopping}
                        onTap={
                          vm.isStopping
                            ? undefined
                            : () => {
                                triggerHaptic("medium");
                                vm.onStopAction();
                              }
                        }
                        width={btnSize}
                        height={btnSize}
                        borderRadius={btnSize / 2}
                        backgroundColor={c.primaryButton}
                        alignItems="center"
                        justifyContent="center"
                        opacity={vm.isStopping ? 0.55 : 1}
                      >
                        <view class={vm.isStopping ? "oc-spin-ring" : undefined}>
                          <Icon name={vm.isStopping ? "spinner" : "stop"} size={14} color={c.primaryButtonForeground} />
                        </view>
                      </view>
                    ) : (
                      <view
                        key="primary-submit-btn"
                        class="oc-pill-button oc-composer-keep-focus oc-composer-submit"
                        accessibilityId={`oc-composer-primary-${primaryAction}`}
                        accessibilityLabel={vm.primaryActionLabel}
                        accessibilityCategory="button"
                        accessibilityStateDisabled={vm.primaryDisabled}
                        onTap={
                          vm.primaryDisabled
                            ? undefined
                            : () => {
                                triggerHaptic("medium");
                                vm.onPrimaryAction();
                              }
                        }
                        width={btnSize}
                        height={btnSize}
                        borderRadius={btnSize / 2}
                        backgroundColor={vm.primaryDisabled ? c.trackSoft : c.primaryButton}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Icon
                          name="arrowUp"
                          size={m.touch ? 18 : 16}
                          color={vm.primaryDisabled ? c.disabled : c.primaryButtonForeground}
                        />
                      </view>
                    ))}
                </view>
              </view>
            </view>
          </view>
        </glass>

        <view key="navigation-slot-wrapper">
          {isWeb && vm.hasWebNavigationSlot && <custom-view webClass="OpenCraftNamedSlot" name="navigation-actions" />}
        </view>
      </view>
    </view>;
  }
}
