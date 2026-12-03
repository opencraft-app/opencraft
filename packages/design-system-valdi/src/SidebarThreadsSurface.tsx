import { Component, StatefulComponent } from "valdi_core/src/Component";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { SegmentedControl } from "./SegmentedControl";
import { TextField } from "./TextField";
import { themeColors } from "./tokens";

export type SidebarValdiThreadRow = {
  readonly key: string;
  readonly hostId: string;
  readonly threadId: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly dateHeading?: string;
  readonly selected?: boolean;
  readonly unread?: boolean;
  readonly statusTone?: "running" | "attention" | "error" | "idle";
  readonly pinned?: boolean;
  readonly scheduled?: boolean;
  readonly isDraft?: boolean;
  readonly depth?: number;
  readonly disabled?: boolean;
  readonly hasActions?: boolean;
};

export type SidebarValdiSection = {
  readonly id: string;
  readonly title: string;
  readonly icon?: IconName;
  readonly collapsed?: boolean;
  readonly flat?: boolean;
  readonly badgeCount?: number;
  readonly rows: readonly SidebarValdiThreadRow[];
  readonly hasMore?: boolean;
  readonly canShowLess?: boolean;
};

export type SidebarThreadsSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly headerTitle: string;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel: string;
  readonly query: string;
  readonly showSearch?: boolean;
  readonly scopeValue: "recent" | "private";
  readonly recentScopeLabel: string;
  readonly privateScopeLabel: string;
  readonly filterActive?: boolean;
  readonly filterLabel?: string;
  readonly emptyTitle: string;
  readonly showMoreLabel: string;
  readonly showLessLabel: string;
  readonly moreActionsLabel: string;
  readonly busy?: boolean;
  readonly noticeText?: string;
  readonly errorBanners?: readonly { readonly id: string; readonly message: string; readonly retryLabel?: string }[];
  readonly sections: readonly SidebarValdiSection[];
  readonly onQueryChange: (query: string) => void;
  readonly onScopeChange: (scope: "recent" | "private") => void;
  readonly onOpenFilterMenu?: () => void;
  readonly onToggleSection: (sectionId: string) => void;
  readonly onSelectRow: (key: string) => void;
  readonly onOpenRowActions?: (key: string) => void;
  readonly onShowMore?: (sectionId: string) => void;
  readonly onShowLess?: (sectionId: string) => void;
  readonly onRetryCatalog?: (id: string) => void;
  readonly onHaptic?: (style: string) => void;
};

type ThreadRowProps = {
  readonly row: SidebarValdiThreadRow;
  readonly moreActionsLabel: string;
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly onSelect: (key: string) => void;
  readonly onOpenActions?: (key: string) => void;
};

type ThreadRowState = {
  pressing: boolean;
};

class SidebarValdiRowItem extends StatefulComponent<ThreadRowProps, ThreadRowState> {
  state: ThreadRowState = { pressing: false };

  private statusDotColor(tone: SidebarValdiThreadRow["statusTone"], unread: boolean, dark?: boolean): string | null {
    const c = themeColors(dark);
    if (tone === "running") return c.accent;
    if (tone === "attention") return c.warning;
    if (tone === "error") return c.danger;
    if (unread) return c.accent;
    return null;
  }

