import { StatefulComponent } from "valdi_core/src/Component";
import { ChatDocumentView, chatDocTypography, type ChatValdiDocBlock } from "./ChatDocumentView";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon } from "./Icon";

export type ChatValdiInteractionModel =
  | {
      readonly kind: "approval";
      readonly id: string;
      readonly requestId: string;
      readonly identityLabel: "Terminal" | "Internet access" | "Edit files" | "Ask permission";
      readonly title: string;
      readonly commandSubtitle: string | null;
      readonly description: string | null;
      readonly details: readonly { readonly label: string; readonly value: string }[];
      readonly state: "pending" | "accepted" | "declined" | "cancelled";
      readonly disabled: boolean;
      readonly submitting: boolean;
      readonly error: string | null;
      readonly allowOnce: boolean;
      readonly allowDeny: boolean;
      readonly allowAlways: boolean;
      readonly approveLabel: string;
      readonly scopedLabel: string | null;
      readonly leadingNetworkLabel: string | null;
    }
  | {
      readonly kind: "question";
      readonly id: string;
      readonly requestId: string;
      readonly state: "pending" | "answered" | "cancelled";
      readonly stepLabel: string | null;
      readonly header: string | null;
      readonly prompt: string;
      readonly detail: string | null;
      readonly multiSelect: boolean;
      readonly options: readonly {
        readonly id: string;
        readonly label: string;
        readonly description: string | null;
        readonly selected: boolean;
      }[];
      readonly allowOther: boolean;
      readonly otherValue: string;
      readonly canGoBack: boolean;
      readonly isLastQuestion: boolean;
      readonly submitLabel: string;
      readonly disabled: boolean;
      readonly submitting: boolean;
      readonly error: string | null;
      readonly settledSummary: string | null;
    }
  | {
      readonly kind: "async-question";
      readonly id: string;
      readonly titleBlocks: readonly ChatValdiDocBlock[];
      readonly options: readonly {
        readonly index: number;
        readonly label: string;
        readonly selected: boolean;
      }[];
      readonly otherText: string;
      readonly state: "pending" | "answered" | "expired";
      readonly queued: boolean;
      readonly submitting: boolean;
      readonly answeredValue: string | null;
      readonly error: string | null;
      readonly canAnswer: boolean;
    };

export type ChatValdiApprovalDecision =
  | "approve-once"
  | "approve-scoped"
  | "approve-always"
  | "approve-network-host"
  | "decline";

export interface ChatInteractionSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly card: ChatValdiInteractionModel;
  readonly denyLabel?: string;
  readonly otherPlaceholder?: string;
  readonly customAnswerPlaceholder?: string;
  readonly sendAnswerLabel?: string;
  readonly onApprovalDecision?: (decision: ChatValdiApprovalDecision) => void;
  readonly onSelectQuestionOption?: (optionId: string) => void;
  readonly onChangeQuestionOther?: (value: string) => void;
  readonly onBackQuestion?: () => void;
  readonly onSkipQuestion?: () => void;
  readonly onSubmitQuestion?: () => void;
  readonly onSelectAsyncOption?: (index: number) => void;
  readonly onChangeAsyncOther?: (value: string) => void;
  readonly onSubmitAsyncAnswer?: () => void;
  readonly onHaptic?: (style: string) => void;
}

type InteractionState = {
  confirmAlways: boolean;
};

export class ChatInteractionSurface extends StatefulComponent<
  ChatInteractionSurfaceProps,
  InteractionState
