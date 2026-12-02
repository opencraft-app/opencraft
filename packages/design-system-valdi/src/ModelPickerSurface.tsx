import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { StatefulComponent } from "valdi_core/src/Component";
import { systemFont, systemMediumFont, systemSemiboldFont } from "valdi_core/src/SystemFont";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { themeColors } from "./tokens";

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
    const { item, onSelect } = this.viewModel;
    const { dark, c, m } = resolveEnvironment(this);
    const disabled = Boolean(item.disabled);
    const pressing = this.state.pressing && !disabled;
    const selectedBg = dark ? "rgba(237, 237, 237, 0.085)" : "rgba(48, 48, 48, 0.056)";
    const pressedBg = dark ? "rgba(237, 237, 237, 0.13)" : "rgba(48, 48, 48, 0.092)";

    <view
      class="oc-ghost-button"
      width="100%"
      minHeight={m.touch ? 44 : 36}
      paddingLeft={12}
      paddingRight={12}
      paddingTop={6}
      paddingBottom={6}
      borderRadius={10}
      flexDirection="row"
      alignItems="center"
      gap={10}
      backgroundColor={pressing ? pressedBg : item.selected ? selectedBg : undefined}
      opacity={disabled ? 0.45 : 1}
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
        font={item.selected ? systemSemiboldFont(m.touch ? 15.5 : 14) : systemFont(m.touch ? 15.5 : 14)}
        color={disabled ? c.disabled : c.ink}
        flexGrow={1}
        flexShrink={1}
        minWidth={0}
        numberOfLines={1}
      />
      {item.backupLabel && (
        <view
          paddingLeft={7}
          paddingRight={7}
          paddingTop={2}
          paddingBottom={2}
          borderRadius={6}
          backgroundColor={c.trackSubtle}
          accessibilityNavigation="ignored"
        >
          <label value={item.backupLabel} font={systemMediumFont(11.5)} color={c.muted} numberOfLines={1} />
        </view>
      )}
      <view width={20} alignItems="center" justifyContent="center" accessibilityNavigation="ignored">
        {item.selected && <Icon name="check" size={16} color={c.ink} />}
      </view>
    </view>;
  }
}

type CapsuleSliderProps = {
  readonly label: string;
  readonly options: readonly ModelPickerEffortOption[];
  readonly activeId: string | null | undefined;
  readonly disabled?: boolean;
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly onSelect: (id: string) => void;
};

type CapsuleSliderState = {
  trackWidth: number;
  pressing: boolean;
};

/**
 * Native Valdi counterpart of `@opencraft/design-system-web/discrete-slider` (`appearance="capsule"`).
 */
class ValdiCapsuleDiscreteSlider extends StatefulComponent<CapsuleSliderProps, CapsuleSliderState> {
  state: CapsuleSliderState = { trackWidth: 0, pressing: false };

  private setPressing(pressing: boolean): void {
    if (this.state.pressing === pressing) return;
    this.animate({ duration: 0.12, curve: AnimationCurve.EaseOut }, () => {
      this.setState({ pressing });
    });
  }

  private selectAtX(x: number): void {
    const { options, disabled, activeId, onSelect } = this.viewModel;
    if (disabled || options.length === 0) return;
    const width = this.state.trackWidth;
    if (width <= 0) return;
    const thumbSize = this.viewModel.touch !== false ? 32 : 28;
    const usable = Math.max(1, width - thumbSize);
    const clampedRatio = Math.max(0, Math.min(1, (x - thumbSize / 2) / usable));
    const idx = Math.round(clampedRatio * Math.max(0, options.length - 1));
    const chosen = options[idx];
    if (chosen && chosen.id !== activeId) {
      triggerHaptic("selection");
      onSelect(chosen.id);
    }
  }

