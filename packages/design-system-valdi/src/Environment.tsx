import { Component } from "valdi_core/src/Component";
import type { IRenderer } from "valdi_core/src/IRenderer";
import {
  ZERO_WINDOW_SAFE_AREA,
  resolveWindowSafeArea,
  type RawSafeAreaInput,
  type WindowSafeArea,
} from "./SafeArea";
import {
  desktopMetrics,
  themeColors,
  touchMetrics,
  valdiTouch,
  type ColorTokens,
  type DensityMetrics,
} from "./tokens";

export type ValdiUiDensity = "touch" | "compact";

export interface ValdiEnvironmentState {
  readonly density: ValdiUiDensity;
  readonly dark: boolean;
  readonly reducedMotion: boolean;
  readonly safeArea: WindowSafeArea;
}

export interface ValdiEnvironmentPatch {
  readonly density?: ValdiUiDensity;
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly reducedMotion?: boolean;
  readonly safeArea?: WindowSafeArea;
}

export interface ValdiEnvironmentContext {
  readonly __ocEnvScopeId?: string;
  readonly density?: ValdiUiDensity;
  readonly dark?: boolean;
  readonly reducedMotion?: boolean;
  readonly safeArea?: WindowSafeArea;
}

export interface ResolvedValdiEnvironment {
  readonly density: ValdiUiDensity;
  readonly touch: boolean;
  readonly dark: boolean;
  readonly reducedMotion: boolean;
  readonly safeArea: WindowSafeArea;
  readonly c: ColorTokens;
  readonly m: DensityMetrics;
}

function isSameWindowSafeArea(a: WindowSafeArea, b: WindowSafeArea): boolean {
  return (
    a.edge.top === b.edge.top &&
    a.edge.right === b.edge.right &&
    a.edge.bottom === b.edge.bottom &&
    a.edge.left === b.edge.left &&
    a.header.left === b.header.left &&
    a.header.right === b.header.right &&
    a.header.top === b.header.top
  );
}

type SubscriberEntry = {
  readonly component: Component<any, any>;
  destroyed: boolean;
};

let nextSubScopeSeq = 0;
const scopedStates = new Map<string, ValdiEnvironmentState>();
const scopedSubscribers = new Map<string, Set<SubscriberEntry>>();
const registeredComponents = new WeakSet<object>();

function normalizePatchToDensity(patch?: ValdiEnvironmentPatch | null): ValdiUiDensity | undefined {
  if (!patch) return undefined;
  if (patch.density === "touch" || patch.density === "compact") return patch.density;
  if (patch.touch !== undefined && patch.touch !== null) return Boolean(patch.touch) ? "touch" : "compact";
  return undefined;
}

function resolveScopeIdFromComponent(component: Component<any, any>): string {
  const ctx = component.context as ValdiEnvironmentContext | undefined;
  if (ctx && typeof ctx.__ocEnvScopeId === "string" && ctx.__ocEnvScopeId.length > 0) {
    return ctx.__ocEnvScopeId;
  }
  const rendererContextId = (component.renderer as { readonly contextId?: unknown } | undefined)?.contextId;
  if (rendererContextId !== undefined && rendererContextId !== null && String(rendererContextId).length > 0) {
    return `root:${String(rendererContextId)}`;
  }
  return "root:default";
}

export function resolveRendererEnvironmentScopeId(renderer: { readonly contextId?: unknown } | null | undefined): string {
  const id = renderer?.contextId;
  return id !== undefined && id !== null && String(id).length > 0 ? `root:${String(id)}` : "root:default";
}

function readScopeBaseline(component?: Component<any, any>): ValdiEnvironmentState {
  const ctx = component?.context as ValdiEnvironmentContext | undefined;
  const fallbackTouch = valdiTouch();
  return {
    density: ctx?.density ?? (fallbackTouch ? "touch" : "compact"),
    dark: ctx?.dark ?? false,
    reducedMotion: ctx?.reducedMotion ?? false,
    safeArea: ctx?.safeArea ?? ZERO_WINDOW_SAFE_AREA,
  };
}

