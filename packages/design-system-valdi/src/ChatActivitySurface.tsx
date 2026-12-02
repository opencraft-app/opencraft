import { Component, StatefulComponent } from "valdi_core/src/Component";
import {
  ChatDocumentView,
  buildValdiCodeAttributedText,
  chatDocTypography,
  type ChatValdiCodeToken,
  type ChatValdiDocBlock,
} from "./ChatDocumentView";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { themeColors } from "./tokens";

export type ChatValdiToolIcon =
  | "none"
  | "terminal"
  | "patch"
  | "wrench"
  | "search"
  | "read"
  | "files"
  | "stop"
  | "agent"
  | "image"
  | "browser"
  | "computer"
  | "thinking";

export interface ChatValdiActivityPatchFile {
  readonly key: string;
  readonly verb: string;
  readonly pathLabel: string;
  readonly targetPath: string;
  readonly additions: number;
  readonly deletions: number;
  readonly diffTokens?: readonly ChatValdiCodeToken[];
}

export interface ChatValdiSubagentMember {
  readonly key: string;
  readonly threadId: string | null;
  readonly displayName: string;
  readonly status: "waiting" | "working" | "done" | "failed" | "unknown";
}

export interface ChatValdiActivityToolImageItem {
  readonly id: string;
  readonly src: string | null;
  readonly alt: string;
}

