export type CloudRelayErrorCode =
  "invalid_or_expired_code" | "share_expired" | "rate_limited" | "network" | "approval_timeout" | "generic";

export interface CloudRelayPairingBannerState {
  readonly phase: "idle" | "redeeming" | "pending_approval" | "connected" | "offline" | "error";
  readonly shortCode?: string;
  readonly machineId?: string;
  readonly machineName?: string;
  readonly relayOrigin?: string;
  readonly errorCode?: CloudRelayErrorCode;
  readonly errorMessage?: string;
}

let pairingBannerState: CloudRelayPairingBannerState = { phase: "idle" };
const pairingBannerListeners = new Set<() => void>();

export function setCloudRelayPairingState(next: CloudRelayPairingBannerState): void {
  pairingBannerState = next;
  for (const listener of pairingBannerListeners) listener();
}

export function getCloudRelayPairingState(): CloudRelayPairingBannerState {
  return pairingBannerState;
}

export function subscribeCloudRelayPairingState(listener: () => void): () => void {
  pairingBannerListeners.add(listener);
  return () => pairingBannerListeners.delete(listener);
}

export function dismissCloudRelayPairingState(): void {
  setCloudRelayPairingState({ phase: "idle" });
}

let standalonePortalOpen = (() => {
  try {
    if (typeof window === "undefined") return false;
    const cleanPath = window.location.pathname.replace(/\/+$/u, "");
    return (
      cleanPath === "/claim" ||
      cleanPath === "/pair" ||
      cleanPath.startsWith("/s/") ||
      window.sessionStorage.getItem("opencraft.pending-claim-href") !== null
    );
  } catch {
    return false;
  }
})();

const standalonePortalListeners = new Set<() => void>();
const workbenchReinitListeners = new Set<() => void>();

export function requestWorkbenchReinitialize(): void {
  for (const listener of workbenchReinitListeners) listener();
}

export function subscribeWorkbenchReinitialize(listener: () => void): () => void {
  workbenchReinitListeners.add(listener);
  return () => workbenchReinitListeners.delete(listener);
}

export function getCloudRelayStandalonePortalOpen(): boolean {
  return standalonePortalOpen;
}

export function openCloudRelayStandalonePortal(): void {
  if (standalonePortalOpen) return;
  standalonePortalOpen = true;
  for (const listener of standalonePortalListeners) listener();
}

export function closeCloudRelayStandalonePortal(): void {
  if (!standalonePortalOpen) return;
  standalonePortalOpen = false;
  for (const listener of standalonePortalListeners) listener();
}

export function subscribeCloudRelayStandalonePortal(listener: () => void): () => void {
  standalonePortalListeners.add(listener);
  return () => standalonePortalListeners.delete(listener);
}