function notifyScopeSubscribers(scopeId: string, batchRenderer?: IRenderer): void {
  const subs = scopedSubscribers.get(scopeId);
  if (!subs || subs.size === 0) return;
  const activeEntries = Array.from(subs).filter((e) => !e.destroyed);
  if (activeEntries.length === 0) return;

  const flush = () => {
    for (const entry of activeEntries) {
      if (!entry.destroyed) {
        entry.component.scheduleRender();
      }
    }
  };

  const targetRenderer = batchRenderer ?? activeEntries[0]?.component.renderer;
  if (targetRenderer && typeof targetRenderer.batchUpdates === "function") {
    targetRenderer.batchUpdates(flush);
  } else {
    flush();
  }
}

/**
 * Updates the container-scoped environment traits (`density`, `dark`, `reducedMotion`, `safeArea`)
 * for a mounted root renderer or subtree without polluting any other Valdi surface.
 */
export function setScopeEnvironment(
  scopeId: string,
  patch: ValdiEnvironmentPatch,
  batchRenderer?: IRenderer,
): void {
  const prev = scopedStates.get(scopeId) ?? {
    density: valdiTouch() ? "touch" : "compact",
    dark: false,
    reducedMotion: false,
    safeArea: ZERO_WINDOW_SAFE_AREA,
  };
  const nextDensity = normalizePatchToDensity(patch) ?? prev.density;
  const nextDark = patch.dark !== undefined ? Boolean(patch.dark) : prev.dark;
  const nextReducedMotion = patch.reducedMotion !== undefined ? Boolean(patch.reducedMotion) : prev.reducedMotion;
  const nextSafeArea = patch.safeArea ?? prev.safeArea;

  if (
    prev.density === nextDensity &&
    prev.dark === nextDark &&
    prev.reducedMotion === nextReducedMotion &&
    isSameWindowSafeArea(prev.safeArea, nextSafeArea) &&
    scopedStates.has(scopeId)
  ) {
    return;
  }

  scopedStates.set(scopeId, {
    density: nextDensity,
    dark: nextDark,
    reducedMotion: nextReducedMotion,
    safeArea: nextSafeArea,
  });
  notifyScopeSubscribers(scopeId, batchRenderer);
}

/**
 * Disposes container-scoped environment records when a root surface unmounts.
 */
export function clearScopeEnvironment(scopeId: string): void {
  scopedStates.delete(scopeId);
  scopedSubscribers.delete(scopeId);
}

/**
 * Publishes container-level environment traits from a root Valdi Surface component
 * (e.g. `MobileNativeChatSurface`, `MobileNativePageShell`, `MobileNativeOverlay`)
 * so all nested descendants automatically inherit `density`, `dark`, and `safeArea`.
 */
export function provideValdiEnvironment(
  component: Component<any, any>,
  patch: ValdiEnvironmentPatch,
): void {
  const scopeId = resolveScopeIdFromComponent(component);
  setScopeEnvironment(scopeId, patch, component.renderer);
}

/**
 * Resolves the effective `{ density, touch, dark, reducedMotion, safeArea, c, m }` for `component`
 * and subscribes `component` to container-level environment changes automatically.
 *
 * Precedence:
 * 1. Explicit `overrides` argument (when defined)
 * 2. Explicit `component.viewModel` prop override (`density` / `touch`, `dark`, `reducedMotion`, `safeArea*`)
 * 3. Container / `<ValdiEnvironmentScope>` subtree trait (`scopedStates` / `component.context`)
 */