export type ChatValdiActivityRow =
  | {
      readonly kind: "command";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly command: string;
      readonly cwd: string | null;
      readonly exitCode: number | null;
      readonly startedAtMs?: number | null;
      readonly turnInProgress?: boolean;
      readonly durationLabel: string | null;
      readonly outputPreview: string | null;
      readonly rawOutput?: string | null;
      readonly outputTokens?: readonly ChatValdiCodeToken[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "patch";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly files: readonly ChatValdiActivityPatchFile[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
    }
  | {
      readonly kind: "tool";
      readonly id: string;
      readonly icon: ChatValdiToolIcon;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly detail: string | null;
      readonly durationLabel: string | null;
      readonly inputPreview: string | null;
      readonly outputPreview: string | null;
      readonly errorText: string | null;
      readonly imageItems?: readonly ChatValdiActivityToolImageItem[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "subagent";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly actionLabel: string;
      readonly statusLabel: string;
      readonly prompt: string | null;
      readonly members: readonly ChatValdiSubagentMember[];
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "reasoning";
      readonly id: string;
      readonly active: boolean;
      readonly title: string;
      readonly bodyBlocks: readonly ChatValdiDocBlock[];
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "worked-divider";
      readonly id: string;
      readonly label: string;
    };

export interface ChatValdiActivityGroup {
  readonly id: string;
  readonly standalone: boolean;
  readonly headerText: string | null;
  readonly icon: ChatValdiToolIcon | null;
  readonly running: boolean;
  readonly canExpand: boolean;
  readonly open: boolean;
  readonly rows: readonly ChatValdiActivityRow[];
}

export interface ChatActivitySurfaceProps {
  readonly id: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly showOuterToggle: boolean;
  readonly outerOpen: boolean;
  readonly outerWorking: boolean;
  readonly outerHeaderLabel: string | null;
  readonly preToggleGroups: readonly ChatValdiActivityGroup[];
  readonly bodyGroups: readonly ChatValdiActivityGroup[];
  readonly inlineSubagentRow?: Extract<ChatValdiActivityRow, { kind: "subagent" }> | null;
  readonly expandedRowIds?: Readonly<Record<string, boolean>>;
  readonly forceExpandedRowIds?: Readonly<Record<string, boolean>>;
  readonly copyCommandLabel?: string;
  readonly copyOutputLabel?: string;
  readonly copiedLabel?: string;
  readonly onToggleOuter?: (collapsed: boolean) => void;
  readonly onToggleGroup?: (groupId: string, collapsed: boolean) => void;
  readonly onToggleRow?: (rowId: string, expanded: boolean) => void;
  readonly onOpenFile?: (path: string) => void;
  readonly onOpenSubagent?: (threadId: string, displayName: string) => void;
  readonly onInspectRow?: (rowId: string) => void;
  readonly onCopyText?: (text: string) => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
  readonly onHaptic?: (style: string) => void;
}

type ActivityState = {
  expandedRowIds: Readonly<Record<string, boolean>>;
  copiedKey: string | null;
  nowMs: number;
};

function formatLiveElapsedSeconds(startedAtMs: number, nowMs: number): string | null {
  const sec = Math.floor(Math.max(0, nowMs - startedAtMs) / 1000);
  if (sec < 1) return null;
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function mapToolGlyph(icon: ChatValdiToolIcon | null | undefined, running = false): IconName {
  if (running) return "spinner";
  switch (icon) {
    case "terminal":
      return "terminal";
    case "patch":
      return "patch";
    case "files":
      return "folder";
    case "read":
      return "file";
    case "search":
      return "search";
    case "agent":
      return "bot";
    case "image":
      return "image";
    case "browser":
      return "link";
    case "computer":
      return "laptop";
    case "stop":
      return "stop";
    case "thinking":
      return "sparkle";
    default:
      return "gear";
  }
}

export class ChatActivitySurface extends StatefulComponent<ChatActivitySurfaceProps, ActivityState> {
  state: ActivityState = { expandedRowIds: {}, copiedKey: null, nowMs: Date.now() };
  private liveTimer: ReturnType<typeof setInterval> | null = null;
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  onCreate(): void {
    this.syncEnvironment();
  }

  onViewModelUpdate(): void {
    this.syncEnvironment();
  }

  onDestroy(): void {
    if (this.liveTimer !== null) {
      clearInterval(this.liveTimer);
      this.liveTimer = null;
    }
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  private hasActiveTimedCommand(): boolean {
    const vm = this.viewModel;
    const scanGroups = (groups: readonly ChatValdiActivityGroup[]): boolean =>
      groups.some(
        (g) =>
          g.open &&
          g.rows.some(
            (r) =>
              r.kind === "command" &&
              r.state === "running" &&
              Boolean(r.turnInProgress) &&
              typeof r.startedAtMs === "number",
          ),
      );
    return scanGroups(vm.preToggleGroups) || scanGroups(vm.bodyGroups);
  }

  private syncEnvironment(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
    const needsTimer = this.hasActiveTimedCommand();
    if (needsTimer && this.liveTimer === null) {
      this.liveTimer = setInterval(() => {
        this.setState({ nowMs: Date.now() });
      }, 1000);
    } else if (!needsTimer && this.liveTimer !== null) {
      clearInterval(this.liveTimer);
      this.liveTimer = null;
    }
  }

  private isRowOpen(rowId: string): boolean {
    const controlled = this.viewModel.expandedRowIds;
    if (controlled && rowId in controlled) {
      return Boolean(controlled[rowId]);
    }
    if (rowId in this.state.expandedRowIds) {
      return Boolean(this.state.expandedRowIds[rowId]);
    }
    return Boolean(this.viewModel.forceExpandedRowIds?.[rowId]);
  }

  private toggleRow = (rowId: string): void => {
    const nextOpen = !this.isRowOpen(rowId);
    if (this.viewModel.onToggleRow) {
      this.viewModel.onToggleRow(rowId, nextOpen);
    } else {
      this.setState({
        expandedRowIds: {
          ...this.state.expandedRowIds,
          [rowId]: nextOpen,
        },
      });
    }
    if (nextOpen) {
      this.viewModel.onInspectRow?.(rowId);
    }
  };

  private handleCopy = (text: string, key: string): void => {
    this.viewModel.onCopyText?.(text);
    this.setState({ copiedKey: key });
    if (this.copyTimer !== null) clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => {
      this.copyTimer = null;
      this.setState({ copiedKey: null });
    }, 1600);
  };

  private renderReviewBadge(badge: string | null | undefined, warning: boolean | undefined): void {
    if (!badge) return;
    const c = themeColors(Boolean(this.viewModel.dark));
    const tokens = chatDocTypography(this.viewModel.touch);
    <view
      flexDirection="row"
      alignItems="center"
      gap={4}
      paddingLeft={6}
      paddingRight={6}
      paddingTop={1}
      paddingBottom={1}
      borderRadius={999}
      backgroundColor={warning ? c.dangerSurface : c.trackSoft}
    >
      <Icon name="shield" size={11} color={warning ? c.danger : c.muted} />
      <label value={badge} font={tokens.fonts.meta} color={warning ? c.danger : c.muted} numberOfLines={1} />
    </view>;
  }

  private renderRow(row: ChatValdiActivityRow): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);

    if (row.kind === "worked-divider") {
      <view key={row.id} flexDirection="row" alignItems="center" gap={8} paddingTop={2} paddingBottom={2}>
        <label value={row.label} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />
        <view flexGrow={1} height={1} backgroundColor={c.border} />
      </view>;
      return;
    }

    if (row.kind === "patch") {
      <view key={row.id} gap={4}>
        {row.reviewBadge && (
          <view flexDirection="row" paddingLeft={6}>
            {this.renderReviewBadge(row.reviewBadge, row.reviewWarning)}
          </view>
        )}
        {row.files.forEach((f) => {
          const isOpen = this.isRowOpen(f.key) || Boolean(vm.forceExpandedRowIds?.[row.id]);
          const hasDiff = Boolean(f.diffTokens && f.diffTokens.length > 0);
          <view key={f.key} gap={4}>
            <view
              class={hasDiff ? "oc-ghost-button oc-disclosure-toggle" : undefined}
              flexDirection="row"
              alignItems="center"
              gap={7}
              minHeight={26}
              paddingLeft={6}
              paddingRight={6}
              borderRadius={7}
              accessibilityId={`oc-patch-row-${f.key}`}
              accessibilityStateSelected={hasDiff ? isOpen : undefined}
              accessibilityCategory={hasDiff ? "button" : undefined}
              onTap={
                hasDiff
                  ? () => {
                      triggerHaptic("selection");
                      this.toggleRow(f.key);
                    }
                  : undefined
              }
            >
              <view class={row.state === "running" ? "oc-spin-ring" : undefined}>
                <Icon
                  name={row.state === "running" ? "spinner" : "file"}
                  size={14}
                  color={row.state === "failed" ? c.danger : c.muted}
                />
              </view>
              <label value={f.verb} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />
              <view
                class={vm.onOpenFile ? "oc-ghost-button" : undefined}
                paddingLeft={4}
                paddingRight={4}
                borderRadius={5}
                flexShrink={1}
                minWidth={0}
                accessibilityCategory={vm.onOpenFile ? "button" : undefined}
                onTap={
                  vm.onOpenFile
                    ? () => {
                        triggerHaptic("light");
                        vm.onOpenFile?.(f.targetPath);
                      }
                    : undefined
                }
              >
                <label
                  class="oc-mono"
                  value={f.pathLabel}
                  font={tokens.fonts.meta}
                  color={vm.onOpenFile ? c.accent : c.ink}
                  numberOfLines={1}
                />
              </view>
              <view flexGrow={1} />
              {(f.additions > 0 || f.deletions > 0) && (
                <view flexDirection="row" alignItems="center" gap={4}>
                  {f.additions > 0 && (
                    <label class="oc-mono" value={`+${f.additions}`} font={tokens.fonts.meta} color={c.success} />
                  )}
                  {f.deletions > 0 && (
                    <label class="oc-mono" value={`-${f.deletions}`} font={tokens.fonts.meta} color={c.danger} />
                  )}
                </view>
              )}
              {hasDiff && (
                <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={13} color={c.muted} />
              )}
            </view>

            {isOpen && f.diffTokens && (
              <view
                marginLeft={18}
                borderRadius={9}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
                slowClipping={true}
              >
                <scroll horizontal={true} showsHorizontalScrollIndicator={true} width="100%">
                  <view padding={10}>
                    <label
                      class="oc-mono"
                      value={buildValdiCodeAttributedText(f.diffTokens, "", c, vm.touch)}
                      font={tokens.fonts.code}
                      lineHeightAbsolute={tokens.codeLineHeight}
                      color={c.ink}
                      numberOfLines={0}
                      selectable={true}
                    />
                  </view>
                </scroll>
              </view>
            )}
          </view>;
        })}
      </view>;
      return;
    }

    if (row.kind === "command") {
      const isOpen = this.isRowOpen(row.id);
      const running = row.state === "running";
      const failed = row.state === "failed" || (row.exitCode !== null && row.exitCode !== 0);
      const liveDuration =
        row.durationLabel ??
        (running && row.turnInProgress && typeof row.startedAtMs === "number"
          ? formatLiveElapsedSeconds(row.startedAtMs, this.state.nowMs)
          : null);
      const copyOutSource = row.rawOutput ?? row.outputPreview;
      <view key={row.id} gap={4}>
        <view
          class={row.canExpand ? "oc-ghost-button oc-disclosure-toggle" : undefined}
          flexDirection="row"
          alignItems="center"
          gap={7}
          minHeight={26}
          paddingLeft={6}
          paddingRight={6}
          borderRadius={7}
          accessibilityId={`oc-cmd-row-${row.id}`}
          accessibilityStateSelected={row.canExpand ? isOpen : undefined}
          accessibilityCategory={row.canExpand ? "button" : undefined}
          onTap={
            row.canExpand
              ? () => {
                  triggerHaptic("selection");
                  this.toggleRow(row.id);
                }
              : undefined
          }
        >
          <view class={running ? "oc-spin-ring" : undefined}>
            <Icon
              name={running ? "spinner" : "terminal"}
              size={13}
              color={failed ? c.danger : c.muted}
            />
          </view>
          <label
            class={running ? "oc-goal-pulse" : undefined}
            value={row.summary}
            font={tokens.fonts.meta}
            color={failed ? c.danger : c.muted}
            numberOfLines={1}
            flexShrink={1}
          />
          {this.renderReviewBadge(row.reviewBadge, row.reviewWarning)}
          <view flexGrow={1} />
          {liveDuration && (
            <label value={liveDuration} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} />
          )}
          {row.exitCode !== null && row.exitCode !== 0 && (
            <label value={`exit ${row.exitCode}`} font={tokens.fonts.meta} color={c.danger} numberOfLines={1} />
          )}
          {row.canExpand && (
            <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={12} color={c.disabled} />
          )}
        </view>

        {isOpen && (
          <view
            marginLeft={18}
            padding={10}
            gap={6}
            borderRadius={9}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
          >
            <view flexDirection="row" alignItems="flex-start" justifyContent="space-between" gap={8}>
              <label
                class="oc-mono"
                value={`$ ${row.command}`}
                font={tokens.fonts.codeBold}
                color={c.ink}
                numberOfLines={0}
                flexShrink={1}
                selectable={true}
              />
              {vm.onCopyText && row.command && (
                <view
                  class="oc-ghost-button"
                  accessibilityId={`oc-cmd-copy-${row.id}`}
                  accessibilityLabel={
                    this.state.copiedKey === `cmd:${row.id}` ? vm.copiedLabel : vm.copyCommandLabel
                  }
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("selection");
                    this.handleCopy(row.command, `cmd:${row.id}`);
                  }}
                  width={24}
                  height={24}
                  borderRadius={6}
                  alignItems="center"
                  justifyContent="center"
                  flexShrink={0}
                >
                  <Icon
                    name={this.state.copiedKey === `cmd:${row.id}` ? "check" : "copy"}
                    size={12}
                    color={this.state.copiedKey === `cmd:${row.id}` ? c.success : c.muted}
                  />
                </view>
              )}
            </view>

            {(row.outputPreview || (row.outputTokens && row.outputTokens.length > 0)) && (
              <view gap={4}>
                {vm.onCopyText && copyOutSource && (
                  <view flexDirection="row" justifyContent="flex-end">
                    <view
                      class="oc-ghost-button"
                      accessibilityId={`oc-cmd-copy-out-${row.id}`}
                      accessibilityLabel={
                        this.state.copiedKey === `out:${row.id}` ? vm.copiedLabel : vm.copyOutputLabel
                      }
                      accessibilityCategory="button"
                      onTap={() => {
                        triggerHaptic("selection");
                        this.handleCopy(copyOutSource, `out:${row.id}`);
                      }}
                      flexDirection="row"
                      alignItems="center"
                      gap={4}
                      paddingLeft={6}
                      paddingRight={6}
                      minHeight={22}
                      borderRadius={6}
                    >
                      <Icon
                        name={this.state.copiedKey === `out:${row.id}` ? "check" : "copy"}
                        size={11}
                        color={this.state.copiedKey === `out:${row.id}` ? c.success : c.muted}
                      />
                      {vm.copyOutputLabel && (
                        <label
                          value={
                            this.state.copiedKey === `out:${row.id}`
                              ? (vm.copiedLabel ?? vm.copyOutputLabel)
                              : vm.copyOutputLabel
                          }
                          font={tokens.fonts.meta}
                          color={this.state.copiedKey === `out:${row.id}` ? c.success : c.muted}
                        />
                      )}
                    </view>
                  </view>
                )}
                <scroll maxHeight={220} showsVerticalScrollIndicator={true}>
                  <label
                    class="oc-mono"
                    value={
                      row.outputTokens && row.outputTokens.length > 0
                        ? buildValdiCodeAttributedText(row.outputTokens, "", c, vm.touch)
                        : (row.outputPreview ?? "")
                    }
                    font={tokens.fonts.code}
                    lineHeightAbsolute={tokens.codeLineHeight}
                    color={c.muted}
                    numberOfLines={0}
                    selectable={true}
                  />
                </scroll>
              </view>
            )}
          </view>
        )}
      </view>;
      return;
    }

    if (row.kind === "tool") {
      const isOpen = this.isRowOpen(row.id);
      const running = row.state === "running";
      const failed = row.state === "failed";
      const hasImages = Boolean(row.imageItems && row.imageItems.length > 0);
      <view key={row.id} gap={4}>
        <view
          class={row.canExpand ? "oc-ghost-button oc-disclosure-toggle" : undefined}
          flexDirection="row"
          alignItems="center"
          gap={7}
          minHeight={26}
          paddingLeft={6}
          paddingRight={6}
          borderRadius={7}
          accessibilityId={`oc-tool-row-${row.id}`}
          accessibilityStateSelected={row.canExpand ? isOpen : undefined}
          accessibilityCategory={row.canExpand ? "button" : undefined}
          onTap={
            row.canExpand
              ? () => {
                  triggerHaptic("selection");
                  this.toggleRow(row.id);
                }
              : undefined
          }
        >
          <view class={running ? "oc-spin-ring" : undefined}>
            <Icon
              name={mapToolGlyph(row.icon, running)}
              size={13}
              color={failed ? c.danger : c.muted}
            />
          </view>
          <label
            class={running ? "oc-goal-pulse" : undefined}
            value={row.summary}
            font={tokens.fonts.meta}
            color={failed ? c.danger : c.muted}
            numberOfLines={1}
            flexShrink={1}
          />
          {row.detail && (
            <label value={row.detail} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} flexShrink={2} />
          )}
          {this.renderReviewBadge(row.reviewBadge, row.reviewWarning)}
          <view flexGrow={1} />
          {row.durationLabel && (
            <label value={row.durationLabel} font={tokens.fonts.meta} color={c.disabled} numberOfLines={1} />
          )}
          {row.canExpand && (
            <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={12} color={c.disabled} />
          )}
        </view>

        {(isOpen || row.icon === "image") && hasImages && row.imageItems && (
          <view flexDirection="row" flexWrap="wrap" gap={8} marginLeft={18}>
            {row.imageItems.forEach((img) => {
              <view
                key={img.id}
                width={156}
                height={112}
                borderRadius={10}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
                alignItems="center"
                justifyContent="center"
                slowClipping={true}
                accessibilityId={`oc-tool-img-${img.id}`}
                accessibilityLabel={img.alt}
                accessibilityCategory={img.src && vm.onOpenImage ? "button" : undefined}
                onTap={
                  img.src && vm.onOpenImage
                    ? () => {
                        triggerHaptic("light");
                        vm.onOpenImage?.(img.src!, img.alt);
                      }
                    : undefined
                }
              >
                {img.src ? (
                  <image src={img.src} width="100%" height="100%" objectFit="cover" borderRadius={10} />
                ) : (
                  <Icon name={running ? "spinner" : "image"} size={18} color={c.muted} />
                )}
              </view>;
            })}
          </view>
        )}

        {isOpen && (row.inputPreview || row.outputPreview || row.errorText) && (
          <view
            marginLeft={18}
            padding={10}
            gap={6}
            borderRadius={9}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
          >
            {row.errorText && (
              <label value={row.errorText} font={tokens.fonts.meta} color={c.danger} numberOfLines={0} selectable={true} />
            )}
            {row.inputPreview && (
              <scroll maxHeight={140} showsVerticalScrollIndicator={true}>
                <label class="oc-mono" value={row.inputPreview} font={tokens.fonts.code} color={c.muted} numberOfLines={0} selectable={true} />
              </scroll>
            )}
            {row.outputPreview && (
              <scroll maxHeight={180} showsVerticalScrollIndicator={true}>
                <label class="oc-mono" value={row.outputPreview} font={tokens.fonts.code} color={c.ink} numberOfLines={0} selectable={true} />
              </scroll>
            )}
          </view>
        )}
      </view>;
      return;
    }

    if (row.kind === "subagent") {
      const isOpen = this.isRowOpen(row.id);
      const running = row.state === "running";
      <view key={row.id} gap={4}>
        <view
          class={row.canExpand ? "oc-ghost-button oc-disclosure-toggle" : undefined}
          flexDirection="row"
          alignItems="center"
          gap={7}
          minHeight={28}
          paddingLeft={6}
          paddingRight={6}
          borderRadius={7}
          accessibilityId={`oc-subagent-row-${row.id}`}
          accessibilityStateSelected={row.canExpand ? isOpen : undefined}
          accessibilityCategory={row.canExpand ? "button" : undefined}
          onTap={
            row.canExpand
              ? () => {
                  triggerHaptic("selection");
                  this.toggleRow(row.id);
                }
              : undefined
          }
        >
          <view class={running ? "oc-spin-ring" : undefined}>
            <Icon name={running ? "spinner" : "bot"} size={13} color={c.muted} />
          </view>
          <label
            value={`${row.actionLabel} · ${row.statusLabel}`}
            font={tokens.fonts.meta}
            color={c.muted}
            numberOfLines={1}
            flexShrink={1}
          />
          <view flexGrow={1} />
          {row.canExpand && (
            <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={12} color={c.disabled} />
          )}
        </view>

        {row.members.length > 0 && (
          <view flexDirection="row" flexWrap="wrap" gap={6} marginLeft={18}>
            {row.members.forEach((member) => {
              const navigable = Boolean(member.threadId && vm.onOpenSubagent);
              <view
                key={member.key}
                class={navigable ? "oc-ghost-button" : undefined}
                flexDirection="row"
                alignItems="center"
                gap={5}
                paddingTop={3}
                paddingBottom={3}
                paddingLeft={8}
                paddingRight={8}
                borderRadius={999}
                backgroundColor={c.trackSoft}
                borderWidth={0.5}
                borderColor={c.border}
                accessibilityId={`oc-subagent-member-${member.key}`}
                accessibilityCategory={navigable ? "button" : undefined}
                onTap={
                  navigable
                    ? () => {
                        triggerHaptic("light");
                        vm.onOpenSubagent?.(member.threadId!, member.displayName);
                      }
                    : undefined
                }
              >
                <Icon
                  name={member.status === "working" ? "spinner" : member.status === "done" ? "check" : "bot"}
                  size={12}
                  color={
                    member.status === "failed"
                      ? c.danger
                      : member.status === "done"
                        ? c.success
                        : navigable
                          ? c.accent
                          : c.muted
                  }
                />
                <label
                  value={member.displayName}
                  font={tokens.fonts.meta}
                  color={navigable ? c.accent : c.ink}
                  numberOfLines={1}
                />
              </view>;
            })}
          </view>
        )}

        {isOpen && row.prompt && (
          <view
            marginLeft={18}
            padding={9}
            borderRadius={9}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
          >
            <label value={row.prompt} font={tokens.fonts.meta} color={c.muted} numberOfLines={6} selectable={true} />
          </view>
        )}
      </view>;
      return;
    }

    if (row.kind === "reasoning") {
      const isOpen = this.isRowOpen(row.id);
      <view key={row.id} gap={4}>
        <view
          class={row.canExpand ? "oc-ghost-button oc-disclosure-toggle" : undefined}
          flexDirection="row"
          alignItems="center"
          gap={7}
          minHeight={26}
          paddingLeft={6}
          paddingRight={6}
          borderRadius={7}
          accessibilityId={`oc-reasoning-row-${row.id}`}
          accessibilityStateSelected={row.canExpand ? isOpen : undefined}
          accessibilityCategory={row.canExpand ? "button" : undefined}
          onTap={
            row.canExpand
              ? () => {
                  triggerHaptic("selection");
                  this.toggleRow(row.id);
                }
              : undefined
          }
        >
          <Icon name="sparkle" size={13} color={row.active ? c.accent : c.muted} />
          <label
            class={row.active ? "oc-goal-pulse" : undefined}
            value={row.title}
            font={tokens.fonts.meta}
            color={c.muted}
            numberOfLines={1}
            flexShrink={1}
          />
          <view flexGrow={1} />
          {row.canExpand && (
            <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={12} color={c.disabled} />
          )}
        </view>
        {(isOpen || !row.canExpand) && row.bodyBlocks.length > 0 && (
          <view marginLeft={18} paddingTop={2} paddingBottom={2}>
            <ChatDocumentView
              blocks={row.bodyBlocks}
              dark={vm.dark}
              touch={vm.touch}
              baseFontSize={vm.touch ? 14 : 13}
            />
          </view>
        )}
      </view>;
    }
  }

  private renderGroupList(groups: readonly ChatValdiActivityGroup[]): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);

    {groups.forEach((group) => {
      if (group.standalone && !group.headerText) {
        <view key={group.id} gap={3}>
          {group.rows.forEach((r) => {
            {this.renderRow(r)}
          })}
        </view>;
      } else {
        <view key={group.id} gap={3}>
          {group.headerText && (
            <view
              class={group.canExpand ? "oc-ghost-button oc-disclosure-toggle" : undefined}
              flexDirection="row"
              alignItems="center"
              gap={7}
              minHeight={28}
              paddingLeft={6}
              paddingRight={6}
              borderRadius={7}
              accessibilityId={`oc-activity-group-${group.id}`}
              accessibilityStateSelected={group.canExpand ? group.open : undefined}
              accessibilityCategory={group.canExpand ? "button" : undefined}
              onTap={
                group.canExpand
                  ? () => {
                      triggerHaptic("selection");
                      vm.onToggleGroup?.(group.id, group.open);
                    }
                  : undefined
              }
            >
              <view class={group.running ? "oc-spin-ring" : undefined}>
                <Icon
                  name={mapToolGlyph(group.icon, group.running)}
                  size={15}
                  color={group.running ? c.accent : c.muted}
                />
              </view>
              <label
                class={group.running ? "oc-goal-pulse" : undefined}
                value={group.headerText}
                font={tokens.fonts.meta}
                color={c.muted}
                numberOfLines={1}
                flexShrink={1}
              />
              {group.canExpand && (
                <Icon name={group.open ? "chevronDown" : "chevronRight"} size={13} color={c.muted} />
              )}
            </view>
          )}
          {group.open && group.rows.length > 0 && (
            <view paddingLeft={group.standalone ? 0 : 12} gap={2}>
              {group.rows.forEach((r) => {
                {this.renderRow(r)}
              })}
            </view>
          )}
        </view>;
      }
    })}
  }

  onRender(): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);

    <view width="100%" gap={4} accessibilityId={`oc-valdi-activity-${vm.id}`}>
      {vm.preToggleGroups.length > 0 && (
        <view gap={3}>
          {this.renderGroupList(vm.preToggleGroups)}
        </view>
      )}

      {vm.outerHeaderLabel && (
        <view
          class={vm.showOuterToggle ? "oc-ghost-button oc-disclosure-toggle" : undefined}
          flexDirection="row"
          alignItems="center"
          gap={7}
          minHeight={28}
          paddingLeft={6}
          paddingRight={8}
          borderRadius={7}
          alignSelf="flex-start"
          accessibilityId={`oc-activity-outer-${vm.id}`}
          accessibilityLabel={vm.outerHeaderLabel}
          accessibilityStateSelected={vm.showOuterToggle ? vm.outerOpen : undefined}
          accessibilityCategory={vm.showOuterToggle ? "button" : undefined}
          onTap={
            vm.showOuterToggle
              ? () => {
                  triggerHaptic("selection");
                  vm.onToggleOuter?.(vm.outerOpen);
                }
              : undefined
          }
        >
          {vm.outerWorking && (
            <view class="oc-spin-ring">
              <Icon name="spinner" size={13} color={c.accent} />
            </view>
          )}
          <label
            class={vm.outerWorking ? "oc-goal-pulse" : undefined}
            value={vm.outerHeaderLabel}
            font={tokens.fonts.meta}
            color={c.muted}
            numberOfLines={1}
          />
          {vm.showOuterToggle && (
            <Icon name={vm.outerOpen ? "chevronDown" : "chevronRight"} size={13} color={c.muted} />
          )}
        </view>
      )}

      {(vm.bodyGroups.length > 0 || vm.inlineSubagentRow) && (
        <view gap={3} paddingLeft={vm.showOuterToggle ? 6 : 0}>
          {this.renderGroupList(vm.bodyGroups)}
          {vm.inlineSubagentRow && this.renderRow(vm.inlineSubagentRow)}
        </view>
      )}
    </view>;
  }
}