  onRender(): void {
    const { row, moreActionsLabel, onSelect, onOpenActions } = this.viewModel;
    const { dark, c, m } = resolveEnvironment(this);
    const disabled = Boolean(row.disabled);
    const selected = Boolean(row.selected);
    const pressing = this.state.pressing && !disabled;
    const indent = Math.min(3, row.depth ?? 0) * 14;
    const dotColor = this.statusDotColor(row.statusTone, Boolean(row.unread), dark);

    <view width="100%" gap={4}>
      {row.dateHeading && (
        <view paddingLeft={10} paddingRight={10} paddingTop={6} paddingBottom={2}>
          <label value={row.dateHeading} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
        </view>
      )}
      <view width="100%" paddingLeft={indent}>
        <view
          class="oc-settings-row"
          width="100%"
          minHeight={m.touch ? 46 : 36}
          paddingLeft={10}
          paddingRight={row.hasActions && onOpenActions ? 4 : 10}
          paddingTop={6}
          paddingBottom={6}
          borderRadius={m.radii.control}
          backgroundColor={pressing ? c.trackSubtle : selected ? c.navCurrent : undefined}
          flexDirection="row"
          alignItems="center"
          gap={8}
        >
          <view
            flexGrow={1}
            flexShrink={1}
            minWidth={0}
            flexDirection="row"
            alignItems="center"
            gap={8}
            accessibilityId={`oc-sidebar-thread-${row.key}`}
            accessibilityLabel={row.subtitle ? `${row.title}, ${row.subtitle}` : row.title}
            accessibilityCategory="button"
            accessibilityStateSelected={selected}
            accessibilityStateDisabled={disabled}
            onTouchStart={disabled ? undefined : () => this.setState({ pressing: true })}
            onTouchEnd={disabled ? undefined : () => this.setState({ pressing: false })}
            onTap={
              disabled
                ? undefined
                : () => {
                    triggerHaptic("selection");
                    onSelect(row.key);
                  }
            }
          >
            <view width={14} height={14} alignItems="center" justifyContent="center" accessibilityNavigation="ignored">
              {dotColor ? (
                <view width={7} height={7} borderRadius={4} backgroundColor={dotColor} />
              ) : (
                <Icon name={row.isDraft ? "sparkle" : "chat"} size={13} color={selected ? c.ink : c.muted} />
              )}
            </view>

            <view flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
              <label
                value={row.title}
                font={selected || row.unread ? m.fonts.rowTitle : m.fonts.body}
                color={disabled ? c.disabled : c.ink}
                numberOfLines={1}
              />
              {row.subtitle ? (
                <label value={row.subtitle} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
              ) : null}
            </view>
          </view>

          {row.hasActions && onOpenActions && !disabled && (
            <view
              class="oc-pill-button"
              width={m.touch ? 36 : 28}
              height={m.touch ? 36 : 28}
              borderRadius={m.radii.control}
              alignItems="center"
              justifyContent="center"
              accessibilityId={`oc-sidebar-thread-actions-${row.key}`}
              accessibilityLabel={`${moreActionsLabel}: ${row.title}`}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("light");
                onOpenActions(row.key);
              }}
            >
              <Icon name="more" size={15} color={c.muted} />
            </view>
          )}
        </view>
      </view>
    </view>;
  }
}

/**
 * Valdi-powered Sidebar Conversation List surface for mobile & touch shells.
 */
export class SidebarThreadsSurface extends Component<SidebarThreadsSurfaceProps> {
  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onRender(): void {
    const vm = this.viewModel;
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
    const { dark, c, m } = resolveEnvironment(this);

    <view width="100%" paddingLeft={8} paddingRight={8} paddingTop={4} paddingBottom={12} gap={8}>
      <view
        width="100%"
        flexDirection="row"
        alignItems="center"
        justifyContent="space-between"
        paddingLeft={4}
        paddingRight={2}
      >
        <label
          value={vm.headerTitle}
          font={m.fonts.sectionTitle}
          color={c.muted}
          accessibilityCategory="header"
          numberOfLines={1}
        />
        {vm.onOpenFilterMenu && (
          <view
            class="oc-pill-button"
            width={m.touch ? 36 : 28}
            height={m.touch ? 36 : 28}
            borderRadius={m.radii.control}
            backgroundColor={vm.filterActive ? c.accentSoft : undefined}
            alignItems="center"
            justifyContent="center"
            accessibilityId="oc-sidebar-filter"
            accessibilityLabel={vm.filterLabel ?? vm.moreActionsLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("light");
              vm.onOpenFilterMenu?.();
            }}
          >
            <Icon name="filter" size={15} color={vm.filterActive ? c.accent : c.muted} />
          </view>
        )}
      </view>

      {vm.showSearch !== false && (
        <TextField
          id="oc-sidebar-search"
          label=""
          value={vm.query}
          placeholder={vm.searchPlaceholder}
          clearTitle={vm.clearSearchLabel}
          touch={vm.touch}
          dark={dark}
          autocapitalization="none"
          onChange={(next) => vm.onQueryChange(next)}
        />
      )}

