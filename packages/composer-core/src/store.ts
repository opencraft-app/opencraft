import {
  createEmptyComposerDocument,
  isComposerDocumentEmpty,
  type ComposerDocument,
  type ComposerMentionInline,
} from "./document";
import type { ComposerDictationInteraction } from "./input-interaction";
import {
  encodeComposerTarget,
  type ComposerAttachment,
  type ComposerContextReference,
  type ComposerDraft,
  type ComposerOptions,
  type ComposerSelections,
  type ComposerTarget,
  type SubmitIntent,
} from "./model";

export type ComposerAction =
  | { readonly type: "begin-agent-handoff"; readonly sourceThreadId: string; readonly reference: string; readonly selections: ComposerSelections }
  | { readonly type: "cancel-agent-handoff" }
  | { readonly type: "set-document"; readonly document: ComposerDocument }
  | {
      readonly type: "replace-content";
      readonly document: ComposerDocument;
      readonly attachments: readonly ComposerAttachment[];
      readonly context: readonly ComposerContextReference[];
    }
  | { readonly type: "add-attachment"; readonly attachment: ComposerAttachment }
  | {
      readonly type: "update-attachment";
      readonly id: string;
      readonly patch: Partial<Omit<ComposerAttachment, "id">>;
    }
  | { readonly type: "remove-attachment"; readonly id: string }
  | {
      readonly type: "add-context";
      readonly reference: ComposerContextReference;
    }
  | { readonly type: "remove-context"; readonly id: string }
  | {
      readonly type: "set-selections";
      readonly patch: Partial<ComposerSelections>;
    }
  | { readonly type: "set-options"; readonly patch: Partial<ComposerOptions> }
  | {
      readonly type: "set-lifecycle";
      readonly phase: ComposerDraft["lifecycle"]["phase"];
      readonly error?: string | null;
      /** Presentation chooses a "not sent" headline for a definite pre-start rejection. */
      readonly failure?: ComposerDraft["lifecycle"]["failure"];
    }
  | { readonly type: "switch-target"; readonly target: ComposerTarget; readonly preserveDraft?: boolean }
  | { readonly type: "clear" }
  | { readonly type: "reset-all" };

export interface ComposerStoreServices {
  readonly now: () => number;
  readonly createId: () => string;
  /** Client-local content only. Submission receipts and execution are not drafts. */
  readonly drafts?: ComposerDraftStorage;
  readonly onDraftStorageError?: (error: unknown) => void;
}

export type ComposerSavedContent = Pick<ComposerDraft, "document" | "attachments" | "context">;

export interface ComposerDraftStorage {
  read(target: ComposerTarget): ComposerSavedContent | null | Promise<ComposerSavedContent | null>;
  write(target: ComposerTarget, content: ComposerSavedContent): void | Promise<void>;
}

export interface ComposerStoreSnapshot {
  readonly revision: number;
  readonly draft: ComposerDraft;
  /** Input being edited. In-flight content stays in draft for recovery, but is
   * no longer presented as editable input beside its optimistic message. */
  readonly input: ComposerSavedContent;
  readonly hasContent: boolean;
  /** Provisional View text participates in sendability before entering history. */
  readonly hasTransientText: boolean;
  readonly canSubmit: boolean;
  readonly hasProcessingAssets: boolean;
  readonly hasUnavailableAssets: boolean;
}

export interface ComposerSubmissionAcceptance {
  readonly status: "accepted";
  /** Omitted consumes the whole intent; present acknowledges only these submitted attachments. */
  readonly attachmentIds?: readonly string[];
  /** Acknowledge the submitted document independently; never clear newer edits. */
  readonly documentAccepted?: boolean;
}

export type ComposerSubmissionSettlement =
  | ComposerSubmissionAcceptance
  | { readonly status: "rejected" }
  | { readonly status: "failed"; readonly error: string }
  /** The server rejected the message before it started; nothing was delivered. */
  | { readonly status: "not-sent"; readonly reason: string };

export interface ComposerViewHandle {
  focus(): void;
  blur(): void;
  insertText(text: string): void;
  /** Append a literal quote and leave an editable paragraph after it. */
  appendQuote?(text: string): boolean;
  insertMention?(mention: ComposerMentionInline): boolean;
  beginTransientTextInput(): ComposerTransientTextInput | null;
  undo(): void;
  redo(): void;
}

