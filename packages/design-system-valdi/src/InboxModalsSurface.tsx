import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { StatefulComponent } from "valdi_core/src/Component";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon } from "./Icon";
import { SegmentedControl } from "./SegmentedControl";
import { SelectMenu, type SelectMenuOption } from "./SelectMenu";
import { SettingsFormRow, SettingsGroup, SettingsListItem } from "./SettingsGroup";
import { TextField } from "./TextField";
import { Toggle } from "./Toggle";
import { themeColors, themeMetrics } from "./tokens";

export type ValdiPhonebookMemberItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly kindLabel: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
};

export type ValdiPhonebookSection = {
  readonly title: string;
  readonly description: string;
  readonly emptyText: string;
  readonly members: readonly ValdiPhonebookMemberItem[];
};

export type ValdiThreadGrantSection = {
  readonly title: string;
  readonly description: string;
  readonly sourceLabel: string;
  readonly sourceValue: string;
  readonly sourceOptions: readonly SelectMenuOption[];
  readonly sourceDisabled?: boolean;
  readonly saveActionLabel?: string;
  readonly saveDisabled?: boolean;
  readonly saving?: boolean;
  readonly disableActionLabel?: string;
  readonly disableDisabled?: boolean;
  readonly moreActionLabel?: string;
  readonly moreDisabled?: boolean;
  readonly moreLoading?: boolean;
  readonly onChangeSource: (value: string) => void;
  readonly onSave?: () => void;
  readonly onDisable?: () => void;
  readonly onLoadMore?: () => void;
};

export type AssistantEditorModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly privacyHint: string;
  readonly impactHint?: string;
  readonly nameLabel: string;
  readonly nameValue: string;
  readonly dutiesLabel: string;
  readonly dutiesValue: string;
  readonly environmentLabel: string;
  readonly environmentHint: string;
  readonly environmentValue: string;
  readonly environmentOptions: readonly SelectMenuOption[];
  readonly environmentDisabled?: boolean;
  readonly modelLabel?: string;
  readonly modelHint?: string;
  readonly modelValue?: string;
  readonly modelOptions?: readonly SelectMenuOption[];
  readonly modelDisabled?: boolean;
  readonly sharingLabel?: string;
  readonly sharingHint?: string;
  readonly sharingReadOnlyText?: string;
  readonly sharingValue?: string;
  readonly sharingOptions?: readonly SelectMenuOption[];
  readonly sharingDisabled?: boolean;
  readonly e2bUnavailableText?: string;
  readonly phonebook?: ValdiPhonebookSection;
  readonly threadGrant?: ValdiThreadGrantSection;
  readonly memoryActionLabel?: string;
  readonly runLogActionLabel?: string;
  readonly pauseActionLabel?: string;
  readonly secondaryActionsDisabled?: boolean;
  readonly errorText?: string;
  readonly retryLabel?: string;
  readonly cancelLabel: string;
  readonly submitLabel: string;
  readonly submitDisabled?: boolean;
  readonly submitting?: boolean;
  readonly busy?: boolean;
  readonly onChangeName: (value: string) => void;
  readonly onChangeDuties: (value: string) => void;
  readonly onChangeEnvironment: (value: string) => void;
  readonly onChangeModel?: (value: string) => void;
  readonly onChangeSharing?: (value: string) => void;
  readonly onTogglePhonebookMember?: (actorId: string, next: boolean) => void;
  readonly onOpenMemory?: () => void;
  readonly onOpenRunLog?: () => void;
  readonly onTogglePause?: () => void;
  readonly onRetry?: () => void;
  readonly onCancel: () => void;
  readonly onSubmit: () => void;
  readonly onHaptic?: (style: string) => void;
};

type EditorState = {
  entered: boolean;
  openMenu: "env" | "model" | "sharing" | "thread" | null;
};

export class AssistantEditorModalSurface extends StatefulComponent<AssistantEditorModalProps, EditorState> {
  state: EditorState = { entered: false, openMenu: null };

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    setTimeout(() => {
      if (this.isDestroyed()) return;
      this.animate({ duration: 0.16, curve: AnimationCurve.EaseOut }, () => {
        this.setState({ entered: true });
      });
    }, 16);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const entered = this.state.entered;
    const glassClass = dark ? "oc-liquid-glass oc-dark" : "oc-liquid-glass";
    const mainMenuOpen =
      this.state.openMenu === "env" || this.state.openMenu === "model" || this.state.openMenu === "sharing";
    const threadMenuOpen = this.state.openMenu === "thread";

