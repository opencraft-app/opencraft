import { Component, StatefulComponent } from "valdi_core/src/Component";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { SegmentedControl } from "./SegmentedControl";
import { SettingsGroup } from "./SettingsGroup";
import { TextField } from "./TextField";
import { themeColors, themeMetrics } from "./tokens";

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
  readonly searchLabel: string;
  readonly clearSearchLabel?: string;
  readonly query: string;
  readonly modelsHeading: string;
  readonly families: readonly ModelPickerFamilyItem[];
  readonly emptySearchText?: string;
  readonly statusMessage?: string;
  readonly statusError?: boolean;
  readonly retryLabel?: string;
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
  readonly onConfigure?: () => void;
  readonly onHaptic?: (style: string) => void;
};

type FamilyRowProps = {
  readonly item: ModelPickerFamilyItem;
  readonly divider: boolean;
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
    const { item, divider, touch, dark, onSelect } = this.viewModel;
    const c = themeColors(dark);
    const m = themeMetrics(touch);
    const disabled = Boolean(item.disabled);
    const pressing = this.state.pressing && !disabled;

    <view width="100%">
      {divider && <view height={0.5} marginLeft={14} marginRight={14} backgroundColor={c.border} />}
      <view width="100%" paddingLeft={6} paddingRight={6} paddingTop={3} paddingBottom={3}>
        <view
          class="oc-settings-row"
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
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);

    if (vm.layer === "effort") {
      const currentEffort = vm.activeEffortId ?? vm.effortOptions[0]?.id ?? "";
      <view width="100%" padding={10} gap={12}>
        <view
          width="100%"
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          gap={8}
        >
          <view width={36} height={36} alignItems="flex-start" justifyContent="center">
            {vm.fastModeAvailable && vm.onToggleFastMode && (
              <view
                class="oc-pill-button"
                width={36}
                height={36}
                borderRadius={m.radii.control}
                backgroundColor={vm.fastModeActive ? c.accentSoft : c.trackSoft}
                borderWidth={0.5}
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
                <Icon name="sparkle" size={16} color={vm.fastModeActive ? c.accent : c.muted} />
              </view>
            )}
          </view>

          <view flexGrow={1} flexShrink={1} minWidth={0} alignItems="center" gap={3}>
            <label
              value={vm.activeEffortDisplayLabel ?? vm.reasoningLabel}
              font={m.fonts.sectionTitle}
              color={c.ink}
              numberOfLines={1}
            />
            <view
              class="oc-pill-button"
              minHeight={m.touch ? 34 : 28}
              paddingLeft={10}
              paddingRight={8}
              paddingTop={4}
              paddingBottom={4}
              borderRadius={m.radii.pill}
              backgroundColor={c.trackSoft}
              flexDirection="row"
              alignItems="center"
              gap={4}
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

          <view width={36} height={36} alignItems="flex-end" justifyContent="center">
            {vm.canResetEffort && vm.onResetEffort && (
              <view
                class="oc-pill-button"
                width={36}
                height={36}
                borderRadius={m.radii.control}
                backgroundColor={c.trackSoft}
                borderWidth={0.5}
                borderColor={c.border}
                alignItems="center"
                justifyContent="center"
                accessibilityId="oc-model-reset-effort"
                accessibilityLabel={vm.resetEffortLabel ?? ""}
                accessibilityCategory="button"
                accessibilityStateDisabled={Boolean(vm.effortDisabled)}
                onTap={
                  vm.effortDisabled
                    ? undefined
                    : () => {
                        triggerHaptic("light");
                        vm.onResetEffort?.();
                      }
                }
              >
                <Icon name="refresh" size={15} color={vm.effortDisabled ? c.disabled : c.muted} />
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

      <TextField
        id="oc-model-search"
        label=""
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

      {vm.configureLabel && vm.onConfigure && (
        <Button
          id="oc-model-configure"
          title={vm.configureLabel}
          variant="quiet"
          leadingIcon="plus"
          touch={vm.touch}
          dark={dark}
          onPress={() => {
            triggerHaptic("selection");
            vm.onConfigure?.();
          }}
        />
      )}
    </view>;
  }
}
