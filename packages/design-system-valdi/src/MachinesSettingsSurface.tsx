import { StatefulComponent } from "valdi_core/src/Component";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { registerHapticHandler } from "./haptics";
import type { IconName } from "./Icon";
import { SettingsGroup, SettingsListItem, SettingsPageHeader } from "./SettingsGroup";

export type MachineListRowItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly statusTone: "active" | "inactive" | "warning" | "danger";
  readonly icon: IconName;
  readonly showUpdate?: boolean;
  readonly updating?: boolean;
};

export type PendingPersonalMachineRowItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly revoking?: boolean;
};

export type PersonalMachinesSectionModel = {
  readonly title: string;
  readonly description: string;
  readonly addLabel: string;
  readonly revokeLabel: string;
  readonly noEntranceMessage?: string;
  readonly onAdd: () => void;
  readonly onRevoke: (id: string) => void;
};

export type MachinesSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly connectServerLabel: string;
  readonly cloudGroupTitle: string;
  readonly emptyTitle: string;
  readonly openLabel: string;
  readonly updateLabel: string;
  readonly busy?: boolean;
  readonly localMachines: readonly MachineListRowItem[];
  readonly cloudMachines: readonly MachineListRowItem[];
  readonly pendingMachines: readonly PendingPersonalMachineRowItem[];
  readonly personalSection?: PersonalMachinesSectionModel | null;
  readonly onConnectServer: () => void;
  readonly onOpenMachine: (machineId: string) => void;
  readonly onUpdateMachine?: (machineId: string) => void;
  readonly onHaptic?: (style: string) => void;
};

/**
 * Adaptive OpenCraft Valdi surface for Settings -> Machines (`/settings/machines`).
 */
export class MachinesSettingsSurface extends StatefulComponent<MachinesSettingsProps, Record<string, never>> {
  state: Record<string, never> = {};

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  private renderMachineGroup(
    groupTitle: string,
    rows: readonly MachineListRowItem[],
    vm: MachinesSettingsProps,
    dark: boolean,
  ): void {
    <SettingsGroup title={groupTitle} touch={vm.touch} dark={dark}>
      {rows.forEach((item, idx) => {
        <SettingsListItem
          key={item.id}
          id={`oc-machine-row-${item.id}`}
          title={item.title}
          openLabel={vm.openLabel}
          description={item.description}
          metadata={item.statusLabel}
          icon={item.icon}
          statusTone={item.statusTone}
          divider={idx > 0}
          touch={vm.touch}
          dark={dark}
          onOpen={() => vm.onOpenMachine(item.id)}
        >
          <view flexDirection="row" alignItems="center" gap={8}>
            {item.showUpdate && vm.onUpdateMachine && (
              <Button
                id={`oc-machine-update-${item.id}`}
                title={vm.updateLabel}
                variant="secondary"
                size="sm"
                loading={item.updating}
                disabled={vm.busy || item.updating}
                touch={vm.touch}
                dark={dark}
                onPress={() => vm.onUpdateMachine?.(item.id)}
              />
            )}
            <Button
              id={`oc-machine-open-${item.id}`}
              title={vm.openLabel}
              variant="quiet"
              size="sm"
              touch={vm.touch}
              dark={dark}
              onPress={() => vm.onOpenMachine(item.id)}
            />
          </view>
        </SettingsListItem>;
      })}
    </SettingsGroup>;
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const isEmpty = vm.localMachines.length === 0 && vm.cloudMachines.length === 0 && vm.pendingMachines.length === 0;

    <view width="100%" gap={24}>
      <SettingsPageHeader title={vm.title} touch={vm.touch} dark={dark}>
        <Button
          id="oc-machines-connect-server"
          title={vm.connectServerLabel}
          variant="secondary"
          size="sm"
          touch={vm.touch}
          dark={dark}
          onPress={vm.onConnectServer}
        />
      </SettingsPageHeader>

      {vm.localMachines.length > 0 && this.renderMachineGroup("", vm.localMachines, vm, dark)}
      {vm.cloudMachines.length > 0 && this.renderMachineGroup(vm.cloudGroupTitle, vm.cloudMachines, vm, dark)}

      {isEmpty && (
        <SettingsGroup title="" touch={vm.touch} dark={dark}>
          <EmptyState icon="server" title={vm.emptyTitle} description="" dark={dark} />
        </SettingsGroup>
      )}

      {vm.personalSection && (
        <SettingsGroup
          title={vm.personalSection.title}
          description={vm.personalSection.description}
          actionId="oc-machines-add-personal"
          actionTitle={vm.personalSection.addLabel}
          actionVariant="secondary"
          actionDisabled={vm.busy}
          onAction={vm.personalSection.onAdd}
          appearance={vm.pendingMachines.length > 0 ? "card" : "plain"}
          touch={vm.touch}
          dark={dark}
        >
          {vm.personalSection.noEntranceMessage && (
            <view width="100%" paddingBottom={vm.pendingMachines.length > 0 ? 10 : 0}>
              <Banner
                id="oc-machines-no-entrance"
                tone="warning"
                title={vm.personalSection.noEntranceMessage}
                touch={vm.touch}
                dark={dark}
              />
            </view>
          )}
          {vm.pendingMachines.forEach((pending, idx) => {
            <SettingsListItem
              key={pending.id}
              id={`oc-machine-pending-${pending.id}`}
              title={pending.title}
              description={pending.description}
              metadata={pending.statusLabel}
              icon="server"
              statusTone="inactive"
              divider={idx > 0}
              touch={vm.touch}
              dark={dark}
            >
              <Button
                id={`oc-machine-revoke-${pending.id}`}
                title={vm.personalSection!.revokeLabel}
                variant="quiet"
                size="sm"
                loading={pending.revoking}
                disabled={vm.busy}
                touch={vm.touch}
                dark={dark}
                onPress={() => vm.personalSection?.onRevoke(pending.id)}
              />
            </SettingsListItem>;
          })}
        </SettingsGroup>
      )}
    </view>;
  }
}
