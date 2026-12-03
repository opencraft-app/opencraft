import { useCallback, useEffect } from "react";
import { createDeferredView } from "@opencraft/extension-react";
import type { SidebarThread } from "./sidebar";
import type { ConversationSearchSource } from "../runtime/conversation-content-search";
import { canHandleWorkbenchShortcut } from "../workbench-shortcuts";
import { conversationSearchShortcut } from "./conversation-search-shortcut";

const NO_SOURCES: readonly ConversationSearchSource[] = [];
const ConversationSearchModal = createDeferredView(
  async () => (await import("./conversation-search-dialog")).ConversationSearchDialogModal,
);

export interface ConversationSearchTarget {
  readonly turnId: string | null;
  readonly itemId: string | null;
  readonly turnCursor?: string;
  readonly requestId: string;
}

export function ConversationSearch({
  enabled,
  open,
  onOpenChange,
  threads,
  loading,
  incomplete = false,
  sources = NO_SOURCES,
  onSelectView,
  onSelectThread,
}: {
  enabled: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
  threads: readonly SidebarThread[];
  loading: boolean;
  incomplete?: boolean;
  sources?: readonly ConversationSearchSource[];
  onSelectView?(viewId: string, resourceUri: string): void;
  onSelectThread(hostId: string, threadId: string, target?: ConversationSearchTarget): void;
}) {
  useEffect(() => {
    if (!enabled) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        !canHandleWorkbenchShortcut(event, ".conversation-search") ||
        !conversationSearchShortcut(event, navigator.platform)
      )
        return;
      // Leave another modal's keyboard ownership intact. Our own input can use
      // the same command again without closing or losing its search draft.
      const dialog = (event.target as Element | null)?.closest?.('[role="dialog"], [role="alertdialog"]');
      if (dialog && !dialog.classList.contains("conversation-search")) return;
      event.preventDefault();
      onOpenChange(true);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [enabled, onOpenChange]);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return enabled && open ? (
    <ConversationSearchModal
      threads={threads}
      loading={loading}
      incomplete={incomplete}
      sources={sources}
      onClose={close}
      onSelectView={onSelectView}
      onSelectThread={onSelectThread}
    />
  ) : null;
}
