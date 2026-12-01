import { chmod, unlink } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import type { TransportSubmissionContext } from "@opencraft/appserver-client/transport";

import { type AppHostServer, type AppHostServerConnection, type AppHostServerPort } from "@opencraft/app-host-server";
import {
  DaemonJsonLineChannel,
  OPENCRAFT_DAEMON_BUILD_ID,
  OPENCRAFT_DAEMON_PROTOCOL_VERSION,
  isDaemonClientHello,
  type DaemonClientMessage,
  type DaemonStorageSummary,
} from "@opencraft/daemon-ipc";

export interface OpenCraftDaemonServerOptions {
  readonly storage?: readonly DaemonStorageSummary[];
  readonly endpoint: string;
  readonly authToken: string;
  readonly daemonFingerprint?: string;
  readonly appHost: AppHostServer;
  readonly onShutdownRequested: () => void;
  readonly authenticateHumanSession?: (proof: string) => TransportSubmissionContext | null;
  /**
   * Desktop account service owned by the daemon. Native Main attaches the loopback
   * origin it serves the renderer from and receives its cookie material in return;
   * the daemon asks that same Main to open remote windows.
   */
  readonly attachAccount?: (origin: string, openRemote: (origin: string) => Promise<void>) => DesktopAccountAttachment;
  readonly handleRelayRequest?: (action: string, payload: unknown) => Promise<unknown>;
}

export interface DesktopAccountAttachment {
  readonly browserProof: string;
  readonly sessionToken: string;
  readonly endpoint: string;
}

function isNamedPipe(endpoint: string): boolean {
  return endpoint.startsWith("\\\\.\\pipe\\");
}