export interface ChatThinkingSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly label: string;
}

export class ChatThinkingSurface extends Component<ChatThinkingSurfaceProps> {
  onRender(): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);

    <view
      flexDirection="row"
      alignItems="center"
      gap={8}
      minHeight={28}
      paddingLeft={4}
      accessibilityId="oc-valdi-thinking-row"
      accessibilityStateLiveRegion={true}
    >
      <view width={7} height={7} borderRadius={4} backgroundColor={c.accent} class="oc-goal-pulse" />
      <label class="oc-goal-pulse" value={vm.label} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />
    </view>;
  }
}

export type ChatValdiResourceCard =
  | {
      readonly kind: "turn-diff";
      readonly id: string;
      readonly headerTitle?: string;
      readonly additions: number;
      readonly deletions: number;
      readonly statsAvailable: boolean;
      readonly canReview?: boolean;
      readonly viewChangesLabel?: string;
      readonly maxVisibleFiles?: number;
      readonly showMoreFilesLabel?: string;
      readonly collapseFilesLabel?: string;
      readonly files: readonly {
        readonly path: string;
        readonly additions: number;
        readonly deletions: number;
      }[];
      readonly diffTokens?: readonly ChatValdiCodeToken[];
    }
  | {
      readonly kind: "plan";
      readonly id: string;
      readonly title: string;
      readonly completed: boolean;
      readonly rawText?: string;
      readonly isLong?: boolean;
      readonly streamingLabel?: string;
      readonly copyLabel?: string;
      readonly copiedLabel?: string;
      readonly downloadLabel?: string;
      readonly expandLabel?: string;
      readonly collapseLabel?: string;
      readonly blocks: readonly ChatValdiDocBlock[];
    }
  | {
      readonly kind: "todo";
      readonly id: string;
      readonly summaryLabel: string;
      readonly explanation: string | null;
      readonly compact?: boolean;
      readonly entries: readonly {
        readonly id: string;
        readonly text: string;
        readonly status: "pending" | "in-progress" | "complete";
      }[];
    }
  | {
      readonly kind: "compaction";
      readonly id: string;
      readonly label: string;
      readonly completed: boolean;
    }
  | {
      readonly kind: "error";
      readonly id: string;
      readonly message: string;
      readonly streamingNotice: boolean;
      readonly canRetry: boolean;
      readonly retryLabel?: string;
    }
  | {
      readonly kind: "automation";
      readonly id: string;
      readonly title: string;
      readonly subtitle: string;
      readonly canOpen: boolean;
    }
  | {
      readonly kind: "transcript";
      readonly id: string;
      readonly entries: readonly { readonly speaker: string; readonly text: string }[];
    }
  | {
      readonly kind: "image";
      readonly id: string;
      readonly src: string | null;
      readonly alt: string;
      readonly status: string;
    };

