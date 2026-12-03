import { Component } from "valdi_core/src/Component";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon } from "./Icon";
import { SelectMenu, type SelectMenuOption } from "./SelectMenu";
import { SettingsFormRow, SettingsGroup, SettingsListItem } from "./SettingsGroup";
import { TextField } from "./TextField";

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

export interface AssetsEditorUsageItem {
  readonly id: string;
  readonly name: string;
  readonly providerLabel: string;
  readonly manageLabel: string;
}

export interface AssetsEditorSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly kind: "environment" | "connection" | "variables" | "git";
  readonly busy?: boolean;
  readonly navigationBusy?: boolean;
  readonly backLabel: string;
  readonly headingTitle?: string;
  readonly subtleHint?: string;
  readonly basicInfoTitle?: string;
  readonly sourceLabel?: string;
  readonly canSelectSource?: boolean;
  readonly sourceValue?: string;
  readonly sourceStaticText?: string;
  readonly sourceOptions?: readonly SelectMenuOption[];
  readonly nameLabel?: string;
  readonly nameValue?: string;
  readonly setupSectionTitle?: string;
  readonly connectionLabel?: string;
  readonly connectionDescription?: string;
  readonly chooseConnectionLabel?: string;
  readonly selectedConnectionId?: string;
  readonly connectionOptions?: readonly SelectMenuOption[];
  readonly createConnectionLabel?: string;
  readonly connectionNoticeText?: string;
  readonly connectionNoticeTone?: "info" | "warning" | "danger";
  readonly templateLabel?: string;
  readonly templateValue?: string;
  readonly apiKeyLabel?: string;
  readonly apiKeyDescription?: string;
  readonly apiKeyPlaceholder?: string;
  readonly apiKeyValue?: string;
  readonly sectionFooterHint?: string;
  readonly endpointSettingsLabel?: string;
  readonly endpointsOpen?: boolean;
  readonly endpointHintText?: string;
  readonly apiUrlLabel?: string;
  readonly apiUrlValue?: string;
  readonly sandboxUrlLabel?: string;
  readonly sandboxUrlValue?: string;
  readonly endpointsDisabled?: boolean;
  readonly environmentSaveHint?: string;
  readonly usageNotesLabel?: string;
  readonly usageNotesOpen?: boolean;
  readonly runtimeHintText?: string;
  readonly saveLabel?: string;
  readonly saveDisabled?: boolean;
  readonly cancelLabel?: string;
  readonly connectionUsageTitle?: string;
  readonly connectionUsageDescription?: string;
  readonly usageItems?: readonly AssetsEditorUsageItem[];
  readonly removeLabel?: string;
  readonly removeDisabled?: boolean;
  readonly emptyContributedTitle?: string;
  readonly onBack?: () => void;
  readonly onChangeSource?: (source: string) => void;
  readonly onChangeName?: (name: string) => void;
  readonly onSelectConnection?: (credentialId: string) => void;
  readonly onCreateConnection?: () => void;
  readonly onChangeTemplate?: (templateId: string) => void;
  readonly onChangeApiKey?: (apiKey: string) => void;
  readonly onToggleEndpoints?: (open: boolean) => void;
  readonly onChangeApiUrl?: (apiUrl: string) => void;
  readonly onChangeSandboxUrl?: (sandboxUrl: string) => void;
  readonly onToggleUsageNotes?: (open: boolean) => void;
  readonly onSave?: () => void;
  readonly onCancel?: () => void;
  readonly onManageUsageEnvironment?: (id: string) => void;
  readonly onRemove?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export class AssetsEditorSurface extends Component<AssetsEditorSurfaceProps> {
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
    const { touch, dark, c, m } = resolveEnvironment(this);
    const busy = Boolean(vm.busy);

    <view
      width="100%"
      gap={20}
      accessibilityId={`oc-assets-editor-${vm.kind}`}
    >
      {/* Back action bar */}
      <view flexDirection="row" alignItems="center">
        <Button
          id="oc-assets-editor-back"
          title={vm.backLabel}
          accessibilityLabel={vm.backLabel}
          variant="ghost"
          size="sm"
          leadingIcon="chevronLeft"
          disabled={Boolean(vm.navigationBusy)}
          touch={touch}
          dark={dark}
          onPress={() => vm.onBack?.()}
        />
      </view>

      {vm.kind === "variables" || vm.kind === "git" ? (
        <view width="100%" gap={12}>
          {vm.subtleHint && (
            <label value={vm.subtleHint} font={m.fonts.caption} color={c.muted} numberOfLines={0} />
          )}
          {isWeb ? (
            <custom-view webClass="OpenCraftNamedSlot" name="contributed-editor" />
          ) : vm.emptyContributedTitle ? (
            <EmptyState title={vm.emptyContributedTitle} dark={dark} touch={touch} />
          ) : null}
        </view>
      ) : (
        <view width="100%" gap={20}>
          {vm.headingTitle && (
            <label
              value={vm.headingTitle}
              font={m.fonts.sectionTitle}
              color={c.ink}
              accessibilityCategory="header"
              numberOfLines={2}
            />
          )}

          {/* Basic Info section */}
          <SettingsGroup title={vm.basicInfoTitle ?? ""} dark={dark} touch={touch}>
            {vm.sourceLabel &&
              (vm.canSelectSource && vm.sourceOptions && vm.sourceOptions.length > 0 ? (
                <SettingsFormRow title={vm.sourceLabel} stacked={true} dark={dark} touch={touch}>
                  <SelectMenu
                    id="oc-assets-editor-source"
                    label={vm.sourceLabel}
                    value={vm.sourceValue ?? ""}
                    options={vm.sourceOptions}
                    disabled={busy}
                    dark={dark}
                    touch={touch}
                    onChange={(val) => vm.onChangeSource?.(val)}
                  />
                </SettingsFormRow>
              ) : (
                <SettingsFormRow title={vm.sourceLabel} dark={dark} touch={touch}>
                  <label value={vm.sourceStaticText ?? ""} font={m.fonts.body} color={c.muted} />
                </SettingsFormRow>
              ))}

            {vm.nameLabel && (
              <TextField
                id="oc-assets-editor-name"
                label={vm.nameLabel}
                value={vm.nameValue ?? ""}
                inline={true}
                disabled={busy}
                dark={dark}
                touch={touch}
                onChange={(val) => vm.onChangeName?.(val)}
                onSubmit={() => {
                  if (!vm.saveDisabled) vm.onSave?.();
                }}
              />
            )}
          </SettingsGroup>

          {/* Environment Setup or Access Credentials */}
          <view width="100%" gap={8}>
            <SettingsGroup title={vm.setupSectionTitle ?? ""} dark={dark} touch={touch}>
              {vm.kind === "environment" ? (
                <view width="100%">
                  {vm.connectionLabel && (
                    <SettingsFormRow
                      title={vm.connectionLabel}
                      description={vm.connectionDescription}
                      stacked={true}
                      dark={dark}
                      touch={touch}
                    >
                      <view flexDirection="row" alignItems="center" flexWrap="wrap" gap={8} width="100%">
                        <view flexGrow={1} flexShrink={1} minWidth={180}>
                          <SelectMenu
                            id="oc-assets-editor-connection"
                            label={vm.chooseConnectionLabel ?? vm.connectionLabel}
                            value={vm.selectedConnectionId ?? ""}
                            options={vm.connectionOptions ?? []}
                            disabled={busy || !vm.connectionOptions || vm.connectionOptions.length === 0}
                            dark={dark}
                            touch={touch}
                            onChange={(val) => vm.onSelectConnection?.(val)}
                          />
                        </view>
                        {vm.createConnectionLabel && (
                          <Button
                            id="oc-assets-editor-create-connection"
                            title={vm.createConnectionLabel}
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            dark={dark}
                            touch={touch}
                            onPress={() => vm.onCreateConnection?.()}
                          />
                        )}
                      </view>
                    </SettingsFormRow>
                  )}

                  {vm.templateLabel && (
                    <TextField
                      id="oc-assets-editor-template"
                      label={vm.templateLabel}
                      value={vm.templateValue ?? ""}
                      inline={true}
                      disabled={busy}
                      dark={dark}
                      touch={touch}
                      onChange={(val) => vm.onChangeTemplate?.(val)}
                      onSubmit={() => {
                        if (!vm.saveDisabled) vm.onSave?.();
                      }}
                    />
                  )}
                </view>
              ) : (
                vm.apiKeyLabel && (
                  <view width="100%" gap={4}>
                    <TextField
                      id="oc-assets-editor-apikey"
                      label={vm.apiKeyLabel}
                      value={vm.apiKeyValue ?? ""}
                      placeholder={vm.apiKeyPlaceholder}
                      hint={vm.apiKeyDescription}
                      contentType="password"
                      inline={true}
                      disabled={busy}
                      dark={dark}
                      touch={touch}
                      onChange={(val) => vm.onChangeApiKey?.(val)}
                      onSubmit={() => {
                        if (!vm.saveDisabled) vm.onSave?.();
                      }}
                    />
                  </view>
                )
              )}
            </SettingsGroup>

            {vm.connectionNoticeText && (
              <Banner
                tone={vm.connectionNoticeTone ?? "info"}
                title={vm.connectionNoticeText}
                dark={dark}
              />
            )}

            {vm.sectionFooterHint && (
              <label
                value={vm.sectionFooterHint}
                font={m.fonts.caption}
                color={c.muted}
                numberOfLines={0}
                marginLeft={4}
                marginRight={4}
              />
            )}
          </view>

          {/* Connection Endpoint Settings Disclosure */}
          {vm.kind === "connection" && vm.endpointSettingsLabel && (
            <view width="100%" gap={10}>
              <view
                class="oc-ghost-button"
                accessibilityId="oc-assets-editor-endpoints-toggle"
                accessibilityLabel={vm.endpointSettingsLabel}
                accessibilityCategory="button"
                accessibilityStateSelected={Boolean(vm.endpointsOpen)}
                flexDirection="row"
                alignItems="center"
                gap={6}
                alignSelf="flex-start"
                paddingTop={6}
                paddingBottom={6}
                paddingLeft={8}
                paddingRight={10}
                borderRadius={8}
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onToggleEndpoints?.(!vm.endpointsOpen);
                }}
              >
                <Icon
                  name={vm.endpointsOpen ? "chevronDown" : "chevronRight"}
                  size={13}
                  color={c.muted}
                />
                <label value={vm.endpointSettingsLabel} font={m.fonts.rowTitle} color={c.ink} />
              </view>

              {vm.endpointsOpen && (
                <view width="100%" gap={10}>
                  {vm.endpointHintText && (
                    <label
                      value={vm.endpointHintText}
                      font={m.fonts.caption}
                      color={c.muted}
                      numberOfLines={0}
                      marginLeft={4}
                    />
                  )}
                  <SettingsGroup title="" dark={dark} touch={touch}>
                    {vm.apiUrlLabel && (
                      <TextField
                        id="oc-assets-editor-api-url"
                        label={vm.apiUrlLabel}
                        value={vm.apiUrlValue ?? ""}
                        contentType="url"
                        inline={true}
                        disabled={busy || Boolean(vm.endpointsDisabled)}
                        dark={dark}
                        touch={touch}
                        onChange={(val) => vm.onChangeApiUrl?.(val)}
                      />
                    )}
                    {vm.sandboxUrlLabel && (
                      <TextField
                        id="oc-assets-editor-sandbox-url"
                        label={vm.sandboxUrlLabel}
                        value={vm.sandboxUrlValue ?? ""}
                        contentType="url"
                        inline={true}
                        disabled={busy || Boolean(vm.endpointsDisabled)}
                        dark={dark}
                        touch={touch}
                        onChange={(val) => vm.onChangeSandboxUrl?.(val)}
                      />
                    )}
                  </SettingsGroup>
                </view>
              )}
            </view>
          )}

          {/* Environment Save Hint & Usage Notes */}
          {vm.kind === "environment" && (
            <view width="100%" gap={8}>
              {vm.environmentSaveHint && (
                <label
                  value={vm.environmentSaveHint}
                  font={m.fonts.caption}
                  color={c.muted}
                  numberOfLines={0}
                />
              )}
              {vm.usageNotesLabel && (
                <view width="100%" gap={6}>
                  <view
                    class="oc-ghost-button"
                    accessibilityId="oc-assets-editor-usage-notes-toggle"
                    accessibilityLabel={vm.usageNotesLabel}
                    accessibilityCategory="button"
                    flexDirection="row"
                    alignItems="center"
                    gap={6}
                    alignSelf="flex-start"
                    paddingTop={5}
                    paddingBottom={5}
                    paddingLeft={8}
                    paddingRight={10}
                    borderRadius={8}
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onToggleUsageNotes?.(!vm.usageNotesOpen);
                    }}
                  >
                    <Icon
                      name={vm.usageNotesOpen ? "chevronDown" : "chevronRight"}
                      size={13}
                      color={c.muted}
                    />
                    <label value={vm.usageNotesLabel} font={m.fonts.rowTitle} color={c.ink} />
                  </view>
                  {vm.usageNotesOpen && vm.runtimeHintText && (
                    <label
                      value={vm.runtimeHintText}
                      font={m.fonts.caption}
                      color={c.muted}
                      numberOfLines={0}
                      marginLeft={8}
                    />
                  )}
                </view>
              )}
            </view>
          )}

          {/* Primary Save + Cancel Actions */}
          <view flexDirection="row" alignItems="center" flexWrap="wrap" gap={10}>
            {vm.saveLabel && (
              <Button
                id="oc-assets-editor-save"
                title={vm.saveLabel}
                accessibilityLabel={vm.saveLabel}
                variant="primary"
                disabled={Boolean(vm.saveDisabled) || busy}
                dark={dark}
                touch={touch}
                onPress={() => vm.onSave?.()}
              />
            )}
            {vm.cancelLabel && (
              <Button
                id="oc-assets-editor-cancel"
                title={vm.cancelLabel}
                accessibilityLabel={vm.cancelLabel}
                variant="ghost"
                disabled={busy}
                dark={dark}
                touch={touch}
                onPress={() => vm.onCancel?.()}
              />
            )}
          </view>

          {/* Connection Usage List (when editing an existing connection) */}
          {vm.connectionUsageTitle && (
            <view width="100%" gap={8}>
              <view gap={2}>
                <label value={vm.connectionUsageTitle} font={m.fonts.sectionTitle} color={c.ink} />
                {vm.connectionUsageDescription && (
                  <label value={vm.connectionUsageDescription} font={m.fonts.caption} color={c.muted} />
                )}
              </view>
              {vm.usageItems && vm.usageItems.length > 0 && (
                <SettingsGroup title="" dark={dark} touch={touch}>
                  {vm.usageItems.forEach((u) => {
                    <SettingsListItem
                      key={u.id}
                      id={`oc-assets-usage-item-${u.id}`}
                      title={u.name}
                      description={u.providerLabel}
                      dark={dark}
                      touch={touch}
                    >
                      <Button
                        id={`oc-assets-usage-manage-${u.id}`}
                        title={u.manageLabel}
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        dark={dark}
                        touch={touch}
                        onPress={() => vm.onManageUsageEnvironment?.(u.id)}
                      />
                    </SettingsListItem>;
                  })}
                </SettingsGroup>
              )}
            </view>
          )}

          {/* Danger Remove Action */}
          {vm.removeLabel && (
            <view flexDirection="row" alignItems="center">
              <Button
                id="oc-assets-editor-remove"
                title={vm.removeLabel}
                accessibilityLabel={vm.removeLabel}
                variant="danger"
                disabled={Boolean(vm.removeDisabled) || busy}
                dark={dark}
                touch={touch}
                onPress={() => vm.onRemove?.()}
              />
            </view>
          )}
        </view>
      )}
    </view>;
  }
}
