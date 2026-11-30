import {
  isMobileContainerEvent,
  resolveMobileContainerTransport,
  type MobileActionSheetItem,
  type MobileContainerRequest,
  type MobileNotificationPermission,
  type MobileTurnCompletionStatus,
} from "@opencraft/client-product/mobile-container";
import { mobileContainer } from "./mobile-container";

let nextDialogSequence = 0;

export function requestMobileHaptic(style: "selection" | "light" | "warning", target: Window = window): boolean {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport || identity.capabilities?.valdi !== true) return false;
  const request: MobileContainerRequest = { ...identity, type: "haptic", style };
  transport.postMessage(JSON.stringify(request));
  return true;
}

export function requestMobileConfirmDialog(
  options: {
    readonly title: string;
    readonly message?: string;
    readonly confirmLabel: string;
    readonly cancelLabel: string;
    readonly destructive?: boolean;
    readonly signal?: AbortSignal;
  },
  target: Window = window,
): Promise<boolean> | null {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport || identity.capabilities?.valdi !== true) return null;
  if (options.signal?.aborted) return Promise.resolve(false);
  const requestId = String(++nextDialogSequence);
  return new Promise<boolean>((resolve) => {
    const cleanup = () => {
      target.removeEventListener("opencraft-mobile", onEvent);
      options.signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      resolve(false);
    };
    const onEvent = (event: Event) => {
      const value: unknown = (event as CustomEvent).detail;
      if (!isMobileContainerEvent(value, identity.runtimeId)) return;
      if (value.type === "confirm-dialog-result" && value.requestId === requestId) {
        cleanup();
        resolve(value.confirmed);
      }
    };
    target.addEventListener("opencraft-mobile", onEvent);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const request: MobileContainerRequest = {
      ...identity,
      type: "confirm-dialog",
      requestId,
      title: options.title,
      ...(options.message === undefined ? {} : { message: options.message }),
      confirmLabel: options.confirmLabel,
      cancelLabel: options.cancelLabel,
      ...(options.destructive === undefined ? {} : { destructive: options.destructive }),
    };
    transport.postMessage(JSON.stringify(request));
  });
}

export function requestMobileActionSheet(
  options: {
    readonly title?: string;
    readonly message?: string;
    readonly cancelLabel: string;
    readonly actions: readonly MobileActionSheetItem[];
    readonly signal?: AbortSignal;
  },
  target: Window = window,
): Promise<string | null> | null {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport || identity.capabilities?.valdi !== true || options.actions.length === 0) return null;
  if (options.signal?.aborted) return Promise.resolve(null);
  const requestId = String(++nextDialogSequence);
  return new Promise<string | null>((resolve) => {
    const cleanup = () => {
      target.removeEventListener("opencraft-mobile", onEvent);
      options.signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      resolve(null);
    };
    const onEvent = (event: Event) => {
      const value: unknown = (event as CustomEvent).detail;
      if (!isMobileContainerEvent(value, identity.runtimeId)) return;
      if (value.type === "action-sheet-result" && value.requestId === requestId) {
        cleanup();
        resolve(value.actionId);
      }
    };
    target.addEventListener("opencraft-mobile", onEvent);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const request: MobileContainerRequest = {
      ...identity,
      type: "action-sheet",
      requestId,
      ...(options.title === undefined ? {} : { title: options.title }),
      ...(options.message === undefined ? {} : { message: options.message }),
      cancelLabel: options.cancelLabel,
      actions: options.actions,
    };
    transport.postMessage(JSON.stringify(request));
  });
}

export function mobileContainerSupportsNotifications(target: Window = window): boolean {
  return mobileContainer(target)?.capabilities?.notifications === true;
}

export function requestMobileNotificationPermission(
  prompt: boolean,
  target: Window = window,
): Promise<MobileNotificationPermission> | null {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport || identity.capabilities?.notifications !== true) return null;
  const requestId = String(++nextDialogSequence);
  return new Promise<MobileNotificationPermission>((resolve) => {
    const timeoutMs = prompt ? 60_000 : 8_000;
    const timer = setTimeout(() => {
      cleanup();
      resolve("denied");
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener("opencraft-mobile", onEvent);
    };
    const onEvent = (event: Event) => {
      const value: unknown = (event as CustomEvent).detail;
      if (!isMobileContainerEvent(value, identity.runtimeId)) return;
      if (value.type === "notification-permission-result" && value.requestId === requestId) {
        cleanup();
        resolve(value.permission);
      }
    };
    target.addEventListener("opencraft-mobile", onEvent);
    const request: MobileContainerRequest = {
      ...identity,
      type: "notification-permission",
      requestId,
      prompt,
    };
    transport.postMessage(JSON.stringify(request));
  });
}

export function postMobileTurnNotification(
  options: {
    readonly notificationId: string;
    readonly title: string;
    readonly body: string;
    readonly hostId: string;
    readonly threadId: string;
    readonly turnId: string;
    readonly status: MobileTurnCompletionStatus;
  },
  target: Window = window,
): boolean {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport || identity.capabilities?.notifications !== true) return false;
  const request: MobileContainerRequest = {
    ...identity,
    type: "notify",
    notificationId: options.notificationId,
    title: options.title,
    body: options.body,
    hostId: options.hostId,
    threadId: options.threadId,
    turnId: options.turnId,
    status: options.status,
  };
  transport.postMessage(JSON.stringify(request));
  return true;
}

export function dismissMobileTurnNotifications(target: Window = window): boolean {
  const identity = mobileContainer(target);
  const transport = resolveMobileContainerTransport(target);
  if (!identity || !transport || identity.capabilities?.notifications !== true) return false;
  const request: MobileContainerRequest = { ...identity, type: "dismiss-notifications" };
  transport.postMessage(JSON.stringify(request));
  return true;
}

export interface MobileNotificationClickEvent {
  readonly notificationId: string;
  readonly hostId: string;
  readonly threadId: string;
  readonly turnId: string;
  readonly status: MobileTurnCompletionStatus;
}

export function subscribeMobileNotificationClicks(
  listener: (click: MobileNotificationClickEvent) => void,
  target: Window = window,
): () => void {
  const identity = mobileContainer(target);
  if (!identity || identity.capabilities?.notifications !== true) return () => {};
  const onEvent = (event: Event) => {
    const value: unknown = (event as CustomEvent).detail;
    if (!isMobileContainerEvent(value, identity.runtimeId)) return;
    if (value.type === "notification-click") {
      listener({
        notificationId: value.notificationId,
        hostId: value.hostId,
        threadId: value.threadId,
        turnId: value.turnId,
        status: value.status,
      });
    }
  };
  target.addEventListener("opencraft-mobile", onEvent);
  return () => target.removeEventListener("opencraft-mobile", onEvent);
}
