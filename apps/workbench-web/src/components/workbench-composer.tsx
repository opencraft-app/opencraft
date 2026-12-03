import { createContext, forwardRef, useContext, type ComponentProps, type ReactNode } from 'react';
import {
  ComposerEngineProvider,
  SwitchableOpenCraftComposer,
  type OpenCraftComposerHandle,
  type OpenCraftComposerProps,
} from '@opencraft/composer-editor';
import { TimelineEngineProvider } from '@opencraft/design-system-web/timeline-engine';
import { ComposerExtensionActions } from '../runtime/composer-action-renderers';
import { useComposerEngine } from '../runtime/use-composer-engine';
import { useTimelineEngine } from '../runtime/use-timeline-engine';
import { ComposerPanelToggle } from './composer-panel-toggle';

type ActionEnvironment = Pick<ComponentProps<typeof ComposerExtensionActions>, 'actionIds' | 'registry' | 'platform'>;
export interface WorkbenchComposerEnvironment extends ActionEnvironment {
  readonly navigationEnabled: boolean;
}

// Share capabilities, never a controller: every conversation supplies its own
// draft and submit/interrupt callbacks, including extension (e.g. dictation) input.
const Environment = createContext<WorkbenchComposerEnvironment | null>(null);
export function WorkbenchComposerProvider({
  value,
  children,
}: {
  readonly value: WorkbenchComposerEnvironment | null;
  readonly children?: ReactNode;
}) {
  const composerEngine = useComposerEngine();
  const timelineEngine = useTimelineEngine();
  return (
    <ComposerEngineProvider value={composerEngine}>
      <TimelineEngineProvider value={timelineEngine}>
        <Environment.Provider value={value}>{children}</Environment.Provider>
      </TimelineEngineProvider>
    </ComposerEngineProvider>
  );
}

export const WorkbenchComposer = forwardRef<OpenCraftComposerHandle, OpenCraftComposerProps & {
  actionsDisabled?: boolean;
  navigationForeground?: 'primary' | 'tools';
}>(function WorkbenchComposer({ actionsDisabled = false, navigationForeground = 'primary', endActions, navigationActions, ...props }, ref) {
  const environment = useContext(Environment);
  const composerEngine = useComposerEngine();
  return (
    <ComposerEngineProvider value={composerEngine}>
      <SwitchableOpenCraftComposer mentionSuggestionsEnabled={false} {...props} ref={ref}
        endActions={<>{endActions}{environment ? <ComposerExtensionActions
          actionIds={environment.actionIds} registry={environment.registry} platform={environment.platform}
          controller={props.controller} disabled={actionsDisabled} /> : null}</>}
        navigationActions={navigationActions !== undefined ? navigationActions : environment?.navigationEnabled
          ? <ComposerPanelToggle foreground={navigationForeground} /> : null}
      />
    </ComposerEngineProvider>
  );
});