  onRender(): void {
    const { label, options, activeId, disabled, touch, dark, onSelect } = this.viewModel;
    const c = themeColors(dark);
    const isTouch = touch !== false;
    const count = options.length;
    if (count === 0) return;

    const selectedIdx = options.findIndex((o) => o.id === activeId);
    const resolvedIdx = selectedIdx >= 0 ? selectedIdx : 0;
    const hasSelection = selectedIdx >= 0;
    const maxStep = Math.max(1, count - 1);
    const ratio = count === 1 ? 1 : resolvedIdx / maxStep;

    const trackHeight = isTouch ? 32 : 28;
    const thumbSize = isTouch ? 32 : 28;
    const hitHeight = isTouch ? 46 : 40;
    const measuredW = this.state.trackWidth;
    const fallbackW = 320;
    const effectiveW = measuredW > 0 ? measuredW : fallbackW;
    const usableSpan = Math.max(0, effectiveW - thumbSize);
    const thumbLeft = Math.round(ratio * usableSpan * 10) / 10;
    const fillWidth = Math.max(thumbSize, Math.round((thumbLeft + thumbSize) * 10) / 10);

    const trackBg = dark ? "rgba(237, 237, 237, 0.095)" : "rgba(48, 48, 48, 0.072)";
    const knobBg = dark ? "#f4f4f6" : "#ffffff";
    const knobShadow = this.state.pressing
      ? dark
        ? "complex 0 2 10 rgba(0, 0, 0, 0.50)"
        : "complex 0 2 8 rgba(24, 24, 28, 0.22)"
      : dark
        ? "complex 0 2 6 rgba(0, 0, 0, 0.42)"
        : "complex 0 1.5 5 rgba(24, 24, 28, 0.16)";

    <view width="100%" gap={8} opacity={disabled ? 0.48 : 1} accessibilityId="oc-model-effort-segment">
      <view
        width="100%"
        height={hitHeight}
        justifyContent="center"
        position="relative"
        onLayout={(frame) => {
          if (Math.abs(frame.width - this.state.trackWidth) > 0.5) {
            this.setState({ trackWidth: frame.width });
          }
        }}
        onTouchStart={disabled ? undefined : () => this.setPressing(true)}
        onTouchEnd={disabled ? undefined : () => this.setPressing(false)}
        onDrag={
          disabled
            ? undefined
            : (event) => {
                this.setPressing(event.state !== 2);
                this.selectAtX(event.x);
              }
        }
      >
        {/* Capsule Track */}
        <view
          width="100%"
          height={trackHeight}
          borderRadius={trackHeight / 2}
          backgroundColor={trackBg}
          borderWidth={0.5}
          borderColor={c.border}
          position="relative"
          justifyContent="center"
        >
          {/* Filled Capsule Range */}
          {hasSelection && measuredW > 0 && (
            <view
              position="absolute"
              left={0}
              top={0}
              bottom={0}
              width={fillWidth}
              borderRadius={trackHeight / 2}
              backgroundColor={c.accent}
              accessibilityNavigation="ignored"
            />
          )}

          {/* Discrete Stop Ticks */}
          <view
            position="absolute"
            left={thumbSize / 2}
            right={thumbSize / 2}
            top={0}
            bottom={0}
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            accessibilityNavigation="ignored"
          >
            {options.map((opt, idx) => {
              const filled = hasSelection && idx <= resolvedIdx;
              return (
                <view
                  key={`tick-${opt.id}`}
                  width={4}
                  height={4}
                  borderRadius={2}
                  backgroundColor={filled ? "#ffffff" : c.disabled}
                  opacity={idx === resolvedIdx && hasSelection ? 0 : filled ? 0.65 : 0.45}
                />
              );
            })}
          </view>
        </view>

        {/* Visual Elevated Knob */}
        {hasSelection && measuredW > 0 && (
          <view
            position="absolute"
            left={thumbLeft}
            top={(hitHeight - thumbSize) / 2}
            width={thumbSize}
            height={thumbSize}
            borderRadius={thumbSize / 2}
            backgroundColor={knobBg}
            borderWidth={0.5}
            borderColor={dark ? "rgba(255, 255, 255, 0.24)" : "rgba(48, 48, 48, 0.14)"}
            scaleX={this.state.pressing && !disabled ? 1.06 : 1}
            scaleY={this.state.pressing && !disabled ? 1.06 : 1}
            boxShadow={knobShadow}
            accessibilityNavigation="ignored"
          />
        )}

        {/* Accessible & Tap-Direct Discrete Stop Targets */}
        <view
          position="absolute"
          left={0}
          right={0}
          top={0}
          bottom={0}
          flexDirection="row"
          alignItems="stretch"
        >
          {options.map((opt) => {
            const isSelected = opt.id === activeId;
            return (
              <view
                key={`stop-${opt.id}`}
                flexGrow={1}
                flexBasis={0}
                accessibilityId={`oc-model-effort-stop-${opt.id}`}
                accessibilityLabel={`${label}: ${opt.label}`}
                accessibilityCategory="button"
                accessibilityStateSelected={isSelected}
                accessibilityStateDisabled={Boolean(disabled)}
                onTap={
                  disabled
                    ? undefined
                    : () => {
                        triggerHaptic("selection");
                        onSelect(opt.id);
                      }
                }
              />
            );
          })}
        </view>
      </view>

      {/* Stop Labels Row */}
      <view width="100%" flexDirection="row" alignItems="center" justifyContent="space-between" paddingLeft={4} paddingRight={4}>
        {options.map((opt, idx) => {
          const isSelected = opt.id === activeId;
          const align = idx === 0 ? "left" : idx === count - 1 ? "right" : "center";
          return (
            <label
              key={`lbl-${opt.id}`}
              value={opt.label}
              font={isSelected ? systemSemiboldFont(12.5) : systemFont(12)}
              color={isSelected ? c.ink : c.muted}
              textAlign={align}
              numberOfLines={1}
              accessibilityNavigation="ignored"
            />
          );
        })}
      </view>
    </view>;
  }
}

