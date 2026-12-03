import { Component, StatefulComponent } from "valdi_core/src/Component";
import { chatDocTypography } from "./ChatDocumentView";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { themeColors, themeMetrics } from "./tokens";

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

// ---------------------------------------------------------------------------
// 1. Completed Assistant Turn Action Bar (`ChatTurnActionsSurface`)
// ---------------------------------------------------------------------------

export interface ChatValdiHookStatRow {
  readonly id: string;
  readonly name: string;
  readonly statusLabel: string;
  readonly durationLabel?: string;
  readonly failed?: boolean;
}

export interface ChatTurnActionsSurfaceProps {
  readonly id: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  /** False while streaming: reserves height without revealing completed affordances. */
  readonly visible: boolean;
  readonly reserveSpace?: boolean;
  readonly hasContributedSlot?: boolean;
  readonly canCopy?: boolean;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly showQuote?: boolean;
  readonly quoteLabel?: string;
  readonly showFork?: boolean;
  readonly forkDisabled?: boolean;
  readonly forkBusy?: boolean;
  readonly forkLabel: string;
  readonly forkError?: string | null;
  readonly showRetry?: boolean;
  readonly retryLabel: string;
  readonly showHookStats?: boolean;
  readonly hookBusy?: boolean;
  readonly hookLabel: string;
  readonly hookSummaryTitle?: string;
  readonly hookRows?: readonly ChatValdiHookStatRow[];
  readonly timestampText?: string | null;
  readonly timestampTooltip?: string;
  readonly onCopy?: () => void;
  readonly onQuote?: () => void;
  readonly onFork?: () => void;
  readonly onRetry?: () => void;
  readonly onInspectHooks?: () => void;
  readonly onHaptic?: (style: string) => void;
}

type TurnActionsState = {
  copied: boolean;
  hooksOpen: boolean;
};

export class ChatTurnActionsSurface extends StatefulComponent<
  ChatTurnActionsSurfaceProps,
  TurnActionsState
