import { Component } from "valdi_core/src/Component";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon } from "./Icon";
import { SegmentedControl } from "./SegmentedControl";
import { SettingsGroup, SettingsListItem } from "./SettingsGroup";
import { TextField } from "./TextField";

export interface ValdiRecycledTaskItem {
  readonly id: string;
  readonly title: string;
  readonly metadataText: string;
  readonly description?: string;
  readonly restoreLabel: string;
  readonly restoreAriaLabel: string;
  readonly disabled?: boolean;
}

export interface TasksRecycleBinSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly hintText: string;
  readonly emptyText: string;
  readonly items: readonly ValdiRecycledTaskItem[];
  readonly onRestoreTask?: (taskId: string) => void;
  readonly onHaptic?: (style: string) => void;
}

export class TasksRecycleBinSurface extends Component<TasksRecycleBinSurfaceProps> {
  onCreate(): void {
    this.syncEnv();
  }

  onViewModelUpdate(): void {
    this.syncEnv();
  }

  private syncEnv(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const { dark, touch, c, m } = resolveEnvironment(this);

    <view width="100%" gap={14} accessibilityId="oc-tasks-recycle-bin">
      <label value={vm.hintText} font={m.fonts.caption} color={c.muted} numberOfLines={0} />
      {vm.items.length === 0 ? (
        <EmptyState title={vm.emptyText} dark={dark} touch={touch} />
      ) : (
        <SettingsGroup title="" dark={dark} touch={touch}>
          {vm.items.forEach((item) => {
            <SettingsListItem
              key={item.id}
              id={`oc-task-recycle-row-${item.id}`}
              title={item.title}
              description={
                item.description
                  ? `${item.metadataText}\n${item.description}`
                  : item.metadataText
              }
              dark={dark}
              touch={touch}
            >
              <Button
                id={`oc-task-restore-${item.id}`}
                title={item.restoreLabel}
                accessibilityLabel={item.restoreAriaLabel}
                variant="secondary"
                size="sm"
                disabled={Boolean(item.disabled)}
                dark={dark}
                touch={touch}
                onPress={() => vm.onRestoreTask?.(item.id)}
              />
            </SettingsListItem>;
          })}
        </SettingsGroup>
      )}
    </view>;
  }
}

export interface ValdiTaskCardItem {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly statusTone?: "neutral" | "accent" | "success" | "warning";
  readonly assigneeLabel?: string;
  readonly priorityLabel?: string;
  readonly updatedLabel?: string;
}

export interface TasksOverviewSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly createLabel: string;
  readonly searchPlaceholder: string;
  readonly searchQuery: string;
  readonly clearSearchLabel?: string;
  readonly activeFilterId: string;
  readonly filterOptions: readonly { readonly id: string; readonly label: string }[];
  readonly emptyTitle: string;
  readonly emptyDescription?: string;
  readonly items: readonly ValdiTaskCardItem[];
  readonly onCreateTask?: () => void;
  readonly onSearchChange?: (query: string) => void;
  readonly onSelectFilter?: (filterId: string) => void;
  readonly onSelectTask?: (taskId: string) => void;
  readonly onHaptic?: (style: string) => void;
}

export class TasksOverviewSurface extends Component<TasksOverviewSurfaceProps> {
  onCreate(): void {
    this.syncEnv();
  }

  onViewModelUpdate(): void {
    this.syncEnv();
  }

  private syncEnv(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const { dark, touch, c, m } = resolveEnvironment(this);

    <view width="100%" gap={20} accessibilityId="oc-tasks-overview-surface">
      <view flexDirection="row" alignItems="center" justifyContent="space-between" gap={12}>
        <label value={vm.title} font={m.fonts.pageTitle} color={c.ink} numberOfLines={1} />
        <Button
          id="oc-tasks-overview-create"
          title={vm.createLabel}
          accessibilityLabel={vm.createLabel}
          variant="primary"
          size="sm"
          leadingIcon="plus"
          dark={dark}
          touch={touch}
          onPress={() => vm.onCreateTask?.()}
        />
      </view>

      <view flexDirection="row" alignItems="center" flexWrap="wrap" gap={10}>
        {vm.filterOptions.length > 1 && (
          <SegmentedControl
            id="oc-tasks-overview-filter"
            label={vm.title}
            value={vm.activeFilterId}
            options={vm.filterOptions.map((o) => ({ id: o.id, title: o.label }))}
            dark={dark}
            touch={touch}
            onChange={(val) => vm.onSelectFilter?.(val)}
          />
        )}
        <view flexGrow={1} minWidth={200}>
          <TextField
            id="oc-tasks-overview-search"
            label={vm.searchPlaceholder}
            hideLabel={true}
            leadingIcon="search"
            value={vm.searchQuery}
            placeholder={vm.searchPlaceholder}
            clearTitle={vm.clearSearchLabel}
            dark={dark}
            touch={touch}
            onChange={(q) => vm.onSearchChange?.(q)}
          />
        </view>
      </view>

      {vm.items.length === 0 ? (
        <EmptyState
          title={vm.emptyTitle}
          description={vm.emptyDescription}
          dark={dark}
          touch={touch}
        />
      ) : (
        <SettingsGroup title="" dark={dark} touch={touch}>
          {vm.items.forEach((item) => {
            const badgeBg =
              item.statusTone === "accent"
                ? c.accentSoft
                : item.statusTone === "success"
                  ? c.successSurface
                  : item.statusTone === "warning"
                    ? c.warningSurface
                    : c.recessed;
            const badgeFg =
              item.statusTone === "accent"
                ? c.accent
                : item.statusTone === "success"
                  ? c.success
                  : item.statusTone === "warning"
                    ? c.warning
                    : c.muted;

            <view
              key={item.id}
              class="oc-settings-row"
              accessibilityId={`oc-task-row-${item.id}`}
              accessibilityLabel={item.title}
              accessibilityCategory="button"
              paddingLeft={16}
              paddingRight={16}
              paddingTop={12}
              paddingBottom={12}
              flexDirection="row"
              alignItems="center"
              justifyContent="space-between"
              gap={12}
              onTap={() => {
                triggerHaptic("selection");
                vm.onSelectTask?.(item.id);
              }}
            >
              <view gap={4} flexGrow={1} flexShrink={1} minWidth={0}>
                <label value={item.title} font={m.fonts.rowTitle} color={c.ink} numberOfLines={2} />
                {(item.assigneeLabel || item.priorityLabel || item.updatedLabel) && (
                  <label
                    value={[item.priorityLabel, item.assigneeLabel, item.updatedLabel]
                      .filter(Boolean)
                      .join(" · ")}
                    font={m.fonts.caption}
                    color={c.muted}
                    numberOfLines={1}
                  />
                )}
              </view>
              <view flexDirection="row" alignItems="center" gap={8} flexShrink={0}>
                <view
                  paddingLeft={8}
                  paddingRight={8}
                  paddingTop={3}
                  paddingBottom={3}
                  borderRadius={999}
                  backgroundColor={badgeBg}
                >
                  <label value={item.statusLabel} font={m.fonts.caption} color={badgeFg} />
                </view>
                <Icon name="chevronRight" size={14} color={c.muted} />
              </view>
            </view>;
          })}
        </SettingsGroup>
      )}
    </view>;
  }
}
