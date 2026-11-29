import { StatefulComponent } from "valdi_core/src/Component";
import { systemFont, systemMediumFont, systemSemiboldFont } from "valdi_core/src/SystemFont";
import { Button } from "./Button";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { themeColors, themeMetrics } from "./tokens";

export type ConversationSearchResultItem = {
  readonly key: string;
  readonly index: number;
  readonly selectableIndex: number;
  readonly title: string;
  readonly snippet?: string;
  readonly serverLabel: string;
  readonly icon?: IconName;
  readonly iconColor?: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
};

export type ConversationSearchSourceRowItem = {
  readonly key: string;
  readonly text: string;
  readonly actionLabel?: string;
};

export type ConversationSearchSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly placeholder: string;
  readonly clearLabel: string;
  readonly closeLabel: string;
  readonly query: string;
  readonly sectionHeading: string;
  readonly scopeLabel: string;
  readonly statusText: string;
  readonly busy?: boolean;
  readonly items: readonly ConversationSearchResultItem[];
  readonly sourceRows?: readonly ConversationSearchSourceRowItem[];
  readonly onQueryChange: (value: string) => void;
  readonly onHoverItem: (selectableIndex: number) => void;
  readonly onSelectItem: (index: number) => void;
  readonly onSubmitSelected: () => void;
  readonly onSourceAction?: (sourceKey: string) => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

/**
 * Pure Valdi Liquid Glass Spotlight Search surface for OpenCraft global conversation search (`⌘K` / `🔍`).
 */
export class ConversationSearchSurface extends StatefulComponent<
  ConversationSearchSurfaceProps,
  Record<string, never>