export interface ChatResourceSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly card: ChatValdiResourceCard;
  readonly diffOpen?: boolean;
  readonly onToggleDiff?: (open: boolean) => void;
  readonly allFilesOpen?: boolean;
  readonly onToggleAllFiles?: (open: boolean) => void;
  readonly planExpanded?: boolean;
  readonly onTogglePlanExpanded?: (open: boolean) => void;
  readonly todoPopupOpen?: boolean;
  readonly onToggleTodoPopup?: (open: boolean) => void;
  readonly onOpenFile?: (path: string) => void;
  readonly onReviewTurnDiff?: (path?: string) => void;
  readonly onCopyText?: (text: string) => void;
  readonly onDownloadPlan?: (rawText: string, title: string) => void;
  readonly onRetry?: () => void;
  readonly onOpenAutomation?: () => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
  readonly onHaptic?: (style: string) => void;
}

type ResourceState = {
  diffOpen: boolean;
  allFilesOpen: boolean;
  planExpanded: boolean;
  todoPopupOpen: boolean;
  copiedPlan: boolean;
};

export class ChatResourceSurface extends StatefulComponent<ChatResourceSurfaceProps, ResourceState> {
  state: ResourceState = {
    diffOpen: false,
    allFilesOpen: false,
    planExpanded: false,
    todoPopupOpen: false,
    copiedPlan: false,
  };
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  onDestroy(): void {
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  private handleCopyPlan = (text: string): void => {
    this.viewModel.onCopyText?.(text);
    this.setState({ copiedPlan: true });
    if (this.copyTimer !== null) clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => {
      this.copyTimer = null;
      this.setState({ copiedPlan: false });
    }, 1600);
  };

