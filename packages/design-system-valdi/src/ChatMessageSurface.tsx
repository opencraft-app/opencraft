import { StatefulComponent } from "valdi_core/src/Component";
import {
  ChatAttachmentChipsView,
  ChatDocumentView,
  ChatMediaGridView,
  ChatQuoteCardView,
  chatDocTypography,
  type ChatValdiAttachmentChip,
  type ChatValdiDocBlock,
  type ChatValdiMediaItem,
  type ChatValdiReplyQuote,
} from "./ChatDocumentView";
import { resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import type { ValdiEmbeddedCapabilityRequest } from "./presenters/ValdiHostPorts";

export type ChatValdiMessageAppearance = "user-bubble" | "assistant-stream" | "im-incoming" | "im-outgoing";

export interface ChatValdiMessageMenuAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName;
  readonly destructive?: boolean;
}

export interface ChatValdiForwardedRecord {
  readonly id: string;
  readonly title: string;
  readonly summaryLines: readonly string[];
  readonly countLabel?: string;
}

export interface ChatValdiStatusBadge {
  readonly label: string;
  readonly tone: "neutral" | "accent" | "warning" | "danger";
}

export interface ChatMessageSurfaceProps {
  readonly id: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly streaming?: boolean;
  readonly appearance: ChatValdiMessageAppearance;
  readonly timeDividerText?: string;
  readonly senderName?: string;
  readonly senderInitial?: string;
  readonly senderAvatarUrl?: string;
  readonly senderIsBot?: boolean;
  readonly showOutgoingAvatar?: boolean;
  readonly senderBadge?: string;
  readonly scheduledBadge?: string;
  readonly slashCommandName?: string;
  readonly replyQuote?: ChatValdiReplyQuote;
  readonly forwardedRecord?: ChatValdiForwardedRecord;
  readonly blocks: readonly ChatValdiDocBlock[];
  readonly collapsible?: {
    readonly collapsed: boolean;
    readonly toggleLabel: string;
  };
  readonly mediaItems?: readonly ChatValdiMediaItem[];
  readonly attachments?: readonly ChatValdiAttachmentChip[];
  readonly statusBadge?: ChatValdiStatusBadge;
  readonly statusBadges?: readonly ChatValdiStatusBadge[];
  readonly timestampText?: string;
  readonly copyText?: string;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly forkLabel?: string;
  readonly retryLabel?: string;
  readonly menuTriggerLabel?: string;
  readonly menuOpen?: boolean;
  readonly menuActions?: readonly ChatValdiMessageMenuAction[];
  readonly hasWebEmbedSlots?: boolean;
  readonly hasActionsSlot?: boolean;
  readonly openEmbedPreviewLabel?: string;
  readonly onToggleCollapse?: () => void;
  readonly onCopy?: (text: string) => void;
  readonly onFork?: () => void;
  readonly onRetry?: () => void;
  readonly onToggleMenu?: (open: boolean) => void;
  readonly onSelectMenuAction?: (actionId: string) => void;
  readonly onOpenLink?: (href: string) => void;
  readonly onOpenReference?: (path: string) => void;
  readonly onPressMention?: (actorId: string) => void;
  readonly onOpenMedia?: (id: string) => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
  readonly onOpenEmbeddedCapability?: (request: ValdiEmbeddedCapabilityRequest) => void;
  readonly onOpenAttachment?: (id: string, target?: string | null) => void;
  readonly onOpenForwardedRecord?: (id: string) => void;
  readonly onPressReplyQuote?: () => void;
  readonly onLongPress?: () => void;
  readonly onHaptic?: (style: string) => void;
}

type State = {
  copiedKey: string | null;
};

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

/**
 * Reusable Atomic L1 Chat Message Surface.
 * Powers both ordinary 1v1/group IM timelines (`im-incoming`, `im-outgoing`)
 * and Agent Conversation messages (`user-bubble`, `assistant-stream`).
 */
export class ChatMessageSurface extends StatefulComponent<ChatMessageSurfaceProps, State> {
  state: State = { copiedKey: null };
  private copyResetTimer: ReturnType<typeof setTimeout> | null = null;

  onCreate(): void {
    this.syncEnvironment();
  }

  onViewModelUpdate(): void {
    this.syncEnvironment();
  }

