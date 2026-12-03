import { Component, StatefulComponent } from "valdi_core/src/Component";
import { AgentReadinessSurface, type AgentReadinessProps } from "./AgentReadinessSurface";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { SegmentedControl } from "./SegmentedControl";
import { SettingsGroup } from "./SettingsGroup";
import { TextField } from "./TextField";

export type ModelPickerMachineTab = {
  readonly id: string;
  readonly label: string;
  readonly badgeLabel: string;
  readonly icon: IconName;
  readonly activeTarget?: boolean;
};

export type ModelPickerAgentTab = {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly currentConversation?: boolean;
  readonly unready?: boolean;
};

export type ModelPickerFamilyItem = {
  readonly id: string;
  readonly label: string;
  readonly backupLabel?: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
};

export type ModelPickerEffortOption = {
  readonly id: string;
  readonly label: string;
};

export type ModelPickerSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  /** `"popover"` renders flush desktop/Web menu anatomy with pinned header and scrollable list; `"sheet"` (default) renders mobile card sheet anatomy. */
  readonly presentation?: "popover" | "sheet";
  readonly layer: "models" | "effort";
  readonly reasoningLabel: string;
  readonly activeEffortId?: string | null;
  readonly activeEffortDisplayLabel?: string;
  readonly effortOptions: readonly ModelPickerEffortOption[];
  readonly currentModelLabel: string;
  readonly changeModelAriaLabel: string;
  readonly fastModeAvailable?: boolean;
  readonly fastModeActive?: boolean;
  readonly fastModeLabel?: string;
  readonly canResetEffort?: boolean;
  readonly effortAtDefault?: boolean;
  readonly resetEffortLabel?: string;
  readonly effortDisabled?: boolean;
  readonly machineSectionLabel?: string;
  readonly machineTabs: readonly ModelPickerMachineTab[];
  readonly selectedMachineId?: string;
  readonly agentSectionLabel: string;
  readonly agentTabs: readonly ModelPickerAgentTab[];
  readonly selectedAgentId?: string;
  readonly crossMachineNotice?: string;
  readonly handoffNotice?: string;
  readonly readiness?: AgentReadinessProps;
  readonly searchLabel: string;
  readonly clearSearchLabel?: string;
  readonly query: string;
  readonly modelsHeading: string;
  readonly families: readonly ModelPickerFamilyItem[];
  readonly loading?: boolean;
  readonly loadingLabel?: string;
  readonly emptySearchText?: string;
  readonly emptyCatalogTitle?: string;
  readonly emptyCatalogHint?: string;
  readonly statusMessage?: string;
  readonly statusError?: boolean;
  readonly retryLabel?: string;
  readonly manageAgentsLabel?: string;
  readonly configureLabel?: string;
  readonly busy?: boolean;
  readonly onSwitchToModels: () => void;
  readonly onSelectEffort: (effortId: string) => void;
  readonly onToggleFastMode?: () => void;
  readonly onResetEffort?: () => void;
  readonly onSelectMachine: (machineId: string) => void;
  readonly onSelectAgent: (agentId: string) => void;
  readonly onQueryChange: (query: string) => void;
  readonly onSelectFamily: (familyId: string) => void;
  readonly onRetry?: () => void;
  readonly onManageAgents?: () => void;
  readonly onConfigure?: () => void;
  readonly onHaptic?: (style: string) => void;
};

type FamilyRowProps = {
  readonly item: ModelPickerFamilyItem;
  readonly divider: boolean;
  readonly compact?: boolean;
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly onSelect: (id: string) => void;
};

type FamilyRowState = {
  pressing: boolean;
};

class ModelFamilyRow extends StatefulComponent<FamilyRowProps, FamilyRowState> {
  state: FamilyRowState = { pressing: false };