> {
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
    const glassClass = dark ? "oc-liquid-glass oc-apple-sheet oc-dark" : "oc-liquid-glass oc-apple-sheet";

    <view width="100%">
      <glass
        class={glassClass}
        accessibilityId="oc-conversation-search-surface"
        accessibilityLabel={vm.placeholder}
        width="100%"
        borderRadius={m.touch ? 22 : 20}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.glassTint}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 22 56 rgba(0, 0, 0, 0.56)" : "complex 0 18 48 rgba(24, 24, 28, 0.18)"}
        slowClipping={true}
      >
        {/* 1. Spotlight Input Header */}
        <view
          paddingLeft={18}
          paddingRight={14}
          paddingTop={m.touch ? 14 : 12}
          paddingBottom={m.touch ? 14 : 12}
          flexDirection="row"
          alignItems="center"
          gap={10}
        >
          <view width={22} height={22} alignItems="center" justifyContent="center">
            <Icon name="search" size={m.touch ? 20 : 18} color={c.muted} />
          </view>

          <textfield
            accessibilityId="oc-conversation-search-input"
            accessibilityLabel={vm.placeholder}
            value={vm.query}
            placeholder={vm.placeholder}
            placeholderColor={c.disabled}
            height={m.touch ? 38 : 32}
            flexGrow={1}
            flexShrink={1}
            flexBasis={0}
            minWidth={0}
            color={c.ink}
            font={systemFont(m.touch ? 16 : 15)}
            contentType="noSuggestions"
            autocapitalization="none"
            returnKeyText="search"
            willLoseFocusOnReturn={false}
            onChange={(val) => vm.onQueryChange(val.text)}
            onEditEnd={(e) => {
              if (e.reason === 1) vm.onSubmitSelected();
            }}
          />

          {vm.query.length > 0 && (
            <view
              class="oc-ghost-button"
              accessibilityId="oc-conversation-search-clear"
              accessibilityLabel={vm.clearLabel}
              accessibilityCategory="button"
              onTap={() => {
                triggerHaptic("light");
                vm.onQueryChange("");
              }}
              width={m.touch ? 30 : 24}
              height={m.touch ? 30 : 24}
              borderRadius={12}
              backgroundColor={c.trackSoft}
              alignItems="center"
              justifyContent="center"
            >
              <Icon name="close" size={11.5} color={c.muted} />
            </view>
          )}

          <view
            class="oc-ghost-button"
            accessibilityId="oc-conversation-search-close"
            accessibilityLabel={vm.closeLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("selection");
              vm.onClose();
            }}
            paddingLeft={8}
            paddingRight={8}
            height={m.touch ? 30 : 24}
            borderRadius={7}
            backgroundColor={c.trackSubtle}
            borderWidth={0.5}
            borderColor={c.border}
            alignItems="center"
            justifyContent="center"
          >
            <label value="Esc" font={systemMediumFont(11)} color={c.muted} />
          </view>
        </view>

        <view height={0.5} backgroundColor={c.border} />

        {/* 2. Section Heading & Scope Metadata */}
        <view
          paddingLeft={18}
          paddingRight={18}
          paddingTop={9}
          paddingBottom={6}
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          gap={12}
        >
          <label value={vm.sectionHeading} font={systemSemiboldFont(11.5)} color={c.muted} numberOfLines={1} />
          <label value={vm.scopeLabel} font={systemFont(11.5)} color={c.disabled} flexShrink={1} numberOfLines={1} />
        </view>

        {/* 3. Results List */}
        <scroll maxHeight={m.touch ? 380 : 320}>
          <view paddingLeft={8} paddingRight={8} paddingTop={2} paddingBottom={8} gap={2}>
            {vm.items.length === 0 ? (
              <view paddingTop={28} paddingBottom={28} paddingLeft={16} paddingRight={16} alignItems="center" gap={8}>
                <Icon name="search" size={22} color={c.disabled} />
                <label
                  value={vm.statusText}
                  font={m.fonts.detail}
                  color={c.muted}
                  textAlign="center"
                  numberOfLines={0}
                />
              </view>
            ) : (
              vm.items.forEach((item) => {
                <view
                  key={item.key}
                  class="oc-settings-row"
                  accessibilityId={`oc-search-result-${item.index}`}
                  accessibilityLabel={item.title}
                  accessibilityCategory="button"
                  accessibilityStateSelected={item.selected}
                  accessibilityStateDisabled={item.disabled}
                  onTap={
                    item.disabled
                      ? undefined
                      : () => {
                          triggerHaptic("selection");
                          vm.onSelectItem(item.index);
                        }
                  }
                  minHeight={m.touch ? 52 : 42}
                  paddingLeft={10}
                  paddingRight={12}
                  paddingTop={7}
                  paddingBottom={7}
                  borderRadius={m.radii.control}
                  backgroundColor={item.selected ? c.navCurrent : undefined}
                  opacity={item.disabled ? 0.5 : 1}
                  flexDirection="row"
                  alignItems="center"
                  gap={11}
                >
                  <view
                    width={m.touch ? 34 : 30}
                    height={m.touch ? 34 : 30}
                    borderRadius={8}
                    backgroundColor={item.selected ? c.surface : c.trackSoft}
                    borderWidth={0.5}
                    borderColor={c.border}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <Icon
                      name={item.icon ?? "chat"}
                      size={m.touch ? 17 : 15}
                      color={item.iconColor ?? (item.selected ? c.ink : c.muted)}
                    />
                  </view>

                  <view flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
                    <label
                      value={item.title}
                      font={item.selected ? systemMediumFont(m.touch ? 14.5 : 13.5) : systemFont(m.touch ? 14.5 : 13.5)}
                      color={c.ink}
                      numberOfLines={1}
                    />
                    {item.snippet && (
                      <label value={item.snippet} font={systemFont(12)} color={c.muted} numberOfLines={2} />
                    )}
                  </view>

                  {item.serverLabel && (
                    <label
                      value={item.serverLabel}
                      font={systemFont(11.5)}
                      color={c.muted}
                      flexShrink={0}
                      numberOfLines={1}
                    />
                  )}
                </view>;
              })
            )}
          </view>
        </scroll>

        {/* 4. Optional Content Search Sources */}
        {vm.sourceRows && vm.sourceRows.length > 0 && (
          <view paddingLeft={18} paddingRight={14} paddingTop={4} paddingBottom={6} gap={4}>
            {vm.sourceRows.forEach((row) => {
              <view key={row.key} flexDirection="row" alignItems="center" justifyContent="space-between" gap={8}>
                <label value={row.text} font={systemFont(11.5)} color={c.muted} flexShrink={1} numberOfLines={1} />
                {row.actionLabel && vm.onSourceAction && (
                  <Button
                    id={`oc-search-source-${row.key}`}
                    title={row.actionLabel}
                    variant="quiet"
                    size="sm"
                    touch={vm.touch}
                    dark={dark}
                    onPress={() => vm.onSourceAction?.(row.key)}
                  />
                )}
              </view>;
            })}
          </view>
        )}

        {/* 5. Footer Status Bar */}
        <view height={0.5} backgroundColor={c.border} />
        <view
          paddingLeft={18}
          paddingRight={18}
          paddingTop={8}
          paddingBottom={9}
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          gap={12}
        >
          <label value={vm.statusText} font={systemFont(11.5)} color={c.muted} flexShrink={1} numberOfLines={1} />
          {!m.touch && <label value="↑↓  ·  ↵" font={systemMediumFont(11)} color={c.disabled} />}
        </view>
      </glass>
    </view>;
  }
}
