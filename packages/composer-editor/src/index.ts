export type { AttachmentResolver, AttachmentProgress, ComposerImageEditSession } from "./attachment-preview-session";
export { modelChoiceFamilies, chooseFamilyModel } from "./model-choice-families";
export { modelEffortLabel } from "./model-choice-labels";
export { ComposerAttachedRail } from "./attached-rail";
export { OpenCraftComposer, composerSchema } from "./composer-editor";
export {
  catalogSuggestion,
  compactModelLabel,
  displayPermissionDescription,
  displayPermissionLabel,
  hasPermissionProfileChoices,
  localCommandSuggestions,
  permissionModeFromStoredValue,
  readableModelIdentifier,
  type Suggestion,
} from "./composer-editor";
export { useValdiModelPickerModel } from "./composer-model-menu";
export {
  ValdiOpenCraftComposer,
  suggestionIconName,
  suggestionToAtomicInline,
} from "./valdi-composer-editor";
export {
  ComposerEngineProvider,
  SwitchableOpenCraftComposer,
  useComposerEngineContext,
  type ComposerEngineKind,
} from "./composer-engine-context";
export { composerAgentBrand } from "./agent-menu-sources";
export type {
  OpenCraftComposerHandle,
  OpenCraftComposerProps,
  ComposerShortcutCommand,
  ComposerQueuedSubmissionPresentation,
  ComposerEffectiveSelections,
  ComposerExecutionTarget,
  ComposerAgentContinuation,
  ComposerAgentCycleDirection,
  ComposerAgentModelGroup,
  ComposerModelOption,
  ComposerPermissionOption,
  ComposerReasoningEffortOption,
  ComposerSelectionCatalog,
} from "./composer-editor";
export * from "./prosemirror-codec";
export { resolveComposerFooterDensity } from "./responsive-footer";
export type {
  ComposerFooterDensity,
  ComposerFooterMeasurements,
} from "./responsive-footer";
export { contentBlocksToPrompt, createClientId } from "@opencraft/composer-core";
export type {
  AttachmentBlock,
  CommandBlock,
  ContentBlock,
  MentionBlock,
  ResourceBlock,
  TextBlock,
} from "@opencraft/composer-core";

export { groupComposerModels } from "./session-model-picker";

export { ConversationReferenceProvider, useConversationReferences } from "./conversation-references";
export type { ConversationReferencePort } from "./conversation-references";