  onRender(): void {
    const { item, divider, compact, onSelect } = this.viewModel;
    const { c, m } = resolveEnvironment(this);
    const disabled = Boolean(item.disabled);
    const pressing = this.state.pressing && !disabled;

    if (compact) {
      <view
        class="oc-model-choice-row oc-settings-row"
        width="100%"
        minHeight={m.touch ? 42 : 32}
        paddingLeft={8}
        paddingRight={8}
        paddingTop={5}
        paddingBottom={5}
        borderRadius={m.radii.control}
        flexDirection="row"
        alignItems="center"
        gap={8}
        backgroundColor={pressing ? c.trackSubtle : undefined}
        accessibilityId={`oc-model-family-${item.id}`}
        accessibilityLabel={item.label}
        accessibilityCategory="button"
        accessibilityStateSelected={Boolean(item.selected)}
        accessibilityStateDisabled={disabled}
        onTouchStart={disabled ? undefined : () => this.setState({ pressing: true })}
        onTouchEnd={disabled ? undefined : () => this.setState({ pressing: false })}
        onTap={
          disabled
            ? undefined
            : () => {
                triggerHaptic("selection");
                onSelect(item.id);
              }
        }
      >
        <label
          value={item.label}
          font={m.fonts.body}
          color={disabled ? c.disabled : c.ink}
          flexGrow={1}
          flexShrink={1}
          minWidth={0}
          numberOfLines={1}
        />
        {item.backupLabel && (
          <view
            paddingLeft={6}
            paddingRight={6}
            paddingTop={1}
            paddingBottom={1}
            borderRadius={m.radii.pill}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
            accessibilityNavigation="ignored"
          >
            <label value={item.backupLabel} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
          </view>
        )}
        {item.selected && (
          <view width={16} alignItems="center" justifyContent="center" accessibilityNavigation="ignored">
            <Icon name="check" size={16} color={c.ink} />
          </view>
        )}
      </view>;
      return;
    }

    <view width="100%">
      {divider && <view height={0.5} marginLeft={14} marginRight={14} backgroundColor={c.border} />}
      <view width="100%" paddingLeft={6} paddingRight={6} paddingTop={3} paddingBottom={3}>
        <view
          class="oc-model-choice-row oc-settings-row"
          width="100%"
          minHeight={m.touch ? 46 : 38}
          paddingLeft={10}
          paddingRight={10}
          paddingTop={6}
          paddingBottom={6}
          borderRadius={m.radii.control}
          flexDirection="row"
          alignItems="center"
          gap={8}
          backgroundColor={pressing ? c.trackSubtle : item.selected ? c.trackSoft : undefined}
          accessibilityId={`oc-model-family-${item.id}`}
          accessibilityLabel={item.label}
          accessibilityCategory="button"
          accessibilityStateSelected={Boolean(item.selected)}
          accessibilityStateDisabled={disabled}
          onTouchStart={disabled ? undefined : () => this.setState({ pressing: true })}
          onTouchEnd={disabled ? undefined : () => this.setState({ pressing: false })}
          onTap={
            disabled
              ? undefined
              : () => {
                  triggerHaptic("selection");
                  onSelect(item.id);
                }
          }
        >
          <label
            value={item.label}
            font={item.selected ? m.fonts.rowTitle : m.fonts.body}
            color={disabled ? c.disabled : c.ink}
            flexGrow={1}
            flexShrink={1}
            minWidth={0}
            numberOfLines={1}
          />
          {item.backupLabel && (
            <view
              paddingLeft={6}
              paddingRight={6}
              paddingTop={2}
              paddingBottom={2}
              borderRadius={m.radii.pill}
              backgroundColor={c.recessed}
              borderWidth={0.5}
              borderColor={c.border}
              accessibilityNavigation="ignored"
            >
              <label value={item.backupLabel} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
            </view>
          )}
          <view width={18} alignItems="center" justifyContent="center" accessibilityNavigation="ignored">
            {item.selected && <Icon name="check" size={15} color={c.accent} />}
          </view>
        </view>
      </view>
    </view>;
  }
}