    <view width="100%" padding={2} opacity={entered ? 1 : 0} scaleX={entered ? 1 : 0.985} scaleY={entered ? 1 : 0.985}>
      <glass
        class={glassClass}
        accessibilityId="oc-assistant-editor-modal"
        accessibilityLabel={vm.title}
        width="100%"
        borderRadius={m.radii.modal}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.glassTint}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 16 40 rgba(0, 0, 0, 0.42)" : "complex 0 12 34 rgba(24, 24, 28, 0.14)"}
        padding={20}
        gap={16}
      >
        {this.state.openMenu !== null && (
          <view
            position="absolute"
            top={0}
            left={0}
            right={0}
            bottom={0}
            zIndex={35}
            onTap={() => this.setState({ openMenu: null })}
            accessibilityNavigation="ignored"
          />
        )}
        <view flexDirection="row" alignItems="flex-start" justifyContent="space-between" gap={12}>
          <view flexGrow={1} flexShrink={1} minWidth={0} gap={4}>
            <label
              value={vm.title}
              font={m.fonts.sectionTitle}
              color={c.ink}
              accessibilityCategory="header"
              numberOfLines={0}
            />
            <label value={vm.privacyHint} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
            {vm.impactHint ? (
              <label value={vm.impactHint} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
            ) : null}
          </view>
          <view
            class="oc-pill-button"
            accessibilityId="oc-assistant-editor-close"
            accessibilityLabel={vm.closeLabel}
            accessibilityCategory="button"
            accessibilityStateDisabled={vm.busy}
            onTap={
              vm.busy
                ? undefined
                : () => {
                    triggerHaptic("selection");
                    vm.onCancel();
                  }
            }
            width={28}
            height={28}
            borderRadius={m.radii.control - 1}
            backgroundColor={c.trackSoft}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="close" size={13} color={c.muted} />
          </view>
        </view>

        <SettingsGroup title="" clip={!mainMenuOpen} zIndex={mainMenuOpen ? 60 : 2} touch={vm.touch} dark={dark}>
          <SettingsFormRow title={vm.nameLabel} stacked={true} touch={vm.touch} dark={dark}>
            <TextField
              id="oc-assistant-name"
              label={vm.nameLabel}
              hideLabel={true}
              value={vm.nameValue}
              disabled={vm.busy}
              touch={vm.touch}
              dark={dark}
              onChange={vm.onChangeName}
              onSubmit={vm.submitDisabled ? undefined : vm.onSubmit}
            />
          </SettingsFormRow>

          <SettingsFormRow title={vm.dutiesLabel} divider={true} stacked={true} touch={vm.touch} dark={dark}>
            <TextField
              id="oc-assistant-duties"
              label={vm.dutiesLabel}
              hideLabel={true}
              value={vm.dutiesValue}
              disabled={vm.busy}
              touch={vm.touch}
              dark={dark}
              onChange={vm.onChangeDuties}
            />
          </SettingsFormRow>

          <SettingsFormRow
            title={vm.environmentLabel}
            description={vm.environmentHint}
            divider={true}
            stacked={Boolean(m.touch)}
            touch={vm.touch}
            dark={dark}
          >
            <SelectMenu
              id="oc-assistant-environment"
              label={vm.environmentLabel}
              triggerAccessibilityLabel={vm.environmentLabel}
              value={vm.environmentValue}
              options={vm.environmentOptions}
              open={this.state.openMenu === "env"}
              disabled={vm.environmentDisabled}
              minWidth={168}
              align={m.touch ? "left" : "right"}
              touch={vm.touch}
              dark={dark}
              onOpenChange={(open) => this.setState({ openMenu: open ? "env" : null })}
              onChange={vm.onChangeEnvironment}
            />
          </SettingsFormRow>

          {vm.modelLabel && vm.modelOptions && vm.onChangeModel ? (
            <SettingsFormRow
              title={vm.modelLabel}
              description={vm.modelHint}
              divider={true}
              stacked={Boolean(m.touch)}
              touch={vm.touch}
              dark={dark}
            >
              <SelectMenu
                id="oc-assistant-model"
                label={vm.modelLabel}
                triggerAccessibilityLabel={vm.modelLabel}
                value={vm.modelValue ?? ""}
                options={vm.modelOptions}
                open={this.state.openMenu === "model"}
                disabled={vm.modelDisabled}
                minWidth={168}
                align={m.touch ? "left" : "right"}
                touch={vm.touch}
                dark={dark}
                onOpenChange={(open) => this.setState({ openMenu: open ? "model" : null })}
                onChange={vm.onChangeModel}
              />
            </SettingsFormRow>
          ) : null}

          {vm.sharingLabel ? (
            vm.sharingReadOnlyText ? (
              <SettingsFormRow title={vm.sharingLabel} divider={true} touch={vm.touch} dark={dark}>
                <label value={vm.sharingReadOnlyText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
              </SettingsFormRow>
            ) : vm.sharingOptions && vm.onChangeSharing ? (
              <SettingsFormRow
                title={vm.sharingLabel}
                description={vm.sharingHint}
                divider={true}
                stacked={Boolean(m.touch)}
                touch={vm.touch}
                dark={dark}
              >
                <SelectMenu
                  id="oc-assistant-sharing"
                  label={vm.sharingLabel}
                  triggerAccessibilityLabel={vm.sharingLabel}
                  value={vm.sharingValue ?? ""}
                  options={vm.sharingOptions}
                  open={this.state.openMenu === "sharing"}
                  disabled={vm.sharingDisabled}
                  minWidth={168}
                  align={m.touch ? "left" : "right"}
                  touch={vm.touch}
                  dark={dark}
                  onOpenChange={(open) => this.setState({ openMenu: open ? "sharing" : null })}
                  onChange={vm.onChangeSharing}
                />
              </SettingsFormRow>
            ) : null
          ) : null}
        </SettingsGroup>

        {vm.e2bUnavailableText ? (
          <label value={vm.e2bUnavailableText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
        ) : null}

        {vm.phonebook ? (
          <SettingsGroup title={vm.phonebook.title} description={vm.phonebook.description} touch={vm.touch} dark={dark}>
            {vm.phonebook.members.length === 0 ? (
              <view width="100%" padding={14}>
                <label value={vm.phonebook.emptyText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
              </view>
            ) : null}
            {vm.phonebook.members.forEach((member, idx) => {
              <SettingsFormRow
                key={member.actorId}
                title={member.displayName}
                description={member.kindLabel}
                divider={idx > 0}
                touch={vm.touch}
                dark={dark}
              >
                <Toggle
                  id={`oc-assistant-phonebook-${member.actorId}`}
                  label={member.displayName}
                  value={member.checked}
                  disabled={member.disabled}
                  touch={vm.touch}
                  dark={dark}
                  onChange={(next) => vm.onTogglePhonebookMember?.(member.actorId, next)}
                />
              </SettingsFormRow>;
            })}
          </SettingsGroup>
        ) : null}

        {vm.threadGrant ? (
          <SettingsGroup title="" clip={!threadMenuOpen} zIndex={threadMenuOpen ? 55 : 1} touch={vm.touch} dark={dark}>
            <SettingsFormRow
              title={vm.threadGrant.title}
              description={vm.threadGrant.description}
              stacked={true}
              touch={vm.touch}
              dark={dark}
            >
              <view width="100%" flexDirection="row" alignItems="center" flexWrap="wrap" gap={8}>
                <SelectMenu
                  id="oc-assistant-thread-source"
                  label={vm.threadGrant.sourceLabel}
                  triggerAccessibilityLabel={vm.threadGrant.sourceLabel}
                  value={vm.threadGrant.sourceValue}
                  options={vm.threadGrant.sourceOptions}
                  open={threadMenuOpen}
                  disabled={vm.threadGrant.sourceDisabled}
                  minWidth={180}
                  align="left"
                  touch={vm.touch}
                  dark={dark}
                  onOpenChange={(open) => this.setState({ openMenu: open ? "thread" : null })}
                  onChange={vm.threadGrant.onChangeSource}
                />
                {vm.threadGrant.saveActionLabel && vm.threadGrant.onSave ? (
                  <Button
                    id="oc-assistant-thread-save"
                    title={vm.threadGrant.saveActionLabel}
                    variant="primary"
                    size="sm"
                    loading={vm.threadGrant.saving}
                    disabled={vm.threadGrant.saveDisabled}
                    touch={vm.touch}
                    dark={dark}
                    onPress={vm.threadGrant.onSave}
                  />
                ) : null}
                {vm.threadGrant.disableActionLabel && vm.threadGrant.onDisable ? (
                  <Button
                    id="oc-assistant-thread-disable"
                    title={vm.threadGrant.disableActionLabel}
                    variant="secondary"
                    size="sm"
                    disabled={vm.threadGrant.disableDisabled}
                    touch={vm.touch}
                    dark={dark}
                    onPress={vm.threadGrant.onDisable}
                  />
                ) : null}
                {vm.threadGrant.moreActionLabel && vm.threadGrant.onLoadMore ? (
                  <Button
                    id="oc-assistant-thread-more"
                    title={vm.threadGrant.moreActionLabel}
                    variant="ghost"
                    size="sm"
                    loading={vm.threadGrant.moreLoading}
                    disabled={vm.threadGrant.moreDisabled}
                    touch={vm.touch}
                    dark={dark}
                    onPress={vm.threadGrant.onLoadMore}
                  />
                ) : null}
              </view>
            </SettingsFormRow>
          </SettingsGroup>
        ) : null}

        {vm.memoryActionLabel || vm.runLogActionLabel || vm.pauseActionLabel ? (
          <view width="100%" flexDirection="row" alignItems="center" flexWrap="wrap" gap={8}>
            {vm.memoryActionLabel && vm.onOpenMemory ? (
              <Button
                id="oc-assistant-open-memory"
                title={vm.memoryActionLabel}
                variant="secondary"
                size="sm"
                disabled={vm.secondaryActionsDisabled}
                touch={vm.touch}
                dark={dark}
                onPress={vm.onOpenMemory}
              />
            ) : null}
            {vm.runLogActionLabel && vm.onOpenRunLog ? (
              <Button
                id="oc-assistant-open-desk"
                title={vm.runLogActionLabel}
                variant="secondary"
                size="sm"
                disabled={vm.secondaryActionsDisabled}
                touch={vm.touch}
                dark={dark}
                onPress={vm.onOpenRunLog}
              />
            ) : null}
            {vm.pauseActionLabel && vm.onTogglePause ? (
              <Button
                id="oc-assistant-toggle-pause"
                title={vm.pauseActionLabel}
                variant="ghost"
                size="sm"
                disabled={vm.secondaryActionsDisabled}
                touch={vm.touch}
                dark={dark}
                onPress={vm.onTogglePause}
              />
            ) : null}
          </view>
        ) : null}

        {vm.errorText ? (
          <Banner
            id="oc-assistant-editor-error"
            tone="danger"
            title={vm.errorText}
            actionTitle={vm.retryLabel}
            touch={vm.touch}
            dark={dark}
            onAction={vm.onRetry}
          />
        ) : null}

        <view
          width="100%"
          paddingTop={12}
          borderColor={c.border}
          flexDirection="row"
          alignItems="center"
          justifyContent="flex-end"
          gap={8}
        >
          <Button
            id="oc-assistant-editor-cancel"
            title={vm.cancelLabel}
            variant="secondary"
            disabled={vm.busy}
            touch={vm.touch}
            dark={dark}
            onPress={vm.onCancel}
          />
          <Button
            id="oc-assistant-editor-submit"
            title={vm.submitLabel}
            variant="primary"
            loading={vm.submitting}
            disabled={vm.submitDisabled}
            touch={vm.touch}
            dark={dark}
            onPress={vm.onSubmit}
          />
        </view>
      </glass>
    </view>;
  }
}

export type ValdiMemoryRowItem = {
  readonly id: string;
  readonly kindBadge: string;
  readonly title: string;
  readonly subtitle: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
};

export type ValdiMemorySourceItem = {
  readonly id: string;
  readonly text: string;
  readonly metaText: string;
};

export type AssistantMemoryModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly privacyHint: string;
  readonly closeLabel: string;
  readonly mode: "facts" | "documents";
  readonly factsTabLabel: string;
  readonly documentsTabLabel: string;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel?: string;
  readonly searchQuery: string;
  readonly kindLabel: string;
  readonly kindValue: string;
  readonly kindOptions: readonly SelectMenuOption[];
  readonly refreshLabel: string;
  readonly refreshing?: boolean;
  readonly offlineHint?: string;
  readonly noticeText?: string;
  readonly newerText?: string;
  readonly errorText?: string;
  readonly retryLabel?: string;
  readonly countText?: string;
  readonly loading?: boolean;
  readonly emptyText: string;
  readonly rows: readonly ValdiMemoryRowItem[];
  readonly loadMoreLabel?: string;
  readonly hasMore?: boolean;
  readonly detailOpen?: boolean;
  readonly backLabel: string;
  readonly detailHeading?: string;
  readonly detailValue?: string;
  readonly detailMeta?: string;
  readonly originalActionLabel?: string;
  readonly sourcesActionLabel?: string;
  readonly correctActionLabel?: string;
  readonly forgetActionLabel?: string;
  readonly writable?: boolean;
  readonly saving?: boolean;
  readonly draftValue?: string;
  readonly missingDraftError?: string;
  readonly latestCompareTitle?: string;
  readonly latestCompareValue?: string;
  readonly latestCompareHint?: string;
  readonly adoptLatestLabel?: string;
  readonly saveCorrectionLabel?: string;
  readonly saveCorrectionDisabled?: boolean;
  readonly readLatestLabel?: string;
  readonly cancelEditLabel?: string;
  readonly confirmForgetPrompt?: string;
  readonly confirmForgetLabel?: string;
  readonly documentHeading?: string;
  readonly documentMeta?: string;
  readonly documentContent?: string;
  readonly documentMoreLabel?: string;
  readonly sourcesHeading?: string;
  readonly sourcesHint?: string;
  readonly sources?: readonly ValdiMemorySourceItem[];
  readonly onModeChange: (mode: "facts" | "documents") => void;
  readonly onSearchChange: (value: string) => void;
  readonly onSubmitSearch: () => void;
  readonly onKindChange: (value: string) => void;
  readonly onRefresh: () => void;
  readonly onSelectRow: (id: string) => void;
  readonly onLoadMore?: () => void;
  readonly onBackToList: () => void;
  readonly onReadOriginal?: () => void;
  readonly onReadSources?: () => void;
  readonly onStartCorrect?: () => void;
  readonly onStartForget?: () => void;
  readonly onChangeDraft?: (value: string) => void;
  readonly onAdoptLatest?: () => void;
  readonly onSaveCorrection?: () => void;
  readonly onReadLatest?: () => void;
  readonly onCancelDraft?: () => void;
  readonly onConfirmForget?: () => void;
  readonly onCancelForget?: () => void;
  readonly onLoadMoreDocument?: () => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

type MemoryModalState = {
  entered: boolean;
  kindOpen: boolean;
};

export class AssistantMemoryModalSurface extends StatefulComponent<AssistantMemoryModalProps, MemoryModalState> {
  state: MemoryModalState = { entered: false, kindOpen: false };

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    setTimeout(() => {
      if (this.isDestroyed()) return;
      this.animate({ duration: 0.16, curve: AnimationCurve.EaseOut }, () => {
        this.setState({ entered: true });
      });
    }, 16);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const entered = this.state.entered;
    const glassClass = dark ? "oc-liquid-glass oc-dark" : "oc-liquid-glass";

    <view width="100%" padding={2} opacity={entered ? 1 : 0} scaleX={entered ? 1 : 0.985} scaleY={entered ? 1 : 0.985}>
      <glass
        class={glassClass}
        accessibilityId="oc-assistant-memory-modal"
        accessibilityLabel={vm.title}
        width="100%"
        borderRadius={m.radii.modal}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.glassTint}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 16 40 rgba(0, 0, 0, 0.42)" : "complex 0 12 34 rgba(24, 24, 28, 0.14)"}
        padding={20}
        gap={16}
      >
        {this.state.kindOpen && (
          <view
            position="absolute"
            top={0}
            left={0}
            right={0}
            bottom={0}
            zIndex={35}
            onTap={() => this.setState({ kindOpen: false })}
            accessibilityNavigation="ignored"
          />
        )}
        <view flexDirection="row" alignItems="flex-start" justifyContent="space-between" gap={12}>
          <view flexGrow={1} flexShrink={1} minWidth={0} gap={4}>
            <label
              value={vm.title}
              font={m.fonts.sectionTitle}
              color={c.ink}
              accessibilityCategory="header"
              numberOfLines={0}
            />
            <label value={vm.privacyHint} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
          </view>
          <view
            class="oc-pill-button"
            accessibilityId="oc-assistant-memory-close-top"
            accessibilityLabel={vm.closeLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("selection");
              vm.onClose();
            }}
            width={28}
            height={28}
            borderRadius={m.radii.control - 1}
            backgroundColor={c.trackSoft}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="close" size={13} color={c.muted} />
          </view>
        </view>

        <view width="100%" gap={10} zIndex={this.state.kindOpen ? 55 : 2}>
          <view
            width="100%"
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            gap={8}
          >
            <SegmentedControl
              id="oc-assistant-memory-mode"
              label={vm.title}
              value={vm.mode}
              options={[
                { id: "facts", title: vm.factsTabLabel },
                { id: "documents", title: vm.documentsTabLabel },
              ]}
              compact={!m.touch}
              touch={vm.touch}
              dark={dark}
              onChange={(next) => vm.onModeChange(next as "facts" | "documents")}
            />
            <view flexDirection="row" alignItems="center" gap={8}>
              {vm.mode === "facts" ? (
                <SelectMenu
                  id="oc-assistant-memory-kind"
                  label={vm.kindLabel}
                  triggerAccessibilityLabel={vm.kindLabel}
                  value={vm.kindValue}
                  options={vm.kindOptions}
                  open={this.state.kindOpen}
                  minWidth={140}
                  align="right"
                  touch={vm.touch}
                  dark={dark}
                  onOpenChange={(open) => this.setState({ kindOpen: open })}
                  onChange={vm.onKindChange}
                />
              ) : null}
              <Button
                id="oc-assistant-memory-refresh"
                title={vm.refreshLabel}
                variant="secondary"
                size="sm"
                loading={vm.refreshing}
                touch={vm.touch}
                dark={dark}
                onPress={vm.onRefresh}
              />
            </view>
          </view>

          {vm.mode === "facts" ? (
            <TextField
              id="oc-assistant-memory-search"
              label={vm.searchPlaceholder}
              hideLabel={true}
              leadingIcon="search"
              value={vm.searchQuery}
              placeholder={vm.searchPlaceholder}
              clearTitle={vm.clearSearchLabel}
              touch={vm.touch}
              dark={dark}
              onChange={vm.onSearchChange}
              onSubmit={vm.onSubmitSearch}
            />
          ) : null}
        </view>

        {vm.offlineHint ? (
          <Banner id="oc-assistant-memory-offline" tone="info" title={vm.offlineHint} touch={vm.touch} dark={dark} />
        ) : null}
        {vm.newerText ? (
          <Banner id="oc-assistant-memory-newer" tone="warning" title={vm.newerText} touch={vm.touch} dark={dark} />
        ) : null}
        {vm.noticeText ? (
          <Banner id="oc-assistant-memory-notice" tone="success" title={vm.noticeText} touch={vm.touch} dark={dark} />
        ) : null}
        {vm.errorText ? (
          <Banner
            id="oc-assistant-memory-error"
            tone="danger"
            title={vm.errorText}
            actionTitle={vm.retryLabel}
            touch={vm.touch}
            dark={dark}
            onAction={vm.onRefresh}
          />
        ) : null}

        {vm.countText ? <label value={vm.countText} font={m.fonts.caption} color={c.muted} numberOfLines={1} /> : null}

        {vm.detailOpen ? (
          <SettingsGroup title="" touch={vm.touch} dark={dark}>
            <view width="100%" padding={16} gap={12}>
              <view flexDirection="row" alignItems="center" justifyContent="space-between">
                <Button
                  id="oc-assistant-memory-back"
                  title={vm.backLabel}
                  variant="ghost"
                  size="sm"
                  disabled={vm.saving}
                  touch={vm.touch}
                  dark={dark}
                  onPress={vm.onBackToList}
                />
              </view>

              {vm.detailHeading ? (
                <view gap={6}>
                  <label value={vm.detailHeading} font={m.fonts.caption} color={c.muted} numberOfLines={0} />
                  {vm.detailValue ? (
                    <label value={vm.detailValue} font={m.fonts.body} color={c.ink} numberOfLines={0} />
                  ) : null}
                  {vm.detailMeta ? (
                    <label value={vm.detailMeta} font={m.fonts.caption} color={c.muted} numberOfLines={0} />
                  ) : null}
                  <view flexDirection="row" alignItems="center" flexWrap="wrap" gap={8} paddingTop={4}>
                    {vm.originalActionLabel && vm.onReadOriginal ? (
                      <Button
                        id="oc-assistant-memory-original"
                        title={vm.originalActionLabel}
                        variant="secondary"
                        size="sm"
                        disabled={vm.saving}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onReadOriginal}
                      />
                    ) : null}
                    {vm.sourcesActionLabel && vm.onReadSources ? (
                      <Button
                        id="oc-assistant-memory-sources"
                        title={vm.sourcesActionLabel}
                        variant="secondary"
                        size="sm"
                        disabled={vm.saving}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onReadSources}
                      />
                    ) : null}
                    {vm.correctActionLabel && vm.onStartCorrect ? (
                      <Button
                        id="oc-assistant-memory-correct"
                        title={vm.correctActionLabel}
                        variant="secondary"
                        size="sm"
                        disabled={vm.saving || !vm.writable}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onStartCorrect}
                      />
                    ) : null}
                    {vm.forgetActionLabel && vm.onStartForget ? (
                      <Button
                        id="oc-assistant-memory-forget"
                        title={vm.forgetActionLabel}
                        variant="ghost"
                        size="sm"
                        disabled={vm.saving || !vm.writable}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onStartForget}
                      />
                    ) : null}
                  </view>
                </view>
              ) : null}

              {vm.draftValue !== undefined && vm.onChangeDraft ? (
                <view gap={10} paddingTop={6}>
                  <TextField
                    id="oc-assistant-memory-draft"
                    label={vm.correctActionLabel ?? ""}
                    value={vm.draftValue}
                    disabled={vm.saving}
                    error={vm.missingDraftError}
                    touch={vm.touch}
                    dark={dark}
                    onChange={vm.onChangeDraft}
                  />
                  {vm.latestCompareTitle && vm.latestCompareValue ? (
                    <view
                      padding={12}
                      borderRadius={m.radii.control}
                      backgroundColor={c.recessed}
                      borderWidth={0.5}
                      borderColor={c.border}
                      gap={6}
                    >
                      <label value={vm.latestCompareTitle} font={m.fonts.caption} color={c.muted} numberOfLines={0} />
                      <label value={vm.latestCompareValue} font={m.fonts.body} color={c.ink} numberOfLines={0} />
                      {vm.latestCompareHint ? (
                        <label value={vm.latestCompareHint} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
                      ) : null}
                      {vm.adoptLatestLabel && vm.onAdoptLatest ? (
                        <view flexDirection="row">
                          <Button
                            id="oc-assistant-memory-adopt"
                            title={vm.adoptLatestLabel}
                            variant="secondary"
                            size="sm"
                            touch={vm.touch}
                            dark={dark}
                            onPress={vm.onAdoptLatest}
                          />
                        </view>
                      ) : null}
                    </view>
                  ) : null}
                  <view flexDirection="row" alignItems="center" flexWrap="wrap" gap={8}>
                    {vm.saveCorrectionLabel && vm.onSaveCorrection ? (
                      <Button
                        id="oc-assistant-memory-save-draft"
                        title={vm.saveCorrectionLabel}
                        variant="primary"
                        size="sm"
                        loading={vm.saving}
                        disabled={vm.saveCorrectionDisabled}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onSaveCorrection}
                      />
                    ) : null}
                    {vm.readLatestLabel && vm.onReadLatest ? (
                      <Button
                        id="oc-assistant-memory-read-latest"
                        title={vm.readLatestLabel}
                        variant="secondary"
                        size="sm"
                        disabled={vm.saving}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onReadLatest}
                      />
                    ) : null}
                    {vm.cancelEditLabel && vm.onCancelDraft ? (
                      <Button
                        id="oc-assistant-memory-cancel-draft"
                        title={vm.cancelEditLabel}
                        variant="ghost"
                        size="sm"
                        disabled={vm.saving}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onCancelDraft}
                      />
                    ) : null}
                  </view>
                </view>
              ) : null}

              {vm.confirmForgetPrompt ? (
                <view
                  padding={12}
                  borderRadius={m.radii.control}
                  backgroundColor={c.dangerSurface}
                  borderWidth={0.5}
                  borderColor={c.border}
                  gap={8}
                >
                  <label value={vm.confirmForgetPrompt} font={m.fonts.detail} color={c.ink} numberOfLines={0} />
                  <view flexDirection="row" alignItems="center" gap={8}>
                    {vm.confirmForgetLabel && vm.onConfirmForget ? (
                      <Button
                        id="oc-assistant-memory-confirm-forget"
                        title={vm.confirmForgetLabel}
                        variant="danger"
                        size="sm"
                        loading={vm.saving}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onConfirmForget}
                      />
                    ) : null}
                    {vm.cancelEditLabel && vm.onCancelForget ? (
                      <Button
                        id="oc-assistant-memory-cancel-forget"
                        title={vm.cancelEditLabel}
                        variant="secondary"
                        size="sm"
                        disabled={vm.saving}
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onCancelForget}
                      />
                    ) : null}
                  </view>
                </view>
              ) : null}

              {vm.documentHeading ? (
                <view gap={6} paddingTop={4}>
                  <label value={vm.documentHeading} font={m.fonts.rowTitle} color={c.ink} numberOfLines={0} />
                  {vm.documentMeta ? (
                    <label value={vm.documentMeta} font={m.fonts.caption} color={c.muted} numberOfLines={0} />
                  ) : null}
                  {vm.documentContent !== undefined ? (
                    <view
                      padding={12}
                      borderRadius={m.radii.control}
                      backgroundColor={c.recessed}
                      borderWidth={0.5}
                      borderColor={c.border}
                    >
                      <label
                        class="oc-mono"
                        value={vm.documentContent}
                        font={m.fonts.detail}
                        color={c.ink}
                        numberOfLines={0}
                      />
                    </view>
                  ) : null}
                  {vm.documentMoreLabel && vm.onLoadMoreDocument ? (
                    <view flexDirection="row">
                      <Button
                        id="oc-assistant-memory-doc-more"
                        title={vm.documentMoreLabel}
                        variant="secondary"
                        size="sm"
                        touch={vm.touch}
                        dark={dark}
                        onPress={vm.onLoadMoreDocument}
                      />
                    </view>
                  ) : null}
                </view>
              ) : null}

              {vm.sourcesHeading ? (
                <view gap={8} paddingTop={4}>
                  <label value={vm.sourcesHeading} font={m.fonts.rowTitle} color={c.ink} numberOfLines={0} />
                  {vm.sourcesHint ? (
                    <label value={vm.sourcesHint} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
                  ) : null}
                  {(vm.sources ?? []).forEach((src) => {
                    <view
                      key={src.id}
                      padding={10}
                      borderRadius={m.radii.control}
                      backgroundColor={c.recessed}
                      borderWidth={0.5}
                      borderColor={c.border}
                      gap={4}
                    >
                      <label value={src.text} font={m.fonts.detail} color={c.ink} numberOfLines={0} />
                      <label value={src.metaText} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
                    </view>;
                  })}
                </view>
              ) : null}
            </view>
          </SettingsGroup>
        ) : vm.loading && vm.rows.length === 0 ? (
          <view
            class="oc-cold-skeleton"
            width="100%"
            minHeight={108}
            borderRadius={m.radii.card}
            backgroundColor={c.surface}
            borderWidth={0.5}
            borderColor={c.border}
            padding={16}
            gap={10}
          >
            <view width="50%" height={13} borderRadius={6} backgroundColor={c.recessed} />
            <view width="78%" height={11} borderRadius={5} backgroundColor={c.recessed} />
          </view>
        ) : vm.rows.length > 0 ? (
          <view width="100%" gap={10}>
            <SettingsGroup title="" touch={vm.touch} dark={dark}>
              {vm.rows.forEach((row, idx) => {
                <SettingsListItem
                  key={row.id}
                  id={`oc-assistant-memory-row-${idx}`}
                  title={row.title}
                  description={row.subtitle}
                  metadata={row.kindBadge}
                  divider={idx > 0}
                  touch={vm.touch}
                  dark={dark}
                  onOpen={row.disabled ? undefined : () => vm.onSelectRow(row.id)}
                />;
              })}
            </SettingsGroup>
            {vm.hasMore && vm.loadMoreLabel && vm.onLoadMore ? (
              <view width="100%" alignItems="center">
                <Button
                  id="oc-assistant-memory-more"
                  title={vm.loadMoreLabel}
                  variant="secondary"
                  size="sm"
                  disabled={vm.loading}
                  touch={vm.touch}
                  dark={dark}
                  onPress={vm.onLoadMore}
                />
              </view>
            ) : null}
          </view>
        ) : (
          <EmptyState icon="sparkle" title={vm.emptyText} description="" dark={dark} />
        )}

        <view width="100%" flexDirection="row" justifyContent="flex-end">
          <Button
            id="oc-assistant-memory-close"
            title={vm.closeLabel}
            variant="primary"
            touch={vm.touch}
            dark={dark}
            onPress={vm.onClose}
          />
        </view>
      </glass>
    </view>;
  }
}

