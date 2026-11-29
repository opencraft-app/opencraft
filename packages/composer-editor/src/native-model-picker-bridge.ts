import { useEffect, useRef } from "react";
import type { ModelPickerSurfaceProps } from "@opencraft/design-system-web/valdi";

interface NativeMobileWindow extends Window {
  readonly opencraftMobile?: {
    readonly version: number;
    readonly runtimeId: string;
    readonly capabilities?: {
      readonly valdi?: boolean;
      readonly valdiModelSheet?: boolean;
    };
  };
  readonly opencraftMobileHost?: {
    postMessage(raw: string): void;
  };
  readonly ReactNativeWebView?: {
    postMessage(raw: string): void;
  };
}

let nextModelSheetSession = 0;

function resolveHostBridge(w: NativeMobileWindow): { postMessage(raw: string): void } | null {
  if (w.opencraftMobileHost && typeof w.opencraftMobileHost.postMessage === "function") {
    return w.opencraftMobileHost;
  }
  if (w.ReactNativeWebView && typeof w.ReactNativeWebView.postMessage === "function") {
    return w.ReactNativeWebView;
  }
  return null;
}

export function hasNativeValdiModelSheet(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as NativeMobileWindow;
  return w.opencraftMobile?.capabilities?.valdiModelSheet === true && resolveHostBridge(w) !== null;
}

function serializeModelPickerData(vm: ModelPickerSurfaceProps): Record<string, unknown> {
  return {
    dark: Boolean(vm.dark),
    touch: vm.touch !== false,
    layer: vm.layer,
    reasoningLabel: vm.reasoningLabel,
    ...(vm.activeEffortId != null ? { activeEffortId: vm.activeEffortId } : {}),
    ...(vm.activeEffortDisplayLabel !== undefined ? { activeEffortDisplayLabel: vm.activeEffortDisplayLabel } : {}),
    effortOptions: vm.effortOptions,
    currentModelLabel: vm.currentModelLabel,
    changeModelAriaLabel: vm.changeModelAriaLabel,
    fastModeAvailable: Boolean(vm.fastModeAvailable && vm.onToggleFastMode),
    fastModeActive: Boolean(vm.fastModeActive),
    ...(vm.fastModeLabel !== undefined ? { fastModeLabel: vm.fastModeLabel } : {}),
    canResetEffort: Boolean(vm.canResetEffort && vm.onResetEffort),
    ...(vm.resetEffortLabel !== undefined ? { resetEffortLabel: vm.resetEffortLabel } : {}),
    effortDisabled: Boolean(vm.effortDisabled),
    ...(vm.machineSectionLabel !== undefined ? { machineSectionLabel: vm.machineSectionLabel } : {}),
    machineTabs: vm.machineTabs,
    ...(vm.selectedMachineId !== undefined ? { selectedMachineId: vm.selectedMachineId } : {}),
    agentSectionLabel: vm.agentSectionLabel,
    agentTabs: vm.agentTabs,
    ...(vm.selectedAgentId !== undefined ? { selectedAgentId: vm.selectedAgentId } : {}),
    ...(vm.crossMachineNotice !== undefined ? { crossMachineNotice: vm.crossMachineNotice } : {}),
    ...(vm.handoffNotice !== undefined ? { handoffNotice: vm.handoffNotice } : {}),
    searchLabel: vm.searchLabel,
    ...(vm.clearSearchLabel !== undefined ? { clearSearchLabel: vm.clearSearchLabel } : {}),
    query: vm.query,
    modelsHeading: vm.modelsHeading,
    families: vm.families,
    ...(vm.emptySearchText !== undefined ? { emptySearchText: vm.emptySearchText } : {}),
    ...(vm.statusMessage !== undefined ? { statusMessage: vm.statusMessage } : {}),
    statusError: Boolean(vm.statusError),
    ...(vm.retryLabel !== undefined && vm.onRetry ? { retryLabel: vm.retryLabel } : {}),
    ...(vm.configureLabel !== undefined && vm.onConfigure ? { configureLabel: vm.configureLabel } : {}),
    busy: Boolean(vm.busy),
  };
}