/**
 * View-owned provisional text. It is painted at the current selection without
 * entering the durable draft or undo history until commit.
 */
export interface ComposerTransientTextInput {
  update(text: string): void;
  commit(text: string, policy?: "selection" | "append"): boolean;
  cancel(): void;
  /** The controller wrapper owns presentation; a physical View need not implement it. */
  setInteraction?(interaction: ComposerDictationInteraction): void;
}

export interface ComposerTransientTextInputObserver {
  finalized(result: ComposerTransientTextInputFinalization): void;
  /**
   * A submission consumed the previous provisional segment and the Composer
   * has now settled into an editable draft again. Continuous producers may
   * open their next segment here.
   */
  readyForNextInput?(): void;
}

export interface ComposerTransientTextInputFinalization {
  readonly mode: "commit" | "cancel";
  readonly cause:
    | "producer"
    | "submission"
    | "draft-reset"
    | "target-change"
    | "view-detach"
    | "superseded"
    | "dispose"
    | "commit-rejected";
}

export interface ComposerController {
  getSnapshot(): ComposerStoreSnapshot;
  /** Content retained by this Controller, including inactive target drafts. */
  hasRetainedContent(): boolean;
  /** Content already owned by an active or cached semantic target. */
  hasTargetContent(target: ComposerTarget): boolean;
  subscribe(listener: () => void): () => void;
  getInputInteractionSnapshot(): ComposerDictationInteraction | null;
  subscribeInputInteraction(listener: () => void): () => void;
  dispatch(action: ComposerAction): void;
  /** Resolve an attachment in the active or target-cached Draft. */
  getDraftAttachment(draftId: string, attachmentId: string): ComposerAttachment | null;
  /** Inspect the lifecycle of an active or target-cached Draft. */
  getDraftPhase(draftId: string): ComposerDraft["lifecycle"]["phase"] | null;
  /** Late asset results may only update the Draft that initiated the work. */
  updateDraftAttachment(draftId: string, attachmentId: string, patch: Partial<Omit<ComposerAttachment, "id">>): boolean;
  /** View-owned browser resources follow the Controller, not a mounted editor. */
  onDispose(listener: () => void): () => void;
  createSubmitIntent(): SubmitIntent;
  /** Settle only the Draft that produced this immutable submission. */
  settleSubmission(draftId: string, intent: SubmitIntent, result: ComposerSubmissionSettlement): boolean;
  /** Restore an unsent queue item only into an empty, identity-reserved Draft. */
  restoreQueuedContent(content: ComposerSavedContent, withdraw: () => Promise<unknown>): Promise<boolean>;
  registerView(handle: ComposerViewHandle): () => void;
  focus(): void;
  blur(): void;
  insertText(text: string): void;
  /** False when the current View cannot accept a quote. Never submits. */
  appendQuote(text: string): boolean;
  insertMention(mention: ComposerMentionInline): boolean;
  beginTransientTextInput(
    observer?: ComposerTransientTextInputObserver,
  ): ComposerTransientTextInput | null;
  /** View acknowledgement after its physical document matches the Store. */
  settleTransientTextContinuation(): void;
  undo(): void;
  redo(): void;
  dispose(): void;
}

function createDraft(
  target: ComposerTarget,
  services: ComposerStoreServices,
): ComposerDraft {
  const now = services.now();
  return {
    id: services.createId(),
    target,
    document: createEmptyComposerDocument(),
    attachments: [],
    context: [],
    selections: {},
    options: { autoContext: true },
    lifecycle: { phase: "editing", error: null, failure: null },
    createdAt: now,
    updatedAt: now,
  };
}

function updateDraft(
  draft: ComposerDraft,
  services: ComposerStoreServices,
  patch: Partial<ComposerDraft>,
): ComposerDraft {
  return { ...draft, ...patch, updatedAt: services.now() };
}

// Draft content is immutable plain data. Editor/IME serialization and resource
// refreshes may replace objects without creating a new user input. Custody must
// compare their values, while Draft identity/target still fence late receipts.
function sameSubmissionContent(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameSubmissionContent(value, right[index]));
  }
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && sameSubmissionContent(a[key], b[key]));
}