export type TeamStartModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly closeLabel: string;
  readonly inputLabel: string;
  readonly inputValue: string;
  readonly inputPlaceholder?: string;
  readonly errorText?: string;
  readonly cancelLabel: string;
  readonly submitLabel: string;
  readonly submitDisabled?: boolean;
  readonly busy?: boolean;
  readonly onChangeInput: (value: string) => void;
  readonly onCancel: () => void;
  readonly onSubmit: () => void;
  readonly onHaptic?: (style: string) => void;
};

export class TeamStartModalSurface extends StatefulComponent<TeamStartModalProps, { entered: boolean }> {
  state = { entered: false };

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    setTimeout(() => {
      if (this.isDestroyed()) return;
      this.animate({ duration: 0.16, curve: AnimationCurve.EaseOut }, () => {
        this.setState({ entered: true });
      });
    }, 16);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const entered = this.state.entered;
    const glassClass = dark ? "oc-liquid-glass oc-dark" : "oc-liquid-glass";

    <view width="100%" padding={2} opacity={entered ? 1 : 0} scaleX={entered ? 1 : 0.985} scaleY={entered ? 1 : 0.985}>
      <glass
        class={glassClass}
        accessibilityId="oc-team-start-modal"
        accessibilityLabel={vm.title}
        width="100%"
        borderRadius={m.radii.modal}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.glassTint}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 16 40 rgba(0, 0, 0, 0.42)" : "complex 0 12 34 rgba(24, 24, 28, 0.14)"}
        padding={20}
        gap={16}
      >
        <view flexDirection="row" alignItems="flex-start" justifyContent="space-between" gap={12}>
          <view flexGrow={1} flexShrink={1} minWidth={0} gap={4}>
            <label
              value={vm.title}
              font={m.fonts.sectionTitle}
              color={c.ink}
              accessibilityCategory="header"
              numberOfLines={0}
            />
            <label value={vm.subtitle} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
          </view>
          <view
            class="oc-pill-button"
            accessibilityId="oc-team-start-close"
            accessibilityLabel={vm.closeLabel}
            accessibilityCategory="button"
            accessibilityStateDisabled={vm.busy}
            onTap={vm.busy ? undefined : vm.onCancel}
            width={28}
            height={28}
            borderRadius={m.radii.control - 1}
            backgroundColor={c.trackSoft}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="close" size={13} color={c.muted} />
          </view>
        </view>

        <SettingsGroup title="" touch={vm.touch} dark={dark}>
          <SettingsFormRow title={vm.inputLabel} stacked={true} touch={vm.touch} dark={dark}>
            <TextField
              id="oc-team-start-input"
              label={vm.inputLabel}
              hideLabel={true}
              value={vm.inputValue}
              placeholder={vm.inputPlaceholder}
              disabled={vm.busy}
              touch={vm.touch}
              dark={dark}
              onChange={vm.onChangeInput}
              onSubmit={vm.submitDisabled ? undefined : vm.onSubmit}
            />
          </SettingsFormRow>
        </SettingsGroup>

        {vm.errorText ? (
          <Banner id="oc-team-start-error" tone="danger" title={vm.errorText} touch={vm.touch} dark={dark} />
        ) : null}

        <view width="100%" flexDirection="row" justifyContent="flex-end" gap={8}>
          <Button
            id="oc-team-start-cancel"
            title={vm.cancelLabel}
            variant="secondary"
            disabled={vm.busy}
            touch={vm.touch}
            dark={dark}
            onPress={vm.onCancel}
          />
          <Button
            id="oc-team-start-submit"
            title={vm.submitLabel}
            variant="primary"
            loading={vm.busy}
            disabled={vm.submitDisabled}
            touch={vm.touch}
            dark={dark}
            onPress={vm.onSubmit}
          />
        </view>
      </glass>
    </view>;
  }
}

export type ValdiTeamAgentRowItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly contactsActionLabel?: string;
  readonly removeLabel: string;
  readonly busy?: boolean;
};

export type ValdiTeamCandidateRowItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly addLabel: string;
  readonly busy?: boolean;
};

export type TeamSettingsModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly doneLabel: string;
  readonly inviteTitle: string;
  readonly inviteDescription: string;
  readonly inviteCreateLabel: string;
  readonly inviteCreating?: boolean;
  readonly invitationUrl?: string;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly copied?: boolean;
  readonly agentsTitle: string;
  readonly agentsDescription: string;
  readonly agents: readonly ValdiTeamAgentRowItem[];
  readonly candidates: readonly ValdiTeamCandidateRowItem[];
  readonly emptyAgentsText?: string;
  readonly createTeamAssistantLabel?: string;
  readonly phonebook?: ValdiPhonebookSection;
  readonly openContactTitle: string;
  readonly openContactDescription: string;
  readonly openContactValue: boolean;
  readonly openContactDisabled?: boolean;
  readonly onCreateInvite: () => void;
  readonly onCopyInvite: () => void;
  readonly onToggleAgentContacts: (actorId: string) => void;
  readonly onRemoveAgent: (actorId: string) => void;
  readonly onAddAgent: (actorId: string) => void;
  readonly onCreateTeamAssistant?: () => void;
  readonly onTogglePhonebookMember?: (actorId: string, next: boolean) => void;
  readonly onChangeOpenContact: (next: boolean) => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