> {
  state: TurnActionsState = { copied: false, hooksOpen: false };
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  onCreate(): void {
    this.syncEnv();
  }

  onViewModelUpdate(): void {
    this.syncEnv();
  }

  onDestroy(): void {
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  private syncEnv(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
  }

  private handleCopy = (): void => {
    this.viewModel.onCopy?.();
    this.setState({ copied: true });
    if (this.copyTimer !== null) clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => {
      this.copyTimer = null;
      this.setState({ copied: false });
    }, 1600);
  };

  onRender(): void {
    const vm = this.viewModel;
    const { touch, c, m } = resolveEnvironment(this);
    const tokens = chatDocTypography(touch);
    const hitSize = m.touch ? 32 : 28;
    const iconSize = m.touch ? 16 : 14.5;

    if (!vm.visible && !vm.reserveSpace) {
      <view width="100%" height={0} />;
      return;
    }

    <view
      width="100%"
      minHeight={hitSize}
      opacity={vm.visible ? 1 : 0}
      touchEnabled={vm.visible}
      accessibilityId={`oc-valdi-turn-actions-${vm.id}`}
      accessibilityNavigation={vm.visible ? undefined : "ignored"}
      gap={6}
    >
      <view flexDirection="row" alignItems="center" flexWrap="wrap" gap={4}>
        {vm.visible && isWeb && vm.hasContributedSlot && (
          <custom-view webClass="OpenCraftNamedSlot" name="contributed-actions" />
        )}

        {vm.visible && vm.canCopy && vm.onCopy && (
          <view
            class="oc-ghost-button"
            accessibilityId={`oc-turn-copy-${vm.id}`}
            accessibilityLabel={this.state.copied ? vm.copiedLabel : vm.copyLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("selection");
              this.handleCopy();
            }}
            width={hitSize}
            height={hitSize}
            borderRadius={7}
            alignItems="center"
            justifyContent="center"
          >
            <Icon
              name={this.state.copied ? "check" : "copy"}
              size={iconSize}
              color={this.state.copied ? c.success : c.muted}
            />
          </view>
        )}

        {vm.visible && vm.showQuote && vm.quoteLabel && vm.onQuote && (
          <view
            class="oc-ghost-button"
            accessibilityId={`oc-turn-quote-${vm.id}`}
            accessibilityLabel={vm.quoteLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("selection");
              vm.onQuote?.();
            }}
            width={hitSize}
            height={hitSize}
            borderRadius={7}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="reply" size={iconSize} color={c.muted} />
          </view>
        )}

        {vm.visible && vm.showFork && (
          <view
            class="oc-ghost-button"
            accessibilityId={`oc-turn-fork-${vm.id}`}
            accessibilityLabel={vm.forkLabel}
            accessibilityCategory="button"
            accessibilityStateDisabled={Boolean(vm.forkBusy || vm.forkDisabled || !vm.onFork)}
            onTap={
              !vm.forkBusy && !vm.forkDisabled && vm.onFork
                ? () => {
                    triggerHaptic("light");
                    vm.onFork?.();
                  }
                : undefined
            }
            width={hitSize}
            height={hitSize}
            borderRadius={7}
            alignItems="center"
            justifyContent="center"
            opacity={vm.forkDisabled ? 0.45 : 1}
          >
            <view class={vm.forkBusy ? "oc-spin-ring" : undefined}>
              <Icon
                name={vm.forkBusy ? "spinner" : "fork"}
                size={iconSize}
                color={c.muted}
              />
            </view>
          </view>
        )}

        {vm.visible && vm.showRetry && vm.onRetry && (
          <view
            class="oc-ghost-button"
            accessibilityId={`oc-turn-retry-${vm.id}`}
            accessibilityLabel={vm.retryLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("light");
              vm.onRetry?.();
            }}
            width={hitSize}
            height={hitSize}
            borderRadius={7}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="refresh" size={iconSize} color={c.muted} />
          </view>
        )}

        {vm.visible && vm.showHookStats && (
          <view position="relative">
            <view
              class="oc-ghost-button oc-select-trigger oc-disclosure-toggle"
              accessibilityId={`oc-turn-hooks-${vm.id}`}
              accessibilityLabel={vm.hookLabel}
              accessibilityStateSelected={this.state.hooksOpen}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("selection");
                const next = !this.state.hooksOpen;
                this.setState({ hooksOpen: next });
                if (next) vm.onInspectHooks?.();
              }}
              width={hitSize}
              height={hitSize}
              borderRadius={7}
              alignItems="center"
              justifyContent="center"
            >
              <Icon name="hook" size={iconSize} color={this.state.hooksOpen ? c.accent : c.muted} />
            </view>

            {this.state.hooksOpen && (
              <view
                class="oc-select-menu"
                position="absolute"
                bottom={hitSize + 6}
                left={0}
                minWidth={220}
                maxWidth={300}
                padding={10}
                gap={6}
                borderRadius={11}
                backgroundColor={c.surface}
                borderWidth={0.5}
                borderColor={c.border}
                boxShadow={
                  vm.dark
                    ? "complex 0 8 24 rgba(0, 0, 0, 0.42)"
                    : "complex 0 8 24 rgba(24, 24, 28, 0.12)"
                }
                zIndex={40}
                accessibilityId={`oc-turn-hooks-menu-${vm.id}`}
              >
                {vm.hookSummaryTitle && (
                  <label value={vm.hookSummaryTitle} font={tokens.fonts.control} color={c.ink} numberOfLines={1} />
                )}
                {vm.hookRows && vm.hookRows.length > 0 ? (
                  <view gap={4}>
                    {vm.hookRows.forEach((row) => {
                      <view key={row.id} flexDirection="row" alignItems="center" justifyContent="space-between" gap={8}>
                        <view flexDirection="row" alignItems="center" gap={5} flexShrink={1} minWidth={0}>
                          <Icon
                            name={row.failed ? "warning" : "check"}
                            size={12}
                            color={row.failed ? c.danger : c.success}
                          />
                          <label value={row.name} font={tokens.fonts.meta} color={c.ink} numberOfLines={1} flexShrink={1} />
                        </view>
                        <label
                          class="oc-mono"
                          value={row.durationLabel ? `${row.statusLabel} · ${row.durationLabel}` : row.statusLabel}
                          font={tokens.fonts.meta}
                          color={row.failed ? c.danger : c.muted}
                          numberOfLines={1}
                        />
                      </view>;
                    })}
                  </view>
                ) : (
                  <label value={vm.hookLabel} font={tokens.fonts.meta} color={c.muted} numberOfLines={2} />
                )}
              </view>
            )}
          </view>
        )}

        {vm.visible && vm.timestampText && (
          <view paddingLeft={4} paddingRight={4} accessibilityId={`oc-turn-time-${vm.id}`}>
            <label value={vm.timestampText} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} />
          </view>
        )}

        {vm.visible && vm.forkError && (
          <view
            flexDirection="row"
            alignItems="center"
            gap={4}
            paddingLeft={7}
            paddingRight={8}
            paddingTop={2}
            paddingBottom={2}
            borderRadius={6}
            backgroundColor={c.dangerSurface}
            accessibilityStateLiveRegion={true}
          >
            <Icon name="warning" size={12} color={c.danger} />
            <label value={vm.forkError} font={tokens.fonts.meta} color={c.danger} numberOfLines={1} />
          </view>
        )}
      </view>
    </view>;
  }
}

// ---------------------------------------------------------------------------
// 2. Floating Scroll-to-Bottom Pill (`ChatScrollToBottomSurface`)
// ---------------------------------------------------------------------------

export interface ChatScrollToBottomSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly show: boolean;
  readonly label: string;
  readonly showWorkingDots?: boolean;
  readonly onPress: () => void;
  readonly onHaptic?: (style: string) => void;
}

export class ChatScrollToBottomSurface extends Component<ChatScrollToBottomSurfaceProps> {
  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const { dark, c, m } = resolveEnvironment(this);
    const size = m.touch ? 38 : 34;

    if (!vm.show) {
      <view width={0} height={0} opacity={0} touchEnabled={false} accessibilityNavigation="ignored" />;
      return;
    }

    <view
      class="oc-pill-button"
      accessibilityId="oc-valdi-scroll-bottom"
      accessibilityLabel={vm.label}
      accessibilityCategory="button"
      onTap={() => {
        triggerHaptic("light");
        vm.onPress();
      }}
      width={size}
      height={size}
      borderRadius={size / 2}
      backgroundColor={c.surface}
      borderWidth={0.5}
      borderColor={c.border}
      boxShadow={
        vm.dark
          ? "complex 0 6 18 rgba(0, 0, 0, 0.36)"
          : "complex 0 5 16 rgba(24, 24, 28, 0.11)"
      }
      alignItems="center"
      justifyContent="center"
    >
      {vm.showWorkingDots ? (
        <view class="oc-goal-pulse" flexDirection="row" alignItems="center" gap={3.5} accessibilityNavigation="ignored">
          <view width={4.5} height={4.5} borderRadius={2.5} backgroundColor={c.ink} />
          <view width={4.5} height={4.5} borderRadius={2.5} backgroundColor={c.ink} opacity={0.75} />
          <view width={4.5} height={4.5} borderRadius={2.5} backgroundColor={c.ink} opacity={0.5} />
        </view>
      ) : (
        <Icon name="arrowDown" size={17} color={c.ink} />
      )}
    </view>;
  }
}

