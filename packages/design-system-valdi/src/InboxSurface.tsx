import { Component, StatefulComponent } from "valdi_core/src/Component";
import { Banner } from "./Banner";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { registerHapticHandler } from "./haptics";
import { SegmentedControl } from "./SegmentedControl";
import { SettingsGroup, SettingsListItem, SettingsPageHeader } from "./SettingsGroup";
import { TextField } from "./TextField";
import { themeColors, themeMetrics } from "./tokens";

export type InboxTabId = "groups" | "work" | "members";

export type InboxGroupItem = {
  readonly id: string;
  readonly title: string;
  readonly preview: string;
  readonly metaText?: string;
  readonly unreadText?: string;
  readonly selected?: boolean;
  readonly isAssistant?: boolean;
  readonly iconKind?: "bot" | "user" | "chat";
  readonly avatarUrl?: string;
  readonly disabled?: boolean;
};

export type InboxMemberItem = {
  readonly id: string;
  readonly displayName: string;
  readonly kindLabel: string;
  readonly isBot?: boolean;
  readonly avatarUrl?: string;
  readonly reachable?: boolean;
  readonly busy?: boolean;
};

export type InboxAssistantItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly memoryLabel: string;
  readonly settingsLabel?: string;
  readonly isSharedTeamBot?: boolean;
  readonly busy?: boolean;
};

export type InboxAssistantPresetItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly hireLabel: string;
  readonly hiring?: boolean;
  readonly disabled?: boolean;
};

export type InboxTeamMemberItem = {
  readonly id: string;
  readonly displayName: string;
  readonly kindLabel: string;
  readonly isBot?: boolean;
  readonly avatarUrl?: string;
  readonly reachable?: boolean;
  readonly busy?: boolean;
  readonly deskLabel?: string;
};

export type InboxTeamSection = {
  readonly id: string;
  readonly name: string;
  readonly countLabel: string;
  readonly manageLabel?: string;
  readonly manageShortLabel?: string;
  readonly members: readonly InboxTeamMemberItem[];
};

export type InboxWorkItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly metaText?: string;
  readonly waiting?: boolean;
  readonly busy?: boolean;
  readonly runLogLabel?: string;
};

export type InboxWorkGroup = {
  readonly id: string;
  readonly title: string;
  readonly items: readonly InboxWorkItem[];
};

export type InboxSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title?: string;
  readonly activeTab: InboxTabId;
  readonly searchQuery: string;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel?: string;
  readonly createGroupLabel?: string;
  readonly showCreateGroup?: boolean;
  readonly groupsLabel: string;
  readonly workLabel: string;
  readonly membersLabel: string;
  readonly loadingText: string;
  readonly retryLabel: string;
  readonly groupsLoading?: boolean;
  readonly groupsError?: string;
  readonly emptyGroupsText: string;
  readonly groups: readonly InboxGroupItem[];
  readonly workLoading?: boolean;
  readonly workError?: string;
  readonly emptyWorkText?: string;
  readonly workGroups?: readonly InboxWorkGroup[];
  readonly myAssistantsTitle?: string;
  readonly myAssistantsNote?: string;
  readonly createAssistantLabel?: string;
  readonly createAssistantDisabled?: boolean;
  readonly emptyAssistantsText?: string;
  readonly assistants?: readonly InboxAssistantItem[];
  readonly assistantPresets?: readonly InboxAssistantPresetItem[];
  readonly teamsSupported?: boolean;
  readonly activeTeamId?: string;
  readonly teams?: readonly InboxTeamSection[];
  readonly createTeamLabel?: string;
  readonly joinTeamLabel?: string;
  readonly otherMembersTitle?: string;
  readonly membersLoading?: boolean;
  readonly membersError?: string;
  readonly emptyMembersText: string;
  readonly members: readonly InboxMemberItem[];
  readonly loadMoreLabel?: string;
  readonly hasMoreMembers?: boolean;
  readonly onSearchChange: (query: string) => void;
  readonly onCreateGroup?: () => void;
  readonly onTabChange: (tab: InboxTabId) => void;
  readonly onOpenGroup: (id: string, isAssistant?: boolean) => void;
  readonly onRetryGroups: () => void;
  readonly onRetryWork?: () => void;
  readonly onOpenWorkItem?: (workId: string) => void;
  readonly onOpenWorkDesk?: (workId: string) => void;
  readonly onCreateAssistant?: () => void;
  readonly onHireAssistantPreset?: (presetId: string) => void;
  readonly onOpenAssistant?: (botId: string) => void;
  readonly onOpenAssistantMemory?: (botId: string) => void;
  readonly onOpenAssistantSettings?: (botId: string) => void;
  readonly onOpenMember: (id: string) => void;
  readonly onRetryMembers: () => void;
  readonly onLoadMoreMembers?: () => void;
  readonly onSelectTeam?: (teamId: string) => void;
  readonly onManageTeam?: (teamId: string) => void;
  readonly onOpenBotDesk?: (actorId: string) => void;
  readonly onCreateTeam?: () => void;
  readonly onJoinTeam?: () => void;
  readonly onHaptic?: (style: string) => void;
};

