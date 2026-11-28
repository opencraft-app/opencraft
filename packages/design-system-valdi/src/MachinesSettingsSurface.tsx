import { Component } from "valdi_core/src/Component";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { type IconName } from "./Icon";
import { SettingsGroup, SettingsListItem, SettingsPageHeader } from "./SettingsGroup";
import { themeColors, themeMetrics } from "./tokens";

export type MachineListItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly statusTone: "active" | "inactive" | "warning" | "danger";
  readonly icon: IconName;
  readonly cloud?: boolean;
  readonly canUpdate?: boolean;
  readonly updating?: boolean;
};

export type PendingPersonalMachineItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly revoking?: boolean;
};

export type MachinesSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly connectServerLabel: string;
  readonly openLabel: string;
  readonly updateLabel: string;
  readonly updatingLabel: string;
  readonly cloudSectionTitle: string;
  readonly emptyTitle: string;
  readonly personalSectionTitle?: string;
  readonly personalSectionDescription?: string;
  readonly addMachineLabel?: string;
  readonly noEntranceWarning?: string;
  readonly revokeLabel?: string;
  readonly busy?: boolean;
  readonly machines: readonly MachineListItem[];
  readonly pendingMachines: readonly PendingPersonalMachineItem[];
  readonly onConnectServer: () => void;
  readonly onOpenMachine: (machineId: string) => void;
  readonly onUpdateMachine?: (machineId: string) => void;
  readonly onAddPersonalMachine?: () => void;
  readonly onRevokePending?: (pendingId: string) => void;
  readonly onHaptic?: (style: string) => void;
};

/**
 * Adaptive Machines directory surface for OpenCraft Settings (Desktop + iPadOS/iOS).
 */
export class MachinesSettingsSurface extends Component<MachinesSettingsProps> {
  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  private renderMachineRows(items: readonly MachineListItem[], dark: boolean): void {
    const vm = this.viewModel;
    items.forEach((machine, index) => {
      <SettingsListItem
        key={machine.id}
        id={`oc-machine-row-${machine.id}`}
        title={machine.title}
        description={machine.description}
        metadata={machine.statusLabel}
        icon={machine.icon}
        statusTone={machine.statusTone}
        divider={index > 0}
        touch={vm.touch}
        dark={dark}
        onOpen={() => vm.onOpenMachine(machine.id)}
      >
        {machine.canUpdate && vm.onUpdateMachine && (
          <Button
            id={`oc-machine-update-${machine.id}`}
            title={machine.updating ? vm.updatingLabel : vm.updateLabel}
            variant="secondary"
            size="sm"
            loading={machine.updating}
            disabled={Boolean(vm.busy || machine.updating)}
            touch={vm.touch}
            dark={dark}
            onPress={() => {
              triggerHaptic("light");
              vm.onUpdateMachine?.(machine.id);
            }}
          />
        )}
        <Button
          id={`oc-machine-open-${machine.id}`}
          title={vm.openLabel}
          variant="quiet"
          size="sm"
          touch={vm.touch}
          dark={dark}
          onPress={() => {
            triggerHaptic("selection");
            vm.onOpenMachine(machine.id);
          }}
        />
      </SettingsListItem>;
    });
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const primaryMachines = vm.machines.filter((item) => !item.cloud);
    const cloudMachines = vm.machines.filter((item) => Boolean(item.cloud));

    <view width="100%" gap={m.touch ? 24 : 28}>
      <SettingsPageHeader title={vm.title} touch={vm.touch} dark={dark}>
        <Button
          id="oc-machines-connect-server"
          title={vm.connectServerLabel}
          variant="secondary"
          leadingIcon="link"
          touch={vm.touch}
          dark={dark}
          onPress={() => {
            triggerHaptic("selection");
            vm.onConnectServer();
          }}
        />
      </SettingsPageHeader>

      {primaryMachines.length > 0 && (
        <SettingsGroup title="" touch={vm.touch} dark={dark}>
          {this.renderMachineRows(primaryMachines, dark)}
        </SettingsGroup>
      )}

      {cloudMachines.length > 0 && (
        <SettingsGroup title={vm.cloudSectionTitle} touch={vm.touch} dark={dark}>
          {this.renderMachineRows(cloudMachines, dark)}
        </SettingsGroup>
      )}

      {vm.machines.length === 0 && vm.pendingMachines.length === 0 && (
        <EmptyState id="oc-machines-empty" icon="server" title={vm.emptyTitle} dark={dark} />
      )}

      {vm.personalSectionTitle && (
        <view width="100%" gap={12}>
          <view width="100%" flexDirection="row" alignItems="flex-start" justifyContent="space-between" gap={12}>
            <view flexGrow={1} flexShrink={1} minWidth={0} gap={4}>
              <label
                value={vm.personalSectionTitle}
                font={m.fonts.sectionTitle}
                color={c.ink}
                accessibilityCategory="header"
                numberOfLines={0}
              />
              {vm.personalSectionDescription && (
                <label value={vm.personalSectionDescription} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
              )}
            </view>
            {vm.addMachineLabel && vm.onAddPersonalMachine && (
              <Button
                id="oc-machines-add-personal"
                title={vm.addMachineLabel}
                variant="secondary"
                size="sm"
                leadingIcon="plus"
                disabled={Boolean(vm.busy)}
                touch={vm.touch}
                dark={dark}
                onPress={() => {
                  triggerHaptic("light");
                  vm.onAddPersonalMachine?.();
                }}
              />
            )}
          </view>

          {vm.noEntranceWarning && (
            <Banner id="oc-machines-no-entrance" tone="warning" title={vm.noEntranceWarning} touch={vm.touch} dark={dark} />
          )}

          {vm.pendingMachines.length > 0 && (
            <SettingsGroup title="" touch={vm.touch} dark={dark}>
              {vm.pendingMachines.map((pending, index) => (
                <SettingsListItem
                  key={pending.id}
                  id={`oc-machine-pending-${pending.id}`}
                  title={pending.title}
                  description={pending.description}
                  metadata={pending.statusLabel}
                  icon="server"
                  statusTone="inactive"
                  divider={index > 0}
                  touch={vm.touch}
                  dark={dark}
                >
                  {vm.revokeLabel && vm.onRevokePending && (
                    <Button
                      id={`oc-machine-revoke-${pending.id}`}
                      title={vm.revokeLabel}
                      variant="quiet"
                      size="sm"
                      loading={pending.revoking}
                      disabled={Boolean(vm.busy)}
                      touch={vm.touch}
                      dark={dark}
                      onPress={() => {
                        triggerHaptic("warning");
                        vm.onRevokePending?.(pending.id);
                      }}
                    />
                  )}
                </SettingsListItem>
              ))}
            </SettingsGroup>
          )}
        </view>
      )}
    </view>;
  }
}
