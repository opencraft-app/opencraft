import {
  ClientObserverList,
  JsonRpcAppServerClient,
  TransportStatusObservers,
  type AppServerClient,
  type AppServerClientClock,
  type DuplexTransport,
  type ServerRequestHandler,
  type TransportSendProgressOptions,
  type TransportStatus,
} from "@opencraft/appserver-client";
import {
  createPortableAbortError,
  utf8ByteLength,
  type AppServerInitializeParams,
  type AppServerInitializeResponse,
} from "@opencraft/appserver-protocol";

import { createCordisThreadSessionRuntime, type CordisThreadSessionRuntime } from "./cordis-runtime";
export * from "./session-state-machine";
import type { ResumeThreadOptions } from "./resume-coordinator";
import type { ThreadView, ThreadViewStoreSnapshot } from "./models";
import type { ThreadViewFrameScheduler } from "./view-store";

/**
 * Minimal pure-ES2022 host frame bridge supplied by Web WebSocket, Electron IPC,
 * iOS JavaScriptCore (`NSURLSessionWebSocketTask`), or Android QuickJS (`OkHttp`).
 */
export interface PortableHostFrameChannel {
  open?(signal?: AbortSignal): Promise<void>;
  sendFrame(frame: string, signal?: AbortSignal): void | Promise<void>;
  closeChannel?(): void | Promise<void>;
}

/**
 * Pure-ES2022 `DuplexTransport` backed by push-based host frame callbacks with
 * strict connection-epoch (`captureMessageScope`) ABA protection.
 */
export class PortableFrameDuplexTransport implements DuplexTransport {
  private currentStatus: TransportStatus = { state: "idle" };
  private readonly messages = new ClientObserverList<string>();
  private readonly statuses = new TransportStatusObservers();
  private readonly recoveryHints = new Set<() => void>();
  private connectionEpoch = 0;
  private activeEpoch = 0;
  private closedPermanently = false;

  constructor(private channel: PortableHostFrameChannel) {}

  get status(): TransportStatus {
    return this.currentStatus;
  }

  replaceChannel(nextChannel: PortableHostFrameChannel): void {
    if (this.closedPermanently) return;
    if (this.currentStatus.state === "open" || this.currentStatus.state === "connecting") {
      this.activeEpoch = 0;
      this.setStatus({ state: "failed", reason: "Channel replaced" });
    }
    this.channel = nextChannel;
  }

  private setStatus(next: TransportStatus): void {
    if (this.currentStatus === next) return;
    this.currentStatus = next;
    this.statuses.emit(next, () => this.currentStatus === next);
  }

  async connect(signal?: AbortSignal): Promise<void> {
    if (this.closedPermanently) {
      throw createPortableAbortError("Portable transport is closed");
    }
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : createPortableAbortError("Connect aborted");
    }
    if (this.currentStatus.state === "open" && this.activeEpoch !== 0) {
      return;
    }
    const epoch = ++this.connectionEpoch;
    this.setStatus({ state: "connecting" });
    try {
      await this.channel.open?.(signal);
      if (this.closedPermanently || epoch !== this.connectionEpoch) {
        throw createPortableAbortError("Connection attempt superseded");
      }
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : createPortableAbortError("Connect aborted");
      }
      this.activeEpoch = epoch;
      this.setStatus({ state: "open" });
    } catch (error) {
      if (epoch === this.connectionEpoch && !this.closedPermanently) {
        this.activeEpoch = 0;
        this.setStatus({
          state: "failed",
          reason: error instanceof Error ? error.message : String(error),
        });
      }
      throw error;
    }
  }

  async send(
    frame: string,
    signal?: AbortSignal,
    progress?: TransportSendProgressOptions,
  ): Promise<void> {
    if (this.closedPermanently || this.currentStatus.state !== "open" || this.activeEpoch === 0) {
      throw new Error("Portable transport is not open");
    }
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : createPortableAbortError("Send aborted");
    }
    const total = utf8ByteLength(frame);
    if (progress && !progress.signal?.aborted) {
      progress.onProgress({ loaded: 0, total });
    }
    await this.channel.sendFrame(frame, signal);
    if (progress && !progress.signal?.aborted) {
      progress.onProgress({ loaded: total, total });
    }
  }

  captureMessageScope(): () => boolean {
    const captured = this.activeEpoch;
    return () => captured !== 0 && this.activeEpoch === captured && this.currentStatus.state === "open";
  }

  receiveFrame(frame: string): void {
    const isScopeValid = this.captureMessageScope();
    if (!isScopeValid()) return;
    this.messages.capture(frame, isScopeValid)();
  }

  notifyPeerDisconnected(reason = "Peer disconnected"): void {
    if (this.closedPermanently) return;
    this.activeEpoch = 0;
    this.setStatus({ state: "failed", reason });
  }

  notifyRecoveryHint(): void {
    for (const listener of [...this.recoveryHints]) {
      listener();
    }
  }

  subscribeMessage(listener: (frame: string) => void): () => void {
    return this.messages.subscribe(listener);
  }

  subscribeStatus(listener: (status: TransportStatus) => void): () => void {
    return this.statuses.subscribe(listener);
  }

  subscribeRecoveryHint(listener: () => void): () => void {
    this.recoveryHints.add(listener);
    return () => {
      this.recoveryHints.delete(listener);
    };
  }

  async close(): Promise<void> {
    if (this.closedPermanently) return;
    this.closedPermanently = true;
    this.activeEpoch = 0;
    this.setStatus({ state: "closing" });
    try {
      await this.channel.closeChannel?.();
    } finally {
      this.setStatus({ state: "closed" });
      this.messages.clear();
      this.recoveryHints.clear();
    }
  }
}