/**
 * Adaptive OpenCraft Valdi surface for the Inbox directory (`/views/opencraft.im.people`).
 */
export class InboxSurface extends StatefulComponent<InboxSurfaceProps, Record<string, never>> {
  state: Record<string, never> = {};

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
    const teams = vm.teams ?? [];
    const hasTeams = teams.length > 0;

    <view width="100%" gap={20}>
      {vm.title ? <SettingsPageHeader title={vm.title} touch={vm.touch} dark={dark} /> : null}

      <view width="100%" gap={12}>
        <view width="100%" flexDirection="row" alignItems="center" gap={8}>
          <view flexGrow={1} flexShrink={1} minWidth={0}>
            <TextField
              id="oc-inbox-search"
              label={vm.searchPlaceholder}
              hideLabel
              value={vm.searchQuery}
              placeholder={vm.searchPlaceholder}
              clearTitle={vm.clearSearchLabel ?? vm.retryLabel}
              leadingIcon="search"
              touch={vm.touch}
              dark={dark}
              onChange={vm.onSearchChange}
            />
          </view>
          {vm.showCreateGroup && vm.onCreateGroup ? (
            <Button
              id="oc-inbox-create-group"
              title={vm.createGroupLabel ?? "+"}
              variant="secondary"
              size="sm"
              touch={vm.touch}
              dark={dark}
              onPress={vm.onCreateGroup}
            />
          ) : null}
        </view>

        <SegmentedControl
          id="oc-inbox-tabs"
          label={vm.title ?? vm.groupsLabel}
          value={vm.activeTab}
          options={[
            { id: "groups", title: vm.groupsLabel },
            { id: "work", title: vm.workLabel },
            { id: "members", title: vm.membersLabel },
          ]}
          compact
          touch={vm.touch}
          dark={dark}
          onChange={(value) => vm.onTabChange(value as InboxTabId)}
        />
      </view>

      {vm.activeTab === "groups" ? (
        <view width="100%" gap={12}>
          {vm.groupsError ? (
            <Banner id="oc-inbox-groups-error" tone="danger" title={vm.groupsError} touch={vm.touch} dark={dark}>
              <Button
                id="oc-inbox-groups-retry"
                title={vm.retryLabel}
                variant="secondary"
                size="sm"
                touch={vm.touch}
                dark={dark}
                onPress={vm.onRetryGroups}
              />
            </Banner>
          ) : null}

          {vm.groupsLoading && vm.groups.length === 0 ? (
            <view
              class="oc-cold-skeleton"
              width="100%"
              minHeight={120}
              borderRadius={m.radii.card}
              backgroundColor={c.surface}
              borderWidth={0.5}
              borderColor={c.border}
              padding={16}
              gap={12}
            >
              <view width="60%" height={13} borderRadius={6} backgroundColor={c.recessed} />
              <view width="80%" height={11} borderRadius={5} backgroundColor={c.recessed} />
            </view>
          ) : vm.groups.length > 0 ? (
            <SettingsGroup title="" touch={vm.touch} dark={dark}>
              {vm.groups.forEach((group, idx) => {
                <SettingsListItem
                  key={group.id}
                  id={`oc-inbox-group-${group.id}`}
                  icon={group.iconKind ?? (group.isAssistant ? "bot" : "chat")}
                  avatarUrl={group.avatarUrl}
                  title={group.title}
                  description={group.preview}
                  metadata={
                    group.unreadText
                      ? `${group.unreadText}${group.metaText ? ` · ${group.metaText}` : ""}`
                      : group.metaText
                  }
                  divider={idx > 0}
                  touch={vm.touch}
                  dark={dark}
                  onOpen={group.disabled ? undefined : () => vm.onOpenGroup(group.id, group.isAssistant)}
                />;
              })}
            </SettingsGroup>
          ) : !vm.groupsError ? (
            <EmptyState icon="inbox" title={vm.emptyGroupsText} description="" dark={dark} />
          ) : null}
        </view>
      ) : null}