type SurfaceState = {
  pressingAgentId: string | null;
  pressingMachineId: string | null;
  pressingSwitchModel: boolean;
  pressingConfigure: boolean;
};

/**
 * Cross-platform Valdi Model & Reasoning Browser Surface matching OpenCraft's `.opencraft-composer-model-browser`
 * and `.opencraft-composer-effort` (`DiscreteSlider appearance="capsule"`).
 */
export class ModelPickerSurface extends StatefulComponent<ModelPickerSurfaceProps, SurfaceState> {
  state: SurfaceState = {
    pressingAgentId: null,
    pressingMachineId: null,
    pressingSwitchModel: false,
    pressingConfigure: false,
  };

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  private renderInlineNotice(id: string, text: string, warning: boolean, dark: boolean): void {
    const c = themeColors(dark);
    <view
      accessibilityId={id}
      marginLeft={14}
      marginRight={14}
      marginTop={10}
      paddingLeft={11}
      paddingRight={11}
      paddingTop={8}
      paddingBottom={8}
      borderRadius={10}
      backgroundColor={warning ? c.warningSurface : c.recessed}
      borderWidth={0.5}
      borderColor={warning ? c.warning : c.border}
      flexDirection="row"
      alignItems="flex-start"
      gap={8}
    >
      <view paddingTop={1} flexShrink={0}>
        <Icon name={warning ? "warning" : "info"} size={14} color={warning ? c.warning : c.muted} />
      </view>
      <label
        value={text}
        font={systemFont(12.5)}
        color={warning ? c.warning : c.muted}
        flexGrow={1}
        flexShrink={1}
        minWidth={0}
        numberOfLines={0}
      />
    </view>;
  }

