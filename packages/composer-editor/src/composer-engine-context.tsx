import { createContext, forwardRef, useContext } from "react";
import {
  OpenCraftComposer,
  type OpenCraftComposerHandle,
  type OpenCraftComposerProps,
} from "./composer-editor";
import { ValdiOpenCraftComposer } from "./valdi-composer-editor";

export type ComposerEngineKind = "web" | "valdi";

const ComposerEngineContext = createContext<ComposerEngineKind>("web");

export const ComposerEngineProvider = ComposerEngineContext.Provider;

export function useComposerEngineContext(): ComposerEngineKind {
  return useContext(ComposerEngineContext);
}

export const SwitchableOpenCraftComposer = forwardRef<
  OpenCraftComposerHandle,
  OpenCraftComposerProps
>(function SwitchableOpenCraftComposer(props, ref) {
  const engine = useComposerEngineContext();
  const ActiveComposer = engine === "valdi" ? ValdiOpenCraftComposer : OpenCraftComposer;
  return <ActiveComposer {...props} ref={ref} />;
});
