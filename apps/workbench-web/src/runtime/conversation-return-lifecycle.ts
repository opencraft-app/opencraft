import { createConversationReturnProbe } from "@opencraft/workbench-runtime/conversation-return-probe";

export interface ConversationLifecycleSnapshot {
  readonly visible: boolean;
  readonly online: boolean;
  /** Monotonic route generation when the lifecycle source can observe route changes. */
  readonly networkEpoch?: number;
}

export interface ConversationLifecycleSource {
  getSnapshot(): ConversationLifecycleSnapshot;
  subscribe(listener: (snapshot: ConversationLifecycleSnapshot) => void): () => void;
}

export function bindConversationReturnLifecycle(input: {
  readonly source: ConversationLifecycleSource;
  readonly getRuntime: () => { getSnapshot(): { readonly phase: string }; requestRecovery?(): void };
  readonly getLease: () => { setRecoveryVisibility(visible: boolean): void; retryRestore(): Promise<void> } | null;
  readonly now?: () => number;
}): () => void {
  const probe = createConversationReturnProbe();
  const now = input.now ?? Date.now;
  let disposed = false;
  let previous = input.source.getSnapshot();
  let onlineRetry: ReturnType<typeof setTimeout> | undefined;
  if (!previous.visible) probe.background(now());
  if (!previous.online) probe.offline();
  input.getLease()?.setRecoveryVisibility(previous.visible && previous.online);
  const recover = () => {
    if (disposed || !previous.visible || !previous.online) return;
    const runtime = input.getRuntime();
    if (runtime.getSnapshot().phase !== "ready") {
      runtime.requestRecovery?.();
      return;
    }
    void input
      .getLease()
      ?.retryRestore()
      .catch(() => undefined);
  };
  const cancelOnlineRetry = () => {
    clearTimeout(onlineRetry);
    onlineRetry = undefined;
  };
  const recoverNetwork = (at: number) => {
    if (disposed || !previous.visible || !previous.online) return;
    const hasRouteGeneration = previous.networkEpoch !== undefined;
    if (probe.online(at, hasRouteGeneration)) {
      cancelOnlineRetry();
      recover();
      return;
    }
    const delay = hasRouteGeneration ? probe.onlineRetryDelay(at) : null;
    if (delay !== null && onlineRetry === undefined) {
      onlineRetry = setTimeout(() => {
        onlineRetry = undefined;
        recoverNetwork(now());
      }, delay);
    }
  };
  const stop = input.source.subscribe((snapshot) => {
    if (disposed) return;
    const changedVisibility = previous.visible !== snapshot.visible;
    const routeChanged =
      previous.networkEpoch !== undefined &&
      snapshot.networkEpoch !== undefined &&
      snapshot.networkEpoch > previous.networkEpoch;
    previous = snapshot;
    input.getLease()?.setRecoveryVisibility(snapshot.visible && snapshot.online);
    if (!snapshot.online || routeChanged) probe.offline();
    const at = now();
    if (changedVisibility && !snapshot.visible) probe.background(at);
    if (!snapshot.visible || !snapshot.online) {
      cancelOnlineRetry();
      return;
    }
    const networkPending = probe.onlineRetryDelay(at) !== null;
    if (networkPending) recoverNetwork(at);
    if (changedVisibility && probe.foreground(at) && !networkPending) recover();
  });
  return () => {
    if (disposed) return;
    disposed = true;
    cancelOnlineRetry();
    stop();
    input.getLease()?.setRecoveryVisibility(false);
  };
}