export class TeamSettingsModalSurface extends StatefulComponent<TeamSettingsModalProps, { entered: boolean }> {
  state = { entered: false };

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    setTimeout(() => {
      if (this.isDestroyed()) return;
      this.animate({ duration: 0.16, curve: AnimationCurve.EaseOut }, () => {
        this.setState({ entered: true });
      });
    }, 16);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const entered = this.state.entered;
    const glassClass = dark ? "oc-liquid-glass oc-dark" : "oc-liquid-glass";
    const hasAgentRows = vm.agents.length > 0 || vm.candidates.length > 0;

    <view width="100%" padding={2} opacity={entered ? 1 : 0} scaleX={entered ? 1 : 0.985} scaleY={entered ? 1 : 0.985}>
      <glass
        class={glassClass}
        accessibilityId="oc-team-settings-modal"
        accessibilityLabel={vm.title}
        width="100%"
        borderRadius={m.radii.modal}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.glassTint}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 16 40 rgba(0, 0, 0, 0.42)" : "complex 0 12 34 rgba(24, 24, 28, 0.14)"}
        padding={20}
        gap={18}
      >
        <view flexDirection="row" alignItems="center" justifyContent="space-between" gap={12}>
          <label
            value={vm.title}
            font={m.fonts.sectionTitle}
            color={c.ink}
            accessibilityCategory="header"
            flexGrow={1}
            flexShrink={1}
            numberOfLines={1}
          />
          <view
            class="oc-pill-button"
            accessibilityId="oc-team-settings-close"
            accessibilityLabel={vm.closeLabel}
            accessibilityCategory="button"
            onTap={vm.onClose}
            width={28}
            height={28}
            borderRadius={m.radii.control - 1}
            backgroundColor={c.trackSoft}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="close" size={13} color={c.muted} />
          </view>
        </view>

        <SettingsGroup title={vm.inviteTitle} description={vm.inviteDescription} touch={vm.touch} dark={dark}>
          <view width="100%" padding={14} gap={10}>
            {vm.invitationUrl ? (
              <view width="100%" flexDirection="row" alignItems="center" gap={8}>
                <view flexGrow={1} flexShrink={1} minWidth={0}>
                  <TextField
                    id="oc-team-invite-link"
                    label={vm.inviteTitle}
                    hideLabel={true}
                    value={vm.invitationUrl}
                    disabled={false}
                    touch={vm.touch}
                    dark={dark}
                    onChange={() => undefined}
                  />
                </view>
                <Button
                  id="oc-team-invite-copy"
                  title={vm.copied ? vm.copiedLabel : vm.copyLabel}
                  variant="secondary"
                  size="sm"
                  touch={vm.touch}
                  dark={dark}
                  onPress={vm.onCopyInvite}
                />
              </view>
            ) : (
              <view flexDirection="row">
                <Button
                  id="oc-team-invite-create"
                  title={vm.inviteCreateLabel}
                  variant="secondary"
                  size="sm"
                  loading={vm.inviteCreating}
                  disabled={vm.inviteCreating}
                  touch={vm.touch}
                  dark={dark}
                  onPress={vm.onCreateInvite}
                />
              </view>
            )}
          </view>
        </SettingsGroup>

        <SettingsGroup title={vm.agentsTitle} description={vm.agentsDescription} touch={vm.touch} dark={dark}>
          {hasAgentRows ? (
            <view width="100%">
              {vm.agents.forEach((agent, idx) => {
                <SettingsListItem
                  key={agent.actorId}
                  id={`oc-team-agent-${agent.actorId}`}
                  icon="bot"
                  title={agent.displayName}
                  divider={idx > 0}
                  touch={vm.touch}
                  dark={dark}
                >
                  <view flexDirection="row" alignItems="center" gap={6}>
                    {agent.contactsActionLabel ? (
                      <Button
                        id={`oc-team-agent-contacts-${agent.actorId}`}
                        title={agent.contactsActionLabel}
                        variant="ghost"
                        size="sm"
                        touch={vm.touch}
                        dark={dark}
                        onPress={() => vm.onToggleAgentContacts(agent.actorId)}
                      />
                    ) : null}
                    <Button
                      id={`oc-team-agent-remove-${agent.actorId}`}
                      title={agent.removeLabel}
                      variant="ghost"
                      size="sm"
                      disabled={agent.busy}
                      touch={vm.touch}
                      dark={dark}
                      onPress={() => vm.onRemoveAgent(agent.actorId)}
                    />
                  </view>
                </SettingsListItem>;
              })}
              {vm.candidates.forEach((candidate, idx) => {
                <SettingsListItem
                  key={candidate.actorId}
                  id={`oc-team-candidate-${candidate.actorId}`}
                  icon="bot"
                  title={candidate.displayName}
                  divider={vm.agents.length > 0 || idx > 0}
                  touch={vm.touch}
                  dark={dark}
                >
                  <Button
                    id={`oc-team-candidate-add-${candidate.actorId}`}
                    title={candidate.addLabel}
                    variant="secondary"
                    size="sm"
                    disabled={candidate.busy}
                    touch={vm.touch}
                    dark={dark}
                    onPress={() => vm.onAddAgent(candidate.actorId)}
                  />
                </SettingsListItem>;
              })}
            </view>
          ) : (
            <view width="100%" padding={14} gap={10}>
              {vm.emptyAgentsText ? (
                <label value={vm.emptyAgentsText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
              ) : null}
              {vm.createTeamAssistantLabel && vm.onCreateTeamAssistant ? (
                <view flexDirection="row">
                  <Button
                    id="oc-team-create-assistant"
                    title={vm.createTeamAssistantLabel}
                    variant="secondary"
                    size="sm"
                    touch={vm.touch}
                    dark={dark}
                    onPress={vm.onCreateTeamAssistant}
                  />
                </view>
              ) : null}
            </view>
          )}
        </SettingsGroup>

        {vm.phonebook ? (
          <SettingsGroup title={vm.phonebook.title} description={vm.phonebook.description} touch={vm.touch} dark={dark}>
            {vm.phonebook.members.length === 0 ? (
              <view width="100%" padding={14}>
                <label value={vm.phonebook.emptyText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
              </view>
            ) : null}
            {vm.phonebook.members.forEach((member, idx) => {
              <SettingsFormRow
                key={member.actorId}
                title={member.displayName}
                description={member.kindLabel}
                divider={idx > 0}
                touch={vm.touch}
                dark={dark}
              >
                <Toggle
                  id={`oc-team-phonebook-${member.actorId}`}
                  label={member.displayName}
                  value={member.checked}
                  disabled={member.disabled}
                  touch={vm.touch}
                  dark={dark}
                  onChange={(next) => vm.onTogglePhonebookMember?.(member.actorId, next)}
                />
              </SettingsFormRow>;
            })}
          </SettingsGroup>
        ) : null}

        <SettingsGroup title="" touch={vm.touch} dark={dark}>
          <SettingsFormRow
            title={vm.openContactTitle}
            description={vm.openContactDescription}
            touch={vm.touch}
            dark={dark}
          >
            <Toggle
              id="oc-team-open-contact"
              label={vm.openContactTitle}
              value={vm.openContactValue}
              disabled={vm.openContactDisabled}
              touch={vm.touch}
              dark={dark}
              onChange={vm.onChangeOpenContact}
            />
          </SettingsFormRow>
        </SettingsGroup>

        <view width="100%" flexDirection="row" justifyContent="flex-end">
          <Button
            id="oc-team-settings-done"
            title={vm.doneLabel}
            variant="primary"
            touch={vm.touch}
            dark={dark}
            onPress={vm.onClose}
          />
        </view>
      </glass>
    </view>;
  }
}