      {vm.activeTab === "work" ? (
        <view width="100%" gap={16}>
          {vm.workError ? (
            <Banner id="oc-inbox-work-error" tone="danger" title={vm.workError} touch={vm.touch} dark={dark}>
              {vm.onRetryWork ? (
                <Button
                  id="oc-inbox-work-retry"
                  title={vm.retryLabel}
                  variant="secondary"
                  size="sm"
                  touch={vm.touch}
                  dark={dark}
                  onPress={vm.onRetryWork}
                />
              ) : null}
            </Banner>
          ) : null}

          {vm.workLoading && (!vm.workGroups || vm.workGroups.length === 0) ? (
            <view
              class="oc-cold-skeleton"
              width="100%"
              minHeight={120}
              borderRadius={m.radii.card}
              backgroundColor={c.surface}
              borderWidth={0.5}
              borderColor={c.border}
              padding={16}
              gap={12}
            >
              <view width="55%" height={13} borderRadius={6} backgroundColor={c.recessed} />
              <view width="82%" height={11} borderRadius={5} backgroundColor={c.recessed} />
            </view>
          ) : (vm.workGroups ?? []).some((g) => g.items.length > 0) ? (
            <view width="100%" gap={16}>
              {(vm.workGroups ?? []).forEach((group) => {
                if (group.items.length === 0) return;
                <SettingsGroup key={group.id} title={group.title} touch={vm.touch} dark={dark}>
                  {group.items.forEach((item, idx) => {
                    <SettingsListItem
                      key={item.id}
                      id={`oc-inbox-work-${item.id}`}
                      icon="bot"
                      statusTone={item.waiting ? "warning" : undefined}
                      title={item.title}
                      description={item.subtitle}
                      metadata={item.metaText}
                      divider={idx > 0}
                      touch={vm.touch}
                      dark={dark}
                      onOpen={!item.busy && vm.onOpenWorkItem ? () => vm.onOpenWorkItem?.(item.id) : undefined}
                    >
                      {item.runLogLabel && vm.onOpenWorkDesk ? (
                        <Button
                          id={`oc-inbox-work-desk-${item.id}`}
                          title={item.runLogLabel}
                          variant="ghost"
                          size="sm"
                          touch={vm.touch}
                          dark={dark}
                          onPress={() => vm.onOpenWorkDesk?.(item.id)}
                        />
                      ) : null}
                    </SettingsListItem>;
                  })}
                </SettingsGroup>;
              })}
            </view>
          ) : !vm.workError && vm.emptyWorkText ? (
            <EmptyState icon="inbox" title={vm.emptyWorkText} description="" dark={dark} />
          ) : null}
        </view>
      ) : null}