export function resolveEnvironment(
  component: Component<any, any>,
  overrides?: ValdiEnvironmentPatch,
): ResolvedValdiEnvironment {
  const scopeId = resolveScopeIdFromComponent(component);

  if (!registeredComponents.has(component)) {
    registeredComponents.add(component);
    let set = scopedSubscribers.get(scopeId);
    if (!set) {
      set = new Set();
      scopedSubscribers.set(scopeId, set);
    }
    const entry: SubscriberEntry = { component, destroyed: false };
    set.add(entry);
    component.registerDisposable(() => {
      entry.destroyed = true;
      set?.delete(entry);
      if (set && set.size === 0) {
        scopedSubscribers.delete(scopeId);
      }
    });
  }

  const scoped = scopedStates.get(scopeId) ?? readScopeBaseline(component);
  const vm = (component.viewModel ?? {}) as ValdiEnvironmentPatch & RawSafeAreaInput;

  const explicitDensity = normalizePatchToDensity(overrides) ?? normalizePatchToDensity(vm);
  const density: ValdiUiDensity = explicitDensity ?? scoped.density;
  const touch = density === "touch";
  const dark =
    overrides?.dark !== undefined
      ? Boolean(overrides.dark)
      : vm.dark !== undefined
        ? Boolean(vm.dark)
        : scoped.dark;
  const reducedMotion =
    overrides?.reducedMotion !== undefined
      ? Boolean(overrides.reducedMotion)
      : vm.reducedMotion !== undefined
        ? Boolean(vm.reducedMotion)
        : scoped.reducedMotion;
  const baseSafeArea = overrides?.safeArea ?? vm.safeArea ?? scoped.safeArea;
  const safeArea = resolveWindowSafeArea(vm, baseSafeArea);

  return {
    density,
    touch,
    dark,
    reducedMotion,
    safeArea,
    c: themeColors(dark),
    m: touch ? touchMetrics : desktopMetrics,
  };
}

export type ValdiEnvironmentScopeProps = {
  readonly density?: ValdiUiDensity;
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly reducedMotion?: boolean;
  readonly safeArea?: WindowSafeArea;
};

/**
 * Subtree environment boundary (analogous to SwiftUI `.environment(\.controlSize, ...)`
 * or UIKit `UITraitCollection` override) allowing side-by-side `touch` and `compact`
 * previews inside the same Valdi runtime without cross-talk.
 */
export class ValdiEnvironmentScope extends Component<ValdiEnvironmentScopeProps, ValdiEnvironmentContext> {
  private readonly ownedScopeId: string;

  constructor(renderer: IRenderer, viewModel: ValdiEnvironmentScopeProps, componentContext: ValdiEnvironmentContext) {
    const subScopeId = `sub:${++nextSubScopeSeq}`;
    const density = normalizePatchToDensity(viewModel) ?? componentContext?.density;
    const mergedContext: ValdiEnvironmentContext = {
      ...componentContext,
      __ocEnvScopeId: subScopeId,
      ...(density !== undefined ? { density } : {}),
      ...(viewModel?.dark !== undefined ? { dark: viewModel.dark } : {}),
      ...(viewModel?.reducedMotion !== undefined ? { reducedMotion: viewModel.reducedMotion } : {}),
      ...(viewModel?.safeArea !== undefined ? { safeArea: viewModel.safeArea } : {}),
    };
    super(renderer, viewModel, mergedContext);
    this.ownedScopeId = subScopeId;
  }

  onCreate(): void {
    this.syncScope();
  }

  onViewModelUpdate(): void {
    this.syncScope();
  }

  onDestroy(): void {
    clearScopeEnvironment(this.ownedScopeId);
  }

  private syncScope(): void {
    const parentCtx = this.context;
    setScopeEnvironment(
      this.ownedScopeId,
      {
        density: normalizePatchToDensity(this.viewModel) ?? parentCtx?.density,
        dark: this.viewModel.dark ?? parentCtx?.dark,
        reducedMotion: this.viewModel.reducedMotion ?? parentCtx?.reducedMotion,
        safeArea: this.viewModel.safeArea ?? parentCtx?.safeArea,
      },
      this.renderer,
    );
  }

  onRender(): void {
    <slot />;
  }
}