      <SegmentedControl
        id="oc-sidebar-scope"
        label={vm.headerTitle}
        value={vm.scopeValue}
        compact={true}
        touch={vm.touch}
        dark={dark}
        options={[
          { id: "recent", title: vm.recentScopeLabel },
          { id: "private", title: vm.privateScopeLabel },
        ]}
        onChange={(next) => vm.onScopeChange(next === "private" ? "private" : "recent")}
      />

      {vm.noticeText && (
        <Banner id="oc-sidebar-notice" tone="info" title={vm.noticeText} touch={vm.touch} dark={dark} />
      )}

      {vm.sections.map((section) => (
        <view key={section.id} width="100%" gap={2}>
          {!section.flat && (
            <view
              class="oc-pill-button"
              width="100%"
              minHeight={m.touch ? 38 : 30}
              paddingLeft={8}
              paddingRight={8}
              borderRadius={m.radii.control}
              flexDirection="row"
              alignItems="center"
              gap={6}
              accessibilityId={`oc-sidebar-section-${section.id}`}
              accessibilityLabel={section.title}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("selection");
                vm.onToggleSection(section.id);
              }}
            >
              {section.icon && <Icon name={section.icon} size={14} color={c.muted} />}
              <label
                value={section.title}
                font={m.fonts.controlCompact}
                color={c.muted}
                flexGrow={1}
                flexShrink={1}
                minWidth={0}
                numberOfLines={1}
              />
              {section.badgeCount !== undefined && section.badgeCount > 0 && (
                <view
                  paddingLeft={6}
                  paddingRight={6}
                  paddingTop={1}
                  paddingBottom={1}
                  borderRadius={m.radii.pill}
                  backgroundColor={c.trackSoft}
                  accessibilityNavigation="ignored"
                >
                  <label value={String(section.badgeCount)} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
                </view>
              )}
              <Icon name={section.collapsed ? "chevronRight" : "chevronDown"} size={13} color={c.muted} />
            </view>
          )}

          {!section.collapsed && (
            <view width="100%" gap={2}>
              {section.rows.map((row) => (
                <SidebarValdiRowItem
                  key={row.key}
                  row={row}
                  moreActionsLabel={vm.moreActionsLabel}
                  touch={vm.touch}
                  dark={dark}
                  onSelect={(key) => vm.onSelectRow(key)}
                  onOpenActions={vm.onOpenRowActions}
                />
              ))}

              {(section.hasMore || section.canShowLess) && (
                <view flexDirection="row" alignItems="center" gap={8} paddingLeft={6} paddingTop={4}>
                  {section.hasMore && vm.onShowMore && (
                    <Button
                      id={`oc-sidebar-more-${section.id}`}
                      title={vm.showMoreLabel}
                      variant="quiet"
                      size="sm"
                      touch={vm.touch}
                      dark={dark}
                      onPress={() => vm.onShowMore?.(section.id)}
                    />
                  )}
                  {section.canShowLess && vm.onShowLess && (
                    <Button
                      id={`oc-sidebar-less-${section.id}`}
                      title={vm.showLessLabel}
                      variant="quiet"
                      size="sm"
                      touch={vm.touch}
                      dark={dark}
                      onPress={() => vm.onShowLess?.(section.id)}
                    />
                  )}
                </view>
              )}
            </view>
          )}
        </view>
      ))}

      {vm.sections.length === 0 && !vm.busy && (
        <EmptyState id="oc-sidebar-empty" icon="chat" title={vm.emptyTitle} dark={dark} />
      )}

      {vm.errorBanners?.map((err) => (
        <Banner
          key={err.id}
          id={`oc-sidebar-err-${err.id}`}
          tone="danger"
          title={err.message}
          actionTitle={err.retryLabel}
          touch={vm.touch}
          dark={dark}
          onAction={err.retryLabel && vm.onRetryCatalog ? () => vm.onRetryCatalog?.(err.id) : undefined}
        />
      ))}
    </view>;
  }
}
