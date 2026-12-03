import { useIntl } from "@opencraft/i18n/react";
import {
  aggregateUserInputQuestionAnswers,
  createUserInputQuestionDrafts,
  presentApprovalRequest,
  selectUserInputQuestionOption,
  type TimelineBlock,
  type UserInputQuestion,
  type UserInputQuestionDraft,
} from "@opencraft/chat-core";
import {
  projectApprovalBlockToValdi,
  projectOptionPickerBlockToValdi,
  projectQuestionBlockToValdi,
} from "@opencraft/chat-core/valdi-timeline-projection";
import { isTouchPresentation, subscribeTouchPresentation } from "@opencraft/design-system-web/input-presentation";
import { ChatInteractionSurface, ValdiSurface } from "@opencraft/design-system-web/valdi";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { ConversationInteractionContext, type ConversationInteractionAction } from "../render-contexts";

function useInteractionDraftState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const { drafts } = useContext(ConversationInteractionContext);
  const [value, setValue] = useState<T>(() =>
    drafts?.has(key) ? (drafts.get(key) as T) : typeof initial === "function" ? (initial as () => T)() : initial,
  );
  const current = useRef(value);
  current.current = value;
  const update = useCallback<Dispatch<SetStateAction<T>>>(
    (action) => {
      const next = typeof action === "function" ? (action as (value: T) => T)(current.current) : action;
      current.current = next;
      drafts?.set(key, next);
      setValue(next);
    },
    [drafts, key],
  );
  return [value, update];
}

function useInteractionSubmission(requestId: string) {
  const { respond, responseState, canRespond } = useContext(ConversationInteractionContext);
  const [state, setState] = useState<"idle" | "submitting" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (responseState === undefined || responseState === "pending") {
      setState("idle");
      setError(null);
    }
  }, [requestId, responseState, canRespond]);
  const submit = useCallback(
    async (action: ConversationInteractionAction) => {
      if (
        respond === null ||
        canRespond === false ||
        (responseState !== undefined && responseState !== "pending") ||
        state === "submitting"
      ) {
        return;
      }
      setState("submitting");
      setError(null);
      try {
        await respond(requestId, action);
      } catch (cause) {
        setState("failed");
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [requestId, respond, state, responseState, canRespond],
  );
  return {
    disabled:
      respond === null ||
      canRespond === false ||
      (responseState !== undefined && responseState !== "pending") ||
      state === "submitting",
    error,
    state,
    submit,
  };
}

function useValdiInteractionTouch(): boolean {
  return useSyncExternalStore(
    (onChange) => (typeof document === "undefined" ? () => {} : subscribeTouchPresentation(document, onChange)),
    () => (typeof document === "undefined" ? false : isTouchPresentation(document)),
    () => false,
  );
}

function isEditableInteractionTarget(event: KeyboardEvent): boolean {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
  for (const node of path) {
    if (typeof HTMLElement !== "undefined" && node instanceof HTMLElement) {
      const tag = node.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || node.isContentEditable) return true;
    }
  }
  return false;
}

function isInteractiveButtonTarget(event: KeyboardEvent): boolean {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
  for (const node of path) {
    if (typeof HTMLElement !== "undefined" && node instanceof HTMLElement) {
      const tag = node.tagName;
      const role = node.getAttribute("role");
      if (tag === "BUTTON" || tag === "A" || tag === "SUMMARY" || role === "button" || role === "menuitem") {
        return true;
      }
    }
  }
  return false;
}