  onDestroy(): void {
    if (this.copyResetTimer !== null) {
      clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
  }

  private syncEnvironment(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  private handleCopy = (text: string, key: string): void => {
    this.viewModel.onCopy?.(text);
    this.setState({ copiedKey: key });
    if (this.copyResetTimer !== null) clearTimeout(this.copyResetTimer);
    this.copyResetTimer = setTimeout(() => {
      this.copyResetTimer = null;
      this.setState({ copiedKey: null });
    }, 1600);
  };

  private renderForwardedRecord(): void {
    const vm = this.viewModel;
    const rec = vm.forwardedRecord;
    if (!rec) return;
    const { touch, c } = resolveEnvironment(this);
    const tokens = chatDocTypography(touch);

    <view
      width="100%"
      maxWidth={340}
      padding={10}
      gap={5}
      borderRadius={12}
      backgroundColor={c.surface}
      borderWidth={0.5}
      borderColor={c.border}
      accessibilityId={`oc-forwarded-${rec.id}`}
      accessibilityCategory={vm.onOpenForwardedRecord ? "button" : undefined}
      onTap={
        vm.onOpenForwardedRecord
          ? () => {
              triggerHaptic("light");
              vm.onOpenForwardedRecord?.(rec.id);
            }
          : undefined
      }
    >
      <view flexDirection="row" alignItems="center" gap={6}>
        <Icon name="layers" size={14} color={c.accent} />
        <label value={rec.title} font={tokens.fonts.control} color={c.ink} numberOfLines={1} flexShrink={1} />
      </view>
      {rec.summaryLines.slice(0, 4).forEach((line, idx) => {
        <label key={`fwd-${idx}`} value={line} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />;
      })}
      {rec.countLabel && (
        <view paddingTop={4} borderColor={c.border}>
          <label value={rec.countLabel} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} />
        </view>
      )}
    </view>;
  }

  private renderStatusBadges(): void {
    const badges = this.viewModel.statusBadges ?? (this.viewModel.statusBadge ? [this.viewModel.statusBadge] : []);
    if (badges.length === 0) return;
    const { touch, c } = resolveEnvironment(this);
    const tokens = chatDocTypography(touch);

    {
      badges.forEach((badge, idx) => {
        const fg =
          badge.tone === "danger"
            ? c.danger
            : badge.tone === "warning"
              ? c.warning
              : badge.tone === "accent"
                ? c.accent
                : c.muted;
        const bg =
          badge.tone === "danger"
            ? c.dangerSurface
            : badge.tone === "warning"
              ? c.warningSurface
              : badge.tone === "accent"
                ? c.accentSoft
                : c.trackSoft;

        <view
          key={`status-${idx}`}
          paddingLeft={7}
          paddingRight={7}
          paddingTop={2}
          paddingBottom={2}
          borderRadius={999}
          backgroundColor={bg}
          accessibilityId={idx === 0 ? `oc-msg-status-${this.viewModel.id}` : undefined}
        >
          <label value={badge.label} font={tokens.fonts.meta} color={fg} numberOfLines={1} />
        </view>;
      });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const { touch, c } = resolveEnvironment(this);
    const tokens = chatDocTypography(touch);
    const isCollapsed = Boolean(vm.collapsible?.collapsed);
    const visibleBlocks = isCollapsed ? vm.blocks.slice(0, 4) : vm.blocks;

    if (vm.appearance === "assistant-stream") {
      const hasFooterActions =
        Boolean(vm.copyText && vm.onCopy) ||
        Boolean(vm.forkLabel && vm.onFork) ||
        Boolean(vm.retryLabel && vm.onRetry) ||
        Boolean(vm.timestampText) ||
        Boolean(isWeb && vm.hasActionsSlot);

      <view width="100%" gap={8} accessibilityId={`oc-valdi-msg-${vm.id}`}>
        <ChatDocumentView
          blocks={visibleBlocks}
          dark={vm.dark}
          touch={vm.touch}
          streaming={vm.streaming}
          copiedKey={this.state.copiedKey}
          copyLabel={vm.copyLabel}
          copiedLabel={vm.copiedLabel}
          hasWebEmbedSlots={vm.hasWebEmbedSlots}
          openEmbedPreviewLabel={vm.openEmbedPreviewLabel}
          onOpenLink={vm.onOpenLink}
          onOpenReference={vm.onOpenReference}
          onPressMention={vm.onPressMention}
          onCopyText={vm.onCopy ? this.handleCopy : undefined}
          onOpenImage={vm.onOpenImage}
          onOpenEmbeddedCapability={vm.onOpenEmbeddedCapability}
        />

        {hasFooterActions && (
          <view
            flexDirection="row"
            alignItems="center"
            flexWrap="wrap"
            gap={4}
            paddingTop={2}
            accessibilityId={`oc-valdi-assistant-actions-${vm.id}`}
          >
            {isWeb && vm.hasActionsSlot && <custom-view webClass="OpenCraftNamedSlot" name="assistant-actions" />}
            {vm.copyText && vm.onCopy && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-msg-copy-${vm.id}`}
                accessibilityLabel={this.state.copiedKey === "message" ? vm.copiedLabel : vm.copyLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  this.handleCopy(vm.copyText!, "message");
                }}
                width={28}
                height={28}
                borderRadius={7}
                alignItems="center"
                justifyContent="center"
              >
                <Icon
                  name={this.state.copiedKey === "message" ? "check" : "copy"}
                  size={14}
                  color={this.state.copiedKey === "message" ? c.success : c.muted}
                />
              </view>
            )}
            {vm.forkLabel && vm.onFork && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-msg-fork-${vm.id}`}
                accessibilityLabel={vm.forkLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("light");
                  vm.onFork?.();
                }}
                width={28}
                height={28}
                borderRadius={7}
                alignItems="center"
                justifyContent="center"
              >
                <Icon name="fork" size={14} color={c.muted} />
              </view>
            )}
            {vm.retryLabel && vm.onRetry && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-msg-retry-${vm.id}`}
                accessibilityLabel={vm.retryLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("light");
                  vm.onRetry?.();
                }}
                width={28}
                height={28}
                borderRadius={7}
                alignItems="center"
                justifyContent="center"
              >
                <Icon name="refresh" size={14} color={c.muted} />
              </view>
            )}
            {vm.timestampText && (
              <view paddingLeft={4}>
                <label value={vm.timestampText} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} />
              </view>
            )}
          </view>
        )}
      </view>;
      return;
    }

    const isOutgoing = vm.appearance === "user-bubble" || vm.appearance === "im-outgoing";
    const hasAvatarIdentity = Boolean(vm.senderAvatarUrl || vm.senderInitial || vm.senderIsBot);
    const showLeadingAvatar = vm.appearance === "im-incoming" && hasAvatarIdentity;
    const showTrailingAvatar = vm.appearance === "im-outgoing" && Boolean(vm.showOutgoingAvatar) && hasAvatarIdentity;
    const hasMenu = Boolean(vm.menuActions && vm.menuActions.length > 0 && vm.onToggleMenu);
    const bubbleBg = vm.appearance === "im-outgoing" ? c.accentSoft : c.recessed;

    <view width="100%" gap={8} accessibilityId={`oc-valdi-msg-${vm.id}`}>
      {vm.timeDividerText && (
        <view
          width="100%"
          alignItems="center"
          paddingTop={6}
          paddingBottom={2}
          accessibilityId={`oc-msg-time-divider-${vm.id}`}
        >
          <label value={vm.timeDividerText} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} />
        </view>
      )}

      <view
        width="100%"
        flexDirection="row"
        justifyContent={isOutgoing ? "flex-end" : "flex-start"}
        alignItems="flex-start"
        gap={10}
      >
        {showLeadingAvatar && (
          <view
            width={32}
            height={32}
            borderRadius={16}
            backgroundColor={vm.senderIsBot ? c.accentSoft : c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
            slowClipping={true}
            flexShrink={0}
          >
            {vm.senderAvatarUrl ? (
              <image src={vm.senderAvatarUrl} width="100%" height="100%" objectFit="cover" borderRadius={16} />
            ) : vm.senderIsBot ? (
              <Icon name="bot" size={16} color={c.accent} />
            ) : (
              <label value={vm.senderInitial ?? "?"} font={tokens.fonts.control} color={c.ink} />
            )}
          </view>
        )}

        <view maxWidth={isOutgoing ? "84%" : "88%"} alignItems={isOutgoing ? "flex-end" : "flex-start"} gap={4}>
          {(vm.senderName || vm.senderBadge || (!isOutgoing && vm.timestampText) || (!isOutgoing && hasMenu)) && (
            <view flexDirection="row" alignItems="center" gap={6} paddingLeft={4} paddingRight={4}>
              {vm.senderName && (
                <label value={vm.senderName} font={tokens.fonts.control} color={c.muted} numberOfLines={1} />
              )}
              {vm.senderBadge && (
                <view
                  paddingLeft={5}
                  paddingRight={5}
                  paddingTop={1}
                  paddingBottom={1}
                  borderRadius={5}
                  backgroundColor={c.accentSoft}
                >
                  <label value={vm.senderBadge} font={tokens.fonts.meta} color={c.accent} numberOfLines={1} />
                </view>
              )}
              {!isOutgoing && vm.timestampText && (
                <label value={vm.timestampText} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} />
              )}
              {!isOutgoing && hasMenu && this.renderMessageMenu(false)}
            </view>
          )}

          {vm.mediaItems && vm.mediaItems.length > 0 && (
            <ChatMediaGridView items={vm.mediaItems} dark={vm.dark} touch={vm.touch} onOpenMedia={vm.onOpenMedia} />
          )}

          {vm.attachments && vm.attachments.length > 0 && (
            <ChatAttachmentChipsView
              items={vm.attachments}
              dark={vm.dark}
              touch={vm.touch}
              onOpenAttachment={vm.onOpenAttachment}
            />
          )}

          {(vm.replyQuote ||
            vm.blocks.length > 0 ||
            vm.forwardedRecord ||
            vm.scheduledBadge ||
            vm.slashCommandName) && (
            <view
              onLongPress={
                vm.onLongPress
                  ? () => {
                      triggerHaptic("medium");
                      vm.onLongPress?.();
                    }
                  : hasMenu
                    ? () => {
                        triggerHaptic("medium");
                        vm.onToggleMenu?.(true);
                      }
                    : undefined
              }
              borderRadius={18}
              backgroundColor={bubbleBg}
              borderWidth={0.5}
              borderColor={c.border}
              paddingTop={10}
              paddingBottom={10}
              paddingLeft={14}
              paddingRight={14}
              gap={8}
              maxWidth="100%"
              maxHeight={isCollapsed ? 360 : undefined}
              slowClipping={isCollapsed ? true : undefined}
            >
              {vm.scheduledBadge && (
                <view flexDirection="row" alignItems="center" gap={5}>
                  <Icon name="clock" size={13} color={c.accent} />
                  <label value={vm.scheduledBadge} font={tokens.fonts.meta} color={c.accent} numberOfLines={1} />
                </view>
              )}

              {vm.replyQuote && (
                <ChatQuoteCardView
                  author={vm.replyQuote.author}
                  preview={vm.replyQuote.preview}
                  dark={vm.dark}
                  touch={vm.touch}
                  onPress={vm.onPressReplyQuote}
                />
              )}

              {vm.slashCommandName && (
                <view
                  flexDirection="row"
                  alignItems="center"
                  alignSelf="flex-start"
                  gap={5}
                  paddingLeft={8}
                  paddingRight={9}
                  paddingTop={3}
                  paddingBottom={3}
                  borderRadius={999}
                  backgroundColor={c.accentSoft}
                  accessibilityId={`oc-msg-slash-${vm.id}`}
                >
                  <Icon name="lightning" size={12} color={c.accent} />
                  <label
                    class="oc-mono"
                    value={vm.slashCommandName}
                    font={tokens.fonts.codeBold}
                    color={c.accent}
                    numberOfLines={1}
                  />
                </view>
              )}

              {visibleBlocks.length > 0 && (
                <ChatDocumentView
                  blocks={visibleBlocks}
                  dark={vm.dark}
                  touch={vm.touch}
                  copiedKey={this.state.copiedKey}
                  copyLabel={vm.copyLabel}
                  copiedLabel={vm.copiedLabel}
                  hasWebEmbedSlots={vm.hasWebEmbedSlots}
                  onOpenLink={vm.onOpenLink}
                  onOpenReference={vm.onOpenReference}
                  onPressMention={vm.onPressMention}
                  onCopyText={vm.onCopy ? this.handleCopy : undefined}
                  onOpenImage={vm.onOpenImage}
                />
              )}

              {this.renderForwardedRecord()}

              {vm.collapsible && vm.onToggleCollapse && (
                <view
                  class="oc-ghost-button"
                  accessibilityId={`oc-msg-collapse-${vm.id}`}
                  accessibilityLabel={vm.collapsible.toggleLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("selection");
                    vm.onToggleCollapse?.();
                  }}
                  flexDirection="row"
                  alignItems="center"
                  alignSelf="flex-start"
                  gap={4}
                  paddingTop={2}
                  paddingBottom={2}
                  paddingLeft={4}
                  paddingRight={6}
                  borderRadius={6}
                >
                  <label value={vm.collapsible.toggleLabel} font={tokens.fonts.meta} color={c.accent} />
                  <Icon name={vm.collapsible.collapsed ? "chevronDown" : "chevronUp"} size={12} color={c.accent} />
                </view>
              )}
            </view>
          )}

          {(Boolean(vm.statusBadges?.length) ||
            Boolean(vm.statusBadge) ||
            (isOutgoing && Boolean(vm.timestampText)) ||
            (isOutgoing && hasMenu) ||
            Boolean(vm.copyText && vm.onCopy)) && (
            <view flexDirection="row" alignItems="center" flexWrap="wrap" gap={6} paddingLeft={4} paddingRight={4}>
              {this.renderStatusBadges()}
              {isOutgoing && vm.timestampText && (
                <label value={vm.timestampText} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} />
              )}
              {isOutgoing && hasMenu && this.renderMessageMenu(true)}
              {vm.copyText && vm.onCopy && (
                <view
                  class="oc-ghost-button"
                  accessibilityId={`oc-msg-copy-${vm.id}`}
                  accessibilityLabel={this.state.copiedKey === "message" ? vm.copiedLabel : vm.copyLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("selection");
                    this.handleCopy(vm.copyText!, "message");
                  }}
                  width={touch ? 28 : 24}
                  height={touch ? 28 : 24}
                  borderRadius={6}
                  alignItems="center"
                  justifyContent="center"
                >
                  <Icon
                    name={this.state.copiedKey === "message" ? "check" : "copy"}
                    size={touch ? 15 : 13}
                    color={this.state.copiedKey === "message" ? c.success : c.muted}
                  />
                </view>
              )}
            </view>
          )}

          {!isOutgoing && hasMenu && !vm.senderName && !vm.senderBadge && !vm.timestampText && (
            <view flexDirection="row" alignItems="center" paddingLeft={4}>
              {this.renderMessageMenu(false)}
            </view>
          )}
        </view>

        {showTrailingAvatar && (
          <view
            width={32}
            height={32}
            borderRadius={16}
            backgroundColor={vm.senderIsBot ? c.accentSoft : c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
            slowClipping={true}
            flexShrink={0}
          >
            {vm.senderAvatarUrl ? (
              <image src={vm.senderAvatarUrl} width="100%" height="100%" objectFit="cover" borderRadius={16} />
            ) : vm.senderIsBot ? (
              <Icon name="bot" size={16} color={c.accent} />
            ) : (
              <label value={vm.senderInitial ?? "?"} font={tokens.fonts.control} color={c.ink} />
            )}
          </view>
        )}
      </view>
    </view>;
  }

  private renderMessageMenu(alignRight: boolean): void {
    const vm = this.viewModel;
    if (!vm.menuActions || vm.menuActions.length === 0 || !vm.onToggleMenu) return;
    const { touch, c } = resolveEnvironment(this);
    const tokens = chatDocTypography(touch);
    const btnSize = touch ? 28 : 22;

    <view position="relative">
      <view
        class="oc-ghost-button oc-select-trigger oc-disclosure-toggle"
        accessibilityId={`oc-msg-menu-trigger-${vm.id}`}
        accessibilityLabel={vm.menuTriggerLabel}
        accessibilityStateSelected={Boolean(vm.menuOpen)}
        accessibilityCategory="button"
        onTap={() => {
          triggerHaptic("selection");
          vm.onToggleMenu?.(!vm.menuOpen);
        }}
        width={btnSize}
        height={btnSize}
        borderRadius={6}
        alignItems="center"
        justifyContent="center"
      >
        <Icon name="more" size={13} color={vm.menuOpen ? c.ink : c.muted} />
      </view>

      {vm.menuOpen && (
        <glass
          class="oc-select-menu"
          position="absolute"
          top={alignRight ? undefined : -2}
          bottom={alignRight ? btnSize + 6 : undefined}
          left={alignRight ? undefined : btnSize + 6}
          right={alignRight ? 0 : undefined}
          minWidth={176}
          padding={5}
          gap={2}
          borderRadius={13}
          glassStyle="regular"
          backgroundColor={c.alert}
          glassTintColor={c.alert}
          borderWidth={0.5}
          borderColor={c.glassBorder}
          boxShadow={vm.dark ? "complex 0 10 28 rgba(0, 0, 0, 0.44)" : "complex 0 8 24 rgba(24, 24, 28, 0.13)"}
          zIndex={80}
          accessibilityId={`oc-msg-menu-${vm.id}`}
        >
          {vm.menuActions.forEach((act) => {
            <view
              key={act.id}
              class="oc-ghost-button"
              accessibilityId={`oc-msg-menu-item-${vm.id}-${act.id}`}
              accessibilityLabel={act.label}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("light");
                vm.onToggleMenu?.(false);
                vm.onSelectMenuAction?.(act.id);
              }}
              flexDirection="row"
              alignItems="center"
              gap={8}
              minHeight={vm.touch ? 38 : 30}
              paddingLeft={10}
              paddingRight={10}
              borderRadius={7}
            >
              {act.icon && <Icon name={act.icon} size={14} color={act.destructive ? c.danger : c.muted} />}
              <label
                value={act.label}
                font={tokens.fonts.control}
                color={act.destructive ? c.danger : c.ink}
                numberOfLines={1}
              />
            </view>;
          })}
        </glass>
      )}
    </view>;
  }
}
