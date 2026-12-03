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

export const SwitchableOpenCraftComposer = forwardRef<
  OpenCraftComposerHandle,
  OpenCraftComposerProps
>(function SwitchableOpenCraftComposer(props, ref) {
  const engine = useComposerEngineContext();
  const [valdiMod, setValdiMod] = useState<ValdiComposerModule | null>(() => cachedValdiComposerModule);

  useEffect(() => {
    if (engine !== "valdi" || cachedValdiComposerModule || valdiMod) return;
    let cancelled = false;
    void preloadValdiComposer().then((loaded) => {
      if (!cancelled) setValdiMod(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [engine, valdiMod]);

  if (engine === "valdi") {
    const ActiveValdi = (cachedValdiComposerModule ?? valdiMod)?.ValdiOpenCraftComposer;
    if (!ActiveValdi) {
      return (
        <div
          className="opencraft-composer-stack opencraft-composer-stack--valdi"
          data-composer-engine="valdi"
          data-loading="true"
          style={{ minHeight: props.presentation === "message" ? 44 : 84, width: "100%" }}
        />
      );
    }
    return <ActiveValdi {...props} ref={ref} />;
  }
  return <OpenCraftComposer {...props} ref={ref} />;
});