export function ValdiApprovalCard({ block }: { readonly block: Extract<TimelineBlock, { type: "approval" }> }) {
  const intl = useIntl();
  const touch = useValdiInteractionTouch();
  const submission = useInteractionSubmission(block.requestId);
  const presentation = presentApprovalRequest(block);
  const pending = block.state === "pending";
  const scopedAction: ConversationInteractionAction | null =
    presentation.scopedApproval === null
      ? null
      : presentation.scopedApproval.kind === "exec-policy"
        ? { type: "approve-similar" }
        : { type: "approve-session" };

  useEffect(() => {
    if (!pending || submission.disabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableInteractionTarget(event)) return;
      if (event.key === "Enter" && isInteractiveButtonTarget(event)) return;
      if (event.key === "Enter" && presentation.allowOnce) {
        event.preventDefault();
        void submission.submit({ type: "approve-once" });
      } else if (event.key === "Escape" && presentation.allowDeny) {
        event.preventDefault();
        void submission.submit({ type: "decline" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending, presentation.allowDeny, presentation.allowOnce, submission]);

  const card = useMemo(
    () =>
      projectApprovalBlockToValdi(block, {
        disabled: submission.disabled,
        submitting: submission.state === "submitting",
        error: submission.error,
      }),
    [block, submission.disabled, submission.error, submission.state],
  );
  return (
    <section
      className="thread-interaction-card thread-approval-request thread-interaction-card--valdi"
      data-approval-kind={block.approvalKind}
      data-interaction-kind="approval"
      data-state={block.state}
    >
      <ValdiSurface
        component={ChatInteractionSurface}
        style={{ width: "100%", height: "auto" }}
        viewModel={{
          touch,
          card,
          denyLabel: intl.formatMessage({ id: "chat.interaction.deny", defaultMessage: "Deny" }),
          onApprovalDecision: (decision) => {
            if (decision === "approve-once") {
              void submission.submit({ type: "approve-once" });
            } else if (decision === "approve-scoped" && scopedAction) {
              void submission.submit(scopedAction);
            } else if (decision === "approve-always") {
              void submission.submit({ type: "approve-always" });
            } else if (decision === "approve-network-host") {
              void submission.submit({ type: "approve-network-host" });
            } else if (decision === "decline") {
              void submission.submit({ type: "decline" });
            }
          },
        }}
      />
    </section>
  );
}

export function ValdiQuestionCard({ block }: { readonly block: Extract<TimelineBlock, { type: "question" }> }) {
  const intl = useIntl();
  const touch = useValdiInteractionTouch();
  const submission = useInteractionSubmission(block.requestId);
  const questionsJson = JSON.stringify(block.questions);
  const questions = useMemo<readonly UserInputQuestion[]>(() => JSON.parse(questionsJson), [questionsJson]);
  const [questionIndex, setQuestionIndex] = useInteractionDraftState("questionIndex", 0);
  const [drafts, setDrafts] = useInteractionDraftState<readonly UserInputQuestionDraft[]>("questions", () =>
    createUserInputQuestionDrafts(questions),
  );
  const question = questions[questionIndex] ?? questions[0];
  const draft = drafts[questionIndex];
  const isLastQuestion = questionIndex >= questions.length - 1;

  const submitDrafts = useCallback(
    (nextDrafts: readonly UserInputQuestionDraft[]) => {
      const answers = aggregateUserInputQuestionAnswers(questions, nextDrafts);
      if (block.method === "mcpServer/elicitation/request") {
        void submission.submit({ type: "answer", values: Object.values(answers).flat() });
        return;
      }
      void submission.submit({ type: "answer-questions", answers });
    },
    [block.method, questions, submission],
  );

  const completeCurrentQuestion = useCallback(
    (nextDrafts: readonly UserInputQuestionDraft[]) => {
      if (!isLastQuestion) {
        setQuestionIndex((current) => Math.min(current + 1, questions.length - 1));
        return;
      }
      submitDrafts(nextDrafts);
    },
    [isLastQuestion, questions.length, setQuestionIndex, submitDrafts],
  );

  const updateDraft = useCallback(
    (nextDraft: UserInputQuestionDraft): readonly UserInputQuestionDraft[] => {
      const nextDrafts = [...drafts];
      nextDrafts[questionIndex] = nextDraft;
      setDrafts(nextDrafts);
      return nextDrafts;
    },
    [drafts, questionIndex, setDrafts],
  );

  const selectOption = useCallback(
    (optionId: string, advance = true) => {
      if (!question) return;
      const nextDrafts = updateDraft(selectUserInputQuestionOption(question, draft, optionId));
      if (advance && !question.multiSelect) completeCurrentQuestion(nextDrafts);
    },
    [completeCurrentQuestion, draft, question, updateDraft],
  );

  const pending = block.state === "pending";
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (pending) cardRef.current?.focus();
  }, [pending, questions, block.requestId]);

  useEffect(() => {
    if (!pending || submission.disabled || !question) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const editable = isEditableInteractionTarget(event);
      if (editable) {
        const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
        const insideCard = cardRef.current !== null && path.includes(cardRef.current);
        if (!insideCard) return;
        if (event.key === "Escape") {
          event.preventDefault();
          void submission.submit({ type: "cancel" });
        } else if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          completeCurrentQuestion(drafts);
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        void submission.submit({ type: "cancel" });
        return;
      }
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && questions.length > 1) {
        event.preventDefault();
        setQuestionIndex((current) =>
          Math.max(0, Math.min(questions.length - 1, current + (event.key === "ArrowRight" ? 1 : -1))),
        );
        return;
      }
      if (event.key >= "1" && event.key <= "9") {
        const opt = question.options[Number(event.key) - 1];
        if (opt !== undefined) {
          event.preventDefault();
          selectOption(opt.id);
        }
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (question.options.length === 0) return;
        event.preventDefault();
        const curIdx = Math.max(
          0,
          question.options.findIndex((o) => o.id === draft?.selectedOptionId),
        );
        const nextIdx = Math.max(
          0,
          Math.min(question.options.length - 1, curIdx + (event.key === "ArrowDown" ? 1 : -1)),
        );
        const opt = question.options[nextIdx];
        if (opt !== undefined && !question.multiSelect) {
          selectOption(opt.id, false);
        }
        return;
      }
      if (event.key === "Enter" && !isInteractiveButtonTarget(event)) {
        event.preventDefault();
        completeCurrentQuestion(drafts);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    completeCurrentQuestion,
    draft?.selectedOptionId,
    drafts,
    pending,
    question,
    questions.length,
    selectOption,
    setQuestionIndex,
    submission,
  ]);

  const card = useMemo(
    () =>
      projectQuestionBlockToValdi(block, {
        questionIndex,
        draft,
        disabled: submission.disabled,
        submitting: submission.state === "submitting",
        error: submission.error,
      }),
    [block, draft, questionIndex, submission.disabled, submission.error, submission.state],
  );

  if (!card || !question) return null;

  return (
    <section
      ref={cardRef}
      tabIndex={pending ? 0 : -1}
      className="thread-interaction-card thread-question-request thread-interaction-card--valdi"
      data-interaction-kind="question"
      data-state={block.state}
    >
      <ValdiSurface
        component={ChatInteractionSurface}
        style={{ width: "100%", height: "auto" }}
        viewModel={{
          touch,
          card,
          otherPlaceholder: intl.formatMessage({
            id: "chat.interaction.otherPlaceholder",
            defaultMessage: "Other…",
          }),
          onSelectQuestionOption: (optionId) => {
            selectOption(optionId);
          },
          onChangeQuestionOther: (value) => {
            updateDraft({
              ...(draft ?? { selectedOptionId: null, selectedOptionIds: [], freeformText: "" }),
              selectedOptionId: null,
              freeformText: value,
            });
          },
          onBackQuestion: () => setQuestionIndex((c) => Math.max(0, c - 1)),
          onSkipQuestion: () => void submission.submit({ type: "cancel" }),
          onSubmitQuestion: () => completeCurrentQuestion(drafts),
        }}
      />
    </section>
  );
}

export function ValdiOptionPickerCard({
  block,
}: {
  readonly block: Extract<TimelineBlock, { type: "option-picker" }>;
}) {
  const intl = useIntl();
  const touch = useValdiInteractionTouch();
  const submission = useInteractionSubmission(block.requestId);
  const [selectedOptions, setSelectedOptions] = useInteractionDraftState<readonly string[]>("options", []);
  const [freeformText, setFreeformText] = useInteractionDraftState("freeform", "");
  const trimmedFreeform = freeformText.trim();

  const reply = useCallback(
    (action: "submit" | "skip" | "dismiss") => {
      void submission.submit({
        type: "submit-option-picker",
        action,
        selectedOptions,
        freeformAnswer: trimmedFreeform.length > 0 ? trimmedFreeform : null,
      });
    },
    [selectedOptions, submission, trimmedFreeform],
  );

  const selectedSet = useMemo(() => new Set(selectedOptions), [selectedOptions]);
  const card = useMemo(
    () =>
      projectOptionPickerBlockToValdi(block, {
        selectedIds: selectedSet,
        allowOther: true,
        otherValue: freeformText,
        disabled: submission.disabled,
        submitting: submission.state === "submitting",
        error: submission.error,
      }),
    [block, freeformText, selectedSet, submission.disabled, submission.error, submission.state],
  );

  return (
    <section
      className="thread-interaction-card thread-option-picker thread-interaction-card--valdi"
      data-interaction-kind="option-picker"
      data-state={block.state}
    >
      <ValdiSurface
        component={ChatInteractionSurface}
        style={{ width: "100%", height: "auto" }}
        viewModel={{
          touch,
          card,
          otherPlaceholder: intl.formatMessage({
            id: "chat.interaction.otherPlaceholder",
            defaultMessage: "Other…",
          }),
          onSelectQuestionOption: (optionId) => {
            const matched = block.options.find((o) => o.id === optionId);
            const label = matched?.label ?? optionId;
            setSelectedOptions((current) =>
              current.includes(label)
                ? current.filter((c) => c !== label)
                : block.allowMultiple
                  ? [...current, label]
                  : [label],
            );
          },
          onChangeQuestionOther: (value) => setFreeformText(value),
          onSkipQuestion: () => reply("skip"),
          onSubmitQuestion: () => reply("submit"),
        }}
      />
    </section>
  );
}