export interface PortableSessionKernelConfig {
  readonly hostId: string;
  readonly channel: PortableHostFrameChannel;
  readonly clientInfo?: AppServerInitializeParams["clientInfo"];
  readonly capabilities?: AppServerInitializeParams["capabilities"];
  readonly requestTimeoutMs?: number;
  readonly clock?: AppServerClientClock;
  readonly frameScheduler?: ThreadViewFrameScheduler;
  readonly onServerRequest?: ServerRequestHandler;
}

export interface PortableSessionKernel {
  readonly hostId: string;
  readonly transport: PortableFrameDuplexTransport;
  readonly client: AppServerClient;
  readonly session: CordisThreadSessionRuntime;
  connectAndInitialize(signal?: AbortSignal): Promise<AppServerInitializeResponse>;
  resumeThread(threadId: string, options?: Omit<ResumeThreadOptions, "threadId">): Promise<ThreadView>;
  loadOlderTurns(threadId: string, signal?: AbortSignal): Promise<ThreadView>;
  getThreadView(threadId: string): ThreadView | null;
  getStoreSnapshot(): ThreadViewStoreSnapshot;
  subscribeThread(threadId: string, listener: () => void): () => void;
  subscribeStore(listener: () => void): () => void;
  receiveFrame(frame: string): void;
  notifyDisconnected(reason?: string): void;
  replaceChannel(channel: PortableHostFrameChannel): void;
  dispose(): Promise<void>;
}

/**
 * Creates the four-platform (`Web` / `Electron` / `iOS JSCore` / `Android QuickJS`)
 * pure-ES2022 session state-machine kernel backed by `@opencraft/appserver-session`.
 */
export async function createPortableSessionKernel(
  config: PortableSessionKernelConfig,
): Promise<PortableSessionKernel> {
  const transport = new PortableFrameDuplexTransport(config.channel);
  const client = new JsonRpcAppServerClient({
    hostId: config.hostId,
    transport,
    requestTimeoutMs: config.requestTimeoutMs ?? 30_000,
    clock: config.clock,
  });

  let removeServerHandler: (() => void) | null = null;
  if (config.onServerRequest) {
    const handler = config.onServerRequest;
    removeServerHandler = client.interceptServerRequest((req, _next, ctx) =>
      handler(req.params, req, ctx),
    );
  }

  const session = await createCordisThreadSessionRuntime({
    client,
    requestTimeoutMs: config.requestTimeoutMs ?? 30_000,
    frameScheduler: config.frameScheduler,
  });

  const initParams: AppServerInitializeParams = {
    clientInfo: config.clientInfo ?? {
      name: "opencraft-portable-kernel",
      title: "OpenCraft",
      version: "1.0.0",
    },
    capabilities: config.capabilities ?? {
      experimentalApi: true,
    },
  };

  return {
    hostId: config.hostId,
    transport,
    client,
    session,
    connectAndInitialize(signal?: AbortSignal): Promise<AppServerInitializeResponse> {
      return client.connect(initParams, signal);
    },
    resumeThread(threadId: string, options?: Omit<ResumeThreadOptions, "threadId">): Promise<ThreadView> {
      return session.resume.resume({ ...options, threadId });
    },
    loadOlderTurns(threadId: string, signal?: AbortSignal): Promise<ThreadView> {
      return session.resume.loadOlder(threadId, signal);
    },
    getThreadView(threadId: string): ThreadView | null {
      return session.views.get(threadId);
    },
    getStoreSnapshot(): ThreadViewStoreSnapshot {
      return session.views.getSnapshot();
    },
    subscribeThread(threadId: string, listener: () => void): () => void {
      return session.views.subscribeThread(threadId, listener);
    },
    subscribeStore(listener: () => void): () => void {
      return session.views.subscribe(listener);
    },
    receiveFrame(frame: string): void {
      transport.receiveFrame(frame);
    },
    notifyDisconnected(reason?: string): void {
      transport.notifyPeerDisconnected(reason);
    },
    replaceChannel(channel: PortableHostFrameChannel): void {
      transport.replaceChannel(channel);
    },
    async dispose(): Promise<void> {
      removeServerHandler?.();
      removeServerHandler = null;
      await session.dispose();
      await client.close();
    },
  };
}