  onRender(): void {
    const vm = this.viewModel;
    const card = vm.card;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);

    if (card.kind === "compaction") {
      <view
        flexDirection="row"
        alignItems="center"
        gap={8}
        paddingTop={4}
        paddingBottom={4}
        accessibilityId={`oc-valdi-compaction-${card.id}`}
      >
        <Icon name="layers" size={13} color={c.muted} />
        <label
          class={card.completed ? undefined : "oc-goal-pulse"}
          value={card.label}
          font={tokens.fonts.meta}
          color={c.muted}
          numberOfLines={1}
        />
        <view flexGrow={1} height={1} backgroundColor={c.border} />
      </view>;
      return;
    }

    if (card.kind === "error") {
      if (card.streamingNotice) {
        <view flexDirection="row" alignItems="center" gap={7} paddingTop={4} paddingBottom={4}>
          <Icon name="warning" size={13} color={c.warning} />
          <label class="oc-goal-pulse" value={card.message} font={tokens.fonts.meta} color={c.muted} numberOfLines={2} />
        </view>;
        return;
      }
      <view
        width="100%"
        flexDirection="row"
        alignItems="center"
        justifyContent="space-between"
        gap={10}
        padding={12}
        borderRadius={12}
        backgroundColor={c.dangerSurface}
        borderWidth={0.5}
        borderColor={c.border}
        accessibilityId={`oc-valdi-error-${card.id}`}
        accessibilityStateLiveRegion={true}
      >
        <view flexDirection="row" alignItems="flex-start" gap={8} flexGrow={1} flexShrink={1} minWidth={0}>
          <Icon name="warning" size={15} color={c.danger} />
          <label
            value={card.message}
            font={tokens.fonts.meta}
            color={c.danger}
            numberOfLines={0}
            flexShrink={1}
            selectable={true}
          />
        </view>
        {card.canRetry && vm.onRetry && (
          <view
            class="oc-ghost-button"
            accessibilityId={`oc-error-retry-${card.id}`}
            accessibilityLabel={card.retryLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("selection");
              vm.onRetry?.();
            }}
            flexDirection="row"
            alignItems="center"
            gap={5}
            paddingLeft={10}
            paddingRight={10}
            minHeight={28}
            borderRadius={8}
            backgroundColor={c.surface}
            borderWidth={0.5}
            borderColor={c.border}
          >
            <Icon name="refresh" size={12} color={c.ink} />
            <label value={card.retryLabel ?? "Continue"} font={tokens.fonts.control} color={c.ink} />
          </view>
        )}
      </view>;
      return;
    }

    if (card.kind === "turn-diff") {
      const diffOpen = vm.diffOpen ?? this.state.diffOpen;
      const allFilesOpen = vm.allFilesOpen ?? this.state.allFilesOpen;
      const hasDiff = Boolean(card.diffTokens && card.diffTokens.length > 0);
      const maxFiles = card.maxVisibleFiles ?? 3;
      const canCollapseFiles = card.files.length > maxFiles;
      const visibleFiles =
        canCollapseFiles && !allFilesOpen ? card.files.slice(0, maxFiles) : card.files;
      const canReview = Boolean(card.canReview && vm.onReviewTurnDiff);
      const headerLabel =
        card.headerTitle ??
        `${card.files.length} ${card.files.length === 1 ? "file changed" : "files changed"}`;

      <view
        width="100%"
        borderRadius={12}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.border}
        padding={10}
        gap={6}
        accessibilityId={`oc-valdi-turn-diff-${card.id}`}
      >
        <view
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          gap={8}
          minHeight={28}
          paddingLeft={4}
          paddingRight={4}
        >
          <view
            class={hasDiff ? "oc-ghost-button oc-disclosure-toggle" : undefined}
            flexDirection="row"
            alignItems="center"
            gap={6}
            minHeight={26}
            paddingRight={6}
            borderRadius={6}
            flexShrink={1}
            accessibilityId={`oc-turn-diff-toggle-${card.id}`}
            accessibilityStateSelected={hasDiff ? diffOpen : undefined}
            accessibilityCategory={hasDiff ? "button" : undefined}
            onTap={
              hasDiff
                ? () => {
                    triggerHaptic("selection");
                    const nextOpen = !diffOpen;
                    if (vm.onToggleDiff) {
                      vm.onToggleDiff(nextOpen);
                    } else {
                      this.setState({ diffOpen: nextOpen });
                    }
                  }
                : undefined
            }
          >
            <Icon name="diffFile" size={16} color={c.muted} />
            <label value={headerLabel} font={tokens.fonts.control} color={c.ink} numberOfLines={1} flexShrink={1} />
            {card.statsAvailable && (
              <view flexDirection="row" alignItems="center" gap={4}>
                <label class="oc-mono" value={`+${card.additions}`} font={tokens.fonts.meta} color={c.success} />
                <label class="oc-mono" value={`-${card.deletions}`} font={tokens.fonts.meta} color={c.danger} />
              </view>
            )}
            {hasDiff && (
              <Icon name={diffOpen ? "chevronDown" : "chevronRight"} size={14} color={c.muted} />
            )}
          </view>

          {canReview && (
            <view
              class="oc-ghost-button"
              accessibilityId={`oc-turn-diff-review-${card.id}`}
              accessibilityLabel={card.viewChangesLabel}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("light");
                vm.onReviewTurnDiff?.();
              }}
              flexDirection="row"
              alignItems="center"
              gap={4}
              paddingLeft={9}
              paddingRight={9}
              minHeight={26}
              borderRadius={7}
              backgroundColor={c.recessed}
              borderWidth={0.5}
              borderColor={c.border}
              flexShrink={0}
            >
              <label value={card.viewChangesLabel ?? "View changes"} font={tokens.fonts.meta} color={c.ink} />
              <Icon name="external" size={13} color={c.muted} />
            </view>
          )}
        </view>

        {visibleFiles.length > 0 && (
          <view gap={3}>
            {visibleFiles.forEach((f) => {
              const clickable = Boolean(canReview || vm.onOpenFile);
              <view
                key={f.path}
                class={clickable ? "oc-ghost-button" : undefined}
                flexDirection="row"
                alignItems="center"
                justifyContent="space-between"
                paddingLeft={6}
                paddingRight={6}
                minHeight={24}
                borderRadius={6}
                accessibilityId={`oc-turn-diff-file-${card.id}-${f.path}`}
                accessibilityCategory={clickable ? "button" : undefined}
                onTap={
                  clickable
                    ? () => {
                        triggerHaptic("light");
                        if (canReview) {
                          vm.onReviewTurnDiff?.(f.path);
                        } else {
                          vm.onOpenFile?.(f.path);
                        }
                      }
                    : undefined
                }
              >
                <label
                  class="oc-mono"
                  value={f.path}
                  font={tokens.fonts.meta}
                  color={clickable ? c.accent : c.ink}
                  numberOfLines={1}
                  flexShrink={1}
                />
                <view flexDirection="row" alignItems="center" gap={4}>
                  {f.additions > 0 && (
                    <label class="oc-mono" value={`+${f.additions}`} font={tokens.fonts.meta} color={c.success} />
                  )}
                  {f.deletions > 0 && (
                    <label class="oc-mono" value={`-${f.deletions}`} font={tokens.fonts.meta} color={c.danger} />
                  )}
                </view>
              </view>;
            })}

            {canCollapseFiles && (
              <view
                class="oc-ghost-button oc-disclosure-toggle"
                accessibilityId={`oc-turn-diff-more-${card.id}`}
                accessibilityLabel={
                  allFilesOpen ? card.collapseFilesLabel : card.showMoreFilesLabel
                }
                accessibilityStateSelected={allFilesOpen}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  const nextOpen = !allFilesOpen;
                  if (vm.onToggleAllFiles) {
                    vm.onToggleAllFiles(nextOpen);
                  } else {
                    this.setState({ allFilesOpen: nextOpen });
                  }
                }}
                flexDirection="row"
                alignItems="center"
                alignSelf="flex-start"
                gap={4}
                paddingLeft={6}
                paddingRight={8}
                minHeight={24}
                borderRadius={6}
              >
                <label
                  value={
                    allFilesOpen
                      ? (card.collapseFilesLabel ?? "Show fewer files")
                      : (card.showMoreFilesLabel ?? `Show ${card.files.length - maxFiles} more`)
                  }
                  font={tokens.fonts.meta}
                  color={c.muted}
                />
                <Icon
                  name={allFilesOpen ? "chevronUp" : "chevronDown"}
                  size={11}
                  color={c.muted}
                />
              </view>
            )}
          </view>
        )}

        {diffOpen && card.diffTokens && (
          <view
            borderRadius={9}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
            slowClipping={true}
          >
            <scroll horizontal={true} showsHorizontalScrollIndicator={true} width="100%">
              <view padding={10}>
                <label
                  class="oc-mono"
                  value={buildValdiCodeAttributedText(card.diffTokens, "", c, vm.touch)}
                  font={tokens.fonts.code}
                  lineHeightAbsolute={tokens.codeLineHeight}
                  color={c.ink}
                  numberOfLines={0}
                  selectable={true}
                />
              </view>
            </scroll>
          </view>
        )}
      </view>;
      return;
    }

    if (card.kind === "plan") {
      const planExpanded = vm.planExpanded ?? this.state.planExpanded;
      const canToggleBody = Boolean(card.isLong && card.completed);
      const isClipped = canToggleBody && !planExpanded;
      <view
        width="100%"
        borderRadius={14}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.border}
        padding={14}
        gap={10}
        accessibilityId={`oc-valdi-plan-${card.id}`}
      >
        <view flexDirection="row" alignItems="center" justifyContent="space-between" gap={8}>
          <view flexDirection="row" alignItems="center" gap={7} flexShrink={1} minWidth={0}>
            <Icon name="list" size={15} color={c.accent} />
            <label value={card.title} font={tokens.fonts.control} color={c.ink} numberOfLines={1} flexShrink={1} />
            {!card.completed && card.streamingLabel && (
              <label class="oc-goal-pulse" value={card.streamingLabel} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />
            )}
          </view>
          <view flexDirection="row" alignItems="center" gap={4} flexShrink={0}>
            {card.rawText && vm.onCopyText && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-plan-copy-${card.id}`}
                accessibilityLabel={this.state.copiedPlan ? card.copiedLabel : card.copyLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  this.handleCopyPlan(card.rawText!);
                }}
                width={26}
                height={26}
                borderRadius={6}
                alignItems="center"
                justifyContent="center"
              >
                <Icon
                  name={this.state.copiedPlan ? "check" : "copy"}
                  size={13}
                  color={this.state.copiedPlan ? c.success : c.muted}
                />
              </view>
            )}
            {card.rawText && vm.onDownloadPlan && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-plan-download-${card.id}`}
                accessibilityLabel={card.downloadLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("light");
                  vm.onDownloadPlan?.(card.rawText!, card.title);
                }}
                width={26}
                height={26}
                borderRadius={6}
                alignItems="center"
                justifyContent="center"
              >
                <Icon name="file" size={13} color={c.muted} />
              </view>
            )}
            <view class={card.completed ? undefined : "oc-spin-ring"}>
              <Icon name={card.completed ? "check" : "spinner"} size={13} color={card.completed ? c.success : c.muted} />
            </view>
          </view>
        </view>

        <view maxHeight={isClipped ? 320 : undefined} slowClipping={isClipped ? true : undefined}>
          <ChatDocumentView blocks={card.blocks} dark={vm.dark} touch={vm.touch} />
        </view>

        {canToggleBody && (
          <view
            class="oc-ghost-button oc-disclosure-toggle"
            accessibilityId={`oc-plan-toggle-${card.id}`}
            accessibilityLabel={planExpanded ? card.collapseLabel : card.expandLabel}
            accessibilityStateSelected={planExpanded}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("selection");
              const nextExpanded = !planExpanded;
              if (vm.onTogglePlanExpanded) {
                vm.onTogglePlanExpanded(nextExpanded);
              } else {
                this.setState({ planExpanded: nextExpanded });
              }
            }}
            flexDirection="row"
            alignItems="center"
            alignSelf="flex-start"
            gap={4}
            paddingLeft={6}
            paddingRight={8}
            minHeight={26}
            borderRadius={7}
          >
            <label
              value={
                planExpanded
                  ? (card.collapseLabel ?? "Collapse")
                  : (card.expandLabel ?? "Expand plan")
              }
              font={tokens.fonts.meta}
              color={c.accent}
            />
            <Icon
              name={planExpanded ? "chevronUp" : "chevronDown"}
              size={12}
              color={c.accent}
            />
          </view>
        )}
      </view>;
      return;
    }

    if (card.kind === "todo") {
      if (card.compact) {
        const todoPopupOpen = vm.todoPopupOpen ?? this.state.todoPopupOpen;
        const activeEntry =
          card.entries.find((e) => e.status === "in-progress") ??
          card.entries.find((e) => e.status === "pending") ??
          card.entries[card.entries.length - 1];
        const allDone = card.entries.length > 0 && card.entries.every((e) => e.status === "complete");
        <view
          width="100%"
          borderRadius={12}
          backgroundColor={c.surface}
          borderWidth={0.5}
          borderColor={c.border}
          paddingTop={6}
          paddingBottom={6}
          paddingLeft={10}
          paddingRight={10}
          gap={6}
          accessibilityId={`oc-valdi-todo-compact-${card.id}`}
        >
          <view
            class="oc-ghost-button oc-disclosure-toggle"
            flexDirection="row"
            alignItems="center"
            gap={7}
            minHeight={24}
            borderRadius={7}
            accessibilityId={`oc-todo-compact-toggle-${card.id}`}
            accessibilityLabel={card.summaryLabel}
            accessibilityStateSelected={todoPopupOpen}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("selection");
              const nextOpen = !todoPopupOpen;
              if (vm.onToggleTodoPopup) {
                vm.onToggleTodoPopup(nextOpen);
              } else {
                this.setState({ todoPopupOpen: nextOpen });
              }
            }}
          >
            <view class={!allDone && activeEntry?.status === "in-progress" ? "oc-spin-ring" : undefined}>
              <Icon
                name={allDone ? "check" : activeEntry?.status === "in-progress" ? "spinner" : "list"}
                size={13}
                color={allDone ? c.success : c.accent}
              />
            </view>
            <label value={card.summaryLabel} font={tokens.fonts.control} color={c.ink} numberOfLines={1} />
            {activeEntry && (
              <label
                value={activeEntry.text}
                font={tokens.fonts.meta}
                color={c.muted}
                numberOfLines={1}
                flexShrink={1}
              />
            )}
            <view flexGrow={1} />
            <Icon
              name={todoPopupOpen ? "chevronDown" : "chevronUp"}
              size={12}
              color={c.muted}
            />
          </view>

          {todoPopupOpen && card.entries.length > 0 && (
            <view gap={4} paddingTop={4} paddingLeft={4}>
              {card.entries.forEach((entry) => {
                <view key={entry.id} flexDirection="row" alignItems="center" gap={7}>
                  <Icon
                    name={entry.status === "complete" ? "check" : entry.status === "in-progress" ? "spinner" : "clock"}
                    size={12}
                    color={
                      entry.status === "complete"
                        ? c.success
                        : entry.status === "in-progress"
                          ? c.accent
                          : c.disabled
                    }
                  />
                  <label
                    value={entry.text}
                    font={tokens.fonts.meta}
                    color={entry.status === "complete" ? c.muted : c.ink}
                    numberOfLines={2}
                    flexShrink={1}
                  />
                </view>;
              })}
            </view>
          )}
        </view>;
        return;
      }

      <view
        width="100%"
        borderRadius={12}
        backgroundColor={c.recessed}
        borderWidth={0.5}
        borderColor={c.border}
        padding={10}
        gap={6}
        accessibilityId={`oc-valdi-todo-${card.id}`}
      >
        <view flexDirection="row" alignItems="center" justifyContent="space-between">
          <label value={card.summaryLabel} font={tokens.fonts.control} color={c.ink} />
          {card.explanation && (
            <label value={card.explanation} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} flexShrink={1} />
          )}
        </view>
        <view gap={4}>
          {card.entries.forEach((entry) => {
            <view key={entry.id} flexDirection="row" alignItems="center" gap={7}>
              <Icon
                name={entry.status === "complete" ? "check" : entry.status === "in-progress" ? "spinner" : "clock"}
                size={13}
                color={
                  entry.status === "complete"
                    ? c.success
                    : entry.status === "in-progress"
                      ? c.accent
                      : c.disabled
                }
              />
              <label
                value={entry.text}
                font={tokens.fonts.meta}
                color={entry.status === "complete" ? c.muted : c.ink}
                numberOfLines={2}
                flexShrink={1}
              />
            </view>;
          })}
        </view>
      </view>;
      return;
    }

    if (card.kind === "automation") {
      <view
        class={card.canOpen && vm.onOpenAutomation ? "oc-ghost-button" : undefined}
        width="100%"
        flexDirection="row"
        alignItems="center"
        gap={10}
        padding={12}
        borderRadius={12}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.border}
        accessibilityId={`oc-valdi-automation-${card.id}`}
        accessibilityCategory={card.canOpen && vm.onOpenAutomation ? "button" : undefined}
        onTap={card.canOpen && vm.onOpenAutomation ? () => vm.onOpenAutomation?.() : undefined}
      >
        <Icon name="clock" size={18} color={c.accent} />
        <view flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
          <label value={card.title} font={tokens.fonts.control} color={c.ink} numberOfLines={1} />
          <label value={card.subtitle} font={tokens.fonts.meta} color={c.muted} numberOfLines={2} />
        </view>
        {card.canOpen && <Icon name="chevronRight" size={14} color={c.muted} />}
      </view>;
      return;
    }

    if (card.kind === "transcript") {
      <view
        width="100%"
        padding={12}
        gap={6}
        borderRadius={12}
        backgroundColor={c.recessed}
        borderWidth={0.5}
        borderColor={c.border}
      >
        <label value="Voice transcript" font={tokens.fonts.control} color={c.muted} />
        {card.entries.forEach((entry, idx) => {
          <view key={`tr-${idx}`} flexDirection="row" gap={6}>
            <label value={`${entry.speaker}:`} font={tokens.fonts.control} color={c.ink} />
            <label value={entry.text} font={tokens.fonts.meta} color={c.ink} numberOfLines={0} flexShrink={1} selectable={true} />
          </view>;
        })}
      </view>;
      return;
    }

    if (card.kind === "image") {
      <view
        maxWidth={340}
        height={220}
        borderRadius={14}
        backgroundColor={c.recessed}
        borderWidth={0.5}
        borderColor={c.border}
        alignItems="center"
        justifyContent="center"
        slowClipping={true}
        accessibilityId={`oc-valdi-gen-img-${card.id}`}
        accessibilityCategory={card.src && vm.onOpenImage ? "button" : undefined}
        onTap={card.src && vm.onOpenImage ? () => vm.onOpenImage?.(card.src!, card.alt) : undefined}
      >
        {card.src ? (
          <image src={card.src} width="100%" height="100%" objectFit="contain" borderRadius={14} />
        ) : (
          <Icon name={card.status === "running" ? "spinner" : "image"} size={22} color={c.muted} />
        )}
      </view>;
    }
  }
}