export function useNativeValdiModelSheet(
  enabled: boolean,
  viewModel: ModelPickerSurfaceProps | null,
  requestCloseMenu: () => void,
): boolean {
  const active = enabled && viewModel !== null && hasNativeValdiModelSheet();
  const latestVmRef = useRef<ModelPickerSurfaceProps | null>(viewModel);
  const closeRef = useRef(requestCloseMenu);
  const sessionIdRef = useRef<string | null>(null);
  const lastJsonRef = useRef<string>("");

  latestVmRef.current = viewModel;
  closeRef.current = requestCloseMenu;

  useEffect(() => {
    if (!active) return;
    const w = window as NativeMobileWindow;
    const identity = w.opencraftMobile;
    const bridge = resolveHostBridge(w);
    const initialVm = latestVmRef.current;
    if (!identity || !bridge || !initialVm) return;

    const sessionId = String(++nextModelSheetSession);
    sessionIdRef.current = sessionId;
    const data = serializeModelPickerData(initialVm);
    const initialJson = JSON.stringify(data);
    lastJsonRef.current = initialJson;

    bridge.postMessage(
      JSON.stringify({
        ...identity,
        type: "model-picker-present",
        sessionId,
        viewModel: data,
      }),
    );

    const onEvent = (event: Event) => {
      const detail = (event as CustomEvent).detail as Record<string, unknown> | undefined;
      if (!detail || detail.runtimeId !== identity.runtimeId || detail.sessionId !== sessionId) return;

      if (detail.type === "model-picker-dismissed") {
        sessionIdRef.current = null;
        closeRef.current();
        return;
      }

      if (detail.type === "model-picker-action") {
        const vm = latestVmRef.current;
        if (!vm) return;
        const action = typeof detail.action === "string" ? detail.action : "";
        const value = typeof detail.value === "string" ? detail.value : "";

        switch (action) {
          case "switch-to-models":
            vm.onSwitchToModels();
            break;
          case "select-effort":
            if (value) {
              vm.onSelectEffort(value);
              closeRef.current();
            }
            break;
          case "toggle-fast-mode":
            vm.onToggleFastMode?.();
            break;
          case "reset-effort":
            vm.onResetEffort?.();
            break;
          case "select-machine":
            if (value) vm.onSelectMachine(value);
            break;
          case "select-agent":
            if (value) vm.onSelectAgent(value);
            break;
          case "query-change":
            vm.onQueryChange(value);
            break;
          case "select-family":
            if (value) {
              vm.onSelectFamily(value);
              closeRef.current();
            }
            break;
          case "retry":
            vm.onRetry?.();
            break;
          case "configure":
            vm.onConfigure?.();
            closeRef.current();
            break;
          default:
            break;
        }
      }
    };

    window.addEventListener("opencraft-mobile", onEvent);
    return () => {
      window.removeEventListener("opencraft-mobile", onEvent);
      if (sessionIdRef.current === sessionId) {
        sessionIdRef.current = null;
        bridge.postMessage(
          JSON.stringify({
            ...identity,
            type: "model-picker-dismiss",
            sessionId,
          }),
        );
      }
    };
  }, [active]);

  useEffect(() => {
    if (!active || !viewModel || !sessionIdRef.current) return;
    const w = window as NativeMobileWindow;
    const identity = w.opencraftMobile;
    const bridge = resolveHostBridge(w);
    if (!identity || !bridge) return;
    const data = serializeModelPickerData(viewModel);
    const nextJson = JSON.stringify(data);
    if (nextJson === lastJsonRef.current) return;
    lastJsonRef.current = nextJson;
    bridge.postMessage(
      JSON.stringify({
        ...identity,
        type: "model-picker-update",
        sessionId: sessionIdRef.current,
        viewModel: data,
      }),
    );
  });

  return active;
}