function reduce(
  draft: ComposerDraft,
  action: ComposerAction,
  services: ComposerStoreServices,
): ComposerDraft {
  switch (action.type) {
    case "begin-agent-handoff":
      return updateDraft(draft, services, {
        handoff: draft.handoff ?? { sourceThreadId: action.sourceThreadId, reference: action.reference, originalSelections: draft.selections },
        selections: action.selections,
      });
    case "cancel-agent-handoff":
      return draft.handoff ? updateDraft(draft, services, { handoff: undefined, selections: draft.handoff.originalSelections }) : draft;
    case "set-document":
      return updateDraft(draft, services, { document: action.document });
    case "replace-content":
      return updateDraft(draft, services, {
        document: action.document,
        attachments: action.attachments,
        context: action.context,
        lifecycle: { phase: "editing", error: null, failure: null },
      });
    case "add-attachment": {
      const attachments = [
        ...draft.attachments.filter(
          (attachment) => attachment.id !== action.attachment.id,
        ),
        action.attachment,
      ];
      return updateDraft(draft, services, { attachments });
    }
    case "update-attachment":
      return updateDraft(draft, services, {
        attachments: draft.attachments.map((attachment) =>
          attachment.id === action.id
            ? { ...attachment, ...action.patch, id: attachment.id }
            : attachment,
        ),
      });
    case "remove-attachment":
      return updateDraft(draft, services, {
        attachments: draft.attachments.filter(
          (attachment) => attachment.id !== action.id,
        ),
      });
    case "add-context":
      return updateDraft(draft, services, {
        context: [
          ...draft.context.filter(
            (reference) => reference.id !== action.reference.id,
          ),
          action.reference,
        ],
      });
    case "remove-context":
      return updateDraft(draft, services, {
        context: draft.context.filter(
          (reference) => reference.id !== action.id,
        ),
      });
    case "set-selections":
      return updateDraft(draft, services, {
        selections: { ...draft.selections, ...action.patch },
      });
    case "set-options":
      return updateDraft(draft, services, {
        options: { ...draft.options, ...action.patch },
      });
    case "set-lifecycle":
      return updateDraft(draft, services, {
        lifecycle: {
          phase: action.phase,
          error: action.error ?? null,
          failure: action.failure ?? null,
        },
      });
    case "clear":
      return {
        ...createDraft(draft.target, services),
        selections: draft.handoff?.originalSelections ?? draft.selections,
        options: draft.options,
      };
    case "reset-all":
      return createDraft(draft.target, services);
    case "switch-target":
      return draft;
  }
}

function draftHasContent(draft: ComposerDraft): boolean {
  return !isComposerDocumentEmpty(draft.document)
    || draft.attachments.length > 0
    || draft.context.length > 0;
}

const pendingInput: ComposerSavedContent = { document: createEmptyComposerDocument(), attachments: [], context: [] };

function snapshot(
  revision: number,
  draft: ComposerDraft,
  hasTransientText = false,
): ComposerStoreSnapshot {
  const hasProcessingAssets = draft.attachments.some(
    (attachment) =>
      attachment.lifecycle === "pending" ||
      attachment.lifecycle === "uploading" ||
      attachment.lifecycle === "processing",
  );
  const hasUnavailableAssets = draft.attachments.some(
    (attachment) => attachment.lifecycle !== "ready" || attachment.uri === null,
  );
  const hasContent = draft.handoff !== undefined || draftHasContent(draft) || hasTransientText;
  return {
    revision,
    draft,
    input: draft.lifecycle.phase === "submitting" ? pendingInput : draft,
    hasContent,
    hasTransientText,
    canSubmit:
      hasContent &&
      !hasUnavailableAssets &&
      draft.lifecycle.phase !== "submitting",
    hasProcessingAssets,
    hasUnavailableAssets,
  };
}

