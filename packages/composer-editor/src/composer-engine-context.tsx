import { createContext, forwardRef, useContext, useEffect, useState } from "react";
import { OpenCraftComposer, type OpenCraftComposerHandle, type OpenCraftComposerProps } from "./composer-editor";

type ValdiComposerModule = typeof import("./valdi-composer-editor");

let cachedValdiComposerModule: ValdiComposerModule | null = null;
let pendingValdiComposerImport: Promise<ValdiComposerModule> | null = null;

export function preloadValdiComposer(): Promise<ValdiComposerModule> {
  if (cachedValdiComposerModule) return Promise.resolve(cachedValdiComposerModule);
  if (!pendingValdiComposerImport) {
    pendingValdiComposerImport = import("./valdi-composer-editor").then((mod) => {
      cachedValdiComposerModule = mod;
      return mod;
    });
  }
  return pendingValdiComposerImport;
}

export type ComposerEngineKind = "web" | "valdi";

const ComposerEngineContext = createContext<ComposerEngineKind>("web");

export const ComposerEngineProvider = ComposerEngineContext.Provider;

export function useComposerEngineContext(): ComposerEngineKind {
  return useContext(ComposerEngineContext);
}

export const SwitchableOpenCraftComposer = forwardRef<OpenCraftComposerHandle, OpenCraftComposerProps>(
  function SwitchableOpenCraftComposer(props, ref) {
    const engine = useComposerEngineContext();
    const isValdi = engine === "valdi";
    const [valdiMod, setValdiMod] = useState<ValdiComposerModule | null>(() => cachedValdiComposerModule);

    useEffect(() => {
      if (!isValdi || valdiMod) return;
      let cancelled = false;
      void preloadValdiComposer().then((loaded) => {
        if (!cancelled) setValdiMod(loaded);
      });
      return () => {
        cancelled = true;
      };
    }, [isValdi, valdiMod]);

    const ActiveComposer = isValdi && valdiMod ? valdiMod.ValdiOpenCraftComposer : OpenCraftComposer;
    return <ActiveComposer {...props} ref={ref} />;
  },
);
