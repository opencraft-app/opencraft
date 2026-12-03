import { TouchContactScope } from "@opencraft/design-system-web/touch-contact";
import {
  TOUCH_INTERACTION_ATTRIBUTE,
  UI_DENSITY_ATTRIBUTE,
  isTouchInteraction,
  isTouchPresentation,
  isTouchTextEntry,
} from "@opencraft/design-system-web/input-presentation";
import { useOverlayPresentationActive } from "@opencraft/design-system-web/presentation-root";
import * as DropdownMenu from "@opencraft/design-system-web/dropdown-menu";
import { AttachmentIcon as Paperclip } from "@opencraft/design-system-web/action-icons";
import type {
  ComposerAttachmentCardItem,
  ComposerBufferSyncCommand,
  ComposerContextCardItem,
  ComposerContextChipItem,
  ComposerDictationViewModel,
  ComposerFocusCommand,
  ComposerInlineTokenSpan,
  ComposerLocalQueuedItem,
  ComposerPermissionItem,
  ComposerServerQueuedItem,
  ComposerSuggestionItem,
  ComposerSuggestionsViewModel,
  ComposerSurfaceProps,
  IconName,
} from "@opencraft/design-system-web/valdi";
import { encodeConversationRef, parseConversationRef } from "@opencraft/appserver-protocol/collaboration";
import { FormattedMessage, useIntl } from "@opencraft/i18n/react";
import {
  ComposerTextProjectionSession,
  composerDocumentToPlainText,
  composerTrailingControls,
  encodeComposerTarget,
  invertComposerFollowUpAction,
  isComposerDocumentEmpty,
  isSelectionInsideMultilineBlock,
  queryComposerTrigger,
  reasoningCapability,
  resolveComposerFollowUpAction,
  resolveModelSelection,
  resolveReasoningEffort,
  shouldSearchComposerCatalog,
  type ComposerAtomicInline,
  type ComposerController,
  type ComposerDocument,
  type ComposerFollowUpAction,
  type ComposerTriggerMatch,
  type SubmitIntent,
} from "@opencraft/composer-core";
import {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { attachmentPreviewSession } from "./attachment-preview-session";
import { useConversationReferences } from "./conversation-references";
import { resolveDictationKeyAction } from "./dictation-keyboard";
import type { ComposerPreviewImage } from "./image-attachment-preview";
import { modelChoiceFamilies } from "./model-choice-families";
import { modelEffortLabel } from "./model-choice-labels";
import { canSteerQueueItem } from "./queue-policy";
import {
  attachmentByteLabel,
  catalogSuggestion,
  compactModelLabel,
  displayPermissionDescription,
  displayPermissionLabel,
  filesFromTransfer,
  formatSelectionLabel,
  hasPermissionProfileChoices,
  localCommandSuggestions,
  permissionModeFromStoredValue,
  permissionModeMessages,
  readableModelIdentifier,
  type ComposerAgentModelGroup,
  type ComposerModelOption,
  type ComposerQueuedSubmissionContent,
  type ComposerReasoningEffortOption,
  type OpenCraftComposerHandle,
  type OpenCraftComposerProps,
  type Suggestion,
} from "./composer-editor";
import {
  postValdiHaptic,
  useComposerDarkMode,
  useComposerTouchDensity,
  useValdiModelPickerModel,
  useValdiWebModule,
} from "./composer-model-menu";

const ImageAttachmentPreview = /* @__PURE__ */ lazy(() =>
  import("./image-attachment-preview").then((module) => ({ default: module.ImageAttachmentPreview })),
);

type ValdiChatWebModule = typeof import("@opencraft/design-system-web/valdi-chat");
let cachedValdiChatModule: ValdiChatWebModule | null = null;
let pendingValdiChatImport: Promise<ValdiChatWebModule> | null = null;

function preloadValdiChatModule(): Promise<ValdiChatWebModule> {
  if (cachedValdiChatModule) return Promise.resolve(cachedValdiChatModule);
  if (!pendingValdiChatImport) {
    pendingValdiChatImport = import("@opencraft/design-system-web/valdi-chat").then((mod) => {
      cachedValdiChatModule = mod;
      return mod;
    });
  }
  return pendingValdiChatImport;
}

function useValdiChatWebModule(enabled: boolean): ValdiChatWebModule | null {
  const [mod, setMod] = useState<ValdiChatWebModule | null>(() => cachedValdiChatModule);
  useEffect(() => {
    if (!enabled || mod) return;
    let cancelled = false;
    void preloadValdiChatModule().then((loaded) => {
      if (!cancelled) setMod(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, mod]);
  return cachedValdiChatModule ?? mod;
}

function useTouchTextEntryActive(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => {};
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [UI_DENSITY_ATTRIBUTE, TOUCH_INTERACTION_ATTRIBUTE],
    });
    return () => observer.disconnect();
  }, []);
  const getSnapshot = useCallback(
    () => (typeof document === "undefined" ? false : isTouchTextEntry(document)),
    [],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

function isEventFromValdiInput(
  event: { nativeEvent?: Event; target: EventTarget | null },
  stackRoot?: HTMLElement | null,
): boolean {
  const raw = event.nativeEvent ?? (event as unknown as Event);
  if (typeof raw.composedPath === "function") {
    const path = raw.composedPath();
    if (
      path.some(
        (node) =>
          node instanceof Element &&
          (node.classList.contains("oc-valdi-composer-input") ||
            node.getAttribute("contenteditable") === "plaintext-only" ||
            node.getAttribute("contenteditable") === "true"),
      )
    ) {
      return true;
    }
  }
  const inputEl = findValdiInputElement(stackRoot ?? null);
  if (inputEl && raw.target instanceof Element && raw.target.shadowRoot?.contains(inputEl)) {
    const active = raw.target.shadowRoot.activeElement;
    if (!active || active === inputEl) return true;
  }
  return false;
}

function extractDataUrlImagesFromHtml(html: string): File[] {
  if (!html || !html.includes("data:image/")) return [];
  const out: File[] = [];
  const regex = /<img\b[^>]*?\bsrc=["'](data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+))["']/giu;
  let match: RegExpExecArray | null;
  let idx = 1;
  while ((match = regex.exec(html)) !== null && out.length < 8) {
    const subtype = match[2]!.toLowerCase();
    const b64 = match[3]!.replace(/\s+/gu, "");
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      const ext = subtype === "jpeg" ? "jpg" : subtype;
      const mime = `image/${subtype === "jpg" ? "jpeg" : subtype}`;
      out.push(new File([bytes], `pasted-image-${idx++}.${ext}`, { type: mime }));
    } catch {
      // Ignore malformed data URLs
    }
  }
  return out;
}

function findValdiInputElement(container: HTMLElement | null): HTMLElement | null {
  if (!container) return null;
  const host = container.querySelector<HTMLElement>("[data-valdi-surface] > div");
  const shadow = host?.shadowRoot;
  return shadow?.querySelector<HTMLElement>(".oc-valdi-composer-input") ?? null;
}

export function suggestionIconName(suggestion: Suggestion): IconName {
  if (suggestion.kind === "command") return "lightning";
  if (suggestion.kind === "skill") return "sparkle";
  if (suggestion.metadata?.mentionKind === "thread") return "chat";
  if (suggestion.metadata?.mentionKind === "agent") return "bot";
  if (suggestion.metadata?.mentionKind === "person") return "user";
  return "file";
}

export function suggestionToAtomicInline(suggestion: Suggestion): ComposerAtomicInline {
  if (suggestion.kind === "command") {
    return {
      type: "command",
      name: suggestion.label,
      ...(typeof suggestion.uri === "string" ? { uri: suggestion.uri } : {}),
      ...(suggestion.metadata ? { metadata: suggestion.metadata } : {}),
    };
  }
  if (suggestion.kind === "skill") {
    return {
      type: "resource",
      id: suggestion.id,
      uri: typeof suggestion.uri === "string" ? suggestion.uri : `skill://${suggestion.id}`,
      title: suggestion.label,
      resourceKind: "skill",
      ...(suggestion.metadata ? { metadata: suggestion.metadata } : {}),
    };
  }
  const rawKind = suggestion.metadata?.mentionKind;
  const mentionKind =
    rawKind === "thread" || rawKind === "agent" || rawKind === "person" ? rawKind : "generic";
  return {
    type: "mention",
    id: suggestion.id,
    label: suggestion.label,
    mentionKind,
    ...(typeof suggestion.uri === "string" ? { uri: suggestion.uri } : {}),
    ...(suggestion.metadata ? { metadata: suggestion.metadata } : {}),
  };
}

/**
 * Native-capable Valdi Composer adapter sharing 100% of `@opencraft/composer-core`
 * (`ComposerController`, `ComposerDocument`, `SubmitIntent`, and queue/model semantics)
 * with `OpenCraftComposer`.
 */
export const ValdiOpenCraftComposer = /* @__PURE__ */ forwardRef<
  OpenCraftComposerHandle,
  OpenCraftComposerProps
>(
  function ValdiOpenCraftComposer(
    {
      controller,
      presentation = "workbench",
      chromeHeader,
      replyBanner,
      onCancelReply,
      attachedContent,
      floatingContent,
      addMenuContent,
      shortcutCommands,
      leadingEntryActions,
      entryActions,
      endActions,
      navigationActions,
      catalog,
      mentionSuggestionsEnabled = true,
      mentionTarget,
      isStreaming: sourceIsStreaming,
      isRecovering = false,
      isUnstable = false,
      isStopping = false,
      disabled = false,
      portalContainer,
      submissionDisabled = false,
      placeholder: suppliedPlaceholder,
      placeholderPending = false,
      sendLabel,
      selectionCatalog,
      resolveAgentCycleShortcut,
      modelSelectionPolicy = "user",
      modelDisplayOnly = false,
      effectiveSelections,
      executionTarget,
      defaultFollowUpAction: preferredFollowUpAction = "queue",
      availableFollowUpActions,
      queuedSubmissions = [],
      loadQueuedImage,
      onRetryLocalQueuedSubmission,
      onWithdrawQueuedSubmission,
      awaitSubmission = false,
      supportsQueuedSteer = false,
      onUpdateQueuedSubmission,
      onDeleteQueuedSubmission,
      onRetryUnconfirmedSteer,
      onReorderQueuedSubmissions,
      onSteerQueuedSubmission,
      onResumeQueuedSubmissions,
      onResolveAttachment,
      attachmentsEnabled = true,
      onRemoveAttachment,
      onSubmit,
      onCancel,
    },
    forwardedRef,
  ) {
    const intl = useIntl();
    const dark = useComposerDarkMode();
    const touch = useComposerTouchDensity();
    const touchTextEntry = useTouchTextEntryActive();
    const valdiMod = useValdiChatWebModule(true);
    const [fileDragOver, setFileDragOver] = useState(false);

    const admittedFollowUpAction = resolveComposerFollowUpAction(
      preferredFollowUpAction,
      availableFollowUpActions,
    );
    const defaultFollowUpAction = admittedFollowUpAction ?? preferredFollowUpAction;
    const handoffActive = useSyncExternalStore(
      controller.subscribe,
      () => controller.getSnapshot().draft.handoff !== undefined,
      () => false,
    );
    const isStreaming = sourceIsStreaming && !handoffActive;
    const placeholder =
      suppliedPlaceholder ??
      intl.formatMessage({
        id: "chat.companionFollowupPlaceholder",
        defaultMessage: "Tell me what you'd like to do next",
        description: "Follow-up composer placeholder",
      });

    const stackRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const addMenuAnchorRef = useRef<HTMLButtonElement>(null);
    const afterAddMenuCloseRef = useRef<(() => void) | null>(null);
    const mountedControllerRef = useRef<ComposerController | null>(controller);
    mountedControllerRef.current = controller;

    // Stateful text-projection session per Controller
    const sessionHolderRef = useRef<{
      controller: ComposerController;
      session: ComposerTextProjectionSession;
    } | null>(null);
    if (sessionHolderRef.current === null || sessionHolderRef.current.controller !== controller) {
      const snap = controller.getSnapshot();
      sessionHolderRef.current = {
        controller,
        session: new ComposerTextProjectionSession(snap.draft.id, snap.input.document),
      };
    }
    const projectionSession = sessionHolderRef.current.session;

    const composerSnapshot = useSyncExternalStore(
      controller.subscribe,
      controller.getSnapshot,
      controller.getSnapshot,
    );
    const attachmentSession = attachmentPreviewSession(controller);
    useSyncExternalStore(
      attachmentSession.subscribe,
      attachmentSession.getVersion,
      attachmentSession.getVersion,
    );
    const inputInteraction = useSyncExternalStore(
      controller.subscribeInputInteraction,
      controller.getInputInteractionSnapshot,
      controller.getInputInteractionSnapshot,
    );
    const voiceActive = inputInteraction !== null;
    const voiceActiveRef = useRef(voiceActive);
    voiceActiveRef.current = voiceActive;

    const [dictationLevel, setDictationLevel] = useState(0);
    useEffect(() => {
      if (!inputInteraction || inputInteraction.phase !== "listening") {
        setDictationLevel(0);
        return;
      }
      return inputInteraction.audioLevels.subscribe((sample) => {
        if (Number.isFinite(sample) && sample >= 0 && sample <= 1) {
          setDictationLevel(sample);
        }
      });
    }, [inputInteraction]);

    // Imperative buffer & focus sequence counters for Valdi `<textview>`
    const seqCounterRef = useRef(0);
    const [bufferSync, setBufferSync] = useState<ComposerBufferSyncCommand | undefined>(undefined);
    const [focusRequest, setFocusRequest] = useState<ComposerFocusCommand | undefined>(undefined);
    const suggestionListId = useId();
    const [projectionRevision, setProjectionRevision] = useState(0);

    const requestBufferSync = useCallback((text: string, selection: readonly [number, number]) => {
      const seq = ++seqCounterRef.current;
      setBufferSync({ seq, text, selection });
      setProjectionRevision((v) => v + 1);
    }, []);

    const requestEditorFocus = useCallback(
      (focused: boolean) => {
        const seq = ++seqCounterRef.current;
        setFocusRequest({ seq, focused });
        if (focused) {
          setBufferSync({
            seq,
            text: projectionSession.displayText,
            selection: projectionSession.selection,
          });
        }
        const domEl = findValdiInputElement(stackRef.current);
        if (domEl) {
          if (focused) {
            domEl.focus({ preventScroll: true });
            const [sStart, sEnd] = projectionSession.selection;
            const doc = domEl.ownerDocument;
            const sel = doc.getSelection?.();
            const textNode = domEl.firstChild;
            if (sel && typeof sel.setBaseAndExtent === "function" && textNode) {
              const maxLen = textNode.textContent?.length ?? 0;
              try {
                sel.setBaseAndExtent(
                  textNode,
                  Math.min(sStart, maxLen),
                  textNode,
                  Math.min(sEnd, maxLen),
                );
              } catch {
                /* JSDOM fallback handled by bufferSync */
              }
            }
          } else {
            domEl.blur();
          }
        }
      },
      [projectionSession],
    );

    const conversationReferences = useConversationReferences();
    const conversationReferencesRef = useRef(conversationReferences);
    conversationReferencesRef.current = conversationReferences;

    const suggestionQueryRef = useRef<ComposerTriggerMatch | null>(null);
    const dismissedSuggestionRef = useRef<ComposerTriggerMatch | null>(null);
    const filteredSuggestionsRef = useRef<readonly Suggestion[]>([]);
    const suggestionLoadingRef = useRef(false);
    const selectedSuggestionRef = useRef(0);
    const composingRef = useRef(false);
    const [composing, setComposing] = useState(false);

    const [suggestionQuery, setSuggestionQuery] = useState<ComposerTriggerMatch | null>(null);
    const [selectedSuggestion, setSelectedSuggestion] = useState(0);
    const [catalogRetry, setCatalogRetry] = useState(0);
    const [catalogRevision, setCatalogRevision] = useState(0);
    const [referenceResult, setReferenceResult] = useState<{
      key: string;
      port: typeof conversationReferences;
      controller: ComposerController;
      items: readonly Suggestion[];
      error: boolean;
    } | null>(null);
    const [catalogResult, setCatalogResult] = useState<{
      readonly key: string;
      readonly catalog: NonNullable<OpenCraftComposerProps["catalog"]>;
      readonly controller: ComposerController;
      readonly items: readonly Suggestion[];
      readonly phase: "loading" | "ready" | "error";
      readonly error: string | null;
    } | null>(null);

    const pendingSubmissionRef = useRef<{
      readonly controller: ComposerController;
      readonly draftId: string;
      readonly token: symbol;
    } | null>(null);
    const pendingQueueSteerRef = useRef<{
      readonly controller: ComposerController;
      readonly token: symbol;
    } | null>(null);
    const queueEditOriginRef = useRef<ComposerQueuedSubmissionContent | null>(null);
    const [editingQueuedSubmissionId, setEditingQueuedSubmissionId] = useState<string | null>(null);

    const isStreamingRef = useRef(isStreaming);
    const defaultFollowUpActionRef = useRef(defaultFollowUpAction);
    const availableFollowUpActionsRef = useRef(availableFollowUpActions);
    const disabledRef = useRef(disabled);
    isStreamingRef.current = isStreaming;
    defaultFollowUpActionRef.current = defaultFollowUpAction;
    availableFollowUpActionsRef.current = availableFollowUpActions;
    disabledRef.current = disabled;

    useEffect(
      () =>
        catalog?.subscribeSkillsChanged?.(() => {
          if (suggestionQueryRef.current?.kind === "skill") {
            filteredSuggestionsRef.current = [];
            suggestionLoadingRef.current = true;
            selectedSuggestionRef.current = 0;
            setSelectedSuggestion(0);
          }
          setCatalogRevision((v) => v + 1);
        }),
      [catalog],
    );

    const [openPicker, setOpenPicker] = useState<"intelligence" | "permissions" | null>(null);
    const [addMenuOpen, setAddMenuOpen] = useState(false);
    const [webAddMenuOpen, setWebAddMenuOpen] = useState(false);
    const [agentCycleRequest, setAgentCycleRequest] = useState<{
      direction: -1 | 1;
      nonce: number;
    } | null>(null);
    const [editingController, setEditingController] = useState<ComposerController | null>(null);
    const editingActive = editingController === controller;
    const overlayPresentationActive = useOverlayPresentationActive();
    const [compactOverlay, setCompactOverlay] = useState(false);

    useLayoutEffect(() => {
      const overlayContent =
        stackRef.current?.closest<HTMLElement>(".thread-composer-overlay__content") ?? null;
      if (!overlayContent) {
        setCompactOverlay(false);
        return;
      }
      const syncDensity = () => {
        setCompactOverlay(overlayContent.getAttribute("data-density") === "compact");
      };
      syncDensity();
      const observer = new MutationObserver(syncDensity);
      observer.observe(overlayContent, { attributes: true, attributeFilter: ["data-density"] });
      return () => observer.disconnect();
    }, []);

    const closeAllOverlays = useCallback(() => {
      setOpenPicker(null);
      setAddMenuOpen(false);
      setWebAddMenuOpen(false);
    }, []);

    useEffect(() => {
      if (openPicker !== "intelligence") setAgentCycleRequest(null);
    }, [openPicker]);

    useLayoutEffect(() => {
      if (voiceActive) closeAllOverlays();
    }, [voiceActive, closeAllOverlays]);

    useEffect(() => {
      if (openPicker === null && !addMenuOpen) return;
      const dismissOnBlur = () => {
        setOpenPicker(null);
        setAddMenuOpen(false);
      };
      const handlePointerDown = (event: PointerEvent) => {
        const path = typeof event.composedPath === "function" ? event.composedPath() : [];
        const insidePopoverOrTrigger = path.some(
          (node) =>
            node instanceof Element &&
            (node.classList.contains("oc-composer-popover") ||
              node.id === "oc-composer-model-trigger" ||
              node.id === "oc-composer-permissions-trigger" ||
              node.id === "oc-composer-add"),
        );
        if (!insidePopoverOrTrigger) {
          setOpenPicker(null);
          setAddMenuOpen(false);
        }
      };
      const doc = stackRef.current?.ownerDocument ?? document;
      window.addEventListener("blur", dismissOnBlur);
      doc.addEventListener("pointerdown", handlePointerDown, true);
      return () => {
        window.removeEventListener("blur", dismissOnBlur);
        doc.removeEventListener("pointerdown", handlePointerDown, true);
      };
    }, [openPicker, addMenuOpen]);

    useLayoutEffect(() => {
      if (!overlayPresentationActive || openPicker !== null || addMenuOpen || webAddMenuOpen) return;
      if (!editingActive) return;
      const root = stackRef.current;
      if (!root) return;
      const doc = root.ownerDocument;
      let frame = 0;
      const settle = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const submittingBlur =
            pendingSubmissionRef.current?.controller === controller && doc.activeElement === doc.body;
          if (!submittingBlur && !root.contains(doc.activeElement)) {
            setEditingController((current) => (current === controller ? null : current));
          }
        });
      };
      doc.addEventListener("focusin", settle);
      doc.addEventListener("focusout", settle);
      return () => {
        cancelAnimationFrame(frame);
        doc.removeEventListener("focusin", settle);
        doc.removeEventListener("focusout", settle);
      };
    }, [controller, editingActive, openPicker, addMenuOpen, webAddMenuOpen, overlayPresentationActive]);

    const memberMentions = mentionTarget === "person";
    const agentMentions = mentionTarget === "agent" || memberMentions;

    const dismissSuggestions = useCallback(() => {
      dismissedSuggestionRef.current = suggestionQueryRef.current;
      suggestionQueryRef.current = null;
      filteredSuggestionsRef.current = [];
      setSuggestionQuery(null);
    }, []);

    const syncSuggestions = useCallback(() => {
      if (composingRef.current) return;
      const candidate = queryComposerTrigger(
        projectionSession.projection,
        projectionSession.selection,
      );
      const dismissed = dismissedSuggestionRef.current;
      const isDismissed =
        candidate !== null &&
        dismissed !== null &&
        candidate.kind === dismissed.kind &&
        candidate.from === dismissed.from &&
        candidate.to === dismissed.to &&
        candidate.query === dismissed.query;
      if (!isDismissed) dismissedSuggestionRef.current = null;
      const next =
        isDismissed ||
        (candidate?.kind === "mention" &&
          !mentionSuggestionsEnabled &&
          !conversationReferencesRef.current)
          ? null
          : candidate;
      const previous = suggestionQueryRef.current;
      if (
        next?.kind === previous?.kind &&
        next?.query === previous?.query &&
        next?.from === previous?.from &&
        next?.to === previous?.to
      ) {
        return;
      }
      filteredSuggestionsRef.current = [];
      suggestionLoadingRef.current =
        next?.kind === "skill" || (agentMentions && next?.kind === "mention");
      suggestionQueryRef.current = next;
      selectedSuggestionRef.current = 0;
      setSuggestionQuery(next);
      setSelectedSuggestion(0);
    }, [agentMentions, mentionSuggestionsEnabled, projectionSession]);

    // Sync external Controller draft changes (including Web -> Valdi live switching!)
    useLayoutEffect(() => {
      const changed = projectionSession.syncExternalDraft(
        composerSnapshot.draft.id,
        composerSnapshot.input.document,
      );
      if (changed) {
        requestBufferSync(projectionSession.displayText, projectionSession.selection);
        syncSuggestions();
      }
      controller.settleTransientTextContinuation();
    }, [
      composerSnapshot.draft.id,
      composerSnapshot.input.document,
      composerSnapshot.draft.lifecycle.phase,
      controller,
      projectionSession,
      requestBufferSync,
      syncSuggestions,
    ]);

    // Sync initial mount suggestions
    useLayoutEffect(() => {
      syncSuggestions();
    }, [controller, syncSuggestions]);

    const attachments = composerSnapshot.input.attachments;
    const contextChips = composerSnapshot.draft.context.filter(
      (reference) => reference.visible && reference.metadata?.chip === true,
    );
    const draftId = composerSnapshot.draft.id;

    const [imagePreview, setImagePreview] = useState<{
      draftId: string;
      attachmentId: string;
    } | null>(null);
    useEffect(() => {
      setImagePreview(null);
    }, [controller, draftId]);
    const [effortLayerArmed, setEffortLayerArmed] = useState(false);
    useEffect(() => {
      setEffortLayerArmed(false);
    }, [draftId]);

    const previewImages: ComposerPreviewImage[] = attachments.flatMap((attachment) => {
      if (!attachment.mimeType.startsWith("image/")) return [];
      const source =
        attachmentSession.previewUrl(draftId, attachment.id) ??
        (attachment.uri !== null && /^data:image\//iu.test(attachment.uri) ? attachment.uri : null);
      return source === null ? [] : [{ id: attachment.id, name: attachment.name, source }];
    });
    const selectedPreview =
      imagePreview?.draftId === draftId &&
      previewImages.some((image) => image.id === imagePreview.attachmentId)
        ? imagePreview
        : null;

    // Model & permission resolution (exact parity with OpenCraftComposer)
    const catalogModels = selectionCatalog?.models ?? [];
    const catalogPermissions = selectionCatalog?.permissionProfiles ?? [];
    const showPermissionPicker = hasPermissionProfileChoices(catalogPermissions);
    const newThreadDefaultPermission = catalogPermissions.find(
      (permission) => permission.mode === "full" && !permission.disabled,
    )?.value;

    useLayoutEffect(() => {
      const draft = controller.getSnapshot().draft;
      if (
        draft.target.type !== "new-thread" ||
        draft.selections.permissionProfile !== undefined ||
        newThreadDefaultPermission === undefined
      ) {
        return;
      }
      controller.dispatch({
        type: "set-selections",
        patch: { permissionProfile: newThreadDefaultPermission },
      });
    }, [controller, composerSnapshot.draft.id, composerSnapshot.draft.target.type, newThreadDefaultPermission]);

    const catalogDefaultModel = resolveModelSelection(catalogModels, undefined);
    const existingConversation =
      composerSnapshot.draft.target.type !== "new-thread" && !composerSnapshot.draft.handoff;
    const selectedModelValue = modelDisplayOnly
      ? (effectiveSelections?.model ?? null)
      : modelSelectionPolicy === "host-default"
        ? (catalogDefaultModel?.value ?? null)
        : (composerSnapshot.draft.selections.model ??
          effectiveSelections?.model ??
          (existingConversation ? null : catalogDefaultModel?.value) ??
          null);
    const modelUnavailable =
      !existingConversation &&
      selectedModelValue !== null &&
      !catalogModels.some(
        (model) => model.value === selectedModelValue || model.id === selectedModelValue,
      );
    const modelSelectionBlocked =
      !existingConversation &&
      selectionCatalog !== undefined &&
      !modelDisplayOnly &&
      modelSelectionPolicy === "user" &&
      (selectedModelValue === null || modelUnavailable);
    const selectedModel =
      selectedModelValue === null && existingConversation
        ? null
        : resolveModelSelection(catalogModels, selectedModelValue);
    const displayModel =
      selectedModel ??
      (selectedModelValue === null
        ? null
        : resolveModelSelection(selectionCatalog?.displayModels ?? [], selectedModelValue));
    const effectiveEffort =
      composerSnapshot.draft.selections.model === undefined ||
      composerSnapshot.draft.selections.model === effectiveSelections?.model
        ? effectiveSelections?.effort
        : undefined;
    const requestedEffort = composerSnapshot.draft.selections.effort ?? effectiveEffort;
    const displayEffortValue = existingConversation ? (requestedEffort ?? null) : undefined;
    const selectedEffortValue = selectedModel?.policyRestrictedEfforts?.includes(
      requestedEffort ?? selectedModel.defaultEffort ?? "",
    )
      ? (requestedEffort ?? selectedModel.defaultEffort)
      : existingConversation && requestedEffort == null
        ? null
        : selectedModel
          ? (resolveReasoningEffort(
              reasoningCapability(
                selectedModel.efforts.map((e) => e.value),
                selectedModel.efforts.some((e) => e.value === selectedModel.defaultEffort)
                  ? selectedModel.defaultEffort
                  : null,
              ),
              requestedEffort,
            ) ?? null)
          : null;
    const requestedServiceTier =
      composerSnapshot.draft.selections.serviceTier !== undefined
        ? composerSnapshot.draft.selections.serviceTier
        : effectiveSelections?.serviceTier;
    const displayServiceTier = modelDisplayOnly
      ? effectiveSelections?.serviceTier
      : requestedServiceTier;
    const displayFast =
      modelDisplayOnly || existingConversation
        ? displayServiceTier === "fast" ||
          Boolean(
            displayModel?.serviceTiers?.some(
              (tier) => tier.id === displayServiceTier && tier.name.toLowerCase() === "fast",
            ),
          )
        : undefined;
    const selectedServiceTier = selectedModel?.serviceTiers?.some(
      (tier) => tier.id === requestedServiceTier,
    )
      ? (requestedServiceTier ?? null)
      : null;

    const effectivePermissionValue = effectiveSelections?.permissionProfile ?? null;
    const effectiveDisplayPermissionValue =
      effectivePermissionValue === null
        ? null
        : (catalogPermissions.find(
            (permission) => permission.nativeProfileId === effectivePermissionValue,
          )?.value ?? effectivePermissionValue);
    const requestedPermissionValue =
      composerSnapshot.draft.selections.permissionProfile ?? effectivePermissionValue;
    const selectedPermissionValue =
      requestedPermissionValue === null
        ? null
        : (catalogPermissions.find(
            (permission) => permission.nativeProfileId === requestedPermissionValue,
          )?.value ?? requestedPermissionValue);
    const selectedPermission =
      catalogPermissions.find((permission) => permission.value === selectedPermissionValue) ?? null;

    const selectModel = useCallback(
      (model: ComposerModelOption) => {
        if (modelSelectionPolicy === "session") {
          controller.dispatch({
            type: "set-selections",
            patch: { model: model.value, effort: undefined },
          });
          return;
        }
        const supportsCurrentEffort =
          selectedEffortValue !== null &&
          model.efforts.some((effort) => effort.value === selectedEffortValue);
        const effort = resolveReasoningEffort(
          reasoningCapability(
            model.efforts.map((candidate) => candidate.value),
            model.efforts.some((e) => e.value === model.defaultEffort) ? model.defaultEffort : null,
          ),
          supportsCurrentEffort ? selectedEffortValue : undefined,
        );
        const serviceTier = model.serviceTiers?.some((tier) => tier.id === requestedServiceTier)
          ? (requestedServiceTier ?? null)
          : null;
        controller.dispatch({
          type: "set-selections",
          patch: {
            model: model.value,
            effort,
            ...(modelSelectionPolicy === "user" ? { serviceTier } : {}),
          },
        });
        selectionCatalog?.onRememberModelDefaults?.({
          model: model.value,
          effort: effort ?? null,
          serviceTier,
        });
      },
      [controller, modelSelectionPolicy, requestedServiceTier, selectedEffortValue, selectionCatalog],
    );

    const selectEffort = useCallback(
      (effort: ComposerReasoningEffortOption) => {
        controller.dispatch({
          type: "set-selections",
          patch: {
            effort: effort.value,
            ...(modelSelectionPolicy === "user" && selectedModel !== null
              ? { model: selectedModel.value, serviceTier: selectedServiceTier }
              : {}),
          },
        });
        if (selectedModel !== null) {
          selectionCatalog?.onRememberModelDefaults?.({
            model: selectedModel.value,
            effort: effort.value,
            serviceTier: selectedServiceTier,
          });
        }
      },
      [controller, modelSelectionPolicy, selectedModel, selectedServiceTier, selectionCatalog],
    );

    const selectServiceTier = useCallback(
      (serviceTier: string | null) => {
        if (selectedModel === null) return;
        controller.dispatch({
          type: "set-selections",
          patch: {
            model: selectedModel.value,
            effort: selectedEffortValue ?? undefined,
            serviceTier,
          },
        });
        selectionCatalog?.onRememberModelDefaults?.({
          model: selectedModel.value,
          effort: selectedEffortValue,
          serviceTier,
        });
      },
      [controller, selectedEffortValue, selectedModel, selectionCatalog],
    );

    const selectPermission = useCallback(
      (permissionProfile: string | null) => {
        controller.dispatch({
          type: "set-selections",
          patch: { permissionProfile },
        });
        setOpenPicker(null);
      },
      [controller],
    );

    const agentSelectionEpoch = useRef(0);
    const [switchingAgentId, setSwitchingAgentId] = useState<string | null>(null);
    const [agentSelectionError, setAgentSelectionError] = useState<{
      id: string;
      message: string;
    } | null>(null);

    const selectAgentModel = useCallback(
      async (group: ComposerAgentModelGroup, model: ComposerModelOption) => {
        const epoch = ++agentSelectionEpoch.current;
        setSwitchingAgentId(group.id);
        setAgentSelectionError(null);
        try {
          const result = await group.select(model);
          if (
            epoch === agentSelectionEpoch.current &&
            mountedControllerRef.current === controller &&
            result?.selection !== "handled" &&
            group.active
          ) {
            selectModel(model);
          }
        } catch (error) {
          if (epoch === agentSelectionEpoch.current) {
            setAgentSelectionError({
              id: group.id,
              message: error instanceof Error ? error.message : String(error),
            });
          }
        } finally {
          if (epoch === agentSelectionEpoch.current) setSwitchingAgentId(null);
        }
      },
      [controller, selectModel],
    );

    useEffect(() => {
      if (
        !resolveAgentCycleShortcut ||
        disabled ||
        modelDisplayOnly ||
        modelSelectionPolicy !== "user"
      ) {
        return;
      }
      const handleAgentCycle = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        const direction = resolveAgentCycleShortcut(event);
        if (direction === 0) return;
        const path = event.composedPath();
        if (
          path.some(
            (target) =>
              target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"]'),
          )
        ) {
          return;
        }
        if (
          voiceActiveRef.current ||
          (document.activeElement instanceof Element &&
            document.activeElement.closest("[inert]") !== null)
        ) {
          return;
        }
        if (openPicker !== "intelligence") {
          if (openPicker !== null || addMenuOpen || webAddMenuOpen) return;
          const stack = stackRef.current;
          if (!stack || document.activeElement === null || !stack.contains(document.activeElement)) {
            return;
          }
        }
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (openPicker !== "intelligence") selectionCatalog?.onModelMenuOpen?.();
        setOpenPicker("intelligence");
        setAgentCycleRequest((current) => ({ direction, nonce: (current?.nonce ?? 0) + 1 }));
      };
      window.addEventListener("keydown", handleAgentCycle, true);
      return () => window.removeEventListener("keydown", handleAgentCycle, true);
    }, [
      resolveAgentCycleShortcut,
      openPicker,
      addMenuOpen,
      webAddMenuOpen,
      disabled,
      modelDisplayOnly,
      modelSelectionPolicy,
      selectionCatalog,
    ]);

    const manageModels =
      selectionCatalog?.agentGroups?.find((group) => group.active)?.manage ??
      selectionCatalog?.onConfigureModels;

    const modelPicker = useValdiModelPickerModel({
      open: openPicker === "intelligence",
      catalog: selectionCatalog,
      selected: selectedModelValue,
      onSelect: (model, group) => {
        if (group) void selectAgentModel(group, model);
        else selectModel(model);
      },
      effort: existingConversation ? (displayEffortValue ?? null) : selectedEffortValue,
      onEffortChange: (value) => {
        const effort = selectedModel?.efforts.find((candidate) => candidate.value === value);
        if (effort) selectEffort(effort);
      },
      serviceTier: selectedServiceTier,
      onServiceTierChange: selectServiceTier,
      switchingAgentId,
      agentSelectionError,
      onConfigure: manageModels,
      agentCycleRequest: openPicker === "intelligence" ? agentCycleRequest : null,
      preferEffortLayer: existingConversation || effortLayerArmed,
      onEffortLayerArmed: () => setEffortLayerArmed(true),
      sessionOnly: modelSelectionPolicy === "session",
      onRequestClose: () => setOpenPicker(null),
    });

    const pickerLayer = modelPicker.viewModel?.layer ?? null;
    useEffect(() => {
      if (valdiMod === null || openPicker === null) return;
      if (openPicker === "intelligence" && modelPicker.delegatedToNativeSheet) return;
      const root = stackRef.current;
      if (!root) return;
      const doc = root.ownerDocument;
      if (isTouchInteraction(doc) || isTouchPresentation(doc)) return;
      const frame = requestAnimationFrame(() => {
        const host = root.querySelector<HTMLElement>("[data-valdi-surface] > div");
        const sr = host?.shadowRoot;
        if (!sr) return;
        const selector =
          openPicker === "permissions"
            ? '#oc-valdi-permissions-menu [aria-pressed="true"], #oc-valdi-permissions-menu [role="button"]:not([aria-disabled="true"])'
            : pickerLayer === "effort"
              ? '#oc-valdi-model-popover .oc-segment-option[aria-checked="true"], #oc-valdi-model-popover .oc-segment-option'
              : '#oc-valdi-model-popover input#oc-model-search, #oc-valdi-model-popover .oc-model-choice-row:not([aria-disabled="true"])';
        sr.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    }, [valdiMod, openPicker, modelPicker.delegatedToNativeSheet, pickerLayer]);

    // Catalog & reference search (exact parity with OpenCraftComposer)
    const catalogQueryKind =
      suggestionQuery?.kind === "skill" || suggestionQuery?.kind === "mention"
        ? suggestionQuery.kind
        : null;
    const catalogQueryText =
      catalogQueryKind === null ? "" : (suggestionQuery?.query.trim() ?? "");
    const catalogTargetKey = encodeComposerTarget(composerSnapshot.draft.target);
    const catalogModel =
      catalogQueryKind === "skill" && !existingConversation
        ? (selectedModelValue ?? undefined)
        : undefined;
    const catalogSearchActive =
      !composing &&
      catalogQueryKind !== null &&
      ((agentMentions && catalogQueryKind === "mention") ||
        shouldSearchComposerCatalog(catalogQueryKind, catalogQueryText));
    const catalogRequestKey = JSON.stringify([
      catalogTargetKey,
      catalogModel,
      catalogQueryKind,
      catalogQueryText,
      catalogRetry,
      catalogQueryKind === "skill" ? catalogRevision : 0,
    ]);
    const referencesActive =
      !composing &&
      catalogQueryKind === "mention" &&
      !agentMentions &&
      conversationReferences !== null;
    const currentReferences =
      referenceResult?.key === catalogRequestKey &&
      referenceResult.port === conversationReferences &&
      referenceResult.controller === controller
        ? referenceResult
        : null;
    const referencesLoading = referencesActive && currentReferences === null;
    const referenceSuggestions = referencesActive ? (currentReferences?.items ?? []) : [];
    const currentCatalogResult =
      catalogResult?.key === catalogRequestKey &&
      catalogResult.catalog === catalog &&
      catalogResult.controller === controller
        ? catalogResult
        : null;
    const catalogSuggestions =
      currentCatalogResult?.phase === "ready" ? currentCatalogResult.items : [];
    const catalogLoading =
      catalogSearchActive &&
      catalog !== undefined &&
      (currentCatalogResult === null || currentCatalogResult.phase === "loading");
    const catalogError = !catalogSearchActive
      ? null
      : catalog === undefined
        ? "No catalog is available for this Host"
        : (currentCatalogResult?.error ?? null);

    const commandSuggestions: readonly Suggestion[] =
      shortcutCommands?.map((command) => ({
        id: `cmd-${command.name}`,
        kind: "command",
        label: command.name,
        detail: command.description,
        submitOnSelect: command.submitOnSelect,
      })) ?? localCommandSuggestions;

    const filteredSuggestions =
      suggestionQuery == null
        ? []
        : suggestionQuery.kind === "command"
          ? commandSuggestions.filter((suggestion) =>
              suggestion.label.toLowerCase().includes(suggestionQuery.query.toLowerCase()),
            )
          : [...referenceSuggestions, ...(catalogSearchActive ? catalogSuggestions : [])];

    const previousSelectedId =
      filteredSuggestionsRef.current[selectedSuggestionRef.current]?.id;
    const preservedSelection =
      previousSelectedId === undefined
        ? -1
        : filteredSuggestions.findIndex((item) => item.id === previousSelectedId);
    filteredSuggestionsRef.current = filteredSuggestions;
    suggestionLoadingRef.current = catalogLoading || referencesLoading;

    useLayoutEffect(() => {
      if (preservedSelection >= 0 && preservedSelection !== selectedSuggestionRef.current) {
        selectedSuggestionRef.current = preservedSelection;
        setSelectedSuggestion(preservedSelection);
      }
    }, [preservedSelection]);

    useEffect(() => {
      if (catalog === undefined || catalogQueryKind === null || !catalogSearchActive) {
        setCatalogResult(null);
        return;
      }
      const abortController = new AbortController();
      let active = true;
      const owner = { key: catalogRequestKey, catalog, controller };
      setCatalogResult({ ...owner, items: [], phase: "loading", error: null });
      const timer = setTimeout(
        () => {
          if (abortController.signal.aborted) return;
          void Promise.resolve()
            .then(() =>
              catalog.search(
                {
                  kind: catalogQueryKind,
                  query: catalogQueryText,
                  target: composerSnapshot.draft.target,
                  model: catalogModel,
                  limit: catalogQueryKind === "skill" ? Number.MAX_SAFE_INTEGER : 50,
                },
                abortController.signal,
              ),
            )
            .then(
              (entries) => {
                if (!active) return;
                setCatalogResult({
                  ...owner,
                  items: entries.map(catalogSuggestion),
                  phase: "ready",
                  error: null,
                });
              },
              (error: unknown) => {
                if (!active || abortController.signal.aborted) return;
                setCatalogResult({
                  ...owner,
                  items: [],
                  phase: "error",
                  error: error instanceof Error ? error.message : String(error),
                });
              },
            );
        },
        catalogQueryKind === "mention" && !agentMentions ? 180 : 0,
      );
      return () => {
        active = false;
        clearTimeout(timer);
        abortController.abort();
      };
    }, [
      catalog,
      controller,
      catalogQueryKind,
      catalogQueryText,
      catalogTargetKey,
      catalogModel,
      catalogSearchActive,
      catalogRequestKey,
      agentMentions,
      composerSnapshot.draft.target,
    ]);

    useEffect(() => {
      if (!referencesActive || !conversationReferences) {
        setReferenceResult(null);
        return;
      }
      const abort = new AbortController();
      const owner = { key: catalogRequestKey, port: conversationReferences, controller };
      const timer = setTimeout(
        () => {
          if (abort.signal.aborted) return;
          void conversationReferences
            .search(
              {
                kind: "mention",
                query: catalogQueryText,
                target: composerSnapshot.draft.target,
                limit: catalogQueryText ? 20 : 8,
              },
              abort.signal,
            )
            .then(
              (items) => {
                if (!abort.signal.aborted) {
                  setReferenceResult({
                    ...owner,
                    items: items.map(catalogSuggestion),
                    error: false,
                  });
                }
              },
              () => {
                if (!abort.signal.aborted) {
                  setReferenceResult({ ...owner, items: [], error: true });
                }
              },
            );
        },
        catalogQueryText ? 180 : 0,
      );
      return () => {
        clearTimeout(timer);
        abort.abort();
      };
    }, [
      referencesActive,
      conversationReferences,
      controller,
      catalogRequestKey,
      catalogQueryText,
      catalogTargetKey,
      composerSnapshot.draft.target,
    ]);

    const showSuggestions =
      !voiceActive &&
      suggestionQuery !== null &&
      (filteredSuggestions.length > 0 ||
        suggestionQuery.kind === "mention" ||
        suggestionQuery.kind === "skill");

    useEffect(() => {
      if (openPicker === null && !addMenuOpen && !showSuggestions) return;
      const doc = stackRef.current?.ownerDocument ?? document;
      const handleOutsidePointerDown = (event: PointerEvent) => {
        const root = stackRef.current;
        if (!root) return;
        const path = typeof event.composedPath === "function" ? event.composedPath() : [];
        const host = root.querySelector<HTMLElement>("[data-valdi-surface] > div");
        const sr = host?.shadowRoot ?? null;
        const inShadowElement = (id: string) => {
          const el = sr?.getElementById(id);
          return Boolean(
            el && (path.includes(el) || (event.target instanceof Node && el.contains(event.target))),
          );
        };
        if (openPicker !== null || addMenuOpen) {
          const keepOverlay =
            inShadowElement("oc-valdi-model-popover") ||
            inShadowElement("oc-composer-model-trigger") ||
            inShadowElement("oc-valdi-permissions-menu") ||
            inShadowElement("oc-composer-permissions-trigger") ||
            inShadowElement("oc-valdi-add-menu") ||
            inShadowElement("oc-composer-add");
          if (!keepOverlay) {
            setOpenPicker(null);
            setAddMenuOpen(false);
          }
        }
        if (showSuggestions) {
          const insideRoot =
            path.includes(root) || (event.target instanceof Node && root.contains(event.target));
          const insideSuggestions = inShadowElement("oc-valdi-composer-suggestions");
          const insideInput =
            inShadowElement("oc-valdi-composer-input") || inShadowElement("oc-composer-mention-btn");
          if (!insideSuggestions && (!insideRoot || !insideInput)) {
            dismissSuggestions();
          }
        }
      };
      const handleOverlayEscape = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        if (openPicker === null && !addMenuOpen) return;
        event.preventDefault();
        event.stopPropagation();
        setOpenPicker(null);
        setAddMenuOpen(false);
        requestEditorFocus(true);
      };
      doc.addEventListener("pointerdown", handleOutsidePointerDown, true);
      window.addEventListener("keydown", handleOverlayEscape, true);
      return () => {
        doc.removeEventListener("pointerdown", handleOutsidePointerDown, true);
        window.removeEventListener("keydown", handleOverlayEscape, true);
      };
    }, [openPicker, addMenuOpen, showSuggestions, dismissSuggestions, requestEditorFocus]);

    useEffect(() => {
      if (
        suggestionQuery?.kind === "skill" &&
        catalogSearchActive &&
        !catalogLoading &&
        catalogError === null &&
        filteredSuggestions.length === 0 &&
        suggestionQuery.query.trim().length > 0 &&
        /\s/u.test(suggestionQuery.query)
      ) {
        dismissSuggestions();
      }
    }, [
      suggestionQuery,
      catalogSearchActive,
      catalogLoading,
      catalogError,
      filteredSuggestions.length,
      dismissSuggestions,
    ]);

    // Attachments & queue custody
    const onResolveAttachmentRef = useRef(onResolveAttachment);
    onResolveAttachmentRef.current = onResolveAttachment;

    const appendFiles = useCallback(
      (files: File[]) => {
        if (
          !attachmentsEnabled ||
          files.length === 0 ||
          disabledRef.current ||
          mountedControllerRef.current !== controller
        ) {
          return;
        }
        attachmentSession.addFiles(files, onResolveAttachmentRef.current);
        requestEditorFocus(true);
      },
      [attachmentSession, attachmentsEnabled, controller, requestEditorFocus],
    );

    const openAttachmentPicker = useCallback(() => {
      if (!attachmentsEnabled || disabledRef.current) return;
      fileInputRef.current?.click();
    }, [attachmentsEnabled]);

    const removeAttachment = useCallback(
      (id: string) => {
        const attachment = controller
          .getSnapshot()
          .draft.attachments.find((candidate) => candidate.id === id);
        attachmentSession.remove(controller.getSnapshot().draft.id, id);
        controller.dispatch({ type: "remove-attachment", id });
        if (attachment !== undefined) {
          void Promise.resolve(onRemoveAttachment?.(attachment)).catch(() => undefined);
        }
      },
      [attachmentSession, controller, onRemoveAttachment],
    );

    const replaceComposerContent = useCallback(
      (content: ComposerQueuedSubmissionContent) => {
        controller.dispatch({ type: "replace-content", ...content });
      },
      [controller],
    );

    const withdrawLocalMessage = useCallback(
      async (id: string) => {
        const item = queuedSubmissions.find((row) => row.id === id);
        if (
          !item ||
          !onWithdrawQueuedSubmission ||
          !["local-waiting", "local-failed"].includes(item.deliveryState ?? "")
        ) {
          return;
        }
        const active = await controller.restoreQueuedContent(item.editableContent, () =>
          onWithdrawQueuedSubmission(id),
        );
        if (active && mountedControllerRef.current === controller) controller.focus();
      },
      [controller, queuedSubmissions, onWithdrawQueuedSubmission],
    );

    const localQueuedMessages = queuedSubmissions.filter((item) =>
      item.deliveryState?.startsWith("local-"),
    );
    const serverQueuedMessages = queuedSubmissions.filter(
      (item) => !item.deliveryState?.startsWith("local-"),
    );
    const canWithdrawLocalMessage =
      isComposerDocumentEmpty(composerSnapshot.draft.document) &&
      composerSnapshot.draft.attachments.length === 0 &&
      composerSnapshot.draft.context.length === 0 &&
      composerSnapshot.draft.lifecycle.phase !== "submitting" &&
      inputInteraction === null;

    const finishQueueEdit = useCallback(() => {
      queueEditOriginRef.current = null;
      setEditingQueuedSubmissionId(null);
    }, []);

    const cancelQueueEdit = useCallback(() => {
      const origin = queueEditOriginRef.current;
      if (origin !== null) replaceComposerContent(origin);
      finishQueueEdit();
      queueMicrotask(() => controller.focus());
    }, [controller, finishQueueEdit, replaceComposerContent]);

    const beginQueueEdit = useCallback(
      (id: string) => {
        const item = queuedSubmissions.find((submission) => submission.id === id);
        if (item === undefined) return;
        if (editingQueuedSubmissionId !== null && editingQueuedSubmissionId !== id) return;
        if (
          !item.actionable ||
          (pendingSubmissionRef.current?.controller === controller &&
            pendingSubmissionRef.current.draftId === controller.getSnapshot().draft.id)
        ) {
          return;
        }
        if (editingQueuedSubmissionId === null) {
          const current = controller.getSnapshot().draft;
          queueEditOriginRef.current = {
            document: current.document,
            attachments: current.attachments,
            context: current.context,
          };
        }
        replaceComposerContent(item.editableContent);
        setEditingQueuedSubmissionId(item.id);
        queueMicrotask(() => controller.focus());
      },
      [controller, editingQueuedSubmissionId, queuedSubmissions, replaceComposerContent],
    );

    useEffect(() => {
      if (
        editingQueuedSubmissionId !== null &&
        !queuedSubmissions.some((item) => item.id === editingQueuedSubmissionId)
      ) {
        cancelQueueEdit();
      }
    }, [cancelQueueEdit, editingQueuedSubmissionId, queuedSubmissions]);

    const clear = useCallback(() => {
      controller.dispatch({ type: "clear" });
      finishQueueEdit();
    }, [controller, finishQueueEdit]);

    // Submission settlement (exact parity with OpenCraftComposer)
    const submitActionRef = useRef<
      (
        followUpActionOverride?: ComposerFollowUpAction,
        dictationFinished?: boolean,
        consumeSelectedCommand?: boolean,
      ) => Promise<void>
    >(async () => {});

    const submit = useCallback(
      async (
        followUpActionOverride?: ComposerFollowUpAction,
        dictationFinished = false,
        consumeSelectedCommand = false,
      ) => {
        const dictation = controller.getInputInteractionSnapshot();
        if (!dictationFinished && dictation !== null) {
          if (
            dictation.phase !== "listening" ||
            disabled ||
            submissionDisabled ||
            modelSelectionBlocked ||
            composerSnapshot.hasProcessingAssets
          ) {
            return;
          }
          const activeDraftId = controller.getSnapshot().draft.id;
          const committed = await dictation.finish();
          if (
            committed &&
            mountedControllerRef.current === controller &&
            controller.getSnapshot().draft.id === activeDraftId &&
            controller.getInputInteractionSnapshot() === null
          ) {
            await submitActionRef.current(followUpActionOverride, true);
          }
          return;
        }

        if (
          mountedControllerRef.current !== controller ||
          disabled ||
          submissionDisabled ||
          modelSelectionBlocked ||
          !controller.getSnapshot().canSubmit ||
          (pendingSubmissionRef.current?.controller === controller &&
            pendingSubmissionRef.current.draftId === controller.getSnapshot().draft.id)
        ) {
          return;
        }

        controller.dispatch({
          type: "set-document",
          document: projectionSession.projection.document,
        });

        if (
          isStreaming &&
          !controller.getSnapshot().draft.handoff &&
          (admittedFollowUpAction === null ||
            (followUpActionOverride !== undefined &&
              availableFollowUpActions?.includes(followUpActionOverride) === false))
        ) {
          return;
        }

        let intent: SubmitIntent;
        try {
          intent = controller.createSubmitIntent();
          if (modelDisplayOnly) {
            const { model: _m, effort: _e, serviceTier: _s, ...selections } = intent.selections;
            intent = { ...intent, selections };
          }
          if (
            !modelDisplayOnly &&
            selectedModelValue !== null &&
            !isStreaming &&
            editingQueuedSubmissionId === null &&
            (modelSelectionPolicy !== "session" || intent.selections.model !== undefined)
          ) {
            intent = {
              ...intent,
              selections: {
                ...intent.selections,
                model: selectedModel?.value ?? selectedModelValue,
                ...(modelSelectionPolicy === "user" && requestedServiceTier !== undefined
                  ? { serviceTier: selectedModel ? selectedServiceTier : requestedServiceTier }
                  : {}),
                ...(selectedModel && (!existingConversation || requestedEffort != null)
                  ? {
                      effort: selectedModel.policyRestrictedEfforts?.includes(
                        intent.selections.effort ??
                          effectiveEffort ??
                          selectedModel.defaultEffort ??
                          "",
                      )
                        ? (intent.selections.effort ??
                          effectiveEffort ??
                          selectedModel.defaultEffort ??
                          undefined)
                        : resolveReasoningEffort(
                            reasoningCapability(
                              selectedModel.efforts.map((e) => e.value),
                              selectedModel.efforts.some(
                                (e) => e.value === selectedModel.defaultEffort,
                              )
                                ? selectedModel.defaultEffort
                                : null,
                            ),
                            intent.selections.effort ?? effectiveEffort,
                          ),
                    }
                  : {}),
              },
            };
          }
        } catch {
          return;
        }

        const submittedDraftId = controller.getSnapshot().draft.id;
        let consumedDocument: ComposerDocument | null = null;
        const restoreSelectedCommand = () => {
          const draft = controller.getSnapshot().draft;
          if (
            consumeSelectedCommand &&
            draft.id === submittedDraftId &&
            encodeComposerTarget(draft.target) === encodeComposerTarget(intent.target) &&
            draft.document === consumedDocument &&
            draft.attachments.length === 0 &&
            draft.context.length === 0
          ) {
            controller.dispatch({ type: "set-document", document: intent.document });
          }
        };

        const submissionToken = Symbol("composer-valdi-submission");
        pendingSubmissionRef.current = {
          controller,
          draftId: submittedDraftId,
          token: submissionToken,
        };
        setEditingController(controller);
        controller.dispatch({ type: "set-lifecycle", phase: "submitting" });
        if (consumeSelectedCommand) {
          consumedDocument = controller.getSnapshot().draft.document;
        }

        try {
          if (editingQueuedSubmissionId !== null && onUpdateQueuedSubmission === undefined) {
            throw new Error("Queued message editing is unavailable");
          }
          const followUpAction =
            isStreaming && !intent.handoff
              ? (followUpActionOverride ?? defaultFollowUpAction)
              : null;
          const submission =
            editingQueuedSubmissionId === null
              ? onSubmit(intent, { followUpAction })
              : onUpdateQueuedSubmission?.(editingQueuedSubmissionId, intent);

          if (
            editingQueuedSubmissionId === null &&
            followUpAction !== null &&
            !awaitSubmission &&
            !consumeSelectedCommand &&
            submission !== false
          ) {
            controller.settleSubmission(
              submittedDraftId,
              intent,
              submission && typeof submission === "object" && "status" in submission
                ? submission
                : { status: "accepted" },
            );
            finishQueueEdit();
            void Promise.resolve(submission).catch(() => undefined);
            return;
          }

          const accepted = await submission;
          if (!consumeSelectedCommand) {
            const ownsVisibleDraft = controller.getSnapshot().draft.id === submittedDraftId;
            controller.settleSubmission(
              submittedDraftId,
              intent,
              typeof accepted === "object"
                ? accepted
                : { status: accepted === false ? "rejected" : "accepted" },
            );
            if (accepted !== false && ownsVisibleDraft) finishQueueEdit();
            return;
          }

          if (
            accepted !== false &&
            (!consumeSelectedCommand ||
              (controller.getSnapshot().draft.id === submittedDraftId &&
                controller.getSnapshot().draft.document === consumedDocument)) &&
            encodeComposerTarget(controller.getSnapshot().draft.target) ===
              encodeComposerTarget(intent.target)
          ) {
            clear();
          } else {
            restoreSelectedCommand();
            controller.dispatch({ type: "set-lifecycle", phase: "editing" });
          }
        } catch (error) {
          restoreSelectedCommand();
          const message = error instanceof Error ? error.message : String(error);
          if (!consumeSelectedCommand) {
            controller.settleSubmission(submittedDraftId, intent, {
              status: "failed",
              error: message,
            });
          } else if (controller.getSnapshot().draft.id === submittedDraftId) {
            controller.dispatch({ type: "set-lifecycle", phase: "failed", error: message });
          }
        } finally {
          const stillOwnsSubmission =
            pendingSubmissionRef.current?.controller === controller &&
            pendingSubmissionRef.current.token === submissionToken;
          if (stillOwnsSubmission) {
            pendingSubmissionRef.current = null;
            requestAnimationFrame(() => {
              if (
                disabledRef.current ||
                encodeComposerTarget(controller.getSnapshot().draft.target) !==
                  encodeComposerTarget(intent.target)
              ) {
                return;
              }
              const doc = stackRef.current?.ownerDocument;
              const activeElement = doc?.activeElement ?? null;
              if (
                activeElement !== null &&
                activeElement !== doc?.body &&
                !stackRef.current?.contains(activeElement)
              ) {
                return;
              }
              controller.focus();
            });
          }
        }
      },
      [
        admittedFollowUpAction,
        availableFollowUpActions,
        awaitSubmission,
        clear,
        composerSnapshot.hasProcessingAssets,
        controller,
        defaultFollowUpAction,
        disabled,
        editingQueuedSubmissionId,
        effectiveEffort,
        existingConversation,
        finishQueueEdit,
        isStreaming,
        modelDisplayOnly,
        modelSelectionBlocked,
        modelSelectionPolicy,
        onSubmit,
        onUpdateQueuedSubmission,
        projectionSession,
        requestedEffort,
        requestedServiceTier,
        selectedModel,
        selectedModelValue,
        selectedServiceTier,
        submissionDisabled,
      ],
    );
    submitActionRef.current = submit;

    const steerQueueItem = useCallback(
      async (id: string) => {
        if (!onSteerQueuedSubmission || pendingQueueSteerRef.current?.controller === controller) {
          return;
        }
        const token = Symbol("valdi-queue-steer");
        pendingQueueSteerRef.current = { controller, token };
        try {
          await onSteerQueuedSubmission(id);
          if (mountedControllerRef.current === controller && id === editingQueuedSubmissionId) {
            cancelQueueEdit();
          }
        } finally {
          if (pendingQueueSteerRef.current?.token === token) pendingQueueSteerRef.current = null;
        }
      },
      [cancelQueueEdit, controller, editingQueuedSubmissionId, onSteerQueuedSubmission],
    );

    const modifiedEnterActionRef = useRef<() => void>(() => {});
    modifiedEnterActionRef.current = () => {
      if (
        controller.getSnapshot().hasContent ||
        editingQueuedSubmissionId !== null ||
        controller.getInputInteractionSnapshot() !== null
      ) {
        void submitActionRef.current(
          isStreaming
            ? (resolveComposerFollowUpAction(
                invertComposerFollowUpAction(defaultFollowUpAction),
                availableFollowUpActions,
              ) ?? undefined)
            : undefined,
        );
        return;
      }
      const head = queuedSubmissions[0];
      if (
        defaultFollowUpAction !== "queue" ||
        disabled ||
        submissionDisabled ||
        !head ||
        !onSteerQueuedSubmission ||
        mountedControllerRef.current !== controller ||
        (pendingSubmissionRef.current?.controller === controller &&
          pendingSubmissionRef.current.draftId === controller.getSnapshot().draft.id) ||
        !canSteerQueueItem(head, isStreaming, supportsQueuedSteer)
      ) {
        return;
      }
      void steerQueueItem(head.id).catch(() => undefined);
    };

    useEffect(() => {
      if (inputInteraction === null) return;
      const handleDictationKey = (event: KeyboardEvent) => {
        const fromEditor = stackRef.current !== null && isEventFromValdiInput(event, stackRef.current);
        const action = resolveDictationKeyAction(event, fromEditor);
        if (action === null) return;
        event.preventDefault();
        event.stopPropagation();
        if (action === "cancel") {
          inputInteraction.cancel();
        } else {
          void submitActionRef.current(
            isStreamingRef.current && (event.metaKey || event.ctrlKey)
              ? (resolveComposerFollowUpAction(
                  invertComposerFollowUpAction(defaultFollowUpActionRef.current),
                  availableFollowUpActionsRef.current,
                ) ?? undefined)
              : undefined,
          );
        }
      };
      window.addEventListener("keydown", handleDictationKey, true);
      return () => window.removeEventListener("keydown", handleDictationKey, true);
    }, [inputInteraction]);

    const insertSuggestion = useCallback(
      (suggestion: Suggestion) => {
        const query = suggestionQueryRef.current;
        const isCurrentSuggestion =
          suggestion.kind === "command"
            ? filteredSuggestionsRef.current.some(
                (entry) =>
                  entry.kind === "command" &&
                  entry.id === suggestion.id &&
                  entry.label === suggestion.label,
              )
            : filteredSuggestionsRef.current.includes(suggestion);
        if (query == null || composingRef.current || !isCurrentSuggestion) return;

        const actualQuery = queryComposerTrigger(
          projectionSession.projection,
          projectionSession.selection,
        );
        if (
          actualQuery?.kind !== query.kind ||
          actualQuery.from !== query.from ||
          actualQuery.to !== query.to ||
          actualQuery.query !== query.query
        ) {
          return;
        }

        const draft = controller.getSnapshot().draft;
        if (suggestion.kind === "command" && suggestion.submitOnSelect) {
          const replaced = projectionSession.applyUserTextEdit(
            projectionSession.projection.text.slice(0, query.from) +
              `/${suggestion.label}` +
              projectionSession.projection.text.slice(query.to),
            [query.from + suggestion.label.length + 1, query.from + suggestion.label.length + 1],
          );
          if (
            replaced.projection.document.blocks.length === 1 &&
            replaced.projection.document.blocks[0]?.type === "paragraph" &&
            composerDocumentToPlainText(replaced.projection.document).trim() ===
              `/${suggestion.label}` &&
            draft.attachments.length === 0 &&
            draft.context.length === 0
          ) {
            controller.dispatch({ type: "set-document", document: replaced.projection.document });
            requestBufferSync(replaced.projection.text, replaced.selection);
            dismissSuggestions();
            void submitActionRef.current(undefined, false, true);
            return;
          }
        }

        const atomicInline = suggestionToAtomicInline(suggestion);
        const inserted = projectionSession.insertAtomicInline(
          atomicInline,
          [query.from, query.to],
          { trailingSpace: true },
        );
        controller.dispatch({ type: "set-document", document: inserted.projection.document });
        requestBufferSync(inserted.projection.text, inserted.selection);
        syncSuggestions();
        requestEditorFocus(true);
      },
      [controller, dismissSuggestions, projectionSession, requestBufferSync, requestEditorFocus, syncSuggestions],
    );

    const moveSuggestion = useCallback((delta: number) => {
      if (suggestionQueryRef.current === null || composingRef.current) return false;
      const count = filteredSuggestionsRef.current.length;
      if (count === 0) return false;
      selectedSuggestionRef.current = (selectedSuggestionRef.current + delta + count) % count;
      setSelectedSuggestion(selectedSuggestionRef.current);
      return true;
    }, []);

    // Register View port with ComposerController
    useLayoutEffect(() => {
      let transientGeneration = 0;
      return controller.registerView({
        focus: () => requestEditorFocus(true),
        blur: () => requestEditorFocus(false),
        insertText: (text) => {
          if (text.length === 0 || disabledRef.current || voiceActiveRef.current) return;
          const res = projectionSession.insertText(text);
          controller.dispatch({ type: "set-document", document: res.projection.document });
          requestBufferSync(res.projection.text, res.selection);
          syncSuggestions();
          requestEditorFocus(true);
        },
        insertMention: (mention) => {
          if (
            disabledRef.current ||
            voiceActiveRef.current ||
            composingRef.current ||
            controller.getSnapshot().draft.lifecycle.phase === "submitting"
          ) {
            return false;
          }
          const duplicate = projectionSession.projection.atomicSpans.some(
            (span) =>
              span.inline.type === "mention" &&
              (span.inline.id === mention.id ||
                (Boolean(mention.uri) && span.inline.uri === mention.uri)),
          );
          if (duplicate) {
            requestEditorFocus(true);
            return true;
          }
          const [, end] = projectionSession.selection;
          const res = projectionSession.insertAtomicInline(mention, [end, end], {
            trailingSpace: true,
          });
          controller.dispatch({ type: "set-document", document: res.projection.document });
          requestBufferSync(res.projection.text, res.selection);
          syncSuggestions();
          requestEditorFocus(true);
          return true;
        },
        appendQuote: (text) => {
          if (
            disabledRef.current ||
            voiceActiveRef.current ||
            composingRef.current ||
            controller.getSnapshot().draft.lifecycle.phase === "submitting"
          ) {
            return false;
          }
          const res = projectionSession.appendQuote(text);
          controller.dispatch({ type: "set-document", document: res.projection.document });
          requestBufferSync(res.projection.text, res.selection);
          syncSuggestions();
          requestEditorFocus(true);
          return true;
        },
        beginTransientTextInput: () => {
          const generation = ++transientGeneration;
          const sessionHandle = projectionSession.beginTransientInput();
          let closed = false;
          const ownsSession = () =>
            !closed &&
            transientGeneration === generation &&
            mountedControllerRef.current === controller;
          return {
            update(text: string) {
              if (!ownsSession()) return;
              sessionHandle.update(text);
              requestBufferSync(projectionSession.displayText, projectionSession.selection);
            },
            commit(text: string, policy: "selection" | "append" = "selection") {
              if (!ownsSession() || text.length === 0) return false;
              closed = true;
              const committed = sessionHandle.commit(text, policy);
              if (!committed.rewroteBuffer) return false;
              controller.dispatch({
                type: "set-document",
                document: committed.projection.document,
              });
              requestBufferSync(committed.projection.text, committed.selection);
              syncSuggestions();
              requestEditorFocus(true);
              return true;
            },
            cancel() {
              if (!ownsSession()) return;
              closed = true;
              sessionHandle.cancel();
              requestBufferSync(projectionSession.displayText, projectionSession.selection);
            },
          };
        },
        undo: () => {
          const res = projectionSession.undo();
          if (!res) return;
          controller.dispatch({ type: "set-document", document: res.projection.document });
          requestBufferSync(res.projection.text, res.selection);
          syncSuggestions();
        },
        redo: () => {
          const res = projectionSession.redo();
          if (!res) return;
          controller.dispatch({ type: "set-document", document: res.projection.document });
          requestBufferSync(res.projection.text, res.selection);
          syncSuggestions();
        },
      });
    }, [controller, projectionSession, requestBufferSync, requestEditorFocus, syncSuggestions]);

    useImperativeHandle(
      forwardedRef,
      () => ({
        beginImageEdit: () => {
          const resolve = onResolveAttachmentRef.current;
          if (disabledRef.current || !resolve) return null;
          const activeDraftId = controller.getSnapshot().draft.id;
          let completed = false;
          const current = () =>
            mountedControllerRef.current === controller &&
            !disabledRef.current &&
            onResolveAttachmentRef.current === resolve &&
            controller.getSnapshot().draft.id === activeDraftId;
          return {
            complete: (file) => {
              if (completed || !current()) return false;
              completed = attachmentSession.addImageToDraft(activeDraftId, file, resolve);
              return completed;
            },
            focus: () => {
              if (current()) requestEditorFocus(true);
            },
          };
        },
        focus: () => requestEditorFocus(true),
        clear,
        getDocument: () => projectionSession.projection.document,
        createSubmitIntent: () => controller.createSubmitIntent(),
      }),
      [attachmentSession, clear, controller, projectionSession, requestEditorFocus],
    );

    // Handle Valdi `<textview>` callbacks
    const handleTextChange = useCallback(
      (nextText: string, selStart: number, selEnd: number) => {
        if (
          disabledRef.current ||
          voiceActiveRef.current ||
          controller.getSnapshot().draft.lifecycle.phase === "submitting"
        ) {
          requestBufferSync(projectionSession.displayText, projectionSession.selection);
          return;
        }
        const edit = projectionSession.applyUserTextEdit(nextText, [selStart, selEnd]);
        controller.dispatch({ type: "set-document", document: edit.projection.document });
        if (edit.rewroteBuffer) {
          requestBufferSync(edit.projection.text, edit.selection);
        } else {
          setProjectionRevision((v) => v + 1);
        }
        syncSuggestions();
      },
      [controller, projectionSession, requestBufferSync, syncSuggestions],
    );

    const handleWillChangeSelection = useCallback(
      (selStart: number, selEnd: number) => {
        if (voiceActiveRef.current || controller.getSnapshot().draft.lifecycle.phase === "submitting") {
          return;
        }
        projectionSession.setSelection([selStart, selEnd]);
      },
      [controller, projectionSession],
    );

    const handleSelectionChange = useCallback(
      (selStart: number, selEnd: number) => {
        if (voiceActiveRef.current || controller.getSnapshot().draft.lifecycle.phase === "submitting") {
          return;
        }
        const prevMultiline = isSelectionInsideMultilineBlock(
          projectionSession.projection,
          projectionSession.selection,
        );
        projectionSession.setSelection([selStart, selEnd]);
        const nextMultiline = isSelectionInsideMultilineBlock(
          projectionSession.projection,
          projectionSession.selection,
        );
        if (prevMultiline !== nextMultiline) {
          setProjectionRevision((v) => v + 1);
        }
        syncSuggestions();
      },
      [controller, projectionSession, syncSuggestions],
    );

    const handleReturnSubmit = useCallback(() => {
      if (composingRef.current) return;
      const query = suggestionQueryRef.current;
      if (query != null) {
        const item = filteredSuggestionsRef.current[selectedSuggestionRef.current];
        if (item != null) {
          insertSuggestion(item);
          return;
        }
        if (suggestionLoadingRef.current || query.kind === "skill") return;
      }
      if (isSelectionInsideMultilineBlock(projectionSession.projection, projectionSession.selection)) {
        return;
      }
      void submitActionRef.current();
    }, [insertSuggestion, projectionSession]);

    // Display labels for footer & rails
    const displayFamily =
      modelSelectionPolicy === "user" && displayModel
        ? modelChoiceFamilies([displayModel])[0]
        : undefined;
    const encodedEffort = displayFamily?.variants[0]?.effort;
    const fallbackModelLabel =
      selectedModelValue === null ? null : readableModelIdentifier(selectedModelValue);
    const rawModelLabel =
      displayFamily?.label ??
      displayModel?.label ??
      (selectedModelValue === null
        ? intl.formatMessage({ id: "chat.model", defaultMessage: "Model" })
        : (fallbackModelLabel ??
          intl.formatMessage({
            id: "composer.model.unconfirmed",
            defaultMessage: "Model not confirmed",
          })));
    const compactSelectedModelLabel =
      displayModel?.agentLabel && !existingConversation
        ? `${displayModel.agentLabel} · ${compactModelLabel(rawModelLabel)}`
        : compactModelLabel(rawModelLabel);

    const candidateEffort =
      encodedEffort ??
      (modelDisplayOnly
        ? (effectiveSelections?.effort ?? null)
        : existingConversation
          ? displayEffortValue
          : selectedEffortValue);
    const effortIsDeclared =
      encodedEffort != null ||
      (candidateEffort != null &&
        (displayModel?.efforts.some((option) => option.value === candidateEffort) ?? false));
    const visibleEffortValue = modelDisplayOnly
      ? candidateEffort
      : effortIsDeclared
        ? candidateEffort
        : null;
    const selectedEffortObj =
      displayModel?.efforts.find((effort) => effort.value === visibleEffortValue) ??
      (visibleEffortValue == null
        ? null
        : {
            value: visibleEffortValue,
            label: formatSelectionLabel(visibleEffortValue),
            description: null,
          });
    const effortLabel =
      selectedEffortObj === null
        ? undefined
        : modelEffortLabel(intl, selectedEffortObj.value, selectedEffortObj.label);
    const reasoningLabel = intl.formatMessage({
      id: "chat.reasoning",
      defaultMessage: "Reasoning",
    });
    const namedModelLabel =
      displayModel?.agentLabel && !existingConversation
        ? `${displayModel.agentLabel} · ${rawModelLabel}`
        : rawModelLabel;
    const intelligenceLabel =
      visibleEffortValue != null && effortLabel
        ? `${namedModelLabel}, ${reasoningLabel}: ${effortLabel}`
        : namedModelLabel;

    const permissionsLabel = intl.formatMessage({
      id: "composer.permissions",
      defaultMessage: "Permissions",
    });
    const storedPermissionMode =
      selectedPermissionValue === null
        ? null
        : permissionModeFromStoredValue(selectedPermissionValue);
    const permissionUnconfirmed = intl.formatMessage({
      id: "composer.permissions.unconfirmed",
      defaultMessage: "Permission not confirmed",
    });
    const permissionSelectionLabel =
      selectedPermission != null
        ? displayPermissionLabel(selectedPermission, intl)
        : storedPermissionMode !== null
          ? intl.formatMessage(permissionModeMessages[storedPermissionMode])
          : selectedPermissionValue === null && !existingConversation
            ? permissionsLabel
            : permissionUnconfirmed;
    const permissionChangePending =
      composerSnapshot.draft.selections.permissionProfile != null &&
      selectedPermissionValue !== effectiveDisplayPermissionValue;
    const permissionTriggerTitle = permissionChangePending
      ? intl.formatMessage(
          composerSnapshot.draft.target.type === "new-thread"
            ? { id: "composer.permissions.onSend", defaultMessage: "{profile} · on send" }
            : { id: "composer.permissions.nextTurn", defaultMessage: "{profile} · next turn" },
          { profile: permissionSelectionLabel },
        )
      : permissionSelectionLabel;

    const trailingControls = composerTrailingControls({
      isResponseInProgress: isStreaming,
      canSubmit:
        !disabled &&
        !submissionDisabled &&
        !modelSelectionBlocked &&
        composerSnapshot.canSubmit,
      defaultFollowUpAction,
      availableFollowUpActions,
    });
    const primaryAction = trailingControls.primary ?? "stop";
    const stopLabel = intl.formatMessage(
      isStopping
        ? { id: "chat.stop.pending", defaultMessage: "Stopping response…" }
        : { id: "chat.stopResponse", defaultMessage: "Stop response" },
    );
    const primaryActionLabel =
      editingQueuedSubmissionId !== null
        ? intl.formatMessage({
            id: "chat.saveQueuedMessage",
            defaultMessage: "Save queued message",
          })
        : primaryAction === "stop"
          ? stopLabel
          : primaryAction === "queue"
            ? intl.formatMessage({ id: "chat.queueFollowUp", defaultMessage: "Queue follow-up" })
            : primaryAction === "steer"
              ? intl.formatMessage({
                  id: "chat.steerActiveResponse",
                  defaultMessage: "Steer active response",
                })
              : (sendLabel ??
                intl.formatMessage({ id: "chat.send", defaultMessage: "Send message" }));

    // Build Valdi view-model collections
    const localQueuedItems: readonly ComposerLocalQueuedItem[] = localQueuedMessages.map((item) => {
      const waiting = item.deliveryState === "local-waiting";
      const failed = item.deliveryState === "local-failed";
      return {
        id: item.id,
        preview: item.preview,
        statusLabel: item.pausedReason ?? undefined,
        canWithdraw: (waiting || failed) && Boolean(onWithdrawQueuedSubmission) && canWithdrawLocalMessage,
        withdrawLabel: intl.formatMessage({
          id: "chat.outbox.withdraw",
          defaultMessage: "Move back to input",
        }),
        canRetry: failed && Boolean(onRetryLocalQueuedSubmission),
        retryLabel: intl.formatMessage({ id: "chat.queue.retry", defaultMessage: "Retry" }),
        canCancel: (waiting || failed) && Boolean(onDeleteQueuedSubmission),
        cancelLabel: intl.formatMessage({
          id: "chat.outbox.cancel",
          defaultMessage: "Cancel sending",
        }),
      };
    });

    // Async file-backed image loading for server queue rows (exact parity with QueueImage in queue-tray.tsx)
    const pendingQueuedImageSourcesKey = useMemo(() => {
      const indirect = new Set<string>();
      for (const item of serverQueuedMessages) {
        const imgSources = item.editableContent.attachments
          .filter((att) => att.mimeType.startsWith("image/") && att.uri !== null)
          .map((att) => att.uri!)
          .slice(0, 3);
        for (const src of imgSources) {
          if (!/^(?:data:image\/|blob:|https?:\/\/)/iu.test(src)) {
            indirect.add(src);
          }
        }
      }
      return JSON.stringify([...indirect]);
    }, [serverQueuedMessages]);

    const [resolvedQueuedImages, setResolvedQueuedImages] = useState<Readonly<Record<string, string>>>({});
    useEffect(() => {
      const sources: string[] = JSON.parse(pendingQueuedImageSourcesKey);
      if (!loadQueuedImage || sources.length === 0) {
        setResolvedQueuedImages((prev) => (Object.keys(prev).length === 0 ? prev : {}));
        return;
      }
      const abortController = new AbortController();
      const releases: (() => void)[] = [];
      for (const source of sources) {
        void loadQueuedImage(source, abortController.signal)
          .then((result) => {
            if (abortController.signal.aborted) {
              result?.release?.();
              return;
            }
            if (result?.release) releases.push(result.release);
            if (result?.source) {
              setResolvedQueuedImages((prev) =>
                prev[source] === result.source ? prev : { ...prev, [source]: result.source },
              );
            }
          })
          .catch(() => undefined);
      }
      return () => {
        abortController.abort();
        for (const release of releases) release();
      };
    }, [loadQueuedImage, pendingQueuedImageSourcesKey]);

    // Unconfirmed steer retry state per queued item
    const [retryUnconfirmedState, setRetryUnconfirmedState] = useState<
      Readonly<Record<string, { readonly turnId: string; readonly busy: boolean; readonly failed: boolean }>>
    >({});

    const retryUnconfirmedQueuedItem = useCallback(
      (id: string) => {
        if (!onRetryUnconfirmedSteer) return;
        const target = serverQueuedMessages.find((item) => item.id === id);
        const turnId = target?.unconfirmedTargetTurnId;
        if (!turnId) return;
        const current = retryUnconfirmedState[id];
        if (current?.turnId === turnId && current.busy) return;
        setRetryUnconfirmedState((prev) => ({
          ...prev,
          [id]: { turnId, busy: true, failed: false },
        }));
        void Promise.resolve()
          .then(() => onRetryUnconfirmedSteer(id, turnId))
          .then(
            () => {
              setRetryUnconfirmedState((prev) => ({
                ...prev,
                [id]: { turnId, busy: false, failed: false },
              }));
            },
            () => {
              setRetryUnconfirmedState((prev) => ({
                ...prev,
                [id]: { turnId, busy: false, failed: true },
              }));
            },
          );
      },
      [onRetryUnconfirmedSteer, retryUnconfirmedState, serverQueuedMessages],
    );

    const moveQueuedItem = useCallback(
      (id: string, direction: -1 | 1) => {
        if (!onReorderQueuedSubmissions || serverQueuedMessages.length < 2) return;
        const idx = serverQueuedMessages.findIndex((item) => item.id === id);
        const targetIdx = idx + direction;
        if (idx < 0 || targetIdx < 0 || targetIdx >= serverQueuedMessages.length) return;
        const currentItem = serverQueuedMessages[idx]!;
        const neighbor = serverQueuedMessages[targetIdx]!;
        if (
          currentItem.reorderable === false ||
          !currentItem.actionable ||
          currentItem.operation !== "idle" ||
          neighbor.reorderable === false
        ) {
          return;
        }
        const ids = serverQueuedMessages.map((item) => item.id);
        const [moved] = ids.splice(idx, 1);
        ids.splice(targetIdx, 0, moved!);
        void onReorderQueuedSubmissions(ids).catch(() => undefined);
      },
      [onReorderQueuedSubmissions, serverQueuedMessages],
    );

    const reorderLabel = intl.formatMessage({
      id: "chat.queue.reorder",
      defaultMessage: "Reorder queued message",
    });

    const serverQueuedItems: readonly ComposerServerQueuedItem[] = serverQueuedMessages.map(
      (item, index) => {
        const imageSources = item.editableContent.attachments
          .filter((att) => att.mimeType.startsWith("image/") && att.uri !== null)
          .map((att) => att.uri!);
        const hasImages = item.editableContent.attachments.some((att) =>
          att.mimeType.startsWith("image/"),
        );
        const text =
          composerDocumentToPlainText(item.editableContent.document).trim() ||
          (hasImages ? "" : item.preview.trim());
        const nonImageFileNames = item.editableContent.attachments
          .filter((att) => !att.mimeType.startsWith("image/"))
          .map((att) => att.name);
        const preview =
          [...new Set([text, ...nonImageFileNames].filter(Boolean))].join(" ") ||
          (hasImages
            ? intl.formatMessage({ id: "chat.queue.images", defaultMessage: "Image attachment" })
            : intl.formatMessage({ id: "chat.queue.message", defaultMessage: "Queued message" }));

        const visibleSources = imageSources.slice(0, 3);
        const imageUrls = visibleSources.flatMap((src) => {
          if (/^(?:data:image\/|blob:|https?:\/\/)/iu.test(src)) return [src];
          const resolved = resolvedQueuedImages[src];
          return resolved ? [resolved] : [];
        });
        const hasUnresolvedImages = visibleSources.length > imageUrls.length;
        const extraImageCount = imageSources.length > 3 ? imageSources.length - 3 : undefined;

        const retryRecord =
          item.unconfirmedTargetTurnId &&
          retryUnconfirmedState[item.id]?.turnId === item.unconfirmedTargetTurnId
            ? retryUnconfirmedState[item.id]
            : undefined;
        const rowBusy = item.operation !== "idle" || Boolean(retryRecord?.busy);
        const deliveryStatusLabel = item.unconfirmedTargetTurnId
          ? rowBusy
            ? intl.formatMessage({ id: "chat.queue.retrying", defaultMessage: "Retrying…" })
            : retryRecord?.failed
              ? intl.formatMessage({
                  id: "chat.queue.retryFailed",
                  defaultMessage: "Could not retry",
                })
              : intl.formatMessage({
                  id: "chat.queue.deliveryUnconfirmed",
                  defaultMessage: "Delivery unconfirmed",
                })
          : undefined;

        const canReorderRow =
          Boolean(onReorderQueuedSubmissions) &&
          serverQueuedMessages.length > 1 &&
          item.reorderable !== false &&
          item.actionable &&
          !rowBusy &&
          item.id !== editingQueuedSubmissionId;

        const canAct =
          item.actionable &&
          !rowBusy &&
          (editingQueuedSubmissionId === null || item.id === editingQueuedSubmissionId);
        return {
          id: item.id,
          preview,
          senderLabel: item.sender?.name,
          imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
          extraImageCount,
          hasUnresolvedImages,
          deliveryStatusLabel,
          canRetryUnconfirmed:
            Boolean(item.unconfirmedTargetTurnId) &&
            item.retryable !== false &&
            Boolean(onRetryUnconfirmedSteer),
          retryUnconfirmedLabel: intl.formatMessage({
            id: "chat.queue.retry",
            defaultMessage: "Retry",
          }),
          retryBusy: rowBusy,
          canMoveUp: canReorderRow && index > 0 && serverQueuedMessages[index - 1]?.reorderable !== false,
          moveUpLabel: reorderLabel,
          canMoveDown:
            canReorderRow &&
            index + 1 < serverQueuedMessages.length &&
            serverQueuedMessages[index + 1]?.reorderable !== false,
          moveDownLabel: reorderLabel,
          editing: item.id === editingQueuedSubmissionId,
          editLabel: canAct
            ? intl.formatMessage({ id: "chat.queue.edit", defaultMessage: "Edit queued message" })
            : undefined,
          cancelEditLabel: intl.formatMessage({
            id: "chat.queue.cancelEdit",
            defaultMessage: "Cancel editing queued message",
          }),
          steerable:
            canSteerQueueItem(item, isStreaming, supportsQueuedSteer) &&
            !rowBusy &&
            (editingQueuedSubmissionId === null || item.id === editingQueuedSubmissionId),
          steerLabel: isStreaming
            ? intl.formatMessage({
                id: "chat.queue.steer",
                defaultMessage: "Steer with queued message",
              })
            : intl.formatMessage({
                id: "chat.queue.start",
                defaultMessage: "Start queued message",
              }),
          deletable:
            ((item.deletable ?? item.actionable) || Boolean(item.dismissible)) &&
            !rowBusy &&
            (editingQueuedSubmissionId === null || item.id === editingQueuedSubmissionId),
          deleteLabel: intl.formatMessage({
            id: "chat.queue.delete",
            defaultMessage: "Delete queued message",
          }),
        };
      },
    );

    const inlineSpans: readonly ComposerInlineTokenSpan[] = useMemo(() => {
      void projectionRevision;
      if (projectionSession.displayText !== projectionSession.projection.text) {
        return [];
      }
      return projectionSession.projection.atomicSpans.map((span) => ({
        start: span.start,
        end: span.end,
        kind:
          span.inline.type === "command"
            ? "command"
            : span.inline.type === "resource"
              ? "skill"
              : "mention",
        clickableUri:
          span.inline.type === "mention" &&
          span.inline.mentionKind === "thread" &&
          typeof span.inline.uri === "string" &&
          conversationReferences !== null
            ? span.inline.uri
            : undefined,
      }));
    }, [
      composerSnapshot.input.document,
      conversationReferences,
      projectionRevision,
      projectionSession,
    ]);

    const queuePausedReason =
      serverQueuedMessages.find((item) => !item.unconfirmedTargetTurnId && item.pausedReason)
        ?.pausedReason ?? null;
    const queueCanResume = serverQueuedMessages.some(
      (item) => item.actionable && item.pausedReason && item.resumable !== false,
    );

    const contextChipItems: readonly ComposerContextChipItem[] = contextChips.map((ref) => ({
      id: ref.id,
      badge: typeof ref.metadata?.badge === "string" ? ref.metadata.badge : undefined,
      title: ref.title,
      removeLabel: intl.formatMessage(
        { id: "composer.contextChip.remove", defaultMessage: "Remove {title}" },
        { title: ref.title },
      ),
    }));

    const contextCardItems: readonly ComposerContextCardItem[] = composerSnapshot.draft.context
      .filter((ref) => ref.visible && ref.metadata?.chip !== true)
      .map((ref) => ({
        id: ref.id,
        title: ref.title,
        subtitle: intl.formatMessage({
          id: "composer.context.reference",
          defaultMessage: "Reference context",
        }),
        removeLabel: intl.formatMessage(
          { id: "composer.context.remove", defaultMessage: "Remove context: {title}" },
          { title: ref.title },
        ),
      }));

    const handoffCard: ComposerContextCardItem | undefined = composerSnapshot.draft.handoff
      ? {
          id: "handoff",
          title: intl.formatMessage(
            { id: "composer.agentHandoff.reference", defaultMessage: "Continue from {thread}" },
            { thread: `@thread:${composerSnapshot.draft.handoff.sourceThreadId}` },
          ),
          subtitle: intl.formatMessage({
            id: "composer.agentHandoff.description",
            defaultMessage:
              "Your next message starts a new conversation with the selected Agent.",
          }),
          removeLabel: intl.formatMessage({
            id: "composer.agentHandoff.cancel",
            defaultMessage: "Cancel Agent handoff",
          }),
          disabled: composerSnapshot.draft.lifecycle.phase === "submitting",
        }
      : undefined;

    const attachmentCardItems: readonly ComposerAttachmentCardItem[] = attachments.map(
      (attachment) => {
        const isImage = attachment.mimeType.startsWith("image/");
        const workInError =
          attachment.metadata?.workInAttachmentError === "interrupted"
            ? intl.formatMessage({
                id: "workIn.attachmentInterrupted",
                defaultMessage: "Attachment processing was interrupted. Add it again.",
              })
            : attachment.metadata?.workInAttachmentError === "machine-changed"
              ? intl.formatMessage({
                  id: "workIn.attachmentOtherMachine",
                  defaultMessage:
                    "This file is on the previous machine. Add it on this machine.",
                })
              : null;
        const previewUrl =
          attachmentSession.previewUrl(draftId, attachment.id) ??
          (attachment.uri !== null && /^data:image\//iu.test(attachment.uri)
            ? attachment.uri
            : undefined);
        const progress = attachmentSession.progress(draftId, attachment.id);
        const preparing =
          attachment.lifecycle === "pending" ||
          attachment.lifecycle === "processing" ||
          attachment.lifecycle === "uploading";
        const statusLabel =
          workInError ??
          (attachment.lifecycle === "failed"
            ? (attachment.error ?? "Could not add file")
            : preparing
              ? progress
                ? progress.loaded === progress.total && progress.source === "sent"
                  ? intl.formatMessage({
                      id: "composer.attachment.confirming",
                      defaultMessage: "Processing…",
                    })
                  : `${Math.round((progress.loaded / progress.total) * 100)}%`
                : intl.formatMessage({
                    id: "composer.attachment.preparing",
                    defaultMessage: "Preparing…",
                  })
              : attachmentByteLabel(attachment.size, intl));
        return {
          id: attachment.id,
          name: attachment.name,
          isImage,
          previewUrl,
          lifecycle: attachment.lifecycle,
          statusLabel,
          canRetry:
            attachment.lifecycle === "failed" &&
            attachmentSession.canRetry(draftId, attachment.id) &&
            onResolveAttachment !== undefined,
          retryLabel: `Retry ${attachment.name}`,
          removeLabel: `Remove ${attachment.name}`,
          openLabel: isImage
            ? intl.formatMessage({ id: "chat.image.open", defaultMessage: "Open attached image" })
            : undefined,
        };
      },
    );

    const suggestionsViewModel: ComposerSuggestionsViewModel | null = (() => {
      if (!showSuggestions || suggestionQuery == null) return null;
      const ariaLabel =
        suggestionQuery.kind === "mention" && agentMentions
          ? intl.formatMessage(
              memberMentions
                ? { id: "composer.mentionMembers", defaultMessage: "Mention members" }
                : { id: "composer.mentionAgents", defaultMessage: "Mention bots" },
            )
          : `${suggestionQuery.kind} suggestions`;
      const heading =
        suggestionQuery.kind === "command"
          ? "Commands"
          : suggestionQuery.kind === "skill"
            ? intl.formatMessage({ id: "composer.skills.title", defaultMessage: "Skills" })
            : agentMentions
              ? ariaLabel
              : intl.formatMessage({
                  id: "composer.context.title",
                  defaultMessage: "Conversations and files",
                });

      let statusText: string | undefined;
      let isError = false;
      if (catalogError !== null) {
        isError = true;
        statusText =
          suggestionQuery.kind === "mention"
            ? agentMentions
              ? intl.formatMessage(
                  memberMentions
                    ? {
                        id: "composer.mentionMembers.failed",
                        defaultMessage: "Could not load members",
                      }
                    : {
                        id: "composer.mentionAgents.failed",
                        defaultMessage: "Could not load bots",
                      },
                )
              : intl.formatMessage({
                  id: "composer.context.filesFailed",
                  defaultMessage: "File search unavailable",
                })
            : intl.formatMessage({
                id: "composer.skills.unavailable",
                defaultMessage: "Skills unavailable",
              });
      } else if (catalogLoading && filteredSuggestions.length === 0) {
        statusText =
          suggestionQuery.kind === "mention"
            ? agentMentions
              ? intl.formatMessage(
                  memberMentions
                    ? {
                        id: "composer.mentionMembers.loading",
                        defaultMessage: "Loading members…",
                      }
                    : {
                        id: "composer.mentionAgents.loading",
                        defaultMessage: "Loading bots…",
                      },
                )
              : intl.formatMessage({
                  id: "composer.context.filesLoading",
                  defaultMessage: "Searching files…",
                })
            : intl.formatMessage({
                id: "composer.skills.loading",
                defaultMessage: "Loading skills…",
              });
      } else if (
        suggestionQuery.kind === "mention" &&
        catalogQueryText.length === 0 &&
        !agentMentions &&
        !referencesActive
      ) {
        statusText = intl.formatMessage({
          id: "composer.context.hint",
          defaultMessage: "Type to search for files",
        });
      } else if (
        suggestionQuery.kind === "skill" &&
        !catalogLoading &&
        filteredSuggestions.length === 0
      ) {
        statusText = intl.formatMessage({
          id: "composer.skills.empty",
          defaultMessage: "No skills found",
        });
      } else if (
        suggestionQuery.kind === "mention" &&
        agentMentions &&
        !catalogLoading &&
        filteredSuggestions.length === 0
      ) {
        statusText = intl.formatMessage(
          memberMentions
            ? { id: "composer.mentionMembers.empty", defaultMessage: "No members available" }
            : { id: "composer.mentionAgents.empty", defaultMessage: "No bots available" },
        );
      } else if (referencesActive && referenceSuggestions.length === 0 && filteredSuggestions.length === 0) {
        if (referencesLoading) {
          statusText = intl.formatMessage({
            id: "composer.context.loading",
            defaultMessage: "Finding conversations…",
          });
        } else if (currentReferences?.error) {
          isError = true;
          statusText = intl.formatMessage({
            id: "composer.context.retry",
            defaultMessage: "Retry conversation search",
          });
        } else {
          statusText = intl.formatMessage({
            id: "composer.context.empty",
            defaultMessage: "No conversations found",
          });
        }
      }

      const items: ComposerSuggestionItem[] = filteredSuggestions.map((suggestion, index) => {
        const showGroupHeader =
          suggestionQuery.kind === "mention" &&
          !agentMentions &&
          (index === 0 ||
            (suggestion.metadata?.mentionKind === "thread") !==
              (filteredSuggestions[index - 1]?.metadata?.mentionKind === "thread"));
        const sectionHeading = showGroupHeader
          ? suggestion.metadata?.mentionKind === "thread"
            ? intl.formatMessage({
                id: "composer.context.conversations",
                defaultMessage: "Conversations",
              })
            : intl.formatMessage({ id: "composer.context.files", defaultMessage: "Files" })
          : undefined;
        const scopePrefix =
          suggestion.kind === "skill" && typeof suggestion.metadata?.scope === "string"
            ? suggestion.metadata.scope === "repo"
              ? intl.formatMessage({ id: "composer.skills.scope.project", defaultMessage: "Project" })
              : suggestion.metadata.scope === "user"
                ? intl.formatMessage({ id: "composer.skills.scope.user", defaultMessage: "User" })
                : suggestion.metadata.scope === "system"
                  ? intl.formatMessage({ id: "composer.skills.scope.system", defaultMessage: "Built-in" })
                  : suggestion.metadata.scope === "admin"
                    ? intl.formatMessage({ id: "composer.skills.scope.admin", defaultMessage: "Admin" })
                    : suggestion.metadata.scope
            : null;
        const formattedDetail = scopePrefix
          ? suggestion.detail
            ? `${scopePrefix} · ${suggestion.detail}`
            : scopePrefix
          : suggestion.detail || undefined;
        return {
          id: suggestion.id,
          kind: suggestion.kind,
          prefix:
            suggestion.kind === "command" ? "/" : suggestion.kind === "skill" ? "" : "@",
          label: suggestion.label,
          detail: formattedDetail,
          icon: suggestionIconName(suggestion),
          sectionHeading,
        };
      });

      return {
        kind: suggestionQuery.kind,
        ariaLabel,
        heading,
        statusText,
        isError,
        retryLabel:
          isError && (catalog !== undefined || referencesActive)
            ? intl.formatMessage({ id: "composer.skills.retry", defaultMessage: "Retry" })
            : undefined,
        selectedIndex: selectedSuggestion,
        items,
      };
    })();

    const permissionItems: readonly ComposerPermissionItem[] = catalogPermissions.map(
      (permission, index) => ({
        id: permission.value,
        label: displayPermissionLabel(permission, intl),
        description: displayPermissionDescription(permission, intl) ?? undefined,
        sectionHeading:
          permission.mode == null && (index === 0 || catalogPermissions[index - 1]?.mode != null)
            ? intl.formatMessage({
                id: "composer.permissions.engineProfiles",
                defaultMessage: "Engine profiles",
              })
            : undefined,
        selected: permission.value === selectedPermissionValue,
        disabled: permission.disabled,
        dangerous: permission.mode === "full",
      }),
    );

    const dictationViewModel: ComposerDictationViewModel | null = inputInteraction
      ? {
          phase: inputInteraction.phase,
          statusLabel: {
            starting: intl.formatMessage({
              id: "chat.dictation.starting",
              defaultMessage: "Preparing to record",
            }),
            listening: intl.formatMessage({
              id: "chat.dictation.listening",
              defaultMessage: "Listening",
            }),
            transcribing: intl.formatMessage({
              id: "chat.dictation.transcribing",
              defaultMessage: "Transcribing audio",
            }),
            failed: intl.formatMessage({
              id: "chat.dictation.failed",
              defaultMessage: "Transcription failed",
            }),
          }[inputInteraction.phase],
          level: dictationLevel,
          canSend:
            !disabled &&
            !submissionDisabled &&
            !composerSnapshot.hasUnavailableAssets &&
            (modelDisplayOnly ||
              modelSelectionPolicy !== "user" ||
              (selectedModelValue !== null && !modelUnavailable)),
          cancelLabel: intl.formatMessage({
            id: "chat.dictation.cancel",
            defaultMessage: "Cancel voice input",
          }),
          sendLabel: intl.formatMessage({
            id: "chat.dictation.send",
            defaultMessage: "Send after transcription",
          }),
          retryLabel:
            inputInteraction.phase === "failed"
              ? intl.formatMessage({
                  id: "chat.dictation.retry",
                  defaultMessage: "Retry transcription",
                })
              : undefined,
        }
      : null;

    const hasRichWebAddMenu = addMenuContent !== undefined && addMenuContent !== null;
    const editorReadOnly =
      disabled || voiceActive || composerSnapshot.draft.lifecycle.phase === "submitting";
    const inMultilineBlock = useMemo(() => {
      void projectionRevision;
      return isSelectionInsideMultilineBlock(
        projectionSession.projection,
        projectionSession.selection,
      );
    }, [composerSnapshot.input.document, projectionRevision, projectionSession]);

    const viewModel: ComposerSurfaceProps = useMemo(
      () => ({
        dark,
        touch,
        compactOverlay,
        presentation,
        value: projectionSession.displayText,
        inlineSpans,
        composing,
        bufferSync,
        focusRequest,
        placeholder,
        placeholderPending,
        inputAriaLabel: placeholder,
        returnSubmits: !touchTextEntry && !inMultilineBlock,
        isStreaming,
        isRecovering,
        isUnstable,
        isStopping,
        disabled: editorReadOnly,
        submissionDisabled,
        draftError:
          composerSnapshot.draft.lifecycle.phase === "failed"
            ? (composerSnapshot.draft.lifecycle.error ?? "Message could not be sent")
            : undefined,
        dismissErrorLabel: "Dismiss send error",
        localQueuedItems,
        queuedItems: serverQueuedItems,
        queueHeaderLabel:
          queuePausedReason ??
          (serverQueuedItems.length > 0
            ? intl.formatMessage({
                id: "chat.queue.followUps",
                defaultMessage: "Queued follow-ups",
              })
            : undefined),
        queuePaused: Boolean(queuePausedReason && queueCanResume),
        queueResumeLabel: queueCanResume
          ? intl.formatMessage({ id: "chat.queue.resume", defaultMessage: "Resume" })
          : undefined,
        contextChips: contextChipItems,
        contextChipsAriaLabel: intl.formatMessage({
          id: "composer.contextChips",
          defaultMessage: "Pointed items",
        }),
        handoffCard,
        contextCards: contextCardItems,
        attachments: attachmentCardItems,
        attachmentsAriaLabel: intl.formatMessage({
          id: "composer.attachmentsAndContext",
          defaultMessage: "Attachments and context",
        }),
        suggestions: suggestionsViewModel,
        dictation: dictationViewModel,
        attachmentsEnabled,
        addLabel: intl.formatMessage({ id: "composer.add", defaultMessage: "Add" }),
        addMenuOpen,
        attachFilesLabel: intl.formatMessage({ id: "chat.attach", defaultMessage: "Attach files" }),
        executionHostLabel: executionTarget?.hostLabel,
        modelDisplayOnly: modelDisplayOnly || modelSelectionPolicy === "host-default",
        modelLabel:
          modelDisplayOnly ||
          modelSelectionPolicy === "user" ||
          modelSelectionPolicy === "session"
            ? compactSelectedModelLabel
            : undefined,
        effortLabel: visibleEffortValue != null ? effortLabel : undefined,
        fastActive: Boolean(
          displayFast ??
            selectedModel?.serviceTiers?.some(
              (tier) =>
                tier.id === selectedServiceTier &&
                (tier.id === "fast" || tier.name.toLowerCase() === "fast"),
            ),
        ),
        modelButtonAriaLabel: intelligenceLabel,
        modelDisabled: disabled,
        modelPickerOpen:
          openPicker === "intelligence" &&
          !modelPicker.delegatedToNativeSheet &&
          Boolean(modelPicker.viewModel),
        modelPickerProps: modelPicker.viewModel,
        permissionsVisible: showPermissionPicker,
        permissionLabel: permissionSelectionLabel,
        permissionsAriaLabel: permissionTriggerTitle,
        permissionsOpen: openPicker === "permissions",
        permissionItems,
        permissionsStatusText: selectionCatalog?.permissionProfileError
          ? intl.formatMessage({
              id: "composer.permissions.refreshError",
              defaultMessage:
                "Could not refresh permission profiles. Try again when connected. Current permissions remain unchanged.",
            })
          : selectionCatalog?.isFetching && catalogPermissions.length === 0
            ? intl.formatMessage({
                id: "composer.permissions.loading",
                defaultMessage: "Loading permission profiles…",
              })
            : undefined,
        permissionsStatusError: Boolean(selectionCatalog?.permissionProfileError),
        mentionSuggestionsEnabled,
        mentionButtonLabel: agentMentions
          ? intl.formatMessage(
              memberMentions
                ? { id: "composer.mentionMembers", defaultMessage: "Mention members" }
                : { id: "composer.mentionAgents", defaultMessage: "Mention bots" },
            )
          : intl.formatMessage({
              id: "composer.mentionContext",
              defaultMessage: "Mention files and context",
            }),
        hasWebFloatingSlot: floatingContent != null,
        hasWebHeaderSlot: chromeHeader !== undefined && chromeHeader !== null && chromeHeader !== false,
        replyBanner,
        onCancelReply,
        hasWebAttachedSlot: attachedContent != null,
        hasWebLeadingEntrySlot: leadingEntryActions != null,
        hasWebEntrySlot: entryActions != null,
        hasWebEndSlot: endActions != null,
        hasWebNavigationSlot: navigationActions != null,
        stopVisible: Boolean(trailingControls.stop && trailingControls.primary),
        primaryAction,
        primaryActionLabel,
        stopLabel,
        primaryDisabled:
          primaryAction === "stop"
            ? isStopping
            : disabled ||
              submissionDisabled ||
              modelSelectionBlocked ||
              !composerSnapshot.canSubmit,
        onTextChange: handleTextChange,
        onWillChangeSelection: handleWillChangeSelection,
        onSelectionChange: handleSelectionChange,
        onOpenInlineUri: conversationReferences
          ? (uri) => {
              void conversationReferences.open(uri);
            }
          : undefined,
        onFocusChange: (focused) => {
          if (focused) setEditingController(controller);
          else dismissSuggestions();
        },
        onReturnSubmit: handleReturnSubmit,
        onPrimaryAction: () => {
          if (primaryAction === "stop") {
            onCancel({ trigger: "pointer", isTrusted: true, occurredAt: Date.now() });
          } else {
            void submit(primaryAction === "send" ? undefined : primaryAction);
          }
        },
        onStopAction: () => {
          onCancel({ trigger: "pointer", isTrusted: true, occurredAt: Date.now() });
        },
        onDismissError: () => controller.dispatch({ type: "set-lifecycle", phase: "editing" }),
        onPressAdd: () => {
          if (!attachmentsEnabled || disabled) return;
          setOpenPicker(null);
          if (hasRichWebAddMenu) {
            afterAddMenuCloseRef.current = null;
            setWebAddMenuOpen((prev) => !prev);
          } else {
            openAttachmentPicker();
          }
        },
        onAttachFiles: () => {
          setAddMenuOpen(false);
          openAttachmentPicker();
        },
        onCloseOverlays: closeAllOverlays,
        onToggleModelPicker: () => {
          setAddMenuOpen(false);
          setWebAddMenuOpen(false);
          setOpenPicker((prev) => {
            const next = prev === "intelligence" ? null : "intelligence";
            if (next === "intelligence") selectionCatalog?.onModelMenuOpen?.();
            return next;
          });
        },
        onTogglePermissions: () => {
          setAddMenuOpen(false);
          setWebAddMenuOpen(false);
          setOpenPicker((prev) => (prev === "permissions" ? null : "permissions"));
        },
        onSelectPermission: (id) => selectPermission(id),
        onInsertMentionTrigger: () => {
          if (disabled) return;
          controller.insertText("@");
        },
        onSelectSuggestion: (id) => {
          const matched = filteredSuggestionsRef.current.find((item) => item.id === id);
          if (matched) insertSuggestion(matched);
        },
        onRetrySuggestions: () => {
          selectedSuggestionRef.current = 0;
          setSelectedSuggestion(0);
          setCatalogRetry((v) => v + 1);
        },
        onRemoveContext: (id) => controller.dispatch({ type: "remove-context", id }),
        onCancelHandoff: () => controller.dispatch({ type: "cancel-agent-handoff" }),
        onOpenAttachment: (id) => setImagePreview({ draftId, attachmentId: id }),
        onRetryAttachment: (id) => {
          if (onResolveAttachment) {
            attachmentSession.retry(draftId, id, onResolveAttachment);
          }
        },
        onRemoveAttachment: (id) => removeAttachment(id),
        onWithdrawQueued: (id) => {
          void withdrawLocalMessage(id);
        },
        onRetryLocalQueued: (id) => {
          void onRetryLocalQueuedSubmission?.(id);
        },
        onRetryUnconfirmedQueued: (id) => {
          retryUnconfirmedQueuedItem(id);
        },
        onMoveQueued: (id, direction) => {
          moveQueuedItem(id, direction);
        },
        onDeleteQueued: (id) => {
          void (async () => {
            await onDeleteQueuedSubmission?.(id);
            if (id === editingQueuedSubmissionId) cancelQueueEdit();
          })();
        },
        onEditQueued: (id) => beginQueueEdit(id),
        onCancelQueueEdit: () => cancelQueueEdit(),
        onSteerQueued: (id) => {
          void steerQueueItem(id);
        },
        onResumeQueue: () => {
          void onResumeQueuedSubmissions?.();
        },
        onDictationCancel: () => inputInteraction?.cancel(),
        onDictationSend: () => {
          void submit();
        },
        onDictationRetry: () => {
          if (inputInteraction?.phase === "failed") inputInteraction.retry();
        },
        onHaptic: postValdiHaptic,
      }),
      [
        addMenuOpen,
        agentMentions,
        attachedContent,
        attachmentCardItems,
        attachmentSession,
        attachmentsEnabled,
        beginQueueEdit,
        bufferSync,
        cancelQueueEdit,
        catalogPermissions.length,
        chromeHeader,
        onCancelReply,
        replyBanner,
        closeAllOverlays,
        compactOverlay,
        compactSelectedModelLabel,
        composerSnapshot.canSubmit,
        composerSnapshot.draft.lifecycle,
        composing,
        contextCardItems,
        contextChipItems,
        controller,
        conversationReferences,
        dark,
        dictationViewModel,
        disabled,
        dismissSuggestions,
        displayFast,
        draftId,
        editingQueuedSubmissionId,
        editorReadOnly,
        effortLabel,
        endActions,
        entryActions,
        executionTarget?.hostLabel,
        floatingContent,
        focusRequest,
        handleReturnSubmit,
        handleSelectionChange,
        handleTextChange,
        handleWillChangeSelection,
        handoffCard,
        hasRichWebAddMenu,
        inMultilineBlock,
        inlineSpans,
        inputInteraction,
        insertSuggestion,
        intelligenceLabel,
        intl,
        isRecovering,
        isStopping,
        isStreaming,
        isUnstable,
        leadingEntryActions,
        localQueuedItems,
        memberMentions,
        mentionSuggestionsEnabled,
        modelDisplayOnly,
        modelPicker.delegatedToNativeSheet,
        modelPicker.viewModel,
        modelSelectionBlocked,
        modelSelectionPolicy,
        moveQueuedItem,
        navigationActions,
        onCancel,
        onDeleteQueuedSubmission,
        onResolveAttachment,
        onResumeQueuedSubmissions,
        onRetryLocalQueuedSubmission,
        openAttachmentPicker,
        openPicker,
        permissionItems,
        permissionSelectionLabel,
        permissionTriggerTitle,
        placeholder,
        placeholderPending,
        presentation,
        primaryAction,
        primaryActionLabel,
        projectionSession.displayText,
        queueCanResume,
        queuePausedReason,
        removeAttachment,
        retryUnconfirmedQueuedItem,
        selectPermission,
        selectedModel?.serviceTiers,
        selectedServiceTier,
        selectionCatalog,
        serverQueuedItems,
        showPermissionPicker,
        steerQueueItem,
        stopLabel,
        submissionDisabled,
        submit,
        suggestionsViewModel,
        touch,
        touchTextEntry,
        trailingControls.primary,
        trailingControls.stop,
        visibleEffortValue,
        withdrawLocalMessage,
      ],
    );

    const chromeEmpty =
      !composerSnapshot.hasContent &&
      !showSuggestions &&
      attachments.length === 0 &&
      composerSnapshot.draft.lifecycle.phase === "editing";
    const hasHeaderChrome = Boolean(
      (chromeHeader !== undefined && chromeHeader !== null && chromeHeader !== false) ||
        replyBanner != null,
    );
    const idleInlineChrome =
      presentation === "workbench" && !hasHeaderChrome && !editingActive && chromeEmpty;

    // Sync ARIA combobox state & keep keyboard-selected suggestion item visible inside Shadow DOM
    useLayoutEffect(() => {
      const apply = () => {
        const root = stackRef.current;
        if (!root) return;
        const inputEl = findValdiInputElement(root);
        if (inputEl) {
          inputEl.setAttribute("role", "textbox");
          inputEl.setAttribute("aria-multiline", "true");
          inputEl.setAttribute("aria-autocomplete", "list");
          inputEl.setAttribute("aria-expanded", showSuggestions ? "true" : "false");
          if (showSuggestions && filteredSuggestions.length > 0) {
            inputEl.setAttribute("aria-controls", suggestionListId);
            const activeItem = filteredSuggestions[selectedSuggestion];
            if (activeItem) {
              inputEl.setAttribute("aria-activedescendant", `oc-suggestion-${activeItem.id}`);
            } else {
              inputEl.removeAttribute("aria-activedescendant");
            }
          } else {
            inputEl.removeAttribute("aria-controls");
            inputEl.removeAttribute("aria-activedescendant");
          }
        }
        if (showSuggestions) {
          const host = root.querySelector<HTMLElement>("[data-valdi-surface] > div");
          const selectedEl = host?.shadowRoot?.querySelector<HTMLElement>(
            ".oc-composer-suggestion-item.is-selected",
          );
          selectedEl?.scrollIntoView?.({ block: "nearest" });
        }
      };
      apply();
      const timer = setTimeout(apply, 0);
      return () => clearTimeout(timer);
    }, [filteredSuggestions, selectedSuggestion, showSuggestions, suggestionListId]);

    return (
      <TouchContactScope>
        <div
          ref={stackRef}
          className="opencraft-composer-stack opencraft-composer-stack--valdi"
          data-composer-engine="valdi"
          data-composer-editing={editingActive ? "true" : "false"}
          data-composer-presentation={presentation}
          data-composer-layout={hasHeaderChrome ? "stacked" : "auto-single-line"}
          data-composer-empty={chromeEmpty ? "true" : "false"}
          data-composer-idle-inline={idleInlineChrome || undefined}
          data-composer-has-header={hasHeaderChrome ? "true" : "false"}
          data-composer-phase={composerSnapshot.draft.lifecycle.phase}
          data-composer-has-top-tray={serverQueuedMessages.length > 0 ? "true" : undefined}
          aria-busy={composerSnapshot.draft.lifecycle.phase === "submitting"}
          onCompositionStartCapture={(event) => {
            if (!isEventFromValdiInput(event, stackRef.current)) return;
            composingRef.current = true;
            setComposing(true);
          }}
          onCompositionEndCapture={(event) => {
            if (!isEventFromValdiInput(event, stackRef.current)) return;
            composingRef.current = false;
            setComposing(false);
            queueMicrotask(() => syncSuggestions());
          }}
          onKeyDownCapture={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || composingRef.current) {
              return;
            }
            if (event.key === "Escape" && (openPicker !== null || addMenuOpen || webAddMenuOpen)) {
              event.preventDefault();
              event.stopPropagation();
              closeAllOverlays();
              requestEditorFocus(true);
              return;
            }
            if (!isEventFromValdiInput(event, stackRef.current)) return;

            const isMod = event.metaKey || event.ctrlKey;

            if (
              event.key === "ArrowUp" ||
              (event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                event.key === "p" &&
                /Mac|iPhone|iPad/u.test(navigator.platform))
            ) {
              if (moveSuggestion(-1)) {
                event.preventDefault();
                event.stopPropagation();
              }
              return;
            }
            if (
              event.key === "ArrowDown" ||
              (event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                event.key === "n" &&
                /Mac|iPhone|iPad/u.test(navigator.platform))
            ) {
              if (moveSuggestion(1)) {
                event.preventDefault();
                event.stopPropagation();
              }
              return;
            }
            if (event.key === "Escape") {
              if (suggestionQueryRef.current != null) {
                event.preventDefault();
                event.stopPropagation();
                dismissSuggestions();
                return;
              }
              if (openPicker !== null || addMenuOpen || webAddMenuOpen) {
                event.preventDefault();
                event.stopPropagation();
                closeAllOverlays();
              }
              return;
            }
            if (
              event.key === "Tab" &&
              !event.shiftKey &&
              !isMod &&
              !event.altKey &&
              suggestionQueryRef.current?.kind === "skill"
            ) {
              const item = filteredSuggestionsRef.current[selectedSuggestionRef.current];
              event.preventDefault();
              event.stopPropagation();
              if (item) insertSuggestion(item);
              return;
            }
            if (event.key === "Enter" && isMod && !event.altKey && !event.shiftKey) {
              event.preventDefault();
              event.stopPropagation();
              if (!event.repeat) modifiedEnterActionRef.current();
              return;
            }
            if (event.key === "Enter" && !isMod && !event.altKey && !event.shiftKey) {
              const query = suggestionQueryRef.current;
              if (query != null) {
                const item = filteredSuggestionsRef.current[selectedSuggestionRef.current];
                if (item != null) {
                  event.preventDefault();
                  event.stopPropagation();
                  insertSuggestion(item);
                  return;
                }
                if (suggestionLoadingRef.current || query.kind === "skill") {
                  event.preventDefault();
                  event.stopPropagation();
                }
                return;
              }
              if (
                !touchTextEntry &&
                isSelectionInsideMultilineBlock(
                  projectionSession.projection,
                  projectionSession.selection,
                )
              ) {
                event.preventDefault();
                event.stopPropagation();
                const res = projectionSession.insertText("\n");
                controller.dispatch({ type: "set-document", document: res.projection.document });
                requestBufferSync(res.projection.text, res.selection);
                syncSuggestions();
              }
              return;
            }
            if (
              event.key === "Enter" &&
              event.altKey &&
              !isMod &&
              !event.shiftKey &&
              !touchTextEntry
            ) {
              event.preventDefault();
              event.stopPropagation();
              const res = projectionSession.insertText("\n");
              controller.dispatch({ type: "set-document", document: res.projection.document });
              requestBufferSync(res.projection.text, res.selection);
              syncSuggestions();
              return;
            }
            if (
              event.key === "ArrowDown" &&
              !event.shiftKey &&
              !isMod &&
              !event.altKey &&
              suggestionQueryRef.current == null &&
              projectionSession.selection[0] === projectionSession.selection[1] &&
              projectionSession.selection[0] >= projectionSession.projection.text.length &&
              isSelectionInsideMultilineBlock(
                projectionSession.projection,
                projectionSession.selection,
              )
            ) {
              event.preventDefault();
              event.stopPropagation();
              const res = projectionSession.insertText("\n");
              controller.dispatch({ type: "set-document", document: res.projection.document });
              requestBufferSync(res.projection.text, res.selection);
              syncSuggestions();
              return;
            }
            if (
              (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
              !isMod &&
              !event.altKey &&
              suggestionQueryRef.current == null
            ) {
              const jumped = projectionSession.stepAtomicCursor(
                event.key === "ArrowLeft" ? -1 : 1,
                event.shiftKey,
              );
              if (jumped !== null) {
                event.preventDefault();
                event.stopPropagation();
                requestBufferSync(projectionSession.displayText, jumped);
                syncSuggestions();
                return;
              }
            }
            if (isMod && !event.altKey && event.key.toLowerCase() === "z") {
              event.preventDefault();
              event.stopPropagation();
              const res = event.shiftKey ? projectionSession.redo() : projectionSession.undo();
              if (res) {
                controller.dispatch({ type: "set-document", document: res.projection.document });
                requestBufferSync(res.projection.text, res.selection);
                syncSuggestions();
              }
              return;
            }
            if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "y") {
              event.preventDefault();
              event.stopPropagation();
              const res = projectionSession.redo();
              if (res) {
                controller.dispatch({ type: "set-document", document: res.projection.document });
                requestBufferSync(res.projection.text, res.selection);
                syncSuggestions();
              }
            }
          }}
          onPasteCapture={(event) => {
            if (!isEventFromValdiInput(event, stackRef.current)) return;
            const files = filesFromTransfer(event.clipboardData);
            if (files.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              appendFiles(files);
              return;
            }
            const html = event.clipboardData?.getData("text/html") ?? "";
            const htmlImages = attachmentsEnabled ? extractDataUrlImagesFromHtml(html) : [];
            const text = event.clipboardData?.getData("text/plain") ?? "";
            if (htmlImages.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              appendFiles(htmlImages);
              if (text.trim().length > 0) {
                const res = projectionSession.insertText(text);
                controller.dispatch({ type: "set-document", document: res.projection.document });
                requestBufferSync(res.projection.text, res.selection);
                syncSuggestions();
              }
              return;
            }
            const ref = parseConversationRef(text);
            if (ref) {
              event.preventDefault();
              event.stopPropagation();
              let label = ref.threadId;
              try {
                label = new URL(text).searchParams.get("title")?.slice(0, 120) || label;
              } catch {
                /* Canonical reference has no display hint. */
              }
              const uri = encodeConversationRef(ref);
              const res = projectionSession.insertAtomicInline(
                {
                  type: "mention",
                  id: uri,
                  label,
                  mentionKind: "thread",
                  uri,
                  metadata: { mentionKind: "thread" },
                },
                undefined,
                { trailingSpace: false },
              );
              controller.dispatch({ type: "set-document", document: res.projection.document });
              requestBufferSync(res.projection.text, res.selection);
              syncSuggestions();
              return;
            }
            if (attachmentsEnabled && text.length >= 5000) {
              event.preventDefault();
              event.stopPropagation();
              appendFiles([new File([text], "pasted-text.txt", { type: "text/plain" })]);
            }
          }}
          onDragEnterCapture={(event) => {
            if (attachmentsEnabled && event.dataTransfer?.types.includes("Files")) {
              event.preventDefault();
              setFileDragOver(true);
            }
          }}
          onDragOverCapture={(event) => {
            if (attachmentsEnabled && event.dataTransfer?.types.includes("Files")) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              if (!fileDragOver) setFileDragOver(true);
            }
          }}
          onDragLeaveCapture={(event) => {
            if (
              fileDragOver &&
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            ) {
              return;
            }
            setFileDragOver(false);
          }}
          onDropCapture={(event) => {
            setFileDragOver(false);
            const files = filesFromTransfer(event.dataTransfer);
            if (files.length === 0) return;
            event.preventDefault();
            event.stopPropagation();
            appendFiles(files);
          }}
          data-file-drag-over={fileDragOver || undefined}
          style={{
            position: "relative",
            width: "100%",
            borderRadius: fileDragOver ? 20 : undefined,
            outline: fileDragOver ? "2px dashed var(--color-border-focus, rgba(0, 122, 255, 0.72))" : undefined,
            outlineOffset: fileDragOver ? 2 : undefined,
          }}
        >
          {valdiMod ? (
            <valdiMod.ValdiSurface
              component={valdiMod.ComposerSurface}
              viewModel={viewModel}
              className="opencraft-valdi-composer-surface"
              style={{ height: "auto" }}
              data-testid="valdi-composer-surface"
            >
              {floatingContent != null ? (
                <div slot="floating-content" className="opencraft-composer-floating-content">
                  {floatingContent}
                </div>
              ) : null}
              {chromeHeader != null ? (
                <div slot="chrome-header" className="opencraft-composer-chrome-header">
                  {chromeHeader}
                </div>
              ) : null}
              {attachedContent != null ? <div slot="attached-content">{attachedContent}</div> : null}
              {leadingEntryActions != null ? (
                <div slot="leading-entry-actions" style={{ display: "inline-flex", alignItems: "center" }}>
                  {leadingEntryActions}
                </div>
              ) : null}
              {entryActions != null ? (
                <div slot="entry-actions" style={{ display: "inline-flex", alignItems: "center" }}>
                  {entryActions}
                </div>
              ) : null}
              {endActions != null ? (
                <div slot="end-actions" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  {endActions}
                </div>
              ) : null}
              {navigationActions != null ? (
                <div
                  slot="navigation-actions"
                  className="opencraft-composer-navigation"
                  style={{ display: "inline-flex", alignItems: "center" }}
                >
                  {navigationActions}
                </div>
              ) : null}
            </valdiMod.ValdiSurface>
          ) : (
            <div
              className="opencraft-valdi-composer-surface"
              data-loading="true"
              style={{ minHeight: presentation === "message" ? 44 : 84 }}
            />
          )}

          {hasRichWebAddMenu && attachmentsEnabled ? (
            <DropdownMenu.Root
              open={webAddMenuOpen}
              onOpenChange={setWebAddMenuOpen}
              dismissOnWindowBlur={false}
            >
              <DropdownMenu.Trigger asChild>
                <button
                  ref={addMenuAnchorRef}
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: 12,
                    bottom: 8,
                    width: 1,
                    height: 1,
                    opacity: 0,
                    pointerEvents: "none",
                  }}
                />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal container={portalContainer}>
                <DropdownMenu.Content
                  className="opencraft-composer-selection-menu opencraft-composer-add-menu"
                  align="start"
                  side="top"
                  sideOffset={8}
                  collisionPadding={6}
                  onCloseAutoFocus={(event) => {
                    const afterClose = afterAddMenuCloseRef.current;
                    afterAddMenuCloseRef.current = null;
                    event.preventDefault();
                    if (afterClose !== null) {
                      afterClose();
                    } else {
                      requestEditorFocus(true);
                    }
                  }}
                >
                  <DropdownMenu.Item
                    className="opencraft-composer-selection-menu__item opencraft-composer-add-menu__item"
                    onSelect={openAttachmentPicker}
                  >
                    <Paperclip size={15} aria-hidden="true" />
                    <FormattedMessage id="chat.attach" defaultMessage="Attach files" />
                  </DropdownMenu.Item>
                  {typeof addMenuContent === "function"
                    ? addMenuContent((afterClose) => {
                        afterAddMenuCloseRef.current = afterClose ?? null;
                        setWebAddMenuOpen(false);
                      })
                    : addMenuContent}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          ) : null}

          <input
            ref={fileInputRef}
            hidden
            multiple
            type="file"
            onChange={(event) => {
              appendFiles(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }}
          />

          {selectedPreview !== null ? (
            <Suspense fallback={null}>
              <ImageAttachmentPreview
                images={previewImages}
                selectedId={selectedPreview.attachmentId}
                onSelect={(attachmentId) => setImagePreview({ ...selectedPreview, attachmentId })}
                onClose={() => setImagePreview(null)}
                onEditComplete={
                  disabled || onResolveAttachment === undefined
                    ? undefined
                    : (id, source, file) => {
                        if (disabledRef.current || mountedControllerRef.current !== controller) {
                          return false;
                        }
                        const replaced = attachmentSession.replaceImage(
                          selectedPreview.draftId,
                          id,
                          source,
                          file,
                          onResolveAttachment,
                        );
                        if (replaced) setImagePreview(null);
                        return replaced;
                      }
                }
                onReturnFocus={() => {
                  if (
                    mountedControllerRef.current !== controller ||
                    controller.getSnapshot().draft.id !== selectedPreview.draftId
                  ) {
                    return;
                  }
                  requestEditorFocus(true);
                }}
                portalContainer={portalContainer}
              />
            </Suspense>
          ) : null}
        </div>
      </TouchContactScope>
    );
  },
);