      {vm.activeTab === "members" ? (
        <view width="100%" gap={16}>
          {vm.membersError ? (
            <Banner id="oc-inbox-members-error" tone="danger" title={vm.membersError} touch={vm.touch} dark={dark}>
              <Button
                id="oc-inbox-members-retry"
                title={vm.retryLabel}
                variant="secondary"
                size="sm"
                touch={vm.touch}
                dark={dark}
                onPress={vm.onRetryMembers}
              />
            </Banner>
          ) : null}

          {hasTeams && !vm.searchQuery.trim() ? (
            <view
              width="100%"
              paddingLeft={12}
              paddingRight={8}
              paddingTop={8}
              paddingBottom={8}
              borderRadius={m.radii.card}
              backgroundColor={c.surface}
              borderWidth={0.5}
              borderColor={c.border}
              flexDirection="row"
              alignItems="center"
              justifyContent="space-between"
              gap={8}
            >
              {teams.length === 1 ? (
                <view flexGrow={1} flexShrink={1} minWidth={0} flexDirection="row" alignItems="center" gap={6}>
                  <label
                    value={teams[0]!.name}
                    font={m.fonts.rowTitle}
                    color={c.ink}
                    flexShrink={1}
                    numberOfLines={1}
                  />
                  <label value={`· ${teams[0]!.countLabel}`} font={m.fonts.caption} color={c.muted} numberOfLines={1} />
                </view>
              ) : (
                <view
                  flexGrow={1}
                  flexShrink={1}
                  minWidth={0}
                  flexDirection="row"
                  alignItems="center"
                  flexWrap="wrap"
                  gap={4}
                >
                  {teams.forEach((team) => {
                    const isSelected = (vm.activeTeamId ?? teams[0]!.id) === team.id;
                    <Button
                      key={team.id}
                      id={`oc-inbox-team-select-${team.id}`}
                      title={team.name}
                      variant={isSelected ? "primary" : "ghost"}
                      size="sm"
                      touch={vm.touch}
                      dark={dark}
                      onPress={() => vm.onSelectTeam?.(team.id)}
                    />;
                  })}
                </view>
              )}
              {(() => {
                const selectedTeam = teams.find((t) => t.id === vm.activeTeamId) ?? teams[0];
                const canManage = Boolean(
                  selectedTeam && (selectedTeam.manageShortLabel || selectedTeam.manageLabel) && vm.onManageTeam,
                );
                return canManage && selectedTeam ? (
                  <Button
                    id={`oc-inbox-team-manage-${selectedTeam.id}`}
                    title={selectedTeam.manageShortLabel ?? selectedTeam.manageLabel!}
                    accessibilityLabel={selectedTeam.manageLabel}
                    variant="ghost"
                    size="sm"
                    touch={vm.touch}
                    dark={dark}
                    onPress={() => vm.onManageTeam?.(selectedTeam.id)}
                  />
                ) : null;
              })()}
            </view>
          ) : null}

          {vm.myAssistantsTitle &&
          ((vm.assistants && vm.assistants.length > 0) ||
            (vm.assistantPresets && vm.assistantPresets.length > 0) ||
            !vm.searchQuery.trim()) ? (
            <SettingsGroup
              title={vm.myAssistantsTitle}
              description={vm.myAssistantsNote}
              actionId="oc-inbox-assistant-create"
              actionTitle={vm.createAssistantLabel}
              actionVariant="secondary"
              actionDisabled={vm.createAssistantDisabled}
              onAction={vm.onCreateAssistant}
              touch={vm.touch}
              dark={dark}
            >
              {(vm.assistants ?? []).forEach((assistant, idx) => {
                <SettingsListItem
                  key={assistant.id}
                  id={`oc-inbox-assistant-${assistant.id}`}
                  icon="bot"
                  title={assistant.title}
                  description={assistant.subtitle}
                  divider={idx > 0}
                  touch={vm.touch}
                  dark={dark}
                  onOpen={!assistant.busy && vm.onOpenAssistant ? () => vm.onOpenAssistant?.(assistant.id) : undefined}
                >
                  {!assistant.isSharedTeamBot && assistant.settingsLabel && vm.onOpenAssistantSettings ? (
                    <Button
                      id={`oc-inbox-assistant-settings-${assistant.id}`}
                      title={assistant.settingsLabel}
                      variant="secondary"
                      size="sm"
                      disabled={assistant.busy}
                      touch={vm.touch}
                      dark={dark}
                      onPress={() => vm.onOpenAssistantSettings?.(assistant.id)}
                    />
                  ) : null}
                </SettingsListItem>;
              })}
              {(vm.assistantPresets ?? []).forEach((preset, idx) => {
                <SettingsListItem
                  key={`preset-${preset.id}`}
                  id={`oc-inbox-assistant-preset-${preset.id}`}
                  icon="bot"
                  title={preset.title}
                  description={preset.description}
                  divider={idx > 0 || Boolean(vm.assistants && vm.assistants.length > 0)}
                  touch={vm.touch}
                  dark={dark}
                >
                  <Button
                    id={`oc-inbox-assistant-hire-${preset.id}`}
                    title={preset.hireLabel}
                    variant="primary"
                    size="sm"
                    loading={preset.hiring}
                    disabled={preset.disabled}
                    touch={vm.touch}
                    dark={dark}
                    onPress={() => vm.onHireAssistantPreset?.(preset.id)}
                  />
                </SettingsListItem>;
              })}
              {(!vm.assistants || vm.assistants.length === 0) &&
              (!vm.assistantPresets || vm.assistantPresets.length === 0) &&
              vm.emptyAssistantsText ? (
                <view width="100%" padding={14}>
                  <label value={vm.emptyAssistantsText} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
                </view>
              ) : null}
            </SettingsGroup>
          ) : null}

          {vm.membersLoading && vm.members.length === 0 && (!vm.assistants || vm.assistants.length === 0) ? (
            <view
              class="oc-cold-skeleton"
              width="100%"
              minHeight={120}
              borderRadius={m.radii.card}
              backgroundColor={c.surface}
              borderWidth={0.5}
              borderColor={c.border}
              padding={16}
              gap={12}
            >
              <view width="55%" height={13} borderRadius={6} backgroundColor={c.recessed} />
              <view width="40%" height={11} borderRadius={5} backgroundColor={c.recessed} />
            </view>
          ) : vm.members.length > 0 ? (
            <SettingsGroup title={vm.otherMembersTitle ?? ""} touch={vm.touch} dark={dark}>
              {vm.members.forEach((member, idx) => {
                <SettingsListItem
                  key={member.id}
                  id={`oc-inbox-member-${member.id}`}
                  icon={member.isBot ? "bot" : "user"}
                  avatarUrl={member.avatarUrl}
                  title={member.displayName}
                  metadata={member.kindLabel}
                  divider={idx > 0}
                  touch={vm.touch}
                  dark={dark}
                  onOpen={member.reachable && !member.busy ? () => vm.onOpenMember(member.id) : undefined}
                />;
              })}
            </SettingsGroup>
          ) : !vm.membersError &&
            (!vm.assistants || vm.assistants.length === 0) &&
            (!vm.assistantPresets || vm.assistantPresets.length === 0) ? (
            <EmptyState icon="user" title={vm.emptyMembersText} description="" dark={dark} />
          ) : null}

          {vm.hasMoreMembers && vm.loadMoreLabel && vm.onLoadMoreMembers ? (
            <view width="100%" alignItems="center">
              <Button
                id="oc-inbox-load-more"
                title={vm.loadMoreLabel}
                variant="secondary"
                size="sm"
                disabled={vm.membersLoading}
                touch={vm.touch}
                dark={dark}
                onPress={vm.onLoadMoreMembers}
              />
            </view>
          ) : null}

          {vm.teamsSupported && !vm.searchQuery.trim() && (vm.createTeamLabel || vm.joinTeamLabel) ? (
            <view width="100%" flexDirection="row" alignItems="center" flexWrap="wrap" gap={6} paddingTop={2}>
              {vm.createTeamLabel && vm.onCreateTeam ? (
                <Button
                  id="oc-inbox-team-create"
                  title={vm.createTeamLabel}
                  variant="ghost"
                  size="sm"
                  touch={vm.touch}
                  dark={dark}
                  onPress={vm.onCreateTeam}
                />
              ) : null}
              {vm.joinTeamLabel && vm.onJoinTeam ? (
                <Button
                  id="oc-inbox-team-join"
                  title={vm.joinTeamLabel}
                  variant="ghost"
                  size="sm"
                  touch={vm.touch}
                  dark={dark}
                  onPress={vm.onJoinTeam}
                />
              ) : null}
            </view>
          ) : null}
        </view>
      ) : null}
    </view>;
  }
}

export type InboxEmptyProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly description?: string;
  readonly actionTitle?: string;
  readonly onAction?: () => void;
};

/**
 * Adaptive OpenCraft Valdi empty state for the Inbox detail pane and empty conversations.
 */
export class InboxEmptySurface extends Component<InboxEmptyProps> {
  onRender(): void {
    const { dark, touch, title, description = "", actionTitle, onAction } = this.viewModel;
    <view width="100%" height="100%" alignItems="center" justifyContent="center" padding={24}>
      <EmptyState
        icon="chat"
        title={title}
        description={description}
        actionTitle={actionTitle}
        touch={touch}
        dark={dark}
        onAction={onAction}
      />
    </view>;
  }
}