> {
  state: InteractionState = { confirmAlways: false };

  onCreate(): void {
    this.syncEnvironment();
  }

  onViewModelUpdate(): void {
    this.syncEnvironment();
  }

  private syncEnvironment(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const card = vm.card;
    const { touch, c, m } = resolveEnvironment(this);
    const tokens = chatDocTypography(touch);
    const btnH = m.sizes.buttonSmHeight;

    if (card.kind === "approval") {
      const pending = card.state === "pending";
      const iconName =
        card.identityLabel === "Terminal"
          ? "terminal"
          : card.identityLabel === "Internet access"
            ? "link"
            : card.identityLabel === "Edit files"
              ? "file"
              : "shield";

      <view
        width="100%"
        borderRadius={14}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.border}
        padding={14}
        gap={10}
        accessibilityId={`oc-valdi-approval-${card.id}`}
      >
        <view gap={6}>
          <view flexDirection="row" alignItems="center" gap={6}>
            <Icon name={iconName} size={14} color={c.accent} />
            <label value={card.identityLabel} font={tokens.fonts.meta} color={c.accent} />
          </view>
          <label value={card.title} font={tokens.fonts.bold} color={c.ink} numberOfLines={0} selectable={true} />
          {card.commandSubtitle && (
            <view
              padding={9}
              borderRadius={9}
              backgroundColor={c.recessed}
              borderWidth={0.5}
              borderColor={c.border}
            >
              <label
                class="oc-mono"
                value={card.commandSubtitle}
                font={tokens.fonts.code}
                color={c.ink}
                numberOfLines={0}
                selectable={true}
              />
            </view>
          )}
          {card.description && (
            <label value={card.description} font={tokens.fonts.meta} color={c.muted} numberOfLines={0} selectable={true} />
          )}
          {card.details.length > 0 && (
            <view gap={3}>
              {card.details.forEach((d) => {
                <view key={d.label} flexDirection="row" gap={6}>
                  <label value={`${d.label}:`} font={tokens.fonts.control} color={c.muted} />
                  <label value={d.value} font={tokens.fonts.meta} color={c.ink} numberOfLines={2} flexShrink={1} selectable={true} />
                </view>;
              })}
            </view>
          )}
        </view>

        {pending ? (
          <view flexDirection="row" alignItems="center" justifyContent="flex-end" flexWrap="wrap" gap={8}>
            {card.leadingNetworkLabel && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-approval-network-${card.id}`}
                accessibilityLabel={card.leadingNetworkLabel}
                accessibilityCategory="button"
                accessibilityStateDisabled={card.disabled}
                onTap={
                  card.disabled
                    ? undefined
                    : () => {
                        triggerHaptic("selection");
                        vm.onApprovalDecision?.("approve-network-host");
                      }
                }
                minHeight={btnH}
                paddingLeft={12}
                paddingRight={12}
                borderRadius={8}
                backgroundColor={c.trackSoft}
                alignItems="center"
                justifyContent="center"
              >
                <label value={card.leadingNetworkLabel} font={tokens.fonts.control} color={c.ink} />
              </view>
            )}

            {card.allowDeny && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-approval-deny-${card.id}`}
                accessibilityLabel={vm.denyLabel}
                accessibilityCategory="button"
                accessibilityStateDisabled={card.disabled}
                onTap={
                  card.disabled
                    ? undefined
                    : () => {
                        triggerHaptic("light");
                        vm.onApprovalDecision?.("decline");
                      }
                }
                minHeight={btnH}
                paddingLeft={12}
                paddingRight={12}
                borderRadius={8}
                backgroundColor={c.trackSoft}
                alignItems="center"
                justifyContent="center"
                opacity={card.disabled ? 0.5 : 1}
              >
                <label value="Deny" font={tokens.fonts.control} color={c.danger} />
              </view>
            )}

            {card.allowAlways &&
              (this.state.confirmAlways ? (
                <view flexDirection="row" alignItems="center" gap={6}>
                  <view
                    class="oc-ghost-button"
                    accessibilityCategory="button"
                    onTap={() => this.setState({ confirmAlways: false })}
                    minHeight={btnH}
                    paddingLeft={10}
                    paddingRight={10}
                    borderRadius={8}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <label value="Cancel" font={tokens.fonts.control} color={c.muted} />
                  </view>
                  <view
                    class="oc-ghost-button"
                    accessibilityId={`oc-approval-confirm-always-${card.id}`}
                    accessibilityCategory="button"
                    accessibilityStateDisabled={card.disabled}
                    onTap={
                      card.disabled
                        ? undefined
                        : () => {
                            triggerHaptic("medium");
                            vm.onApprovalDecision?.("approve-always");
                          }
                    }
                    minHeight={btnH}
                    paddingLeft={12}
                    paddingRight={12}
                    borderRadius={8}
                    backgroundColor={c.accentSoft}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <label value="Confirm always allow" font={tokens.fonts.control} color={c.accent} />
                  </view>
                </view>
              ) : (
                <view
                  class="oc-ghost-button"
                  accessibilityId={`oc-approval-always-${card.id}`}
                  accessibilityCategory="button"
                  accessibilityStateDisabled={card.disabled}
                  onTap={card.disabled ? undefined : () => this.setState({ confirmAlways: true })}
                  minHeight={btnH}
                  paddingLeft={12}
                  paddingRight={12}
                  borderRadius={8}
                  backgroundColor={c.trackSoft}
                  alignItems="center"
                  justifyContent="center"
                >
                  <label value="Always allow" font={tokens.fonts.control} color={c.ink} />
                </view>
              ))}

            {card.scopedLabel && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-approval-scoped-${card.id}`}
                accessibilityLabel={card.scopedLabel}
                accessibilityCategory="button"
                accessibilityStateDisabled={card.disabled}
                onTap={
                  card.disabled
                    ? undefined
                    : () => {
                        triggerHaptic("selection");
                        vm.onApprovalDecision?.("approve-scoped");
                      }
                }
                minHeight={btnH}
                paddingLeft={12}
                paddingRight={12}
                borderRadius={8}
                backgroundColor={c.trackSoft}
                alignItems="center"
                justifyContent="center"
              >
                <label value={card.scopedLabel} font={tokens.fonts.control} color={c.ink} />
              </view>
            )}

            {card.allowOnce && (
              <view
                class="oc-pill-button"
                accessibilityId={`oc-approval-once-${card.id}`}
                accessibilityLabel={card.approveLabel}
                accessibilityCategory="button"
                accessibilityStateDisabled={card.disabled}
                onTap={
                  card.disabled
                    ? undefined
                    : () => {
                        triggerHaptic("medium");
                        vm.onApprovalDecision?.("approve-once");
                      }
                }
                minHeight={btnH}
                paddingLeft={14}
                paddingRight={14}
                borderRadius={8}
                backgroundColor={card.disabled ? c.trackSoft : c.primaryButton}
                alignItems="center"
                justifyContent="center"
              >
                <label
                  value={card.approveLabel}
                  font={tokens.fonts.control}
                  color={card.disabled ? c.disabled : c.primaryButtonForeground}
                />
              </view>
            )}
          </view>
        ) : (
          <view flexDirection="row" alignItems="center" gap={6}>
            <Icon
              name={card.state === "accepted" ? "check" : "close"}
              size={13}
              color={card.state === "accepted" ? c.success : c.muted}
            />
            <label
              value={
                card.state === "accepted"
                  ? "Allowed"
                  : card.state === "declined"
                    ? "Declined"
                    : "Cancelled"
              }
              font={tokens.fonts.meta}
              color={card.state === "accepted" ? c.success : c.muted}
            />
          </view>
        )}

        {card.submitting && <label value="Sending response…" font={tokens.fonts.meta} color={c.muted} />}
        {card.error && <label value={card.error} font={tokens.fonts.meta} color={c.danger} />}
      </view>;
      return;
    }

    if (card.kind === "question") {
      const pending = card.state === "pending";
      <view
        width="100%"
        borderRadius={14}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.border}
        padding={14}
        gap={10}
        accessibilityId={`oc-valdi-question-${card.id}`}
      >
        <view gap={4}>
          {(card.header || card.stepLabel) && (
            <view flexDirection="row" alignItems="center" justifyContent="space-between">
              {card.header && <label value={card.header} font={tokens.fonts.meta} color={c.accent} />}
              {card.stepLabel && <label value={card.stepLabel} font={tokens.fonts.meta} color={c.muted} />}
            </view>
          )}
          <label value={card.prompt} font={tokens.fonts.bold} color={c.ink} numberOfLines={0} selectable={true} />
          {card.detail && <label value={card.detail} font={tokens.fonts.meta} color={c.muted} numberOfLines={0} />}
        </view>

        {pending ? (
          <view gap={8}>
            <view gap={5}>
              {card.options.forEach((opt) => {
                <view
                  key={opt.id}
                  class="oc-settings-row"
                  accessibilityId={`oc-question-opt-${opt.id}`}
                  accessibilityLabel={opt.label}
                  accessibilityCategory="button"
                  accessibilityStateSelected={opt.selected}
                  onTap={
                    card.disabled
                      ? undefined
                      : () => {
                          triggerHaptic("selection");
                          vm.onSelectQuestionOption?.(opt.id);
                        }
                  }
                  flexDirection="row"
                  alignItems="center"
                  justifyContent="space-between"
                  gap={10}
                  padding={10}
                  borderRadius={10}
                  backgroundColor={opt.selected ? c.accentSoft : c.recessed}
                  borderWidth={0.5}
                  borderColor={opt.selected ? c.accent : c.border}
                >
                  <view flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
                    <label value={opt.label} font={tokens.fonts.control} color={c.ink} numberOfLines={2} />
                    {opt.description && (
                      <label value={opt.description} font={tokens.fonts.meta} color={c.muted} numberOfLines={2} />
                    )}
                  </view>
                  {opt.selected && <Icon name="check" size={14} color={c.accent} />}
                </view>;
              })}
            </view>

            {card.allowOther && (
              <view
                borderRadius={10}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
                paddingLeft={10}
                paddingRight={10}
                minHeight={36}
                justifyContent="center"
              >
                <textfield
                  accessibilityId={`oc-question-other-${card.id}`}
                  value={card.otherValue}
                  placeholder={vm.otherPlaceholder}
                  placeholderColor={c.disabled}
                  color={c.ink}
                  font={tokens.fonts.body}
                  enabled={!card.disabled}
                  onChange={(ev) => vm.onChangeQuestionOther?.(ev.text)}
                />
              </view>
            )}

            <view flexDirection="row" alignItems="center" justifyContent="space-between">
              <view flexDirection="row" alignItems="center" gap={6}>
                {card.canGoBack && vm.onBackQuestion && (
                  <view
                    class="oc-ghost-button"
                    accessibilityCategory="button"
                    onTap={() => vm.onBackQuestion?.()}
                    minHeight={btnH}
                    paddingLeft={10}
                    paddingRight={10}
                    borderRadius={8}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <label value="Back" font={tokens.fonts.control} color={c.muted} />
                  </view>
                )}
                {vm.onSkipQuestion && (
                  <view
                    class="oc-ghost-button"
                    accessibilityCategory="button"
                    onTap={() => vm.onSkipQuestion?.()}
                    minHeight={btnH}
                    paddingLeft={10}
                    paddingRight={10}
                    borderRadius={8}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <label value="Skip" font={tokens.fonts.control} color={c.muted} />
                  </view>
                )}
              </view>

              <view
                class="oc-pill-button"
                accessibilityId={`oc-question-submit-${card.id}`}
                accessibilityLabel={card.submitLabel}
                accessibilityCategory="button"
                accessibilityStateDisabled={card.disabled}
                onTap={
                  card.disabled
                    ? undefined
                    : () => {
                        triggerHaptic("medium");
                        vm.onSubmitQuestion?.();
                      }
                }
                minHeight={btnH}
                paddingLeft={14}
                paddingRight={14}
                borderRadius={8}
                backgroundColor={card.disabled ? c.trackSoft : c.primaryButton}
                alignItems="center"
                justifyContent="center"
              >
                <label
                  value={card.submitLabel}
                  font={tokens.fonts.control}
                  color={card.disabled ? c.disabled : c.primaryButtonForeground}
                />
              </view>
            </view>
          </view>
        ) : (
          <view flexDirection="row" alignItems="center" gap={6}>
            <Icon name={card.state === "answered" ? "check" : "close"} size={13} color={c.muted} />
            <label value={card.settledSummary ?? card.state} font={tokens.fonts.meta} color={c.muted} />
          </view>
        )}

        {card.error && <label value={card.error} font={tokens.fonts.meta} color={c.danger} />}
      </view>;
      return;
    }

    if (card.kind === "async-question") {
      const interactive = card.state === "pending" && !card.queued && card.canAnswer;
      <view
        width="100%"
        borderRadius={14}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.border}
        padding={14}
        gap={10}
        accessibilityId={`oc-valdi-async-question-${card.id}`}
      >
        <ChatDocumentView blocks={card.titleBlocks} dark={vm.dark} touch={vm.touch} />

        {interactive ? (
          <view gap={8}>
            <view flexDirection="row" flexWrap="wrap" gap={6}>
              {card.options.forEach((opt) => {
                <view
                  key={`aq-opt-${opt.index}`}
                  class="oc-ghost-button"
                  accessibilityId={`oc-async-opt-${card.id}-${opt.index}`}
                  accessibilityLabel={opt.label}
                  accessibilityCategory="button"
                  accessibilityStateSelected={opt.selected}
                  onTap={() => {
                    triggerHaptic("selection");
                    vm.onSelectAsyncOption?.(opt.index);
                  }}
                  paddingTop={6}
                  paddingBottom={6}
                  paddingLeft={12}
                  paddingRight={12}
                  borderRadius={999}
                  backgroundColor={opt.selected ? c.accentSoft : c.recessed}
                  borderWidth={0.5}
                  borderColor={opt.selected ? c.accent : c.border}
                >
                  <label
                    value={opt.label}
                    font={tokens.fonts.control}
                    color={opt.selected ? c.accent : c.ink}
                  />
                </view>;
              })}
            </view>

            <view flexDirection="row" alignItems="center" gap={8}>
              <view
                flexGrow={1}
                flexShrink={1}
                minWidth={0}
                borderRadius={999}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
                paddingLeft={12}
                paddingRight={12}
                minHeight={36}
                justifyContent="center"
              >
                <textfield
                  accessibilityId={`oc-async-other-${card.id}`}
                  value={card.otherText}
                  placeholder={vm.customAnswerPlaceholder}
                  placeholderColor={c.disabled}
                  color={c.ink}
                  font={tokens.fonts.body}
                  enabled={!card.submitting}
                  onChange={(ev) => vm.onChangeAsyncOther?.(ev.text)}
                />
              </view>
              <view
                class="oc-pill-button"
                accessibilityId={`oc-async-submit-${card.id}`}
                accessibilityLabel={vm.sendAnswerLabel}
                accessibilityCategory="button"
                accessibilityStateDisabled={card.submitting}
                onTap={
                  card.submitting
                    ? undefined
                    : () => {
                        triggerHaptic("medium");
                        vm.onSubmitAsyncAnswer?.();
                      }
                }
                width={34}
                height={34}
                borderRadius={17}
                backgroundColor={c.primaryButton}
                alignItems="center"
                justifyContent="center"
              >
                <Icon name="arrowUp" size={15} color={c.primaryButtonForeground} />
              </view>
            </view>
          </view>
        ) : (
          <view flexDirection="row" alignItems="center" gap={6}>
            <Icon
              name={card.state === "answered" ? "check" : "clock"}
              size={13}
              color={card.state === "answered" ? c.success : c.muted}
            />
            <label
              value={
                card.queued
                  ? "Answer queued"
                  : card.answeredValue
                    ? `Answered: ${card.answeredValue}`
                    : card.state === "expired"
                      ? "Question expired"
                      : "Answered"
              }
              font={tokens.fonts.meta}
              color={c.muted}
              numberOfLines={2}
            />
          </view>
        )}

        {card.error && <label value={card.error} font={tokens.fonts.meta} color={c.danger} />}
      </view>;
    }
  }
}