// ---------------------------------------------------------------------------
// 3. Standalone Reply Banner (`ChatReplyBannerSurface`, used when Composer=web)
// ---------------------------------------------------------------------------

export interface ChatReplyBannerSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly authorLabel: string;
  readonly preview: string;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
  readonly onHaptic?: (style: string) => void;
}

export class ChatReplyBannerSurface extends Component<ChatReplyBannerSurfaceProps> {
  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);

    <view
      width="100%"
      flexDirection="row"
      alignItems="center"
      justifyContent="space-between"
      gap={8}
      paddingTop={6}
      paddingBottom={6}
      paddingLeft={10}
      paddingRight={6}
      borderRadius={10}
      backgroundColor={c.recessed}
      borderWidth={0.5}
      borderColor={c.border}
      accessibilityId="oc-valdi-reply-banner"
    >
      <view flexDirection="row" alignItems="stretch" gap={8} flexGrow={1} flexShrink={1} minWidth={0}>
        <view width={3} borderRadius={2} backgroundColor={c.accent} flexShrink={0} />
        <view gap={1} flexGrow={1} flexShrink={1} minWidth={0}>
          <label value={vm.authorLabel} font={tokens.fonts.control} color={c.accent} numberOfLines={1} />
          <label value={vm.preview} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />
        </view>
      </view>
      <view
        class="oc-ghost-button"
        accessibilityId="oc-reply-banner-cancel"
        accessibilityLabel={vm.cancelLabel}
        accessibilityCategory="button"
        onTap={() => {
          triggerHaptic("selection");
          vm.onCancel();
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
    </view>;
  }
}

// ---------------------------------------------------------------------------
// 4. IM Conversation Header (`ImChannelHeaderSurface`)
// ---------------------------------------------------------------------------

export interface ImValdiAvatarMember {
  readonly id: string;
  readonly initial: string;
  readonly avatarUrl?: string | null;
  readonly isBot?: boolean;
}

export interface ImChannelHeaderSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly avatarMembers: readonly ImValdiAvatarMember[];
  readonly assistantOnline?: boolean;
  readonly assistantOnlineLabel?: string;
  readonly statusText?: string | null;
  readonly crewDeskLabel?: string | null;
  readonly latestMessagesLabel?: string | null;
  readonly groupMembersLabel?: string | null;
  readonly moreOptionsLabel?: string | null;
  readonly settingsMenuLabel?: string | null;
  readonly onOpenCrewDesk?: () => void;
  readonly onJumpLatestMessages?: () => void;
  readonly onOpenGroupMembers?: () => void;
  readonly onOpenAssistantSettings?: () => void;
  readonly onHaptic?: (style: string) => void;
}

type ImHeaderState = {
  moreOpen: boolean;
};

export class ImChannelHeaderSurface extends StatefulComponent<
  ImChannelHeaderSurfaceProps,
  ImHeaderState