export type ValdiGroupOptionItem = {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
};

export type ValdiGroupCandidateItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly kindLabel: string;
  readonly isBot?: boolean;
  readonly avatarUrl?: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
};

export type CreateGroupModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly nameLabel: string;
  readonly nameValue: string;
  readonly namePlaceholder?: string;
  readonly options: readonly ValdiGroupOptionItem[];
  readonly selectedTitle?: string;
  readonly selectedMembers: readonly ValdiGroupCandidateItem[];
  readonly removeLabel: string;
  readonly searchLabel: string;
  readonly searchQuery: string;
  readonly clearSearchLabel?: string;
  readonly candidatesTitle: string;
  readonly candidatesLoading?: boolean;
  readonly candidatesFailed?: boolean;
  readonly candidatesEmptyText: string;
  readonly retryLabel: string;
  readonly candidates: readonly ValdiGroupCandidateItem[];
  readonly cancelLabel: string;
  readonly createLabel: string;
  readonly createDisabled?: boolean;
  readonly busy?: boolean;
  readonly onChangeName: (value: string) => void;
  readonly onToggleOption: (id: string, next: boolean) => void;
  readonly onChangeSearch: (value: string) => void;
  readonly onToggleCandidate: (actorId: string, next: boolean) => void;
  readonly onRetryCandidates: () => void;
  readonly onCancel: () => void;
  readonly onCreate: () => void;
  readonly onHaptic?: (style: string) => void;
};

export class CreateGroupModalSurface extends StatefulComponent<CreateGroupModalProps, { entered: boolean }> {
  state = { entered: false };

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    setTimeout(() => {
      if (this.isDestroyed()) return;
      this.animate({ duration: 0.16, curve: AnimationCurve.EaseOut }, () => {
        this.setState({ entered: true });
      });
    }, 16);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const entered = this.state.entered;
    const glassClass = dark ? "oc-liquid-glass oc-dark" : "oc-liquid-glass";