  onRender(): void {
    const vm = this.viewModel;
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
    const { dark, c, m } = resolveEnvironment(this);

    if (vm.layer === "effort") {
      <view width="100%" paddingLeft={18} paddingRight={18} paddingTop={8} paddingBottom={12} gap={14}>
        <view width="100%" flexDirection="row" alignItems="center" justifyContent="space-between" gap={8}>
          <view width={38} height={38} alignItems="flex-start" justifyContent="center">
            {vm.fastModeAvailable && vm.onToggleFastMode && (
              <view
                class="oc-ghost-button"
                width={38}
                height={38}
                borderRadius={11}
                backgroundColor={vm.fastModeActive ? c.accentSoft : undefined}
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
                  name={vm.fastModeActive ? "lightning" : "lightningOutline"}
                  size={18}
                  color={vm.fastModeActive ? c.accent : c.muted}
                />
              </view>
            )}
          </view>

          <view flexGrow={1} flexShrink={1} minWidth={0} alignItems="center" gap={4}>
            <label
              value={vm.activeEffortDisplayLabel ?? vm.reasoningLabel}
              font={systemSemiboldFont(m.touch ? 17 : 15)}
              color={c.ink}
              numberOfLines={1}
            />
            <view
              class="oc-ghost-button"
              minHeight={m.touch ? 30 : 26}
              paddingLeft={10}
              paddingRight={7}
              paddingTop={3}
              paddingBottom={3}
              borderRadius={999}
              backgroundColor={this.state.pressingSwitchModel ? c.trackSubtle : c.trackSoft}
              flexDirection="row"
              alignItems="center"
              gap={4}
              accessibilityId="oc-model-switch-layer"
              accessibilityLabel={vm.changeModelAriaLabel}
              accessibilityCategory="button"
              onTouchStart={() => this.setState({ pressingSwitchModel: true })}
              onTouchEnd={() => this.setState({ pressingSwitchModel: false })}
              onTap={() => {
                triggerHaptic("selection");
                vm.onSwitchToModels();
              }}
            >
              <label
                value={vm.currentModelLabel}
                font={systemMediumFont(m.touch ? 13 : 12.5)}
                color={c.muted}
                numberOfLines={1}
              />
              <Icon name="chevronRight" size={13} color={c.muted} />
            </view>
          </view>

          <view width={38} height={38} alignItems="flex-end" justifyContent="center">
            {vm.canResetEffort && vm.onResetEffort && (
              <view
                class="oc-ghost-button"
                width={38}
                height={38}
                borderRadius={11}
                alignItems="center"
                justifyContent="center"
                opacity={vm.effortDisabled ? 0.4 : 1}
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
                <Icon name="reset" size={17} color={vm.effortDisabled ? c.disabled : c.muted} />
              </view>
            )}
          </view>
        </view>

        {vm.effortOptions.length > 0 && (
          <ValdiCapsuleDiscreteSlider
            label={vm.reasoningLabel}
            options={vm.effortOptions}
            activeId={vm.activeEffortId}
            disabled={vm.effortDisabled}
            touch={vm.touch}
            dark={dark}
            onSelect={(nextId) => vm.onSelectEffort(nextId)}
          />
        )}
      </view>;
      return;
    }

    const agentSelectedBg = dark ? "rgba(237, 237, 237, 0.135)" : "rgba(48, 48, 48, 0.082)";
    const agentPressedBg = dark ? "rgba(237, 237, 237, 0.08)" : "rgba(48, 48, 48, 0.05)";
    const machineWellBg = dark ? "#19191c" : "#f0f0f2";

    <view width="100%">
      {/* 1. Multi-Machine Browser Tabs Well */}
      {vm.machineTabs.length > 1 && (
        <view width="100%" backgroundColor={machineWellBg} paddingTop={18} paddingLeft={8} paddingRight={8}>
          <scroll horizontal={true} showsHorizontalScrollIndicator={false} width="100%">
            <view flexDirection="row" alignItems="stretch" gap={4}>
              {vm.machineTabs.map((tab) => {
                const selected = tab.id === vm.selectedMachineId;
                const pressing = this.state.pressingMachineId === tab.id;
                const badgeActive = selected && Boolean(tab.activeTarget);
                return (
                  <view
                    key={tab.id}
                    minHeight={m.touch ? 42 : 36}
                    paddingLeft={12}
                    paddingRight={12}
                    paddingTop={6}
                    paddingBottom={6}
                    borderRadius="11 11 0 0"
                    backgroundColor={selected ? c.surface : pressing ? c.trackSoft : undefined}
                    flexDirection="row"
                    alignItems="center"
                    gap={6}
                    accessibilityId={`oc-model-machine-${tab.id}`}
                    accessibilityLabel={`${tab.label}, ${tab.badgeLabel}`}
                    accessibilityCategory="button"
                    accessibilityStateSelected={selected}
                    onTouchStart={() => this.setState({ pressingMachineId: tab.id })}
                    onTouchEnd={() => this.setState({ pressingMachineId: null })}
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onSelectMachine(tab.id);
                    }}
                  >
                    <Icon name={tab.icon} size={15} color={selected ? c.ink : c.muted} />
                    <label
                      value={tab.label}
                      font={selected ? systemSemiboldFont(13.5) : systemMediumFont(13.5)}
                      color={selected ? c.ink : c.muted}
                      numberOfLines={1}
                    />
                    <view
                      paddingLeft={6}
                      paddingRight={6}
                      paddingTop={1.5}
                      paddingBottom={1.5}
                      borderRadius={5}
                      backgroundColor={badgeActive ? c.accentSoft : c.trackSubtle}
                      accessibilityNavigation="ignored"
                    >
                      <label
                        value={tab.badgeLabel}
                        font={systemMediumFont(11)}
                        color={badgeActive ? c.accent : c.muted}
                        numberOfLines={1}
                      />
                    </view>
                  </view>
                );
              })}
            </view>
          </scroll>
        </view>
      )}

      {/* 2. Agent Source Tabs Strip */}
      {vm.agentTabs.length > 0 && (
        <view width="100%">
          <view width="100%" paddingTop={8} paddingBottom={8}>
            <scroll horizontal={true} showsHorizontalScrollIndicator={false} width="100%">
              <view flexDirection="row" alignItems="center" gap={6} paddingLeft={14} paddingRight={14}>
                {vm.agentTabs.map((agent) => {
                  const selected = agent.id === vm.selectedAgentId;
                  const pressing = this.state.pressingAgentId === agent.id;
                  return (
                    <view
                      key={agent.id}
                      class="oc-ghost-button"
                      minHeight={m.touch ? 36 : 30}
                      paddingLeft={12}
                      paddingRight={13}
                      paddingTop={6}
                      paddingBottom={6}
                      borderRadius={10}
                      backgroundColor={selected ? agentSelectedBg : pressing ? agentPressedBg : undefined}
                      flexDirection="row"
                      alignItems="center"
                      gap={7}
                      opacity={agent.unready && !selected ? 0.68 : 1}
                      accessibilityId={`oc-model-agent-${agent.id}`}
                      accessibilityLabel={agent.label}
                      accessibilityCategory="button"
                      accessibilityStateSelected={selected}
                      onTouchStart={() => this.setState({ pressingAgentId: agent.id })}
                      onTouchEnd={() => this.setState({ pressingAgentId: null })}
                      onTap={() => {
                        triggerHaptic("selection");
                        vm.onSelectAgent(agent.id);
                      }}
                    >
                      <Icon name={agent.icon} size={16} color={selected ? c.ink : c.muted} />
                      <label
                        value={agent.label}
                        font={selected ? systemSemiboldFont(m.touch ? 14 : 13) : systemMediumFont(m.touch ? 14 : 13)}
                        color={selected ? c.ink : c.muted}
                        numberOfLines={1}
                      />
                      {agent.currentConversation && !selected && (
                        <view
                          width={5}
                          height={5}
                          borderRadius={2.5}
                          backgroundColor={c.accent}
                          accessibilityNavigation="ignored"
                        />
                      )}
                    </view>
                  );
                })}
              </view>
            </scroll>
          </view>
          <view width="100%" height={0.5} backgroundColor={c.border} />
        </view>
      )}

      {/* 3. Notices */}
      {vm.crossMachineNotice && this.renderInlineNotice("oc-model-cross-machine", vm.crossMachineNotice, true, dark)}
      {vm.handoffNotice && this.renderInlineNotice("oc-model-handoff", vm.handoffNotice, false, dark)}

      {/* 4. Flush Inline Search Row */}
      <view width="100%">
        <view
          width="100%"
          minHeight={m.touch ? 46 : 40}
          paddingLeft={16}
          paddingRight={12}
          flexDirection="row"
          alignItems="center"
          gap={10}
        >
          <Icon name="search" size={17} color={c.muted} />
          <textfield
            accessibilityId="oc-model-search"
            accessibilityLabel={vm.searchLabel}
            value={vm.query}
            placeholder={vm.searchLabel}
            placeholderColor={c.disabled}
            height={m.touch ? 44 : 38}
            flexGrow={1}
            flexShrink={1}
            flexBasis={0}
            minWidth={0}
            color={c.ink}
            font={systemFont(m.touch ? 16 : 14)}
            contentType="noSuggestions"
            autocapitalization="none"
            autocorrection="none"
            onChange={(event) => vm.onQueryChange(event.text)}
          />
          {vm.query.length > 0 && (
            <view
              accessibilityId="oc-model-search-clear"
              accessibilityLabel={vm.clearSearchLabel ?? vm.searchLabel}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("light");
                vm.onQueryChange("");
              }}
              width={24}
              height={24}
              borderRadius={12}
              backgroundColor={c.trackSubtle}
              alignItems="center"
              justifyContent="center"
            >
              <Icon name="close" size={12} color={c.muted} />
            </view>
          )}
        </view>
        <view width="100%" height={0.5} backgroundColor={c.border} />
      </view>

      {/* 5. Menu-Style Model Families List */}
      <view width="100%" paddingLeft={10} paddingRight={10} paddingTop={8} paddingBottom={8} gap={2}>
        {vm.families.length > 0 && vm.modelsHeading.length > 0 && (
          <view paddingLeft={12} paddingRight={12} paddingTop={2} paddingBottom={4}>
            <label
              value={vm.modelsHeading}
              font={systemMediumFont(12)}
              color={c.disabled}
              accessibilityCategory="header"
              numberOfLines={1}
            />
          </view>
        )}

        {vm.families.map((family) => (
          <ModelFamilyRow
            key={family.id}
            item={family}
            touch={vm.touch}
            dark={dark}
            onSelect={(id) => vm.onSelectFamily(id)}
          />
        ))}

        {vm.emptySearchText && (
          <view accessibilityId="oc-model-no-results" paddingLeft={12} paddingRight={12} paddingTop={14} paddingBottom={14}>
            <label value={vm.emptySearchText} font={systemFont(13.5)} color={c.muted} numberOfLines={0} />
          </view>
        )}

        {vm.statusMessage && (
          <view
            accessibilityId="oc-model-status"
            paddingLeft={12}
            paddingRight={12}
            paddingTop={10}
            paddingBottom={10}
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            gap={10}
          >
            <label
              value={vm.statusMessage}
              font={systemFont(13)}
              color={vm.statusError ? c.danger : c.muted}
              flexGrow={1}
              flexShrink={1}
              minWidth={0}
              numberOfLines={0}
            />
            {vm.statusError && vm.onRetry && vm.retryLabel && (
              <view
                accessibilityId="oc-model-status-retry"
                accessibilityLabel={vm.retryLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onRetry?.();
                }}
                paddingLeft={10}
                paddingRight={10}
                paddingTop={5}
                paddingBottom={5}
                borderRadius={8}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
              >
                <label value={vm.retryLabel} font={systemMediumFont(12.5)} color={c.ink} numberOfLines={1} />
              </view>
            )}
          </view>
        )}
      </view>

      {/* 6. Configure / Add Models Menu Row */}
      {vm.configureLabel && vm.onConfigure && (
        <view width="100%">
          <view height={0.5} marginLeft={16} marginRight={16} backgroundColor={c.border} />
          <view width="100%" paddingLeft={10} paddingRight={10} paddingTop={6} paddingBottom={6}>
            <view
              class="oc-ghost-button"
              width="100%"
              minHeight={m.touch ? 44 : 36}
              paddingLeft={12}
              paddingRight={12}
              borderRadius={10}
              flexDirection="row"
              alignItems="center"
              gap={9}
              backgroundColor={this.state.pressingConfigure ? agentPressedBg : undefined}
              accessibilityId="oc-model-configure"
              accessibilityLabel={vm.configureLabel}
              accessibilityCategory="button"
              onTouchStart={() => this.setState({ pressingConfigure: true })}
              onTouchEnd={() => this.setState({ pressingConfigure: false })}
              onTap={() => {
                triggerHaptic("selection");
                vm.onConfigure?.();
              }}
            >
              <Icon name="plus" size={16} color={c.muted} />
              <label
                value={vm.configureLabel}
                font={systemMediumFont(m.touch ? 15 : 13.5)}
                color={c.muted}
                numberOfLines={1}
              />
            </view>
          </view>
        </view>
      )}
    </view>;
  }
}