> {
  state: ImHeaderState = { moreOpen: false };

  private renderAvatarCluster(): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);
    const members = vm.avatarMembers;

    if (members.length <= 1) {
      const first = members[0];
      <view position="relative" width={32} height={32} flexShrink={0}>
        <view
          width={32}
          height={32}
          borderRadius={16}
          backgroundColor={first?.isBot ? c.accentSoft : c.recessed}
          borderWidth={0.5}
          borderColor={c.border}
          alignItems="center"
          justifyContent="center"
          slowClipping={true}
        >
          {first?.avatarUrl ? (
            <image src={first.avatarUrl} width="100%" height="100%" objectFit="cover" borderRadius={16} />
          ) : first?.isBot ? (
            <Icon name="bot" size={16} color={c.accent} />
          ) : (
            <label value={first?.initial ?? "?"} font={tokens.fonts.control} color={c.ink} />
          )}
        </view>
        {vm.assistantOnline && (
          <view
            position="absolute"
            right={-1}
            bottom={-1}
            width={10}
            height={10}
            borderRadius={5}
            backgroundColor={c.success}
            borderWidth={1.5}
            borderColor={c.surface}
            accessibilityLabel={vm.assistantOnlineLabel}
          />
        )}
      </view>;
      return;
    }

    const slice = members.slice(0, 4);
    <view
      width={34}
      height={34}
      borderRadius={10}
      backgroundColor={c.recessed}
      borderWidth={0.5}
      borderColor={c.border}
      padding={2}
      flexDirection="row"
      flexWrap="wrap"
      alignItems="center"
      justifyContent="center"
      gap={2}
      flexShrink={0}
      accessibilityNavigation="ignored"
    >
      {slice.forEach((m) => {
        <view
          key={m.id}
          width={13}
          height={13}
          borderRadius={6.5}
          backgroundColor={m.isBot ? c.accentSoft : c.surface}
          alignItems="center"
          justifyContent="center"
          slowClipping={true}
        >
          {m.avatarUrl ? (
            <image src={m.avatarUrl} width="100%" height="100%" objectFit="cover" borderRadius={6.5} />
          ) : m.isBot ? (
            <Icon name="bot" size={8} color={c.accent} />
          ) : (
            <label value={m.initial} font={tokens.fonts.meta} color={c.ink} numberOfLines={1} />
          )}
        </view>;
      })}
    </view>;
  }

  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const { touch, c, m } = resolveEnvironment(this);
    const tokens = chatDocTypography(touch);
    const btnH = m.touch ? 34 : 30;

    <view
      width="100%"
      flexDirection="row"
      alignItems="center"
      justifyContent="space-between"
      gap={10}
      minHeight={m.touch ? 48 : 44}
      paddingLeft={14}
      paddingRight={12}
      paddingTop={6}
      paddingBottom={6}
      accessibilityId="oc-valdi-im-header"
    >
      <view flexDirection="row" alignItems="center" gap={10} flexGrow={1} flexShrink={1} minWidth={0}>
        {this.renderAvatarCluster()}
        <label
          value={vm.title}
          font={tokens.fonts.h3}
          color={c.ink}
          numberOfLines={1}
          flexShrink={1}
          accessibilityCategory="header"
        />
      </view>

      <view flexDirection="row" alignItems="center" gap={6} flexShrink={0}>
        {vm.statusText && (
          <label value={vm.statusText} font={tokens.fonts.meta} color={c.warning} numberOfLines={1} />
        )}

        {vm.crewDeskLabel && vm.onOpenCrewDesk && (
          <view
            class="oc-ghost-button"
            accessibilityId="oc-im-header-desk"
            accessibilityLabel={vm.crewDeskLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("light");
              vm.onOpenCrewDesk?.();
            }}
            flexDirection="row"
            alignItems="center"
            gap={5}
            height={btnH}
            paddingLeft={10}
            paddingRight={10}
            borderRadius={8}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
          >
            <Icon name="laptop" size={14} color={c.ink} />
            <label value={vm.crewDeskLabel} font={tokens.fonts.control} color={c.ink} numberOfLines={1} />
          </view>
        )}

        {vm.latestMessagesLabel && vm.onJumpLatestMessages && (
          <view
            class="oc-ghost-button"
            accessibilityId="oc-im-header-latest"
            accessibilityLabel={vm.latestMessagesLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("light");
              vm.onJumpLatestMessages?.();
            }}
            height={btnH}
            paddingLeft={10}
            paddingRight={10}
            borderRadius={8}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <label value={vm.latestMessagesLabel} font={tokens.fonts.control} color={c.ink} numberOfLines={1} />
          </view>
        )}

        {vm.groupMembersLabel && vm.onOpenGroupMembers && (
          <view
            class="oc-ghost-button"
            accessibilityId="oc-im-header-members"
            accessibilityLabel={vm.groupMembersLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("light");
              vm.onOpenGroupMembers?.();
            }}
            width={btnH}
            height={btnH}
            borderRadius={8}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="users" size={16} color={c.ink} />
          </view>
        )}

        {vm.moreOptionsLabel && vm.settingsMenuLabel && vm.onOpenAssistantSettings && (
          <view position="relative">
            <view
              class="oc-ghost-button oc-select-trigger oc-disclosure-toggle"
              accessibilityId="oc-im-header-more"
              accessibilityLabel={vm.moreOptionsLabel}
              accessibilityStateSelected={this.state.moreOpen}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("selection");
                this.setState({ moreOpen: !this.state.moreOpen });
              }}
              width={btnH}
              height={btnH}
              borderRadius={8}
              alignItems="center"
              justifyContent="center"
            >
              <Icon name="more" size={16} color={c.ink} />
            </view>

            {this.state.moreOpen && (
              <view
                class="oc-select-menu"
                position="absolute"
                top={btnH + 6}
                right={0}
                minWidth={210}
                padding={5}
                borderRadius={11}
                backgroundColor={c.surface}
                borderWidth={0.5}
                borderColor={c.border}
                boxShadow={
                  vm.dark
                    ? "complex 0 8 24 rgba(0, 0, 0, 0.42)"
                    : "complex 0 8 24 rgba(24, 24, 28, 0.12)"
                }
                zIndex={50}
                accessibilityId="oc-im-header-menu"
              >
                <view
                  class="oc-ghost-button"
                  accessibilityId="oc-im-header-settings-item"
                  accessibilityLabel={vm.settingsMenuLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("light");
                    this.setState({ moreOpen: false });
                    vm.onOpenAssistantSettings?.();
                  }}
                  flexDirection="row"
                  alignItems="center"
                  gap={8}
                  minHeight={m.touch ? 38 : 32}
                  paddingLeft={10}
                  paddingRight={10}
                  borderRadius={7}
                >
                  <Icon name="gear" size={14} color={c.muted} />
                  <label value={vm.settingsMenuLabel} font={tokens.fonts.control} color={c.ink} numberOfLines={1} />
                </view>
              </view>
            )}
          </view>
        )}
      </view>
    </view>;
  }
}

// ---------------------------------------------------------------------------
// 5. IM Dock Status Strip & Chat Switcher (`ImDockStatusSurface`, `ImChatSwitcherModalSurface`)
// ---------------------------------------------------------------------------

export interface ImValdiWorkTaskItem {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
}

