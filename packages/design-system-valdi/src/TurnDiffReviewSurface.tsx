import { Component } from "valdi_core/src/Component";
import { systemFont } from "valdi_core/src/SystemFont";
import { Button } from "./Button";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon } from "./Icon";

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

export interface TurnDiffReviewFileItem {
  readonly path: string;
  readonly additions?: number;
  readonly deletions?: number;
}

export interface TurnDiffReviewNativeLine {
  readonly key: string;
  readonly kind: "meta" | "hunk" | "add" | "del" | "ctx";
  readonly text: string;
}

export interface TurnDiffReviewSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly readOnlyLabel: string;
  readonly filesNavLabel?: string;
  readonly allFilesLabel: string;
  readonly selectedPath: string | null;
  readonly files: readonly TurnDiffReviewFileItem[];
  readonly loading?: boolean;
  readonly loadingLabel?: string;
  readonly unavailable?: boolean;
  readonly unavailableLabel?: string;
  readonly retryLabel?: string;
  readonly canRetry?: boolean;
  readonly hasWebDiffSlot?: boolean;
  readonly nativeDiffLines?: readonly TurnDiffReviewNativeLine[];
  readonly onSelectPath?: (path: string | null) => void;
  readonly onRetry?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export class TurnDiffReviewSurface extends Component<TurnDiffReviewSurfaceProps> {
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
    const pillHeight = touch ? 38 : 32;
    const monoFont = systemFont(12);
    const isIncomplete = Boolean(vm.loading || vm.unavailable);

    <view
      width="100%"
      height="100%"
      flexDirection="column"
      accessibilityId="oc-turn-diff-review-surface"
    >
      {/* Review Header */}
      <view
        width="100%"
        minHeight={60}
        justifyContent="center"
        paddingTop={10}
        paddingBottom={10}
        paddingLeft={18}
        paddingRight={56}
        gap={2}
      >
        <label
          value={vm.title}
          font={m.fonts.sectionTitle}
          color={c.ink}
          accessibilityCategory="header"
          numberOfLines={1}
        />
        <label
          value={vm.readOnlyLabel}
          font={m.fonts.caption}
          color={c.muted}
          numberOfLines={1}
        />
      </view>
      <view width="100%" height={1} backgroundColor={c.border} />

      {/* Horizontal File Selector Strip */}
      {vm.files.length > 1 && (
        <view width="100%">
          <scroll
            horizontal={true}
            showsHorizontalScrollIndicator={false}
            width="100%"
          >
            <view
              class="oc-sidebar-nav"
              accessibilityLabel={vm.filesNavLabel}
              flexDirection="row"
              alignItems="center"
              gap={4}
              paddingTop={7}
              paddingBottom={7}
              paddingLeft={12}
              paddingRight={12}
            >
              <view
                class="oc-ghost-button"
                accessibilityId="oc-turn-diff-file-all"
                accessibilityLabel={vm.allFilesLabel}
                accessibilityCategory="button"
                accessibilityStateSelected={vm.selectedPath === null}
                minHeight={pillHeight}
                flexDirection="row"
                alignItems="center"
                paddingLeft={10}
                paddingRight={10}
                borderRadius={7}
                backgroundColor={vm.selectedPath === null ? c.navCurrent : "transparent"}
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onSelectPath?.(null);
                }}
              >
                <label
                  value={vm.allFilesLabel}
                  font={vm.selectedPath === null ? m.fonts.control : m.fonts.detail}
                  color={vm.selectedPath === null ? c.ink : c.muted}
                  numberOfLines={1}
                />
              </view>

              {vm.files.forEach((file) => {
                const active = vm.selectedPath === file.path;
                <view
                  key={file.path}
                  class="oc-ghost-button"
                  accessibilityId={`oc-turn-diff-file-${file.path}`}
                  accessibilityLabel={file.path}
                  accessibilityCategory="button"
                  accessibilityStateSelected={active}
                  minHeight={pillHeight}
                  maxWidth={280}
                  flexDirection="row"
                  alignItems="center"
                  gap={6}
                  paddingLeft={10}
                  paddingRight={10}
                  borderRadius={7}
                  backgroundColor={active ? c.navCurrent : "transparent"}
                  onTap={() => {
                    triggerHaptic("selection");
                    vm.onSelectPath?.(file.path);
                  }}
                >
                  <Icon name="diffFile" size={13} color={active ? c.ink : c.muted} />
                  <view flexShrink={1}>
                    <label
                      value={file.path}
                      font={active ? m.fonts.control : m.fonts.detail}
                      color={active ? c.ink : c.muted}
                      numberOfLines={1}
                    />
                  </view>
                </view>;
              })}
            </view>
          </scroll>
          <view width="100%" height={1} backgroundColor={c.border} />
        </view>
      )}

      {/* Diff Body or Deferred Loading / Retry State */}
      <view
        width="100%"
        flexGrow={1}
        flexShrink={1}
        minHeight={0}
      >
        {isIncomplete ? (
          <view
            class="oc-live-status"
            width="100%"
            height="100%"
            alignItems="center"
            justifyContent="center"
            paddingLeft={24}
            paddingRight={24}
            gap={12}
          >
            <label
              value={
                vm.loading
                  ? (vm.loadingLabel ?? "")
                  : (vm.unavailableLabel ?? "")
              }
              font={m.fonts.body}
              color={c.muted}
              textAlign="center"
              numberOfLines={3}
            />
            {vm.unavailable && vm.canRetry && vm.retryLabel && (
              <Button
                id="oc-turn-diff-retry"
                title={vm.retryLabel}
                accessibilityLabel={vm.retryLabel}
                variant="secondary"
                size="sm"
                dark={dark}
                touch={touch}
                onPress={() => vm.onRetry?.()}
              />
            )}
          </view>
        ) : null}

        {isWeb && vm.hasWebDiffSlot !== false ? (
          <view
            width="100%"
            height={isIncomplete ? 0 : "100%"}
            flexGrow={isIncomplete ? 0 : 1}
            opacity={isIncomplete ? 0 : 1}
          >
            <custom-view webClass="OpenCraftNamedSlot" name="diff-body" />
          </view>
        ) : !isIncomplete && vm.nativeDiffLines && vm.nativeDiffLines.length > 0 ? (
          <scroll width="100%" height="100%">
            <view class="oc-mono oc-code-pre" width="100%" paddingTop={10} paddingBottom={14}>
              {vm.nativeDiffLines.forEach((line) => {
                const rowBg =
                  line.kind === "add"
                    ? c.successSurface
                    : line.kind === "del"
                      ? c.dangerSurface
                      : line.kind === "hunk"
                        ? c.infoSurface
                        : "transparent";
                const textColor =
                  line.kind === "add"
                    ? c.success
                    : line.kind === "del"
                      ? c.danger
                      : line.kind === "hunk"
                        ? c.info
                        : line.kind === "meta"
                          ? c.muted
                          : c.ink;
                <view
                  key={line.key}
                  width="100%"
                  paddingLeft={14}
                  paddingRight={14}
                  paddingTop={1}
                  paddingBottom={1}
                  backgroundColor={rowBg}
                >
                  <label
                    value={line.text.length > 0 ? line.text : " "}
                    font={monoFont}
                    color={textColor}
                    selectable={true}
                    numberOfLines={0}
                  />
                </view>;
              })}
            </view>
          </scroll>
        ) : null}
      </view>
    </view>;
  }
}