export function createComposerController(
  target: ComposerTarget,
  services: ComposerStoreServices,
): ComposerController {
  const restoreDraft = (nextTarget: ComposerTarget): ComposerDraft => {
    const fresh = createDraft(nextTarget, services);
    try {
      const saved = services.drafts?.read(nextTarget);
      if (saved instanceof Promise) {
        void saved.then(value => {
          if (disposed || !value) return;
          const key = encodeComposerTarget(nextTarget);
          const current = draft.id === fresh.id ? draft : draftCache.get(key);
          if (!current || current.id !== fresh.id || current.document !== fresh.document
            || current.attachments !== fresh.attachments || current.context !== fresh.context) return;
          const restored = { ...current, ...value };
          if (draft.id === current.id) publish(restored);
          else draftCache.set(key, restored);
        }).catch(error => services.onDraftStorageError?.(error));
        return fresh;
      }
      return saved ? { ...fresh, ...saved } : fresh;
    } catch (error) { services.onDraftStorageError?.(error); return fresh; }
  };
  const persist = (value: ComposerDraft) => {
    try {
      const pending = services.drafts?.write(value.target, { document: value.document, attachments: value.attachments, context: value.context });
      if (pending instanceof Promise) void pending.catch(error => services.onDraftStorageError?.(error));
    }
    catch (error) { services.onDraftStorageError?.(error); }
  };
  let revision = 0;
  let contentEpoch = 0;
  let draft = restoreDraft(target);
  let currentSnapshot = snapshot(revision, draft);
  const draftCache = new Map<string, ComposerDraft>();
  const submissionIntents = new Map<string, SubmitIntent>();
  const restoringDrafts = new Set<string>();
  const listeners = new Set<() => void>();
  const interactionListeners = new Set<() => void>();
  const disposeListeners = new Set<() => void>();
  const notifyInteraction = () => { for (const listener of interactionListeners) listener(); };
  let view: ComposerViewHandle | null = null;
  let transient: {
    readonly input: ComposerTransientTextInput;
    readonly observer?: ComposerTransientTextInputObserver;
    text: string;
    interaction?: ComposerDictationInteraction;
    readonly draftId: string;
    readonly view: ComposerViewHandle | null;
    readonly contentEpoch: number;
  } | null = null;
  let submissionContinuation: ComposerTransientTextInputObserver | null = null;
  let disposed = false;

  const ensureOpen = () => {
    if (disposed) throw new Error("Composer controller is disposed");
  };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const publishSnapshot = () => {
    revision += 1;
    currentSnapshot = snapshot(
      revision,
      draft,
      (transient?.text.length ?? 0) > 0,
    );
    notify();
  };

  const publish = (next: ComposerDraft) => {
    if (next === draft) return;
    // Lifecycle/selection changes must not overwrite another surface's content.
    // Only actual content edits (including accepted-send clear) write storage.
    if (next.document !== draft.document || next.attachments !== draft.attachments || next.context !== draft.context) {
      if (encodeComposerTarget(next.target) === encodeComposerTarget(draft.target)) persist(next);
    } else if (next.target !== draft.target && next.target.type === "new-thread") {
      persist(next); // Execution placement changed without changing Draft identity.
    }
    draft = next;
    revision += 1;
    currentSnapshot = snapshot(
      revision,
      draft,
      (transient?.text.length ?? 0) > 0,
    );
    notify();
  };

  const finalizeTransient = (
    record: NonNullable<typeof transient>,
    mode: "commit" | "cancel",
    cause: ComposerTransientTextInputFinalization["cause"],
  ): boolean => {
    if (transient !== record) return false;
    transient = null;
    if (record.interaction !== undefined) notifyInteraction();
    let committed = false;
    const ownsContent = () => record.draftId === draft.id && record.view === view && record.contentEpoch === contentEpoch;
    if (mode === "commit" && ownsContent()) {
      try { committed = record.input.commit(record.text, record.interaction?.kind === "dictation" ? "append" : "selection") === true && ownsContent(); }
      catch { committed = false; }
    }
    if (!committed) record.input.cancel();
    if (cause === "submission" && committed) {
      submissionContinuation = record.observer ?? null;
    }
    record.observer?.finalized({ mode: committed ? "commit" : "cancel", cause: mode === "commit" && !committed ? "commit-rejected" : cause });
    // A real editor commit synchronously publishes its durable document; a
    // cancel or detached test View still needs to publish loss of provisional
    // sendability itself.
    if (currentSnapshot.hasTransientText) publishSnapshot();
    return committed;
  };

  const resumeSubmissionContinuation = () => {
    const observer = submissionContinuation;
    submissionContinuation = null;
    observer?.readyForNextInput?.();
  };

  return {
    getSnapshot: () => currentSnapshot,
    hasRetainedContent() {
      if (disposed) return false;
      const activeTarget = encodeComposerTarget(draft.target);
      return currentSnapshot.hasContent || [...draftCache.entries()]
        .some(([key, cached]) => key !== activeTarget && draftHasContent(cached));
    },
    hasTargetContent(target) {
      if (disposed) return false;
      const key = encodeComposerTarget(target);
      if (key === encodeComposerTarget(draft.target)) return currentSnapshot.hasContent;
      const cached = draftCache.get(key);
      return cached !== undefined && draftHasContent(cached);
    },
    getInputInteractionSnapshot: () => transient?.interaction ?? null,
    subscribeInputInteraction(listener) {
      ensureOpen(); interactionListeners.add(listener);
      return () => interactionListeners.delete(listener);
    },
    subscribe(listener) {
      ensureOpen();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispatch(action) {
      ensureOpen();
      if (restoringDrafts.has(draft.id) && action.type !== "switch-target" && action.type !== "reset-all") return;
      if (action.type === "switch-target" || action.type === "clear" || action.type === "reset-all" || action.type === "replace-content") {
        contentEpoch++;
        const active = transient;
        if (active !== null) {
          finalizeTransient(
            active,
            "cancel",
            action.type === "switch-target" ? "target-change" : "draft-reset",
          );
        }
      }
      if (action.type === "replace-content") submissionContinuation = null;
      if (action.type === "reset-all") {
        submissionContinuation = null;
        draftCache.clear();
        submissionIntents.clear();
        publish(createDraft(draft.target, services));
        return;
      }
      if (action.type === "switch-target") {
        submissionContinuation = null;
        if (action.preserveDraft && draft.target.type === "new-thread" && action.target.type === "existing-thread"
          && draft.target.execution.hostId === action.target.key.hostId && draft.lifecycle.phase === "editing") {
          draftCache.delete(encodeComposerTarget(draft.target));
          publish({ ...draft, target: action.target, updatedAt: services.now() });
          return;
        }
        const currentKey = encodeComposerTarget(draft.target);
        draftCache.set(currentKey, draft);
        const targetKey = encodeComposerTarget(action.target);
        if (currentKey === targetKey) {
          publish({
            ...draft,
            target: action.target,
            updatedAt: services.now(),
          });
          return;
        }
        const restored = draftCache.get(targetKey);
        publish(restored ?? restoreDraft(action.target));
        return;
      }
      if (action.type === "clear") {
        draftCache.delete(encodeComposerTarget(draft.target));
        submissionIntents.delete(draft.id);
      }
      publish(reduce(draft, action, services));
    },
    getDraftAttachment(draftId, attachmentId) {
      const owner = draft.id === draftId
        ? draft
        : [...draftCache.values()].find(candidate => candidate.id === draftId);
      return owner?.attachments.find(attachment => attachment.id === attachmentId) ?? null;
    },
    getDraftPhase(draftId) {
      const owner = draft.id === draftId
        ? draft
        : [...draftCache.values()].find(candidate => candidate.id === draftId);
      return owner?.lifecycle.phase ?? null;
    },
    updateDraftAttachment(draftId, attachmentId, patch) {
      ensureOpen();
      if (draft.id === draftId) {
        if (!draft.attachments.some(attachment => attachment.id === attachmentId)) return false;
        publish(reduce(draft, { type: "update-attachment", id: attachmentId, patch }, services));
        return true;
      }
      for (const [key, cached] of draftCache) {
        if (cached.id !== draftId || !cached.attachments.some(attachment => attachment.id === attachmentId)) continue;
        const next = reduce(cached, { type: "update-attachment", id: attachmentId, patch }, services);
        draftCache.set(key, next);
        persist(next);
        return true;
      }
      return false;
    },
    onDispose(listener) {
      ensureOpen();
      disposeListeners.add(listener);
      return () => disposeListeners.delete(listener);
    },
    createSubmitIntent() {
      ensureOpen();
      const active = transient;
      if (active !== null) {
        const committed = finalizeTransient(
          active,
          active.text.length > 0 ? "commit" : "cancel",
          "submission",
        );
        if (active.text.length > 0 && !committed) throw new Error("Composer input could not be inserted into its owning View");
      }
      if (!currentSnapshot.canSubmit)
        throw new Error(
          "Composer draft cannot be submitted in its current state",
        );
      const previous = submissionIntents.get(draft.id);
      if (draft.lifecycle.phase === "failed" && previous
        && encodeComposerTarget(previous.target) === encodeComposerTarget(draft.target)
        && (previous.target.type !== "new-thread" || draft.target.type === "new-thread"
          && previous.target.execution.hostId === draft.target.execution.hostId
          && JSON.stringify([previous.target.execution.workspace.cwd, previous.target.execution.workspace.projectId ?? null,
            previous.target.execution.workspace.runtimeWorkspaceRoots, previous.target.execution.environment,
            previous.target.execution.workspace.source]) === JSON.stringify([draft.target.execution.workspace.cwd,
            draft.target.execution.workspace.projectId ?? null, draft.target.execution.workspace.runtimeWorkspaceRoots,
            draft.target.execution.environment, draft.target.execution.workspace.source]))
        && (previous.document === draft.document || JSON.stringify(previous.document) === JSON.stringify(draft.document))
        && previous.attachments === draft.attachments
        && previous.context === draft.context && previous.selections === draft.selections
        && previous.options === draft.options && previous.handoff === draft.handoff) {
        // EditorView serializes its document again on every Send, including an
        // unchanged retry. Preserve delivery identity while using the current
        // document reference so later settlement still belongs to this draft.
        const retry = { ...previous, document: draft.document };
        submissionIntents.set(draft.id, retry);
        return retry;
      }
      const intent: SubmitIntent = {
        commandId: services.createId(),
        clientMessageId: services.createId(),
        target: draft.target,
        ...(draft.handoff ? { handoff: draft.handoff } : {}),
        document: draft.document,
        attachments: draft.attachments,
        context: draft.context,
        selections: draft.selections,
        options: draft.options,
        createdAt: services.now(),
      };
      // The Web editor projects model selections onto a copy of this intent and
      // reports failure with set-lifecycle. Keep the owning Draft snapshot here
      // so both that path and settleSubmission can retry the original identity.
      submissionIntents.set(draft.id, intent);
      return intent;
    },
    settleSubmission(draftId, intent, result) {
      // An async result may arrive after target navigation or controller
      // disposal. It must never clear the currently visible, unrelated Draft.
      if (disposed) return false;
      const active = draft.id === draftId;
      const cachedEntry = active ? null : [...draftCache.entries()].find(([, candidate]) => candidate.id === draftId);
      const owner = active ? draft : cachedEntry?.[1];
      if (!owner || owner.lifecycle.phase !== "submitting"
        || encodeComposerTarget(owner.target) !== encodeComposerTarget(intent.target)) return false;
      const sameContent = sameSubmissionContent(owner.document, intent.document)
        && sameSubmissionContent(owner.attachments, intent.attachments)
        && sameSubmissionContent(owner.context, intent.context);
      if ((result.status !== "failed" && result.status !== "not-sent") || !sameContent) submissionIntents.delete(draftId);
      const partial = result.status === "accepted" && result.attachmentIds !== undefined;
      const acceptedIds = partial ? new Set(result.attachmentIds) : null;
      const next = partial
        ? updateDraft(owner, services, {
          ...(result.documentAccepted && sameSubmissionContent(owner.document,intent.document) ? { document:createEmptyComposerDocument(), context:owner.context.filter(reference=>!intent.context.some(sent=>sameSubmissionContent(sent,reference))) } : {}),
          attachments: owner.attachments.filter(attachment => !acceptedIds!.has(attachment.id)
            || !intent.attachments.some(sent => sent.id === attachment.id && sameSubmissionContent(sent, attachment))),
          lifecycle: { phase: "editing", error: null, failure: null },
        })
        : result.status === "accepted" && sameContent
        ? reduce(owner, { type: "clear" }, services)
        : reduce(owner, {
          type: "set-lifecycle",
          phase: result.status === "failed" || result.status === "not-sent" ? "failed" : "editing",
          error: result.status === "failed" ? result.error
            : result.status === "not-sent" ? result.reason : null,
          failure: result.status === "not-sent" ? "not-sent" : null,
        }, services);
      if (active) {
        if (result.status === "accepted" && (sameContent || partial)) {
          contentEpoch++;
          if (transient !== null) finalizeTransient(transient, "cancel", "draft-reset");
          draftCache.delete(encodeComposerTarget(owner.target));
        }
        publish(next);
      } else if (cachedEntry) {
        draftCache.set(cachedEntry[0], next);
        // A cached Draft can settle while another View is active. Resource
        // owners still need to observe its new lifecycle before a reset.
        publishSnapshot();
      }
      return true;
    },
    async restoreQueuedContent(content, withdraw) {
      ensureOpen();
      const origin = draft;
      if (origin.lifecycle.phase === "submitting" || transient !== null
        || !isComposerDocumentEmpty(origin.document) || origin.attachments.length || origin.context.length)
        throw new Error("Keep or send the current draft before restoring a queued message");
      const key = encodeComposerTarget(origin.target);
      restoringDrafts.add(origin.id);
      publish(reduce(origin, { type: "set-lifecycle", phase: "submitting" }, services));
      const owner = () => draft.id === origin.id ? draft : draftCache.get(key)?.id === origin.id ? draftCache.get(key)! : null;
      try {
        // Establish draft custody before removing the send-queue copy. A storage
        // failure cannot discard the only persisted copy of the user's input.
        await services.drafts?.write(origin.target, content);
        if (disposed || owner()?.lifecycle.phase !== "submitting")
          throw new Error("The original draft is no longer available");
        await withdraw();
      } catch (error) {
        // A failed withdrawal leaves the queue authoritative and input unchanged.
        restoringDrafts.delete(origin.id);
        persist(origin);
        const current = owner();
        if (current?.lifecycle.phase === "submitting") {
          const next = reduce(current, { type: "set-lifecycle", phase: "editing" }, services);
          if (draft.id === origin.id) publish(next);
          else { draftCache.set(key, next); publishSnapshot(); }
        }
        throw error;
      }
      restoringDrafts.delete(origin.id);
      const restored = reduce(origin, { type: "replace-content", ...content }, services);
      if (disposed) return false; // Persisted draft custody survives the View.
      if (draft.id === origin.id) { contentEpoch++; publish(restored); return true; }
      if (draftCache.get(key)?.id === origin.id) { draftCache.set(key, restored); publishSnapshot(); }
      return false;
    },
    registerView(handle) {
      ensureOpen();
      if (view !== handle) contentEpoch++;
      if (view !== null && view !== handle && transient !== null) finalizeTransient(transient, "cancel", "view-detach");
      view = handle;
      return () => {
        if (view !== handle) return;
        contentEpoch++;
        const active = transient;
        if (active !== null) finalizeTransient(active, "cancel", "view-detach");
        submissionContinuation = null;
        view = null;
      };
    },
    focus: () => view?.focus(),
    blur: () => view?.blur(),
    insertText: (text) => view?.insertText(text),
    appendQuote: (text) => !disposed && transient === null
      && draft.lifecycle.phase !== "submitting" && text.trim().length > 0
      ? view?.appendQuote?.(text) ?? false : false,
    insertMention: (mention) => !disposed && transient === null
      && draft.lifecycle.phase !== "submitting" && Boolean(mention.id.trim() && mention.label.trim())
      ? view?.insertMention?.(mention) ?? false : false,
    beginTransientTextInput(observer) {
      ensureOpen();
      const previous = transient;
      if (previous !== null) finalizeTransient(previous, "cancel", "superseded");
      // A new producer has explicitly claimed the View; any older deferred
      // continuation can no longer resume into the same selection.
      submissionContinuation = null;
      const input = view?.beginTransientTextInput() ?? null;
      if (input === null) return null;
      const record: NonNullable<typeof transient> = { input, observer, text: "", draftId: draft.id, view, contentEpoch };
      transient = record;
      return {
        setInteraction(interaction) {
          if (transient !== record || record.interaction === interaction) return;
          record.interaction = interaction; notifyInteraction();
        },
        update(text) {
          if (transient !== record) return;
          const hadText = record.text.length > 0;
          record.text = text;
          input.update(text);
          if (hadText !== (text.length > 0)) publishSnapshot();
        },
        commit(text) {
          if (transient !== record) return false;
          record.text = text;
          return finalizeTransient(record, "commit", "producer");
        },
        cancel() {
          finalizeTransient(record, "cancel", "producer");
        },
      };
    },
    settleTransientTextContinuation() {
      ensureOpen();
      if (draft.lifecycle.phase === "submitting") return;
      resumeSubmissionContinuation();
    },
    undo: () => view?.undo(),
    redo: () => view?.redo(),
    dispose() {
      if (disposed) return;
      const active = transient;
      if (active !== null) finalizeTransient(active, "cancel", "dispose");
      submissionContinuation = null;
      disposed = true;
      for (const listener of disposeListeners) listener();
      disposeListeners.clear();
      interactionListeners.clear();
      listeners.clear();
      draftCache.clear();
      submissionIntents.clear();
      view = null;
    },
  };
}