export interface ImDockStatusSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly unreadMentionLabel?: string | null;
  readonly unreadMentionAriaLabel?: string;
  readonly unreadMentionDisabled?: boolean;
  readonly workSummaryStatus?: string | null;
  readonly workSummaryTitle?: string | null;
  readonly workCount?: number;
  readonly workModalTitle?: string;
  readonly workEmptyLabel?: string;
  readonly workItems?: readonly ImValdiWorkTaskItem[];
  readonly notices?: readonly { readonly key: string; readonly text: string; readonly tone?: "neutral" | "warning" }[];
  readonly readonlyBannerText?: string | null;
  readonly onJumpUnreadMention?: () => void;
  readonly onHaptic?: (style: string) => void;
}

type ImDockStatusState = {
  workOpen: boolean;
};

export class ImDockStatusSurface extends StatefulComponent<
  ImDockStatusSurfaceProps,
  ImDockStatusState
> {
  state: ImDockStatusState = { workOpen: false };

  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const c = themeColors(Boolean(vm.dark));
    const m = themeMetrics(vm.touch);
    const tokens = chatDocTypography(vm.touch);

    const hasWork = Boolean((vm.workCount && vm.workCount > 0) || this.state.workOpen);
    const hasNotices = Boolean(vm.notices && vm.notices.length > 0);
    if (!vm.unreadMentionLabel && !hasWork && !hasNotices && !vm.readonlyBannerText) {
      <view width="100%" height={0} />;
      return;
    }

    <view width="100%" gap={6} paddingBottom={6} accessibilityId="oc-valdi-im-dock-status">
      {(vm.unreadMentionLabel || hasWork) && (
        <view flexDirection="row" alignItems="center" flexWrap="wrap" gap={8}>
          {vm.unreadMentionLabel && vm.onJumpUnreadMention && (
            <view
              class="oc-pill-button"
              accessibilityId="oc-im-jump-mention"
              accessibilityLabel={vm.unreadMentionAriaLabel ?? vm.unreadMentionLabel}
              accessibilityCategory="button"
              accessibilityStateDisabled={Boolean(vm.unreadMentionDisabled)}
              onTap={
                !vm.unreadMentionDisabled
                  ? () => {
                      triggerHaptic("light");
                      vm.onJumpUnreadMention?.();
                    }
                  : undefined
              }
              flexDirection="row"
              alignItems="center"
              gap={5}
              minHeight={m.touch ? 34 : 28}
              paddingLeft={11}
              paddingRight={11}
              borderRadius={999}
              backgroundColor={c.accentSoft}
              borderWidth={0.5}
              borderColor={c.border}
              opacity={vm.unreadMentionDisabled ? 0.5 : 1}
            >
              <Icon name="at" size={13} color={c.accent} />
              <label value={vm.unreadMentionLabel} font={tokens.fonts.control} color={c.accent} numberOfLines={1} />
            </view>
          )}

          {hasWork && (
            <view position="relative">
              <view
                class="oc-ghost-button oc-select-trigger oc-disclosure-toggle"
                accessibilityId="oc-im-work-pill"
                accessibilityLabel={`${vm.workModalTitle ?? ""} (${vm.workCount ?? 0})`}
                accessibilityStateSelected={this.state.workOpen}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  this.setState({ workOpen: !this.state.workOpen });
                }}
                flexDirection="row"
                alignItems="center"
                gap={6}
                minHeight={m.touch ? 34 : 28}
                paddingLeft={10}
                paddingRight={10}
                borderRadius={999}
                backgroundColor={c.surface}
                borderWidth={0.5}
                borderColor={c.border}
              >
                <view class="oc-spin-ring">
                  <Icon name="spinner" size={12} color={c.accent} />
                </view>
                {vm.workSummaryStatus && (
                  <label value={vm.workSummaryStatus} font={tokens.fonts.meta} color={c.ink} numberOfLines={1} />
                )}
                {vm.workSummaryTitle && (
                  <label
                    value={vm.workSummaryTitle}
                    font={tokens.fonts.meta}
                    color={c.muted}
                    numberOfLines={1}
                    maxWidth={180}
                  />
                )}
                <label value={String(vm.workCount ?? 0)} font={tokens.fonts.control} color={c.accent} />
                <Icon name="chevronUp" size={11} color={c.muted} />
              </view>

              {this.state.workOpen && (
                <view
                  class="oc-select-menu"
                  position="absolute"
                  bottom={36}
                  left={0}
                  minWidth={260}
                  maxWidth={340}
                  padding={12}
                  gap={8}
                  borderRadius={12}
                  backgroundColor={c.surface}
                  borderWidth={0.5}
                  borderColor={c.border}
                  boxShadow={
                    vm.dark
                      ? "complex 0 8 24 rgba(0, 0, 0, 0.42)"
                      : "complex 0 8 24 rgba(24, 24, 28, 0.12)"
                  }
                  zIndex={45}
                  accessibilityId="oc-im-work-popover"
                >
                  {vm.workModalTitle && (
                    <label value={vm.workModalTitle} font={tokens.fonts.control} color={c.ink} />
                  )}
                  {vm.workItems && vm.workItems.length > 0 ? (
                    <view gap={6}>
                      {vm.workItems.forEach((w) => {
                        <view key={w.id} gap={1} paddingBottom={4} borderWidth={0}>
                          <label value={w.title} font={tokens.fonts.control} color={c.ink} numberOfLines={2} />
                          <label value={w.statusLabel} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />
                        </view>;
                      })}
                    </view>
                  ) : (
                    vm.workEmptyLabel && (
                      <label value={vm.workEmptyLabel} font={tokens.fonts.meta} color={c.muted} />
                    )
                  )}
                </view>
              )}
            </view>
          )}
        </view>
      )}

      {vm.notices && vm.notices.length > 0 && (
        <view gap={3} paddingLeft={4} paddingRight={4}>
          {vm.notices.forEach((n) => {
            <label
              key={n.key}
              value={n.text}
              font={tokens.fonts.meta}
              color={n.tone === "warning" ? c.warning : c.muted}
              numberOfLines={2}
              accessibilityStateLiveRegion={true}
            />;
          })}
        </view>
      )}

      {vm.readonlyBannerText && (
        <view
          paddingTop={6}
          paddingBottom={6}
          paddingLeft={12}
          paddingRight={12}
          borderRadius={10}
          backgroundColor={c.recessed}
          borderWidth={0.5}
          borderColor={c.border}
          alignItems="center"
        >
          <label value={vm.readonlyBannerText} font={tokens.fonts.meta} color={c.muted} numberOfLines={2} />
        </view>
      )}
    </view>;
  }
}

export interface ImChatSwitcherTriggerProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly onHaptic?: (style: string) => void;
}

export class ImChatSwitcherTriggerSurface extends Component<ImChatSwitcherTriggerProps> {
  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const c = themeColors(Boolean(vm.dark));
    const m = themeMetrics(vm.touch);
    const size = m.touch ? 40 : 36;

    <view
      class="oc-pill-button"
      accessibilityId="oc-im-switcher-trigger"
      accessibilityLabel={vm.label}
      accessibilityCategory="button"
      onTap={() => {
        triggerHaptic("light");
        vm.onPress();
      }}
      width={size}
      height={size}
      borderRadius={size / 2}
      backgroundColor={c.surface}
      borderWidth={0.5}
      borderColor={c.border}
      alignItems="center"
      justifyContent="center"
    >
      <Icon name="chat" size={17} color={c.ink} />
    </view>;
  }
}

export interface ImChatSwitcherCardItem {
  readonly id: string;
  readonly title: string;
  readonly preview: string;
  readonly dateLabel?: string;
  readonly unreadBadge?: string;
  readonly current: boolean;
  readonly isBot?: boolean;
  readonly initial: string;
  readonly avatarUrl?: string | null;
}

export interface ImChatSwitcherModalProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly searchPlaceholder: string;
  readonly query: string;
  readonly emptyText: string;
  readonly footerCountLabel: string;
  readonly doneLabel: string;
  readonly items: readonly ImChatSwitcherCardItem[];
  readonly onChangeQuery: (query: string) => void;
  readonly onSelectChat: (id: string) => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
}

export class ImChatSwitcherModalSurface extends Component<ImChatSwitcherModalProps> {
  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const c = themeColors(Boolean(vm.dark));
    const m = themeMetrics(vm.touch);
    const tokens = chatDocTypography(vm.touch);

    <view width="100%" padding={16} gap={12} accessibilityId="oc-im-switcher-modal">
      <view
        flexDirection="row"
        alignItems="center"
        gap={8}
        minHeight={m.touch ? 40 : 36}
        paddingLeft={11}
        paddingRight={10}
        borderRadius={10}
        backgroundColor={c.recessed}
        borderWidth={0.5}
        borderColor={c.border}
      >
        <Icon name="search" size={15} color={c.muted} />
        <textfield
          value={vm.query}
          placeholder={vm.searchPlaceholder}
          placeholderColor={c.disabled}
          color={c.ink}
          font={tokens.fonts.body}
          flexGrow={1}
          flexShrink={1}
          accessibilityId="oc-im-switcher-search"
          accessibilityLabel={vm.searchPlaceholder}
          onChange={(e) => vm.onChangeQuery(e.text)}
        />
        {vm.query.length > 0 && (
          <view
            class="oc-ghost-button"
            accessibilityCategory="button"
            accessibilityLabel={vm.doneLabel}
            onTap={() => vm.onChangeQuery("")}
            width={22}
            height={22}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="close" size={12} color={c.muted} />
          </view>
        )}
      </view>

