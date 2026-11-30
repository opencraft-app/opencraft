import { useEffect, useRef } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { OnboardingSnapshot } from "@opencraft/appserver-protocol";

const FOCUS_RESCAN_COOLDOWN_MS = 3_000;
const lastRescanAtByHost = new Map<string, number>();
const inFlightRescanByHost = new Map<string, Promise<OnboardingSnapshot | null>>();

/**
 * Resolves the sibling Connected-Agent Host (`local` on Electron,
 * `opencraft-server` on Headless Web) when the active conversation host is the
 * built-in Codex bridge (`local-codex`), which does not serve
 * `opencraft/agents/onboarding/*` itself.
 */
export function resolveOnboardingHostId(
  hostId: string,
  profiles: readonly { readonly hostId: string; readonly enabled?: boolean }[],
): string {
  if (hostId !== "local-codex") return hostId;
  if (profiles.some((profile) => profile.enabled !== false && profile.hostId === "local")) return "local";
  if (profiles.some((profile) => profile.enabled !== false && profile.hostId === "opencraft-server")) {
    return "opencraft-server";
  }
  return hostId;
}

function snapshotFingerprint(snapshot: OnboardingSnapshot | undefined): string {
  if (!snapshot || !Array.isArray(snapshot.agents)) return "";
  return JSON.stringify(
    snapshot.agents.map((agent) => [
      agent.id,
      agent.installed,
      agent.version,
      agent.authenticated,
      agent.account,
      agent.activity?.kind ?? null,
      agent.activity?.phase ?? null,
    ]),
  );
}

function readinessFingerprint(snapshot: OnboardingSnapshot | undefined): string {
  if (!snapshot || !Array.isArray(snapshot.agents)) return "";
  return JSON.stringify(
    snapshot.agents.map((agent) => [
      agent.id,
      agent.installed && agent.authenticated === true && agent.activity?.phase !== "running",
    ]),
  );
}

/**
 * Silently re-checks local coding agents when the user switches back to the
 * OpenCraft window (e.g. after running `claude auth login` or installing a CLI
 * in Terminal), updating TanStack Query cache in-place without triggering
 * loading skeletons or spinners.
 */
export function useSilentOnboardingRescan({
  enabled,
  hostId,
  queryKey,
  queryClient,
  requestRescan,
  onReadinessChanged,
}: {
  readonly enabled: boolean;
  readonly hostId: string;
  readonly queryKey: readonly unknown[];
  readonly queryClient: QueryClient;
  readonly requestRescan: () => Promise<OnboardingSnapshot>;
  readonly onReadinessChanged?: () => void;
}): void {
  const latestRef = useRef({ queryKey, queryClient, requestRescan, onReadinessChanged });
  latestRef.current = { queryKey, queryClient, requestRescan, onReadinessChanged };

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof document === "undefined") return;
    let disposed = false;

    const triggerSilentRescan = () => {
      if (disposed || document.visibilityState === "hidden") return;
      let flight = inFlightRescanByHost.get(hostId);
      if (!flight) {
        const now = Date.now();
        const lastAt = lastRescanAtByHost.get(hostId) ?? 0;
        if (now - lastAt < FOCUS_RESCAN_COOLDOWN_MS) return;
        lastRescanAtByHost.set(hostId, now);
        flight = latestRef.current
          .requestRescan()
          .then((res) => (res && typeof res === "object" && Array.isArray(res.agents) ? res : null))
          .catch(() => null)
          .finally(() => {
            inFlightRescanByHost.delete(hostId);
          });
        inFlightRescanByHost.set(hostId, flight);
      }

      void flight.then((next) => {
        if (disposed || !next) return;
        const { queryKey: key, queryClient: client, onReadinessChanged: notifyChanged } = latestRef.current;
        const prev = client.getQueryData<OnboardingSnapshot>(key);
        if (snapshotFingerprint(prev) === snapshotFingerprint(next)) return;
        const readinessChanged = readinessFingerprint(prev) !== readinessFingerprint(next);
        client.setQueryData(key, next);
        if (readinessChanged) {
          void client.invalidateQueries({ queryKey: [...key, "models"] });
          notifyChanged?.();
        }
      });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") triggerSilentRescan();
    };

    window.addEventListener("focus", triggerSilentRescan);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      window.removeEventListener("focus", triggerSilentRescan);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled, hostId]);
}
