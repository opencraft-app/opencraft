import { Component } from "valdi_core/src/Component";
import { systemFont } from "valdi_core/src/SystemFont";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

export interface NewThreadStarterPromptItem {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly icon?: IconName;
}

export interface NewThreadDraftSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly heading: string;
  readonly subtitle?: string;
  readonly hostLabel?: string;
  readonly hostRole?: "local" | "server" | "cloud";
  readonly hostStatusTone?: "ready" | "connecting" | "offline";
  readonly workspaceLabel?: string;
  readonly showExecutionPills?: boolean;
  readonly disabled?: boolean;
  readonly starterPrompts?: readonly NewThreadStarterPromptItem[];
  readonly hasSetupNoticeSlot?: boolean;
  readonly hasComposerSlot?: boolean;
  readonly onTapHostPill?: () => void;
  readonly onTapWorkspacePill?: () => void;
  readonly onSelectStarter?: (prompt: string) => void;
  readonly onHaptic?: (style: string) => void;
}

function resolveHostIcon(role?: "local" | "server" | "cloud"): IconName {
  if (role === "cloud") return "cloud";
  if (role === "server") return "server";
  return "laptop";
}

export class NewThreadDraftSurface extends Component<NewThreadDraftSurfaceProps> {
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
    const { touch, c, m } = resolveEnvironment(this);
    const disabled = Boolean(vm.disabled);
    const headingFont = systemFont(m.typographyScales.headingOne.sizePx);
    const pillHeight = touch ? 36 : 28;
    const statusDotColor =
      vm.hostStatusTone === "offline"
        ? c.danger
        : vm.hostStatusTone === "connecting"
          ? c.warning
          : c.success;

    <view
      width="100%"
      alignItems="center"
      gap={touch ? 14 : 12}
      accessibilityId="oc-new-thread-draft-surface"
    >
      {/* Hero Title + Optional Subtitle */}
      <view width="100%" maxWidth={760} gap={6}>
        <label
          accessibilityId="new-thread-heading"
          accessibilityCategory="header"
          value={vm.heading}
          font={headingFont}
          color={c.ink}
          numberOfLines={3}
        />
        {vm.subtitle && (
          <label
            value={vm.subtitle}
            font={m.fonts.pageSummary}
            color={c.muted}
            numberOfLines={2}
          />
        )}
      </view>

      {/* Cross-platform Execution Context Pills (Native standalone / optional Web) */}
      {vm.showExecutionPills && (vm.hostLabel || vm.workspaceLabel) && (
        <view
          width="100%"
          maxWidth={760}
          flexDirection="row"
          alignItems="center"
          flexWrap="wrap"
          gap={8}
        >
          {vm.hostLabel && (
            <view
              class="oc-pill-button"
              accessibilityId="oc-draft-host-pill"
              accessibilityLabel={vm.hostLabel}
              accessibilityCategory="button"
              accessibilityStateDisabled={disabled}
              height={pillHeight}
              flexDirection="row"
              alignItems="center"
              gap={6}
              paddingLeft={10}
              paddingRight={10}
              borderRadius={m.radii.pill}
              backgroundColor={c.trackSoft}
              borderWidth={1}
              borderColor={c.border}
              opacity={disabled ? 0.55 : 1}
              onTap={() => {
                if (disabled) return;
                triggerHaptic("selection");
                vm.onTapHostPill?.();
              }}
            >
              <view
                width={6}
                height={6}
                borderRadius={3}
                backgroundColor={statusDotColor}
              />
              <Icon name={resolveHostIcon(vm.hostRole)} size={13} color={c.muted} />
              <label value={vm.hostLabel} font={m.fonts.controlCompact} color={c.ink} numberOfLines={1} />
              <Icon name="chevronDown" size={11} color={c.muted} />
            </view>
          )}

          {vm.workspaceLabel && (
            <view
              class="oc-pill-button"
              accessibilityId="oc-draft-workspace-pill"
              accessibilityLabel={vm.workspaceLabel}
              accessibilityCategory="button"
              accessibilityStateDisabled={disabled}
              height={pillHeight}
              flexDirection="row"
              alignItems="center"
              gap={6}
              paddingLeft={10}
              paddingRight={10}
              borderRadius={m.radii.pill}
              backgroundColor={c.trackSoft}
              borderWidth={1}
              borderColor={c.border}
              opacity={disabled ? 0.55 : 1}
              onTap={() => {
                if (disabled) return;
                triggerHaptic("selection");
                vm.onTapWorkspacePill?.();
              }}
            >
              <Icon name="folder" size={13} color={c.muted} />
              <label value={vm.workspaceLabel} font={m.fonts.controlCompact} color={c.ink} numberOfLines={1} />
              <Icon name="chevronDown" size={11} color={c.muted} />
            </view>
          )}
        </view>
      )}

      {/* Optional Starter Prompts */}
      {vm.starterPrompts && vm.starterPrompts.length > 0 && (
        <view
          width="100%"
          maxWidth={760}
          flexDirection="row"
          alignItems="center"
          flexWrap="wrap"
          gap={8}
        >
          {vm.starterPrompts.forEach((starter) => {
            <view
              key={starter.id}
              class="oc-pill-button"
              accessibilityId={`oc-draft-starter-${starter.id}`}
              accessibilityLabel={starter.label}
              accessibilityCategory="button"
              accessibilityStateDisabled={disabled}
              height={pillHeight}
              flexDirection="row"
              alignItems="center"
              gap={6}
              paddingLeft={12}
              paddingRight={12}
              borderRadius={m.radii.pill}
              backgroundColor={c.surface}
              borderWidth={1}
              borderColor={c.border}
              opacity={disabled ? 0.55 : 1}
              onTap={() => {
                if (disabled) return;
                triggerHaptic("selection");
                vm.onSelectStarter?.(starter.prompt);
              }}
            >
              {starter.icon && <Icon name={starter.icon} size={13} color={c.muted} />}
              <label value={starter.label} font={m.fonts.controlCompact} color={c.ink} numberOfLines={1} />
            </view>;
          })}
        </view>
      )}

      {/* Slotted Web Setup Notice & Composer (when hosted as full stage shell) */}
      {isWeb && vm.hasSetupNoticeSlot && (
        <view width="100%" maxWidth={760}>
          <custom-view webClass="OpenCraftNamedSlot" name="setup-notice" />
        </view>
      )}
      {isWeb && vm.hasComposerSlot && (
        <view width="100%" maxWidth={760}>
          <custom-view webClass="OpenCraftNamedSlot" name="composer" />
        </view>
      )}
    </view>;
  }
}