    <view width="100%" padding={2} opacity={entered ? 1 : 0} scaleX={entered ? 1 : 0.985} scaleY={entered ? 1 : 0.985}>
      <glass
        class={glassClass}
        accessibilityId="oc-create-group-modal"
        accessibilityLabel={vm.title}
        width="100%"
        borderRadius={m.radii.modal}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.glassTint}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 16 40 rgba(0, 0, 0, 0.42)" : "complex 0 12 34 rgba(24, 24, 28, 0.14)"}
        padding={20}
        gap={16}
      >
        <view flexDirection="row" alignItems="center" justifyContent="space-between" gap={12}>
          <label
            value={vm.title}
            font={m.fonts.sectionTitle}
            color={c.ink}
            accessibilityCategory="header"
            flexGrow={1}
            flexShrink={1}
            numberOfLines={1}
          />
          <view
            class="oc-pill-button"
            accessibilityId="oc-create-group-close"
            accessibilityLabel={vm.closeLabel}
            accessibilityCategory="button"
            accessibilityStateDisabled={vm.busy}
            onTap={vm.busy ? undefined : vm.onCancel}
            width={28}
            height={28}
            borderRadius={m.radii.control - 1}
            backgroundColor={c.trackSoft}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="close" size={13} color={c.muted} />
          </view>
        </view>

        <SettingsGroup title="" touch={vm.touch} dark={dark}>
          <SettingsFormRow title={vm.nameLabel} stacked={true} touch={vm.touch} dark={dark}>
            <TextField
              id="oc-create-group-name"
              label={vm.nameLabel}
              hideLabel={true}
              value={vm.nameValue}
              placeholder={vm.namePlaceholder}
              disabled={vm.busy}
              touch={vm.touch}
              dark={dark}
              onChange={vm.onChangeName}
              onSubmit={vm.createDisabled ? undefined : vm.onCreate}
            />
          </SettingsFormRow>
          {vm.options.forEach((opt) => {
            <SettingsFormRow
              key={opt.id}
              title={opt.label}
              description={opt.description}
              divider={true}
              touch={vm.touch}
              dark={dark}
            >
              <Toggle
                id={`oc-create-group-opt-${opt.id}`}
                label={opt.label}
                value={opt.checked}
                disabled={vm.busy}
                touch={vm.touch}
                dark={dark}
                onChange={(next) => vm.onToggleOption(opt.id, next)}
              />
            </SettingsFormRow>;
          })}
        </SettingsGroup>

        {vm.selectedMembers.length > 0 && vm.selectedTitle ? (
          <SettingsGroup title={vm.selectedTitle} touch={vm.touch} dark={dark}>
            {vm.selectedMembers.forEach((member, idx) => {
              <SettingsListItem
                key={member.actorId}
                id={`oc-create-group-selected-${member.actorId}`}
                icon={member.isBot ? "bot" : "user"}
                avatarUrl={member.avatarUrl}
                title={member.displayName}
                description={member.kindLabel}
                divider={idx > 0}
                touch={vm.touch}
                dark={dark}
              >
                <Button
                  id={`oc-create-group-remove-${member.actorId}`}
                  title={vm.removeLabel}
                  variant="ghost"
                  size="sm"
                  disabled={vm.busy}
                  touch={vm.touch}
                  dark={dark}
                  onPress={() => vm.onToggleCandidate(member.actorId, false)}
                />
              </SettingsListItem>;
            })}
          </SettingsGroup>
        ) : null}

        <view width="100%" gap={10}>
          <TextField
            id="oc-create-group-search"
            label={vm.searchLabel}
            hideLabel={true}
            leadingIcon="search"
            value={vm.searchQuery}
            placeholder={vm.searchLabel}
            clearTitle={vm.clearSearchLabel}
            disabled={vm.busy}
            touch={vm.touch}
            dark={dark}
            onChange={vm.onChangeSearch}
          />

          <SettingsGroup title={vm.candidatesTitle} touch={vm.touch} dark={dark}>
            {vm.candidatesLoading ? (
              <view width="100%" padding={16} gap={10}>
                <view width="52%" height={12} borderRadius={6} backgroundColor={c.recessed} />
                <view width="74%" height={11} borderRadius={5} backgroundColor={c.recessed} />
              </view>
            ) : vm.candidatesFailed ? (
              <view
                width="100%"
                padding={14}
                flexDirection="row"
                alignItems="center"
                justifyContent="space-between"
                gap={8}
              >
                <label value={vm.candidatesEmptyText} font={m.fonts.detail} color={c.danger} numberOfLines={0} />
                <Button
                  id="oc-create-group-retry"
                  title={vm.retryLabel}
                  variant="secondary"
                  size="sm"
                  touch={vm.touch}
                  dark={dark}
                  onPress={vm.onRetryCandidates}
                />
              </view>
            ) : vm.candidates.length === 0 ? (
              <view width="100%" padding={14}>
                <label value={vm.candidatesEmptyText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
              </view>
            ) : (
              vm.candidates.forEach((candidate, idx) => {
                <SettingsListItem
                  key={candidate.actorId}
                  id={`oc-create-group-cand-row-${candidate.actorId}`}
                  icon={candidate.isBot ? "bot" : "user"}
                  avatarUrl={candidate.avatarUrl}
                  title={candidate.displayName}
                  description={candidate.kindLabel}
                  divider={idx > 0}
                  touch={vm.touch}
                  dark={dark}
                >
                  <Toggle
                    id={`oc-create-group-cand-${candidate.actorId}`}
                    label={candidate.displayName}
                    value={candidate.selected}
                    disabled={candidate.disabled}
                    touch={vm.touch}
                    dark={dark}
                    onChange={(next) => vm.onToggleCandidate(candidate.actorId, next)}
                  />
                </SettingsListItem>;
              })
            )}
          </SettingsGroup>
        </view>

        <view width="100%" flexDirection="row" justifyContent="flex-end" gap={8}>
          <Button
            id="oc-create-group-cancel"
            title={vm.cancelLabel}
            variant="secondary"
            disabled={vm.busy}
            touch={vm.touch}
            dark={dark}
            onPress={vm.onCancel}
          />
          <Button
            id="oc-create-group-submit"
            title={vm.createLabel}
            variant="primary"
            loading={vm.busy}
            disabled={vm.createDisabled}
            touch={vm.touch}
            dark={dark}
            onPress={vm.onCreate}
          />
        </view>
      </glass>
    </view>;
  }
}

export type ValdiDeskConversationItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly isBot?: boolean;
  readonly avatarUrl?: string;
  readonly selected?: boolean;
};

export type ValdiDeskTaskItem = {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
};

export type ValdiDeskMessageItem = {
  readonly id: string;
  readonly authorName: string;
  readonly isAssistant: boolean;
  readonly timeText: string;
  readonly text: string;
};

export type ValdiDeskOperationItem = {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly timeText: string;
  readonly behalfText: string;
};

export type CrewDeskModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly closeLabel: string;
  readonly environmentLabel?: string;
  readonly environmentValue?: string;
  readonly modelLabel?: string;
  readonly modelValue?: string;
  readonly contactsLabel?: string;
  readonly contactsValue?: string;
  readonly loading?: boolean;
  readonly statusMessage?: string;
  readonly isError?: boolean;
  readonly retryLabel?: string;
  readonly conversationsTitle: string;
  readonly conversations: readonly ValdiDeskConversationItem[];
  readonly operationsNavLabel?: string;
  readonly auditing?: boolean;
  readonly tasksTitle: string;
  readonly noTasksText: string;
  readonly tasks: readonly ValdiDeskTaskItem[];
  readonly operationsAbout?: string;
  readonly noOperationsText?: string;
  readonly operations?: readonly ValdiDeskOperationItem[];
  readonly messages: readonly ValdiDeskMessageItem[];
  readonly onSelectConversation: (actorId: string) => void;
  readonly onSelectOperations?: () => void;
  readonly onRetry?: () => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

export class CrewDeskModalSurface extends StatefulComponent<CrewDeskModalProps, { entered: boolean }> {
  state = { entered: false };

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    setTimeout(() => {
      if (this.isDestroyed()) return;
      this.animate({ duration: 0.16, curve: AnimationCurve.EaseOut }, () => {
        this.setState({ entered: true });
      });
    }, 16);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const entered = this.state.entered;
    const glassClass = dark ? "oc-liquid-glass oc-dark" : "oc-liquid-glass";
    const hasSetup = Boolean(vm.environmentLabel && vm.environmentValue);