/**
 * Cross-platform Valdi Model & Reasoning Picker Surface for touch sheets and Composer popovers.
 */
export class ModelPickerSurface extends Component<ModelPickerSurfaceProps> {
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
    const isPopover = vm.presentation === "popover";
    const resetDisabled = Boolean(vm.effortDisabled || vm.effortAtDefault);

    if (vm.layer === "effort") {
      const currentEffort = vm.activeEffortId ?? vm.effortOptions[0]?.id ?? "";
      <view
        width="100%"
        paddingLeft={isPopover ? 12 : 10}
        paddingRight={isPopover ? 12 : 10}
        paddingTop={10}
        paddingBottom={isPopover ? 12 : 10}
        gap={isPopover ? 10 : 12}
      >
        <view width="100%" flexDirection="row" alignItems="center" justifyContent="space-between" gap={8}>
          <view width={isPopover ? 28 : 36} height={isPopover ? 28 : 36} alignItems="flex-start" justifyContent="center">
            {vm.fastModeAvailable && vm.onToggleFastMode && (
              <view
                class={isPopover ? "oc-ghost-button" : "oc-pill-button"}
                width={isPopover ? 28 : 36}
                height={isPopover ? 28 : 36}
                borderRadius={m.radii.control}
                backgroundColor={vm.fastModeActive ? c.accentSoft : isPopover ? undefined : c.trackSoft}
                borderWidth={isPopover && !vm.fastModeActive ? 0 : 0.5}
                borderColor={vm.fastModeActive ? c.accent : c.border}
                alignItems="center"
                justifyContent="center"
                accessibilityId="oc-model-fast-mode"
                accessibilityLabel={vm.fastModeLabel ?? ""}
                accessibilityCategory="button"
                accessibilityStateSelected={Boolean(vm.fastModeActive)}
                accessibilityStateDisabled={Boolean(vm.busy)}
                onTap={
                  vm.busy
                    ? undefined
                    : () => {
                        triggerHaptic("light");
                        vm.onToggleFastMode?.();
                      }
                }
              >
                <Icon
                  name={vm.fastModeActive ? "lightningFilled" : "lightning"}
                  size={16}
                  color={vm.fastModeActive ? c.accent : c.muted}
                />
              </view>
            )}
          </view>

          <view flexGrow={1} flexShrink={1} minWidth={0} alignItems="center" gap={isPopover ? 2 : 3}>
            <label
              value={vm.activeEffortDisplayLabel ?? vm.reasoningLabel}
              font={isPopover ? m.fonts.rowTitle : m.fonts.sectionTitle}
              color={c.ink}
              numberOfLines={1}
            />
            <view
              class={isPopover ? "oc-ghost-button" : "oc-pill-button"}
              minHeight={m.touch ? 32 : 24}
              paddingLeft={8}
              paddingRight={6}
              paddingTop={3}
              paddingBottom={3}
              borderRadius={isPopover ? 6 : m.radii.pill}
              backgroundColor={isPopover ? undefined : c.trackSoft}
              flexDirection="row"
              alignItems="center"
              gap={3}
              accessibilityId="oc-model-switch-layer"
              accessibilityLabel={vm.changeModelAriaLabel}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("selection");
                vm.onSwitchToModels();
              }}
            >
              <label value={vm.currentModelLabel} font={m.fonts.controlCompact} color={c.muted} numberOfLines={1} />
              <Icon name="chevronRight" size={13} color={c.muted} />
            </view>
          </view>

          <view width={isPopover ? 28 : 36} height={isPopover ? 28 : 36} alignItems="flex-end" justifyContent="center">
            {vm.canResetEffort && vm.onResetEffort && (
              <view
                class={isPopover ? "oc-ghost-button" : "oc-pill-button"}
                width={isPopover ? 28 : 36}
                height={isPopover ? 28 : 36}
                borderRadius={m.radii.control}
                backgroundColor={isPopover ? undefined : c.trackSoft}
                borderWidth={isPopover ? 0 : 0.5}
                borderColor={c.border}
                alignItems="center"
                justifyContent="center"
                opacity={resetDisabled ? 0.45 : 1}
                accessibilityId="oc-model-reset-effort"
                accessibilityLabel={vm.resetEffortLabel ?? ""}
                accessibilityCategory="button"
                accessibilityStateDisabled={resetDisabled}
                onTap={
                  resetDisabled
                    ? undefined
                    : () => {
                        triggerHaptic("light");
                        vm.onResetEffort?.();
                      }
                }
              >
                <Icon name="reset" size={14} color={resetDisabled ? c.disabled : c.muted} />
              </view>
            )}
          </view>
        </view>

        {vm.effortOptions.length > 0 && (
          <SegmentedControl
            id="oc-model-effort-segment"
            label={vm.reasoningLabel}
            value={currentEffort}
            options={vm.effortOptions.map((opt) => ({
              id: opt.id,
              title: opt.label,
              disabled: vm.effortDisabled,
            }))}
            disabled={vm.effortDisabled}
            touch={vm.touch}
            dark={dark}
            onChange={(nextId) => vm.onSelectEffort(nextId)}
          />
        )}
      </view>;
      return;
    }

    if (isPopover) {
      if (vm.emptyCatalogTitle) {
        <view width="100%" flexDirection="column">
          <view paddingLeft={14} paddingRight={14} paddingTop={14} paddingBottom={12} gap={4}>
            <label value={vm.emptyCatalogTitle} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
            {vm.emptyCatalogHint && (
              <label value={vm.emptyCatalogHint} font={m.fonts.caption} color={c.disabled} numberOfLines={0} />
            )}
          </view>
          {(vm.manageAgentsLabel || vm.configureLabel) && (
            <view width="100%" flexDirection="column">
              <view width="100%" height={0.5} backgroundColor={c.border} />
              <view class="oc-model-choice-list" width="100%" padding={6} gap={2}>
                {vm.manageAgentsLabel && vm.onManageAgents && (
                  <view
                    class="oc-model-choice-row oc-settings-row"
                    width="100%"
                    minHeight={m.touch ? 42 : 32}
                    paddingLeft={8}
                    paddingRight={8}
                    paddingTop={5}
                    paddingBottom={5}
                    borderRadius={m.radii.control}
                    flexDirection="row"
                    alignItems="center"
                    gap={8}
                    accessibilityId="oc-model-manage-agents"
                    accessibilityLabel={vm.manageAgentsLabel}
                    accessibilityCategory="button"
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onManageAgents?.();
                    }}
                  >
                    <label value={vm.manageAgentsLabel} font={m.fonts.body} color={c.ink} flexGrow={1} numberOfLines={1} />
                  </view>
                )}
                {vm.configureLabel && vm.onConfigure && (
                  <view
                    class="oc-model-choice-row oc-settings-row"
                    width="100%"
                    minHeight={m.touch ? 42 : 32}
                    paddingLeft={8}
                    paddingRight={8}
                    paddingTop={5}
                    paddingBottom={5}
                    borderRadius={m.radii.control}
                    flexDirection="row"
                    alignItems="center"
                    gap={8}
                    accessibilityId="oc-model-configure"
                    accessibilityLabel={vm.configureLabel}
                    accessibilityCategory="button"
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onConfigure?.();
                    }}
                  >
                    <Icon name="plus" size={16} color={c.muted} />
                    <label value={vm.configureLabel} font={m.fonts.body} color={c.ink} flexGrow={1} numberOfLines={1} />
                  </view>
                )}
              </view>
            </view>
          )}
        </view>;
        return;
      }

      <view width="100%" flexDirection="column">
        {vm.machineTabs.length > 1 && (
          <view width="100%" flexDirection="column" backgroundColor={c.trackSoft}>
            <view
              class="oc-model-tablist"
              width="100%"
              padding={6}
              flexDirection="row"
              flexWrap="wrap"
              alignItems="center"
              gap={4}
              accessibilityLabel={vm.machineSectionLabel ?? ""}
            >
              {vm.machineTabs.map((tab) => {
                const selected = tab.id === vm.selectedMachineId;
                return (
                  <view
                    key={tab.id}
                    class={selected ? "oc-model-tab oc-model-tab-selected" : "oc-model-tab oc-ghost-button"}
                    flexGrow={1}
                    minWidth={112}
                    minHeight={m.touch ? 38 : 32}
                    paddingLeft={10}
                    paddingRight={10}
                    paddingTop={5}
                    paddingBottom={5}
                    borderRadius={m.radii.control}
                    backgroundColor={selected ? c.surface : undefined}
                    borderWidth={selected ? 0.5 : 0}
                    borderColor={selected ? c.border : undefined}
                    flexDirection="row"
                    alignItems="center"
                    gap={6}
                    accessibilityId={`oc-model-machine-${tab.id}`}
                    accessibilityLabel={`${tab.label}, ${tab.badgeLabel}`}
                    accessibilityCategory="button"
                    accessibilityStateSelected={selected}
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onSelectMachine(tab.id);
                    }}
                  >
                    <Icon name={tab.icon} size={15} color={selected ? c.ink : c.disabled} />
                    <label
                      value={tab.label}
                      font={m.fonts.controlCompact}
                      color={selected ? c.ink : c.muted}
                      flexGrow={1}
                      flexShrink={1}
                      minWidth={0}
                      numberOfLines={1}
                    />
                    <view
                      paddingLeft={5}
                      paddingRight={5}
                      paddingTop={1}
                      paddingBottom={1}
                      borderRadius={4}
                      backgroundColor={selected && tab.activeTarget ? c.infoSurface : c.recessed}
                      accessibilityNavigation="ignored"
                    >
                      <label
                        value={tab.badgeLabel}
                        font={m.fonts.caption}
                        color={selected && tab.activeTarget ? c.info : c.muted}
                        numberOfLines={1}
                      />
                    </view>
                  </view>
                );
              })}
            </view>
            <view width="100%" height={0.5} backgroundColor={c.border} />
          </view>
        )}

        {vm.agentTabs.length > 0 && (
          <view width="100%" flexDirection="column">
            <view
              class="oc-model-tablist"
              width="100%"
              padding={8}
              flexDirection="row"
              flexWrap="wrap"
              alignItems="center"
              gap={4}
              accessibilityLabel={vm.agentSectionLabel}
            >
              {vm.agentTabs.map((agent) => {
                const selected = agent.id === vm.selectedAgentId;
                return (
                  <view
                    key={agent.id}
                    class={selected ? "oc-model-tab oc-model-tab-selected" : "oc-model-tab oc-ghost-button"}
                    minHeight={m.touch ? 34 : 28}
                    paddingLeft={10}
                    paddingRight={10}
                    paddingTop={4}
                    paddingBottom={4}
                    borderRadius={m.radii.control}
                    backgroundColor={selected ? c.navCurrent : undefined}
                    flexDirection="row"
                    alignItems="center"
                    gap={6}
                    opacity={agent.unready && !selected ? 0.72 : 1}
                    accessibilityId={`oc-model-agent-${agent.id}`}
                    accessibilityLabel={agent.label}
                    accessibilityCategory="button"
                    accessibilityStateSelected={selected}
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onSelectAgent(agent.id);
                    }}
                  >
                    <Icon name={agent.icon} size={16} color={selected ? c.ink : c.muted} />
                    <label
                      value={agent.label}
                      font={m.fonts.controlCompact}
                      color={selected ? c.ink : c.muted}
                      numberOfLines={1}
                    />
                  </view>
                );
              })}
            </view>
            <view width="100%" height={0.5} backgroundColor={c.border} />
          </view>
        )}

        {vm.crossMachineNotice && (
          <view
            marginLeft={8}
            marginRight={8}
            marginTop={6}
            paddingLeft={10}
            paddingRight={10}
            paddingTop={7}
            paddingBottom={7}
            borderRadius={m.radii.control}
            backgroundColor={c.warningSurface}
            borderWidth={0.5}
            borderColor={c.warning}
            flexDirection="row"
            alignItems="flex-start"
            gap={6}
            accessibilityId="oc-model-cross-machine"
          >
            <view paddingTop={1} accessibilityNavigation="ignored">
              <Icon name="warning" size={14} color={c.warning} />
            </view>
            <label
              value={vm.crossMachineNotice}
              font={m.fonts.caption}
              color={c.muted}
              flexGrow={1}
              flexShrink={1}
              minWidth={0}
              numberOfLines={0}
            />
          </view>
        )}

        {vm.handoffNotice && (
          <view width="100%" flexDirection="column">
            <view
              paddingLeft={12}
              paddingRight={12}
              paddingTop={7}
              paddingBottom={6}
              accessibilityId="oc-model-handoff"
            >
              <label value={vm.handoffNotice} font={m.fonts.caption} color={c.muted} numberOfLines={0} />
            </view>
            <view width="100%" height={0.5} backgroundColor={c.border} />
          </view>
        )}

        {vm.readiness ? (
          <AgentReadinessSurface {...vm.readiness} />
        ) : (
          <view width="100%" flexDirection="column">
            <view
              class="oc-model-search-row"
              width="100%"
              minHeight={m.touch ? 44 : 36}
              paddingLeft={12}
              paddingRight={8}
              flexDirection="row"
              alignItems="center"
              gap={8}
            >
              <Icon name="search" size={16} color={c.muted} />
              <textfield
                accessibilityId="oc-model-search"
                accessibilityLabel={vm.searchLabel}
                value={vm.query}
                placeholder={vm.searchLabel}
                placeholderColor={c.disabled}
                height={m.touch ? 42 : 34}
                flexGrow={1}
                flexShrink={1}
                flexBasis={0}
                minWidth={0}
                color={c.ink}
                font={m.fonts.body}
                contentType="noSuggestions"
                autocapitalization="none"
                autocorrection="none"
                onChange={(event) => vm.onQueryChange(event.text)}
              />
              {vm.query.length > 0 && vm.clearSearchLabel && (
                <view
                  class="oc-ghost-button"
                  width={m.touch ? 30 : 24}
                  height={m.touch ? 30 : 24}
                  borderRadius={12}
                  alignItems="center"
                  justifyContent="center"
                  accessibilityId="oc-model-search-clear"
                  accessibilityLabel={vm.clearSearchLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("light");
                    vm.onQueryChange("");
                  }}
                >
                  <Icon name="close" size={12} color={c.muted} />
                </view>
              )}
            </view>
            <view width="100%" height={0.5} backgroundColor={c.border} />

            <scroll class="oc-model-list-scroll" width="100%" maxHeight={320}>
              <view class="oc-model-choice-list opencraft-composer-intelligence-models" width="100%" padding={8} gap={2}>
                <view paddingLeft={8} paddingRight={8} paddingTop={2} paddingBottom={4}>
                  <label value={vm.modelsHeading} font={m.fonts.detail} color={c.muted} numberOfLines={1} />
                </view>

                {vm.families.map((family, index) => (
                  <ModelFamilyRow
                    key={family.id}
                    item={family}
                    divider={index > 0}
                    compact={true}
                    touch={vm.touch}
                    dark={dark}
                    onSelect={(id) => vm.onSelectFamily(id)}
                  />
                ))}

                {vm.emptySearchText && (
                  <view paddingLeft={8} paddingRight={8} paddingTop={6} paddingBottom={6} accessibilityId="oc-model-no-results">
                    <label value={vm.emptySearchText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
                  </view>
                )}

                {vm.loading && vm.families.length === 0 && (
                  <view
                    paddingLeft={8}
                    paddingRight={8}
                    paddingTop={8}
                    paddingBottom={8}
                    flexDirection="row"
                    alignItems="center"
                    gap={8}
                    accessibilityId="oc-model-loading"
                  >
                    <view class="oc-spin-ring" width={14} height={14} alignItems="center" justifyContent="center">
                      <Icon name="spinner" size={14} color={c.muted} />
                    </view>
                    {vm.loadingLabel && (
                      <label value={vm.loadingLabel} font={m.fonts.detail} color={c.muted} numberOfLines={1} />
                    )}
                  </view>
                )}

                {vm.statusMessage && (
                  <view
                    paddingLeft={8}
                    paddingRight={8}
                    paddingTop={6}
                    paddingBottom={6}
                    flexDirection="row"
                    alignItems="center"
                    justifyContent="space-between"
                    gap={8}
                    accessibilityId="oc-model-status"
                  >
                    <label
                      value={vm.statusMessage}
                      font={m.fonts.detail}
                      color={vm.statusError ? c.danger : c.muted}
                      flexGrow={1}
                      flexShrink={1}
                      minWidth={0}
                      numberOfLines={0}
                    />
                    {vm.statusError && vm.onRetry && vm.retryLabel && (
                      <view
                        class="oc-ghost-button"
                        minHeight={26}
                        paddingLeft={8}
                        paddingRight={8}
                        borderRadius={6}
                        flexDirection="row"
                        alignItems="center"
                        gap={4}
                        accessibilityId="oc-model-retry"
                        accessibilityLabel={vm.retryLabel}
                        accessibilityCategory="button"
                        onTap={() => {
                          triggerHaptic("light");
                          vm.onRetry?.();
                        }}
                      >
                        <Icon name="refresh" size={13} color={c.muted} />
                        <label value={vm.retryLabel} font={m.fonts.caption} color={c.ink} numberOfLines={1} />
                      </view>
                    )}
                  </view>
                )}
              </view>
            </scroll>
          </view>
        )}

        {vm.configureLabel && vm.onConfigure && (
          <view width="100%" flexDirection="column">
            <view width="100%" height={0.5} backgroundColor={c.border} />
            <view width="100%" padding={6}>
              <view
                class="oc-model-choice-row oc-settings-row"
                width="100%"
                minHeight={m.touch ? 42 : 32}
                paddingLeft={8}
                paddingRight={8}
                paddingTop={5}
                paddingBottom={5}
                borderRadius={m.radii.control}
                flexDirection="row"
                alignItems="center"
                gap={8}
                accessibilityId="oc-model-configure"
                accessibilityLabel={vm.configureLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onConfigure?.();
                }}
              >
                <Icon name="plus" size={16} color={c.muted} />
                <label value={vm.configureLabel} font={m.fonts.body} color={c.ink} flexGrow={1} numberOfLines={1} />
              </view>
            </view>
          </view>
        )}
      </view>;
      return;
    }

    <view width="100%" padding={10} gap={10}>
      {vm.machineTabs.length > 1 && (
        <view width="100%" flexDirection="row" flexWrap="wrap" gap={6}>
          {vm.machineTabs.map((tab) => {
            const selected = tab.id === vm.selectedMachineId;
            return (
              <view
                key={tab.id}
                class="oc-pill-button"
                minHeight={m.touch ? 38 : 32}
                paddingLeft={10}
                paddingRight={10}
                paddingTop={5}
                paddingBottom={5}
                borderRadius={m.radii.control}
                backgroundColor={selected ? c.surface : c.trackSoft}
                borderWidth={0.5}
                borderColor={selected ? c.accent : c.border}
                flexDirection="row"
                alignItems="center"
                gap={6}
                accessibilityId={`oc-model-machine-${tab.id}`}
                accessibilityLabel={`${tab.label}, ${tab.badgeLabel}`}
                accessibilityCategory="button"
                accessibilityStateSelected={selected}
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onSelectMachine(tab.id);
                }}
              >
                <Icon name={tab.icon} size={14} color={selected ? c.accent : c.muted} />
                <label value={tab.label} font={m.fonts.controlCompact} color={c.ink} numberOfLines={1} />
                <label value={tab.badgeLabel} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
              </view>
            );
          })}
        </view>
      )}

      {vm.agentTabs.length > 0 && (
        <view width="100%" flexDirection="row" flexWrap="wrap" gap={6}>
          {vm.agentTabs.map((agent) => {
            const selected = agent.id === vm.selectedAgentId;
            return (
              <view
                key={agent.id}
                class="oc-pill-button"
                minHeight={m.touch ? 40 : 32}
                paddingLeft={12}
                paddingRight={12}
                paddingTop={6}
                paddingBottom={6}
                borderRadius={m.radii.pill}
                backgroundColor={selected ? c.navCurrent : c.trackSoft}
                borderWidth={0.5}
                borderColor={selected ? c.ink : c.border}
                flexDirection="row"
                alignItems="center"
                gap={6}
                opacity={agent.unready && !selected ? 0.72 : 1}
                accessibilityId={`oc-model-agent-${agent.id}`}
                accessibilityLabel={agent.label}
                accessibilityCategory="button"
                accessibilityStateSelected={selected}
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onSelectAgent(agent.id);
                }}
              >
                <Icon name={agent.icon} size={15} color={selected ? c.ink : c.muted} />
                <label
                  value={agent.label}
                  font={selected ? m.fonts.control : m.fonts.controlCompact}
                  color={selected ? c.ink : c.muted}
                  numberOfLines={1}
                />
              </view>
            );
          })}
        </view>
      )}

      {vm.crossMachineNotice && (
        <Banner id="oc-model-cross-machine" tone="warning" title={vm.crossMachineNotice} touch={vm.touch} dark={dark} />
      )}
      {vm.handoffNotice && (
        <Banner id="oc-model-handoff" tone="info" title={vm.handoffNotice} touch={vm.touch} dark={dark} />
      )}

      {vm.readiness ? (
        <AgentReadinessSurface {...vm.readiness} />
      ) : (
        <view width="100%" gap={10}>
          <TextField
            id="oc-model-search"
            label=""
            hideLabel={true}
            leadingIcon="search"
            value={vm.query}
            placeholder={vm.searchLabel}
            clearTitle={vm.clearSearchLabel}
            touch={vm.touch}
            dark={dark}
            autocapitalization="none"
            onChange={(next) => vm.onQueryChange(next)}
          />

          {vm.families.length > 0 && (
            <SettingsGroup title={vm.modelsHeading} touch={vm.touch} dark={dark}>
              {vm.families.map((family, index) => (
                <ModelFamilyRow
                  key={family.id}
                  item={family}
                  divider={index > 0}
                  touch={vm.touch}
                  dark={dark}
                  onSelect={(id) => vm.onSelectFamily(id)}
                />
              ))}
            </SettingsGroup>
          )}

          {vm.emptySearchText && (
            <Banner id="oc-model-no-results" tone="info" title={vm.emptySearchText} touch={vm.touch} dark={dark} />
          )}

          {vm.statusMessage && (
            <Banner
              id="oc-model-status"
              tone={vm.statusError ? "danger" : "info"}
              title={vm.statusMessage}
              actionTitle={vm.statusError && vm.onRetry ? vm.retryLabel : undefined}
              touch={vm.touch}
              dark={dark}
              onAction={vm.onRetry}
            />
          )}
        </view>
      )}

      {vm.configureLabel && vm.onConfigure && (
        <Button
          id="oc-model-configure"
          title={vm.configureLabel}
          variant="quiet"
          leadingIcon="plus"
          touch={vm.touch}
          dark={dark}
          onPress={vm.onConfigure}
        />
      )}
    </view>;
  }
}
