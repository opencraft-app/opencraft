import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { Component, StatefulComponent } from "valdi_core/src/Component";
import { TouchEventState } from "valdi_tsx/src/GestureEvents";
import { Button } from "./Button";
import { resolveEnvironment } from "./Environment";
import { triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";

type PageHeaderProps = {
  title: string;
  description?: string;
  touch?: boolean;
  dark?: boolean;
};

/** Canonical OpenCraft Settings page header matching `.settings-control-page-header`. */
export class SettingsPageHeader extends Component<PageHeaderProps> {
  onRender(): void {
    const { title, description } = this.viewModel;
    const { c, m } = resolveEnvironment(this);

    <view width="100%" flexDirection="row" alignItems="flex-start" justifyContent="space-between" gap={16}>
      <view flexGrow={1} flexShrink={1} minWidth={0} gap={8}>
        <label value={title} font={m.fonts.pageTitle} color={c.ink} accessibilityCategory="header" numberOfLines={0} />
        {description ? (
          <label value={description} font={m.fonts.pageSummary} color={c.muted} numberOfLines={0} />
        ) : null}
      </view>
      <slot />
    </view>;
  }
}

type GroupProps = {
  title: string;
  description?: string;
  actionId?: string;
  actionTitle?: string;
  actionAccessibilityLabel?: string;
  actionVariant?: "primary" | "secondary" | "ghost";
  actionDisabled?: boolean;
  onAction?: () => void;
  appearance?: "card" | "plain";
  clip?: boolean;
  zIndex?: number;
  touch?: boolean;
  dark?: boolean;
};

/** OpenCraft Settings section + grouped card container matching `.settings-control-section` / `.settings-control-group`. */
export class SettingsGroup extends Component<GroupProps> {
  onRender(): void {
    const {
      title,
      description,
      actionId,
      actionTitle,
      actionAccessibilityLabel,
      actionVariant = "secondary",
      actionDisabled,
      onAction,
      appearance = "card",
      clip = true,
      zIndex,
    } = this.viewModel;
    const { touch, dark, c, m } = resolveEnvironment(this);
    const hasAction = Boolean(actionTitle && onAction);
    const hasHeading = Boolean(title || description || hasAction);
    const isPlain = appearance === "plain";

    <view width="100%" gap={hasHeading ? 10 : 0} zIndex={zIndex}>
      {hasHeading && (
        <view width="100%" flexDirection="row" alignItems="center" justifyContent="space-between" gap={12}>
          <view flexGrow={1} flexShrink={1} minWidth={0} gap={3}>
            {title ? (
              <label
                value={title}
                color={c.ink}
                font={m.fonts.sectionTitle}
                accessibilityCategory="header"
                numberOfLines={0}
              />
            ) : null}
            {description ? <label value={description} color={c.muted} font={m.fonts.detail} numberOfLines={0} /> : null}
          </view>
          {actionTitle && onAction ? (
            <Button
              id={actionId ?? "oc-group-action"}
              title={actionTitle}
              accessibilityLabel={actionAccessibilityLabel}
              variant={actionVariant}
              size="sm"
              disabled={actionDisabled}
              touch={touch}
              dark={dark}
              onPress={onAction}
            />
          ) : null}
        </view>
      )}
      {isPlain ? (
        <view width="100%">
          <slot />
        </view>
      ) : (
        <view
          class="oc-settings-group"
          width="100%"
          borderRadius={m.radii.card}
          backgroundColor={c.surface}
          borderWidth={0.5}
          borderColor={dark ? c.glassBorder : c.border}
          boxShadow={dark ? "complex 0 4 18 rgba(0, 0, 0, 0.24)" : "complex 0 2 12 rgba(15, 23, 42, 0.038)"}
          slowClipping={clip}
        >
          <slot />
        </view>
      )}
    </view>;
  }
}

type FormRowProps = {
  title: string;
  description?: string;
  divider?: boolean;
  stacked?: boolean;
  touch?: boolean;
  dark?: boolean;
};

/** Canonical two-column OpenCraft Settings control row matching `.settings-control-row`. */
export class SettingsFormRow extends Component<FormRowProps> {
  onRender(): void {
    const { title, description, divider = false, stacked = false } = this.viewModel;
    const { c, m } = resolveEnvironment(this);

    <view width="100%">
      {divider && <view height={0.5} marginLeft={16} marginRight={16} backgroundColor={c.border} />}
      <view
        width="100%"
        minHeight={m.sizes.rowMinHeight}
        paddingLeft={m.sizes.rowPaddingX}
        paddingRight={m.sizes.rowPaddingX}
        paddingTop={stacked ? 16 : m.sizes.rowPaddingY}
        paddingBottom={stacked ? 16 : m.sizes.rowPaddingY}
        flexDirection={stacked ? "column" : "row"}
        flexWrap={stacked ? "no-wrap" : "wrap"}
        alignItems={stacked ? "stretch" : "center"}
        justifyContent="space-between"
        gap={stacked ? 12 : 16}
      >
        <view flexGrow={1} flexShrink={1} minWidth={stacked ? 0 : 140} gap={4}>
          <label value={title} font={m.fonts.rowTitle} color={c.ink} numberOfLines={0} />
          {description ? <label value={description} font={m.fonts.detail} color={c.muted} numberOfLines={0} /> : null}
        </view>
        <view flexShrink={stacked ? 1 : 0} maxWidth="100%" alignItems={stacked ? "stretch" : "center"} justifyContent="flex-end">
          <slot />
        </view>
      </view>
    </view>;
  }
}

type ListItemStatusTone = "active" | "inactive" | "warning" | "danger";

type ListItemProps = {
  id: string;
  title: string;
  openLabel?: string;
  description?: string;
  metadata?: string;
  error?: string;
  icon?: IconName;
  avatarUrl?: string;
  statusTone?: ListItemStatusTone;
  divider?: boolean;
  touch?: boolean;
  dark?: boolean;
  onOpen?(): void;
};

type ListItemState = {
  failedAvatarUrl?: string;
};

/**
 * Canonical OpenCraft object list row matching `.settings-control-list-item`,
 * with unified 10px-rounded inset hover container and trailing action slot.
 */
export class SettingsListItem extends StatefulComponent<ListItemProps, ListItemState> {
  state: ListItemState = { failedAvatarUrl: undefined };

  onViewModelUpdate(previous?: Readonly<ListItemProps>): void {
    if (previous?.avatarUrl !== this.viewModel.avatarUrl && this.state.failedAvatarUrl) {
      this.setState({ failedAvatarUrl: undefined });
    }
  }

  private statusColor(tone: ListItemStatusTone): string {
    const { c } = resolveEnvironment(this);
    if (tone === "active") return c.success;
    if (tone === "danger") return c.danger;
    if (tone === "warning") return c.warning;
    return c.disabled;
  }

  onRender(): void {
    const {
      id,
      title,
      openLabel,
      description,
      metadata,
      error,
      icon,
      avatarUrl,
      statusTone,
      divider = false,
      onOpen,
    } = this.viewModel;
    const { c, m } = resolveEnvironment(this);
    const showAvatar = Boolean(avatarUrl && this.state.failedAvatarUrl !== avatarUrl);

    <view width="100%">
      {divider && <view height={0.5} marginLeft={16} marginRight={16} backgroundColor={c.border} />}
      <view width="100%" paddingLeft={6} paddingRight={6} paddingTop={4} paddingBottom={4}>
        <view
          class="oc-settings-row"
          width="100%"
          minHeight={m.sizes.rowMinHeight - 8}
          paddingLeft={10}
          paddingRight={8}
          paddingTop={8}
          paddingBottom={8}
          borderRadius={m.radii.control + 2}
          flexDirection="row"
          alignItems="center"
          gap={12}
        >
          <view
            accessibilityId={id}
            accessibilityLabel={openLabel ?? title}
            accessibilityCategory={onOpen ? "button" : undefined}
            onTap={
              onOpen
                ? () => {
                    triggerHaptic("selection");
                    onOpen();
                  }
                : undefined
            }
            flexGrow={1}
            flexShrink={1}
            minWidth={0}
            flexDirection="row"
            alignItems="center"
            gap={12}
          >
            {showAvatar ? (
              <view
                width={32}
                height={32}
                borderRadius={m.radii.iconBox}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
                alignItems="center"
                justifyContent="center"
                slowClipping={true}
                accessibilityNavigation="ignored"
              >
                <image
                  src={avatarUrl}
                  width={32}
                  height={32}
                  borderRadius={m.radii.iconBox}
                  objectFit="cover"
                  onAssetLoad={(loaded: boolean) => {
                    if (!loaded && this.state.failedAvatarUrl !== avatarUrl) {
                      this.setState({ failedAvatarUrl: avatarUrl });
                    }
                  }}
                />
              </view>
            ) : icon ? (
              <view
                width={32}
                height={32}
                borderRadius={m.radii.iconBox}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
                alignItems="center"
                justifyContent="center"
                accessibilityNavigation="ignored"
              >
                <Icon name={icon} size={16} color={c.muted} />
              </view>
            ) : null}
            <view flexGrow={1} flexShrink={1} minWidth={0} gap={3}>
              <view flexDirection="row" alignItems="center" gap={6}>
                <label value={title} font={m.fonts.rowTitle} color={c.ink} flexShrink={1} numberOfLines={1} />
                {statusTone && (
                  <view
                    width={6}
                    height={6}
                    borderRadius={3}
                    backgroundColor={this.statusColor(statusTone)}
                    accessibilityNavigation="ignored"
                  />
                )}
              </view>
              {description ? (
                <label value={description} font={m.fonts.detail} color={c.muted} numberOfLines={2} />
              ) : null}
              {metadata ? <label value={metadata} font={m.fonts.caption} color={c.muted} numberOfLines={1} /> : null}
              {error ? <label value={error} font={m.fonts.detail} color={c.danger} numberOfLines={2} /> : null}
            </view>
          </view>
          <view flexDirection="row" alignItems="center" gap={6}>
            <slot />
          </view>
        </view>
      </view>
    </view>;
  }
}

type RowProps = {
  id: string;
  title: string;
  subtitle?: string;
  leadingIcon?: IconName;
  accessibilityLabel?: string;
  detail?: string;
  selected?: boolean;
  disabled?: boolean;
  divider?: boolean;
  touch?: boolean;
  dark?: boolean;
  onSelect(): void;
};

type RowState = { pressing: boolean };

export class SettingsRow extends StatefulComponent<RowProps, RowState> {
  state: RowState = { pressing: false };

  private setPressing(pressing: boolean): void {
    if (this.state.pressing === pressing) return;
    this.animate({ duration: 0.1, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
      this.setState({ pressing });
    });
  }

  onRender(): void {
    const {
      id,
      title,
      subtitle,
      leadingIcon,
      accessibilityLabel,
      detail,
      selected,
      disabled,
      divider,
      onSelect,
    } = this.viewModel;
    const { c, m } = resolveEnvironment(this);
    const pressing = this.state.pressing && !disabled;

    <view width="100%">
      {divider && <view height={0.5} marginLeft={leadingIcon ? 54 : 16} marginRight={16} backgroundColor={c.border} />}
      <view width="100%" paddingLeft={6} paddingRight={6} paddingTop={4} paddingBottom={4}>
        <view
          class="oc-settings-row"
          width="100%"
          minHeight={m.sizes.rowMinHeight - 8}
          paddingLeft={m.sizes.rowPaddingX - 6}
          paddingRight={m.sizes.rowPaddingX - 6}
          paddingTop={subtitle ? 8 : 6}
          paddingBottom={subtitle ? 8 : 6}
          borderRadius={m.radii.control + 2}
          gap={11}
          flexDirection="row"
          alignItems="center"
          backgroundColor={pressing ? c.trackSubtle : undefined}
          scaleX={pressing ? 0.99 : 1}
          scaleY={pressing ? 0.99 : 1}
          accessibilityId={id}
          accessibilityLabel={accessibilityLabel ?? (detail ? `${title}, ${detail}` : title)}
          accessibilityCategory="button"
          accessibilityStateSelected={selected}
          accessibilityStateDisabled={disabled}
          onTouch={
            disabled
              ? undefined
              : (e) => {
                  const down = e.state === TouchEventState.Started || e.state === TouchEventState.Changed;
                  this.setPressing(down);
                }
          }
          onTap={
            disabled
              ? undefined
              : () => {
                  triggerHaptic("selection");
                  onSelect();
                }
          }
        >
          {leadingIcon && (
            <view
              width={30}
              height={30}
              borderRadius={8}
              backgroundColor={c.recessed}
              borderWidth={0.5}
              borderColor={c.border}
              alignItems="center"
              justifyContent="center"
              flexShrink={0}
              accessibilityNavigation="ignored"
            >
              <Icon name={leadingIcon} size={15.5} color={disabled ? c.disabled : c.ink} />
            </view>
          )}
          <view flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
            <label
              value={title}
              font={m.fonts.body}
              color={disabled ? c.disabled : c.ink}
              numberOfLines={0}
            />
            {subtitle && (
              <label value={subtitle} font={m.fonts.detail} color={c.muted} numberOfLines={2} />
            )}
          </view>
          {detail && (
            <label
              value={detail}
              font={m.fonts.detail}
              color={disabled ? c.disabled : c.muted}
              maxWidth="52%"
              flexShrink={1}
              textAlign="right"
              numberOfLines={1}
            />
          )}
          {!disabled && (
            <view width={16} alignItems="flex-end" justifyContent="center" accessibilityNavigation="ignored">
              <Icon name={selected ? "check" : "chevronRight"} size={14} color={selected ? c.accent : c.disabled} />
            </view>
          )}
        </view>
      </view>
    </view>;
  }
}