    <view width="100%" padding={2} opacity={entered ? 1 : 0} scaleX={entered ? 1 : 0.985} scaleY={entered ? 1 : 0.985}>
      <glass
        class={glassClass}
        accessibilityId="oc-crew-desk-modal"
        accessibilityLabel={vm.title}
        width="100%"
        borderRadius={m.radii.modal}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.glassTint}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 16 40 rgba(0, 0, 0, 0.42)" : "complex 0 12 34 rgba(24, 24, 28, 0.14)"}
        padding={20}
        gap={16}
      >
        <view flexDirection="row" alignItems="flex-start" justifyContent="space-between" gap={12}>
          <view flexGrow={1} flexShrink={1} minWidth={0} gap={4}>
            <label
              value={vm.title}
              font={m.fonts.sectionTitle}
              color={c.ink}
              accessibilityCategory="header"
              numberOfLines={0}
            />
            <label value={vm.subtitle} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
          </view>
          <view
            class="oc-pill-button"
            accessibilityId="oc-crew-desk-close"
            accessibilityLabel={vm.closeLabel}
            accessibilityCategory="button"
            onTap={vm.onClose}
            width={28}
            height={28}
            borderRadius={m.radii.control - 1}
            backgroundColor={c.trackSoft}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="close" size={13} color={c.muted} />
          </view>
        </view>

        {hasSetup ? (
          <view
            width="100%"
            paddingLeft={14}
            paddingRight={14}
            paddingTop={10}
            paddingBottom={10}
            borderRadius={m.radii.card}
            backgroundColor={c.surface}
            borderWidth={0.5}
            borderColor={c.border}
            flexDirection="row"
            alignItems="center"
            flexWrap="wrap"
            gap={20}
          >
            <view gap={2}>
              <label value={vm.environmentLabel!} font={m.fonts.caption} color={c.muted} />
              <label value={vm.environmentValue!} font={m.fonts.rowTitle} color={c.ink} />
            </view>
            {vm.modelLabel && vm.modelValue ? (
              <view gap={2}>
                <label value={vm.modelLabel} font={m.fonts.caption} color={c.muted} />
                <label value={vm.modelValue} font={m.fonts.rowTitle} color={c.ink} />
              </view>
            ) : null}
            {vm.contactsLabel && vm.contactsValue ? (
              <view gap={2}>
                <label value={vm.contactsLabel} font={m.fonts.caption} color={c.muted} />
                <label value={vm.contactsValue} font={m.fonts.rowTitle} color={c.ink} />
              </view>
            ) : null}
          </view>
        ) : null}

        {vm.loading && vm.conversations.length === 0 && !vm.statusMessage ? (
          <view
            class="oc-cold-skeleton"
            width="100%"
            minHeight={140}
            borderRadius={m.radii.card}
            backgroundColor={c.surface}
            borderWidth={0.5}
            borderColor={c.border}
            padding={16}
            gap={12}
          >
            <view width="44%" height={13} borderRadius={6} backgroundColor={c.recessed} />
            <view width="76%" height={11} borderRadius={5} backgroundColor={c.recessed} />
          </view>
        ) : vm.statusMessage && vm.conversations.length === 0 ? (
          vm.isError ? (
            <Banner
              id="oc-crew-desk-error"
              tone="danger"
              title={vm.statusMessage}
              actionTitle={vm.retryLabel}
              touch={vm.touch}
              dark={dark}
              onAction={vm.onRetry}
            />
          ) : (
            <EmptyState icon="bot" title={vm.statusMessage} description="" dark={dark} />
          )
        ) : (
          <view width="100%" flexDirection={m.touch ? "column" : "row"} alignItems="flex-start" gap={16}>
            <view width={m.touch ? "100%" : 240} flexShrink={0} gap={14}>
              <SettingsGroup title={vm.conversationsTitle} touch={vm.touch} dark={dark}>
                {vm.conversations.forEach((conv, idx) => {
                  <SettingsListItem
                    key={conv.actorId}
                    id={`oc-crew-desk-conv-${conv.actorId}`}
                    icon={conv.isBot ? "bot" : "user"}
                    avatarUrl={conv.avatarUrl}
                    statusTone={!vm.auditing && conv.selected ? "active" : undefined}
                    title={conv.displayName}
                    divider={idx > 0}
                    touch={vm.touch}
                    dark={dark}
                    onOpen={() => vm.onSelectConversation(conv.actorId)}
                  />;
                })}
                {vm.operationsNavLabel && vm.onSelectOperations ? (
                  <SettingsListItem
                    id="oc-crew-desk-ops-nav"
                    icon="shield"
                    statusTone={vm.auditing ? "active" : undefined}
                    title={vm.operationsNavLabel}
                    divider={vm.conversations.length > 0}
                    touch={vm.touch}
                    dark={dark}
                    onOpen={vm.onSelectOperations}
                  />
                ) : null}
              </SettingsGroup>

              {!vm.auditing ? (
                <SettingsGroup title={vm.tasksTitle} touch={vm.touch} dark={dark}>
                  {vm.tasks.length === 0 ? (
                    <view width="100%" padding={12}>
                      <label value={vm.noTasksText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
                    </view>
                  ) : (
                    vm.tasks.forEach((task, idx) => {
                      <SettingsListItem
                        key={task.id}
                        id={`oc-crew-desk-task-${task.id}`}
                        title={task.title}
                        metadata={task.statusLabel}
                        divider={idx > 0}
                        touch={vm.touch}
                        dark={dark}
                      />;
                    })
                  )}
                </SettingsGroup>
              ) : null}
            </view>

            <view flexGrow={1} flexShrink={1} minWidth={0} width={m.touch ? "100%" : undefined} gap={10}>
              {vm.auditing ? (
                <SettingsGroup
                  title={vm.operationsNavLabel ?? ""}
                  description={vm.operationsAbout}
                  touch={vm.touch}
                  dark={dark}
                >
                  {!vm.operations || vm.operations.length === 0 ? (
                    <view width="100%" padding={14}>
                      <label
                        value={vm.noOperationsText ?? ""}
                        font={m.fonts.detail}
                        color={c.muted}
                        numberOfLines={0}
                      />
                    </view>
                  ) : (
                    vm.operations.forEach((op, idx) => {
                      <view key={op.id} width="100%">
                        {idx > 0 ? (
                          <view height={0.5} marginLeft={16} marginRight={16} backgroundColor={c.border} />
                        ) : null}
                        <view width="100%" padding={14} gap={6}>
                          <view flexDirection="row" alignItems="center" justifyContent="space-between" gap={8}>
                            <label
                              value={op.title}
                              font={m.fonts.rowTitle}
                              color={c.ink}
                              flexShrink={1}
                              numberOfLines={1}
                            />
                            <label value={op.timeText} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
                          </view>
                          <view
                            padding={8}
                            borderRadius={m.radii.control - 2}
                            backgroundColor={c.recessed}
                            borderWidth={0.5}
                            borderColor={c.border}
                          >
                            <label
                              class="oc-mono"
                              value={op.summary}
                              font={m.fonts.detail}
                              color={c.ink}
                              numberOfLines={0}
                            />
                          </view>
                          <label value={op.behalfText} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
                        </view>
                      </view>;
                    })
                  )}
                </SettingsGroup>
              ) : (
                <SettingsGroup title="" touch={vm.touch} dark={dark}>
                  {vm.messages.length === 0 ? (
                    <view width="100%" padding={16}>
                      <label value={vm.noTasksText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
                    </view>
                  ) : (
                    vm.messages.forEach((msg, idx) => {
                      <view key={msg.id} width="100%">
                        {idx > 0 ? (
                          <view height={0.5} marginLeft={16} marginRight={16} backgroundColor={c.border} />
                        ) : null}
                        <view width="100%" padding={14} gap={4}>
                          <view flexDirection="row" alignItems="center" justifyContent="space-between" gap={8}>
                            <label
                              value={msg.authorName}
                              font={m.fonts.rowTitle}
                              color={msg.isAssistant ? c.accent : c.ink}
                              numberOfLines={1}
                            />
                            <label value={msg.timeText} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
                          </view>
                          <label value={msg.text} font={m.fonts.body} color={c.ink} numberOfLines={0} />
                        </view>
                      </view>;
                    })
                  )}
                </SettingsGroup>
              )}
            </view>
          </view>
        )}
      </glass>
    </view>;
  }
}
