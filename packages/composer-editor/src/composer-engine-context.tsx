import { createContext, forwardRef, useContext, useEffect, useState } from "react";
import {
  OpenCraftComposer,
  type OpenCraftComposerHandle,
  type OpenCraftComposerProps,
} from "./composer-editor";

export type ComposerEngineKind = "web" | "valdi";

const ComposerEngineContext = createContext<ComposerEngineKind>("web");

export const ComposerEngineProvider = ComposerEngineContext.Provider;

export function useComposerEngineContext(): ComposerEngineKind {
  return useContext(ComposerEngineContext);
}

type ComposerComponent = typeof OpenCraftComposer;

let cachedValdiComposer: ComposerComponent | null = null;
let pendingValdiComposer: Promise<ComposerComponent> | null = null;

function loadValdiComposer(): Promise<ComposerComponent> {
  if (cachedValdiComposer) return Promise.resolve(cachedValdiComposer);
  if (!pendingValdiComposer) {
    pendingValdiComposer = import("./valdi-composer-editor").then((mod) => {
      cachedValdiComposer = mod.ValdiOpenCraftComposer;
      return mod.ValdiOpenCraftComposer;
    });
  }
  return pendingValdiComposer;
}

export const SwitchableOpenCraftComposer = forwardRef<
  OpenCraftComposerHandle,
  OpenCraftComposerProps
>(function SwitchableOpenCraftComposer(props, ref) {
  const engine = useComposerEngineContext();
  const [valdiComp, setValdiComp] = useState<ComposerComponent | null>(() => cachedValdiComposer);

  useEffect(() => {
    if (engine !== "valdi" || cachedValdiComposer || valdiComp) return;
    let cancelled = false;
    void loadValdiComposer().then((loaded) => {
      if (!cancelled) setValdiComp(() => loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [engine, valdiComp]);

  if (engine === "valdi") {
    const ActiveValdi = cachedValdiComposer ?? valdiComp;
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