      <scroll maxHeight={380} showsVerticalScrollIndicator={true}>
        {vm.items.length > 0 ? (
          <view gap={8}>
            {vm.items.forEach((item) => {
              <view
                key={item.id}
                class="oc-settings-row"
                accessibilityId={`oc-im-switcher-item-${item.id}`}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onSelectChat(item.id);
                }}
                padding={12}
                gap={6}
                borderRadius={12}
                backgroundColor={item.current ? c.accentSoft : c.surface}
                borderWidth={0.5}
                borderColor={item.current ? c.accent : c.border}
              >
                <view flexDirection="row" alignItems="center" gap={8}>
                  <view
                    width={26}
                    height={26}
                    borderRadius={13}
                    backgroundColor={item.isBot ? c.accentSoft : c.recessed}
                    alignItems="center"
                    justifyContent="center"
                    slowClipping={true}
                    flexShrink={0}
                  >
                    {item.avatarUrl ? (
                      <image src={item.avatarUrl} width="100%" height="100%" objectFit="cover" borderRadius={13} />
                    ) : item.isBot ? (
                      <Icon name="bot" size={14} color={c.accent} />
                    ) : (
                      <label value={item.initial} font={tokens.fonts.meta} color={c.ink} />
                    )}
                  </view>
                  <label
                    value={item.title}
                    font={tokens.fonts.control}
                    color={c.ink}
                    numberOfLines={1}
                    flexGrow={1}
                    flexShrink={1}
                  />
                  {item.current && <Icon name="check" size={14} color={c.accent} />}
                </view>
                <label value={item.preview} font={tokens.fonts.meta} color={c.muted} numberOfLines={2} />
                {(item.dateLabel || item.unreadBadge) && (
                  <view flexDirection="row" alignItems="center" justifyContent="space-between">
                    <label value={item.dateLabel ?? ""} font={tokens.fonts.meta} color={c.disabled} />
                    {item.unreadBadge && (
                      <view
                        paddingLeft={6}
                        paddingRight={6}
                        paddingTop={1}
                        paddingBottom={1}
                        borderRadius={999}
                        backgroundColor={c.accent}
                      >
                        <label value={item.unreadBadge} font={tokens.fonts.meta} color={c.accentForeground} />
                      </view>
                    )}
                  </view>
                )}
              </view>;
            })}
          </view>
        ) : (
          <view paddingTop={28} paddingBottom={28} alignItems="center">
            <label value={vm.emptyText} font={tokens.fonts.meta} color={c.muted} />
          </view>
        )}
      </scroll>

      <view flexDirection="row" alignItems="center" justifyContent="space-between" paddingTop={4}>
        <label value={vm.footerCountLabel} font={tokens.fonts.meta} color={c.muted} />
        <view
          class="oc-pill-button"
          accessibilityId="oc-im-switcher-done"
          accessibilityLabel={vm.doneLabel}
          accessibilityCategory="button"
          onTap={() => {
            triggerHaptic("selection");
            vm.onClose();
          }}
          width={34}
          height={34}
          borderRadius={17}
          backgroundColor={c.primaryButton}
          alignItems="center"
          justifyContent="center"
        >
          <Icon name="check" size={16} color={c.primaryButtonForeground} />
        </view>
      </view>
    </view>;
  }
}

// ---------------------------------------------------------------------------
// 6. IM Forward / Share Action Modal (`ImForwardModalSurface`)
// ---------------------------------------------------------------------------

export interface ImForwardDestinationItem {
  readonly id: string;
  readonly title: string;
  readonly initial: string;
  readonly isBot?: boolean;
  readonly selected: boolean;
}

