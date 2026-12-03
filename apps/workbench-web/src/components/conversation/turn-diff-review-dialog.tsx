import type { TurnDiffTimelineBlock } from "@opencraft/chat-core";
import {
  TurnDiffReviewSurface,
  ValdiSurface,
  triggerBrowserHaptic,
  type TurnDiffReviewNativeLine,
} from "@opencraft/design-system-web/valdi-pages";
import { useEffect, useMemo, useState } from "react";
import { useIntl } from "@opencraft/i18n/react";

import { ModalSurface } from "../modal";
import { AdaptiveSheetHandle } from "../modal/adaptive-sheet-handle";
import { UnifiedDiffPreview } from "../conversation-renderers/unified-diff-preview";
import { reviewDiffForFile } from "./turn-diff-review";

function buildNativeDiffLines(rawDiff: string): readonly TurnDiffReviewNativeLine[] {
  if (!rawDiff) return [];
  return rawDiff.split("\n").map((line, index) => {
    const kind =
      line.startsWith("diff --git") || line.startsWith("---") || line.startsWith("+++") || line.startsWith("index ")
        ? "meta"
        : line.startsWith("@@")
          ? "hunk"
          : line.startsWith("+")
            ? "add"
            : line.startsWith("-")
              ? "del"
              : "ctx";
    return { key: `ln-${index}`, kind, text: line };
  });
}

interface TurnDiffReviewDialogProps {
  readonly block: TurnDiffTimelineBlock;
  readonly initialPath: string | null;
  readonly onClose: () => void;
  readonly onLoadItemDetails?: (ids: readonly string[], signal: AbortSignal) => Promise<void>;
}

export function TurnDiffReviewDialog({ block, initialPath, onClose, onLoadItemDetails }: TurnDiffReviewDialogProps) {
  const intl = useIntl();
  const [attempt, setAttempt] = useState(0);
  const [targets, setTargets] = useState(() => block.detailItemIds ?? []);
  const [detailState, setDetailState] = useState<"loading" | "unavailable">("loading");
  const ids = JSON.stringify(targets);
  const incomplete = block.contentAvailable === false;
  useEffect(() => {
    if (!incomplete) return;
    if (ids === "[]" || !onLoadItemDetails) { setDetailState("unavailable"); return; }
    const controller = new AbortController();
    setDetailState("loading");
    // The existing conversation lease owns reading and revision fencing. Closing
    // Review or switching its Thread revokes this request, never another View.
    // Keep this request's targets stable as each returned Item hydrates; a
    // shrinking pending-ID list must not cancel the remaining sequential reads.
    void onLoadItemDetails(JSON.parse(ids), controller.signal).then(() => {
      if (!controller.signal.aborted) setDetailState("unavailable");
    }, () => { if (!controller.signal.aborted) setDetailState("unavailable"); });
    return () => controller.abort();
  }, [incomplete, ids, onLoadItemDetails, attempt]);
  const [selectedPath, setSelectedPath] = useState<string | null>(initialPath);
  const diff = useMemo(() => reviewDiffForFile(block.unifiedDiff, selectedPath), [block.unifiedDiff, selectedPath]);
  const nativeDiffLines = useMemo(() => buildNativeDiffLines(diff), [diff]);
  const reviewLabel = intl.formatMessage({ id: "chat.changes.reviewTitle", defaultMessage: "Review changed files" });
  const canRetry = Boolean(
    incomplete &&
      detailState === "unavailable" &&
      onLoadItemDetails &&
      (block.detailItemIds?.length ?? 0) > 0,
  );

  return (
    <ModalSurface
      className="thread-turn-diff-review"
      label={reviewLabel}
      closeLabel={intl.formatMessage({ id: "common.close", defaultMessage: "Close" })}
      presentation="adaptive-sheet"
      onDismiss={onClose}
      size="wide"
    >
      <AdaptiveSheetHandle onDismiss={onClose} />
      <ValdiSurface
        className="thread-turn-diff-review__valdi"
        style={{ flex: 1, minHeight: 0, width: "100%" }}
        component={TurnDiffReviewSurface}
        viewModel={{
          title: intl.formatMessage(
            { id: "chat.changes.filesChanged", defaultMessage: "{count, plural, one {# file changed} other {# files changed}}" },
            { count: block.files.length },
          ),
          readOnlyLabel: intl.formatMessage({ id: "chat.changes.readOnly", defaultMessage: "Read-only review" }),
          filesNavLabel: intl.formatMessage({ id: "chat.changes.filesNav", defaultMessage: "Changed files" }),
          allFilesLabel: intl.formatMessage({ id: "chat.changes.allFiles", defaultMessage: "All files" }),
          selectedPath,
          files: block.files.map((file) => ({
            path: file.path,
            additions: file.additions,
            deletions: file.deletions,
          })),
          loading: incomplete && detailState === "loading",
          loadingLabel: intl.formatMessage({ id: "chat.changes.loadingDetails", defaultMessage: "Loading change details…" }),
          unavailable: incomplete && detailState === "unavailable",
          unavailableLabel: intl.formatMessage({ id: "chat.changes.detailsUnavailable", defaultMessage: "Could not load change details." }),
          retryLabel: intl.formatMessage({ id: "common.retry", defaultMessage: "Try again" }),
          canRetry,
          hasWebDiffSlot: true,
          nativeDiffLines,
          onSelectPath: setSelectedPath,
          onRetry: () => {
            setTargets(block.detailItemIds ?? []);
            setAttempt((value) => value + 1);
          },
          onHaptic: triggerBrowserHaptic,
        }}
      >
        <div
          slot="diff-body"
          className="thread-turn-diff-review__diff"
          style={{ height: "100%", boxSizing: "border-box" }}
          aria-busy={(incomplete && detailState === "loading") || undefined}
        >
          {!incomplete ? <UnifiedDiffPreview diff={diff} /> : null}
        </div>
      </ValdiSurface>
    </ModalSurface>
  );
}