function sameSecret(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

class SocketAppHostPort implements AppHostServerPort {
  private readonly listeners = new Set<(message: unknown) => void>();

  constructor(private readonly channel: DaemonJsonLineChannel) {}

  postMessage(message: Parameters<AppHostServerPort["postMessage"]>[0]): void {
    this.channel.send({ type: "app-host/message", payload: message });
  }

  subscribe(listener: (message: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  receive(message: unknown): void {
    for (const listener of this.listeners) listener(message);
  }

  start(): void {}
  close(): void {
    this.listeners.clear();
  }
}

export interface OpenCraftDaemonServer {
  readonly endpoint: string;
  close(): Promise<void>;
}

export async function startOpenCraftDaemonServer(
  options: OpenCraftDaemonServerOptions,
): Promise<OpenCraftDaemonServer> {
  const sockets = new Set<Socket>();
  const connections = new Set<AppHostServerConnection>();
  let closed = false;
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    const channel = new DaemonJsonLineChannel(socket);
    let authenticated = false;
    let role: "app-host" | "control" | null = null;
    let appHostConnection: AppHostServerConnection | null = null;
    let appHostPort: SocketAppHostPort | null = null;
    let humanContext: TransportSubmissionContext | null = null;
    let humanTimer: ReturnType<typeof setInterval> | null = null;
    const humanCurrent = () => {
      if (!humanContext) return true;
      try {
        if ((humanContext.validUntil ?? 0) <= Date.now()) return false;
        humanContext.resourceOwner?.assertCurrent();
        return true;
      } catch {
        return false;
      }
    };
    const pendingRemote = new Map<string, (ok: boolean) => void>();
    let remoteSequence = 0;
    const openRemote = (origin: string) =>
      new Promise<void>((resolve, reject) => {
        const id = String(++remoteSequence);
        pendingRemote.set(id, (ok) =>
          ok ? resolve() : reject(new Error("Native Main could not open the remote window")),
        );
        try {
          channel.send({ type: "account/open-remote", id, origin });
        } catch (error) {
          pendingRemote.delete(id);
          reject(error);
        }
      });
    const handshakeTimeout = setTimeout(() => {
      if (!authenticated) channel.destroy();
    }, 5_000);
    handshakeTimeout.unref();

    const unsubscribeMessage = channel.subscribeMessage((value) => {
      if (!authenticated) {
        if (!isDaemonClientHello(value) || !sameSecret(value.authToken, options.authToken)) {
          channel.send({ type: "daemon/fatal", code: "UNAUTHORIZED", message: "Invalid OpenCraft Daemon handshake" });
          channel.close();
          return;
        }
        authenticated = true;
        role = value.role;
        clearTimeout(handshakeTimeout);
        if (role === "app-host") {
          if (options.authenticateHumanSession || value.humanSession !== undefined) {
            try {
              humanContext =
                typeof value.humanSession === "string"
                  ? (options.authenticateHumanSession?.(value.humanSession) ?? null)
                  : null;
            } catch {
              humanContext = null;
            }
            if (
              typeof value.humanSession !== "string" ||
              value.humanSession.length > 128 ||
              !humanContext ||
              !humanCurrent()
            ) {
              channel.send({ type: "daemon/fatal", code: "UNAUTHORIZED", message: "Invalid Human session" });
              channel.close();
              return;
            }
            humanTimer = setInterval(() => {
              if (!humanCurrent()) channel.close();
            }, 500);
            humanTimer.unref();
          }
          appHostPort = new SocketAppHostPort(channel);
          appHostConnection = options.appHost.accept(appHostPort, value.connectionId, humanContext ?? undefined);
          connections.add(appHostConnection);
        }
        channel.send({
          type: "daemon/ready",
          ...(options.storage === undefined
            ? {}
            : {
                // Older clients validate a closed five-name list. Preserve that wire projection.
                storage: options.storage.filter(
                  (row) =>
                    row.hostId === undefined &&
                    ["session-routing", "threads", "executions", "host-documents", "managed-connectors"].includes(
                      row.name,
                    ),
                ),
                storageOutcomes: options.storage,
              }),
          protocolVersion: OPENCRAFT_DAEMON_PROTOCOL_VERSION,
          buildId: OPENCRAFT_DAEMON_BUILD_ID,
          ...(options.daemonFingerprint ? { daemonFingerprint: options.daemonFingerprint } : {}),
          pid: process.pid,
        });
        return;
      }
      const message = value as DaemonClientMessage;
      if (role === "app-host" && message.type === "app-host/message") {
        if (!humanCurrent()) {
          channel.close();
          return;
        }
        appHostPort?.receive(message.payload);
        return;
      }
      if (role === "control" && message.type === "account/attach") {
        let origin: URL | null = null;
        try {
          origin = new URL(String(message.origin));
        } catch {
          /* rejected below */
        }
        if (
          !options.attachAccount ||
          !origin ||
          origin.origin !== message.origin ||
          origin.protocol !== "http:" ||
          origin.hostname !== "127.0.0.1"
        ) {
          channel.send({
            type: "daemon/fatal",
            code: "ACCOUNT_ATTACH_REJECTED",
            message: "Desktop account service is unavailable for this origin",
          });
          channel.close();
          return;
        }
        try {
          channel.send({ type: "account/attached", ...options.attachAccount(message.origin, openRemote) });
        } catch {
          channel.send({
            type: "daemon/fatal",
            code: "ACCOUNT_ATTACH_FAILED",
            message: "Desktop account service could not attach",
          });
          channel.close();
        }
        return;
      }
      if (role === "control" && message.type === "account/open-remote-result") {
        const settle = typeof message.id === "string" ? pendingRemote.get(message.id) : undefined;
        if (settle) {
          pendingRemote.delete(message.id);
          settle(message.ok === true);
        }
        return;
      }
      if (role === "control" && message.type === "relay/request") {
        const reqId = typeof message.id === "string" ? message.id : "";
        const action = typeof message.action === "string" ? message.action : "";
        if (!reqId || !action || !options.handleRelayRequest) {
          channel.send({ type: "relay/response", id: reqId, ok: false, error: "Relay control service unavailable" });
          return;
        }
        void options.handleRelayRequest(action, message.payload).then(
          (result) => {
            try {
              channel.send({ type: "relay/response", id: reqId, ok: true, result });
            } catch {
              /* channel closed */
            }
          },
          (error: unknown) => {
            try {
              channel.send({
                type: "relay/response",
                id: reqId,
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              });
            } catch {
              /* channel closed */
            }
          },
        );
        return;
      }
      if (role === "control" && message.type === "daemon/shutdown") {
        channel.send({ type: "daemon/shutting-down" });
        // Let the acknowledgement reach Electron before shutdown destroys all
        // accepted sockets. A microtask runs before the socket write flushes.
        setImmediate(options.onShutdownRequested);
      }
    });
    channel.subscribeClose(() => {
      clearTimeout(handshakeTimeout);
      for (const settle of pendingRemote.values()) settle(false);
      pendingRemote.clear();
      if (humanTimer) clearInterval(humanTimer);
      unsubscribeMessage();
      if (appHostConnection !== null) {
        connections.delete(appHostConnection);
        appHostConnection.close();
      }
    });
  });

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    for (const connection of connections) connection.close();
    connections.clear();
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (!isNamedPipe(options.endpoint)) await unlink(options.endpoint).catch(() => undefined);
  };

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.endpoint, () => {
      server.off("error", reject);
      resolve();
    });
  });
  if (!isNamedPipe(options.endpoint)) {
    try {
      await chmod(options.endpoint, 0o600);
    } catch (error) {
      await close();
      throw error;
    }
  }

  return {
    endpoint: options.endpoint,
    close,
  };
}