export interface ImForwardModalProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly mode: "forward" | "share";
  readonly title: string;
  readonly description: string;
  readonly previewText: string;
  readonly destinationLabel?: string;
  readonly query?: string;
  readonly loadingText?: string;
  readonly emptyText?: string;
  readonly destinations?: readonly ImForwardDestinationItem[];
  readonly errorText?: string;
  readonly busy?: boolean;
  readonly canConfirm?: boolean;
  readonly cancelLabel: string;
  readonly confirmLabel?: string;
  readonly downloadLabel?: string;
  readonly retryLabel?: string;
  readonly onChangeQuery?: (query: string) => void;
  readonly onSelectDestination?: (id: string) => void;
  readonly onCancel: () => void;
  readonly onConfirm?: () => void;
  readonly onDownload?: () => void;
  readonly onRetry?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export class ImForwardModalSurface extends Component<ImForwardModalProps> {
  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const c = themeColors(Boolean(vm.dark));
    const m = themeMetrics(vm.touch);
    const tokens = chatDocTypography(vm.touch);

    <view width="100%" padding={18} gap={12} accessibilityId="oc-im-forward-modal">
      <view gap={4}>
        <label value={vm.title} font={tokens.fonts.h3} color={c.ink} accessibilityCategory="header" />
        <label value={vm.description} font={tokens.fonts.meta} color={c.muted} numberOfLines={3} />
      </view>

      <view
        padding={10}
        borderRadius={10}
        backgroundColor={c.recessed}
        borderWidth={0.5}
        borderColor={c.border}
      >
        <label value={vm.previewText} font={tokens.fonts.meta} color={c.ink} numberOfLines={3} />
      </view>

      {vm.mode === "forward" && (
        <view gap={8}>
          {vm.destinationLabel && (
            <label value={vm.destinationLabel} font={tokens.fonts.control} color={c.ink} />
          )}
          <view
            flexDirection="row"
            alignItems="center"
            gap={8}
            minHeight={m.touch ? 38 : 34}
            paddingLeft={10}
            paddingRight={10}
            borderRadius={9}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
          >
            <Icon name="search" size={14} color={c.muted} />
            <textfield
              value={vm.query ?? ""}
              placeholder={vm.destinationLabel}
              placeholderColor={c.disabled}
              color={c.ink}
              font={tokens.fonts.body}
              enabled={!vm.busy}
              flexGrow={1}
              flexShrink={1}
              accessibilityId="oc-im-forward-search"
              accessibilityLabel={vm.destinationLabel}
              onChange={(e) => vm.onChangeQuery?.(e.text)}
            />
          </view>

          <scroll maxHeight={220} showsVerticalScrollIndicator={true}>
            {vm.destinations === undefined ? (
              vm.loadingText && (
                <view paddingTop={12} paddingBottom={12}>
                  <label value={vm.loadingText} font={tokens.fonts.meta} color={c.muted} />
                </view>
              )
            ) : vm.destinations.length > 0 ? (
              <view gap={4}>
                {vm.destinations.forEach((dest) => {
                  <view
                    key={dest.id}
                    class="oc-ghost-button"
                    accessibilityId={`oc-im-forward-dest-${dest.id}`}
                    accessibilityStateSelected={dest.selected}
                    accessibilityCategory="button"
                    accessibilityStateDisabled={Boolean(vm.busy)}
                    onTap={
                      !vm.busy
                        ? () => {
                            triggerHaptic("selection");
                            vm.onSelectDestination?.(dest.id);
                          }
                        : undefined
                    }
                    flexDirection="row"
                    alignItems="center"
                    gap={9}
                    minHeight={m.touch ? 38 : 34}
                    paddingLeft={8}
                    paddingRight={10}
                    borderRadius={8}
                    backgroundColor={dest.selected ? c.accentSoft : undefined}
                  >
                    <view
                      width={24}
                      height={24}
                      borderRadius={12}
                      backgroundColor={dest.isBot ? c.accentSoft : c.recessed}
                      alignItems="center"
                      justifyContent="center"
                      flexShrink={0}
                    >
                      {dest.isBot ? (
                        <Icon name="bot" size={13} color={c.accent} />
                      ) : (
                        <label value={dest.initial} font={tokens.fonts.meta} color={c.ink} />
                      )}
                    </view>
                    <label
                      value={dest.title}
                      font={tokens.fonts.control}
                      color={c.ink}
                      numberOfLines={1}
                      flexGrow={1}
                      flexShrink={1}
                    />
                    {dest.selected && <Icon name="check" size={14} color={c.accent} />}
                  </view>;
                })}
              </view>
            ) : (
              vm.emptyText && (
                <view paddingTop={12} paddingBottom={12}>
                  <label value={vm.emptyText} font={tokens.fonts.meta} color={c.muted} />
                </view>
              )
            )}
          </scroll>
        </view>
      )}

      {vm.mode === "share" && vm.loadingText && !vm.errorText && (
        <label value={vm.loadingText} font={tokens.fonts.meta} color={c.muted} />
      )}

      {vm.errorText && (
        <view
          flexDirection="row"
          alignItems="center"
          gap={6}
          padding={9}
          borderRadius={9}
          backgroundColor={c.dangerSurface}
          accessibilityStateLiveRegion={true}
        >
          <Icon name="warning" size={14} color={c.danger} />
          <label value={vm.errorText} font={tokens.fonts.meta} color={c.danger} numberOfLines={3} flexShrink={1} />
        </view>
      )}

      <view flexDirection="row" alignItems="center" justifyContent="flex-end" flexWrap="wrap" gap={8} paddingTop={4}>
        {vm.downloadLabel && vm.onDownload && (
          <view
            class="oc-ghost-button"
            accessibilityId="oc-im-forward-download"
            accessibilityLabel={vm.downloadLabel}
            accessibilityCategory="button"
            onTap={() => vm.onDownload?.()}
            minHeight={m.touch ? 36 : 32}
            paddingLeft={12}
            paddingRight={12}
            borderRadius={8}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <label value={vm.downloadLabel} font={tokens.fonts.control} color={c.ink} />
          </view>
        )}

        {vm.retryLabel && vm.onRetry && (
          <view
            class="oc-ghost-button"
            accessibilityId="oc-im-forward-retry"
            accessibilityLabel={vm.retryLabel}
            accessibilityCategory="button"
            onTap={() => vm.onRetry?.()}
            minHeight={m.touch ? 36 : 32}
            paddingLeft={12}
            paddingRight={12}
            borderRadius={8}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <label value={vm.retryLabel} font={tokens.fonts.control} color={c.ink} />
          </view>
        )}

        <view
          class="oc-ghost-button"
          accessibilityId="oc-im-forward-cancel"
          accessibilityLabel={vm.cancelLabel}
          accessibilityCategory="button"
          accessibilityStateDisabled={Boolean(vm.busy)}
          onTap={!vm.busy ? () => vm.onCancel() : undefined}
          minHeight={m.touch ? 36 : 32}
          paddingLeft={12}
          paddingRight={12}
          borderRadius={8}
          backgroundColor={c.recessed}
          borderWidth={0.5}
          borderColor={c.border}
          alignItems="center"
          justifyContent="center"
          opacity={vm.busy ? 0.5 : 1}
        >
          <label value={vm.cancelLabel} font={tokens.fonts.control} color={c.ink} />
        </view>

        {vm.confirmLabel && vm.onConfirm && (
          <view
            class="oc-pill-button"
            accessibilityId="oc-im-forward-confirm"
            accessibilityLabel={vm.confirmLabel}
            accessibilityCategory="button"
            accessibilityStateDisabled={Boolean(!vm.canConfirm || vm.busy)}
            onTap={
              vm.canConfirm && !vm.busy
                ? () => {
                    triggerHaptic("light");
                    vm.onConfirm?.();
                  }
                : undefined
            }
            flexDirection="row"
            alignItems="center"
            gap={6}
            minHeight={m.touch ? 36 : 32}
            paddingLeft={14}
            paddingRight={14}
            borderRadius={8}
            backgroundColor={vm.canConfirm && !vm.busy ? c.primaryButton : c.trackSoft}
          >
            {vm.busy && (
              <view class="oc-spin-ring">
                <Icon name="spinner" size={13} color={c.primaryButtonForeground} />
              </view>
            )}
            <label
              value={vm.confirmLabel}
              font={tokens.fonts.control}
              color={vm.canConfirm && !vm.busy ? c.primaryButtonForeground : c.disabled}
            />
          </view>
        )}
      </view>
    </view>;
  }
}
