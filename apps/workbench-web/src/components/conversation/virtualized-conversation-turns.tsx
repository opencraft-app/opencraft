import { recordTimelineDiagnostic, timelineDiagnosticsEnabled, timelineDiagnosticId } from "@opencraft/timeline-host-web";
import { findConversationItemElement } from "./search-target";
import { ConversationTurnWindow } from "./turn-window";
import { timelineTurnRenderKey, type TimelineTurnView } from "@opencraft/chat-core";
import {
  buildTurnLayout,
  OPENCRAFT_TURN_VIRTUALIZER_CONFIG,
  computeTurnRange,
  createTurnMeasurementTransaction,
  createTurnViewportState,
  createTurnWindowSlice,
  distanceExcludingBottomPadding,
  distanceFromBottomToCenterTurn,
  distanceFromBottomToTargetWithinTurn,
  distanceFromBottomToTopTurn,
  getTurnGeometry,
  reconcileRenderedRangeForEntries,
  reconcileTurnLayoutViewport,
  rekeyTurnMeasurements,
  serializeTurnRestoreState,
  updateTurnViewportState,
  type TurnMeasurementTransaction,
  type VirtualizedTurnRestoreState,
  type VirtualizedTurnListApi,
  type VirtualizedTurnViewportState,
} from "@opencraft/timeline-virtualizer";
import type {
  WebConversationViewportOwner,
  WebConversationLatestTurnMeasurement,
} from "@opencraft/timeline-host-web";
import { useStableEvent } from "@opencraft/react-runtime";
import {
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

export interface WebVirtualizedTurnListApi extends VirtualizedTurnListApi {
  cancelPositioning(): void;
  captureRestoreSnapshot(): {
    readonly distanceFromBottomPx: number;
    readonly virtualizedTurnList: VirtualizedTurnRestoreState | null;
  };
}

export interface VirtualizedConversationTurnsProps {
  readonly entries: readonly TimelineTurnView[];
  readonly timelineRevision: number;
  readonly viewportOwner: WebConversationViewportOwner;
  readonly initialRestoreState: VirtualizedTurnRestoreState | null;
  readonly initialDistanceFromBottomPx: number;
  readonly getBottomScrollPaddingPx?: () => number;
  readonly preserveMeasuredTurnViewport: boolean;
  /** Natural scrolling keeps mounted content in flow while measurements catch up. */
  readonly expandToMountedContent?: boolean;
  readonly getPendingRestoreScrollDistanceFromBottomPx?: () => number | null;
  readonly restoreScrollDistanceFromBottomPx?: () => void;
  readonly onLatestTurnMeasurement?: (
    measurement: WebConversationLatestTurnMeasurement,
  ) => void;
  readonly onApiChange: (api: WebVirtualizedTurnListApi | null) => void;
  readonly onBeforeTargetPosition?: () => void;
  readonly onVisibleContentReady?: () => void;
  readonly visibleContentReadyKey?: object;
  /** History fill consumes committed list geometry, not ancestor DOM resizes. */
  readonly onContentLayoutCommitted?: () => void;
  readonly renderTurn: (
    entry: TimelineTurnView,
    isLatest: boolean,
  ) => ReactNode;
}

interface PendingScrollRequest {
  readonly align: "center" | "top";
  readonly behavior: "instant" | "smooth";
  cancelSettlement: (() => void) | null;
  readonly complete: (
    result: "positioned" | "cancelled" | "unavailable",
  ) => void;
  readonly minimumTimelineRevision: number;
  phase: "awaiting-render" | "scrolling";
  readonly targetKey?: string;
  readonly topAlignmentInsetPx?: number;
  readonly turnKey: string;
}

const MeasuredTurnRow = memo(function MeasuredTurnRow({
  entry,
  isLatest,
  turnKey,
  constrainedHeightPx,
  observeTurn,
  renderTurn,
}: {
  readonly entry: TimelineTurnView;
  readonly isLatest: boolean;
  readonly turnKey: string;
  readonly constrainedHeightPx: number | undefined;
  readonly observeTurn: (
    turnKey: string,
    element: HTMLDivElement | null,
  ) => void;
  readonly renderTurn: (
    entry: TimelineTurnView,
    isLatest: boolean,
  ) => ReactNode;
}) {
  const attach = useCallback(
    (element: HTMLDivElement | null) => observeTurn(turnKey, element),
    [observeTurn, turnKey],
  );
  return (
    <div
      className="thread-virtualizer-row"
      style={
        constrainedHeightPx === undefined
          ? undefined
          : { height: constrainedHeightPx, overflow: "hidden" }
      }
    >
      <div data-virtualized-turn-content="" ref={attach}>
        {renderTurn(entry, isLatest)}
      </div>
    </div>
  );
});

function sameRenderedViewportWindow(
  a: VirtualizedTurnViewportState,
  b: VirtualizedTurnViewportState,
): boolean {
  if (
    a.viewportHeightPx !== b.viewportHeightPx ||
    a.renderedRange.startIndex !== b.renderedRange.startIndex ||
    a.renderedRange.endIndex !== b.renderedRange.endIndex
  ) {
    return false;
  }
  return (
    a.turnKeys === b.turnKeys ||
    (a.turnKeys.length === b.turnKeys.length &&
      a.turnKeys.every((key, idx) => key === b.turnKeys[idx]))
  );
}

/**
 * Child owner of measured heights, virtual layout, render window
 * and targeting. It has no Activity identity, submit snapshot, follow mode,
 * response animation or provider state. Response policy lives in its parent.
 */
const noResponsePadding = () => 0;

export function VirtualizedConversationTurns({
  entries,
  timelineRevision,
  viewportOwner,
  initialRestoreState,
  initialDistanceFromBottomPx,
  getBottomScrollPaddingPx = noResponsePadding,
  preserveMeasuredTurnViewport,
  expandToMountedContent = false,
  getPendingRestoreScrollDistanceFromBottomPx,
  restoreScrollDistanceFromBottomPx,
  onLatestTurnMeasurement,
  onApiChange,
  onBeforeTargetPosition,
  onVisibleContentReady,
  visibleContentReadyKey,
  onContentLayoutCommitted,
  renderTurn,
}: VirtualizedConversationTurnsProps) {
  const scrollRef = viewportOwner.scrollElementRef;
  const rowElements = viewportOwner.turnElementsRef;
  const scrollController = viewportOwner.scrollController;
  const virtualizerSpacerRef = useRef<HTMLDivElement>(null);
  const [storedMeasuredHeightsByKey, setMeasuredHeightsByKey] = useState<
    Readonly<Record<string, number>>
  >(() => initialRestoreState?.turnHeightsByKey ?? {});
  const committedEntriesRef = useRef(entries);
  const measuredHeightsByKey = useMemo(() => rekeyTurnMeasurements(
    committedEntriesRef.current, entries, storedMeasuredHeightsByKey, timelineTurnRenderKey,
  ), [entries, storedMeasuredHeightsByKey]);
  useLayoutEffect(() => {
    committedEntriesRef.current = entries;
    if (measuredHeightsByKey !== storedMeasuredHeightsByKey)
      setMeasuredHeightsByKey(measuredHeightsByKey);
  }, [entries, measuredHeightsByKey, storedMeasuredHeightsByKey]);
  const layout = useMemo(
    () => buildTurnLayout(entries, measuredHeightsByKey),
    [entries, measuredHeightsByKey],
  );
  const [viewport, setViewport] = useState<VirtualizedTurnViewportState>(() =>
    createTurnViewportState(
      layout,
      distanceExcludingBottomPadding(
        initialDistanceFromBottomPx,
        getBottomScrollPaddingPx(),
      ),
      OPENCRAFT_TURN_VIRTUALIZER_CONFIG.fallbackViewportHeightPx,
      initialRestoreState,
    ),
  );
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const previousLayout = useRef(layout);
  // Continuous 120Hz scroll physics live in `viewportRef`; React `viewport` state
  // commits only discrete window-slice / viewport-height / turn-key transitions.
  const viewportRef = useRef(viewport);
  const measuredHeightsRef = useRef(measuredHeightsByKey);
  measuredHeightsRef.current = measuredHeightsByKey;
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  // Post-commit notification only. It cannot take over measurement, response
  // follow, or scroll compensation; those complete in the layout transaction.
  useEffect(() => {
    onContentLayoutCommitted?.();
  }, [layout.totalHeightPx, entries.length, onContentLayoutCommitted]);
  const pendingMeasurementTransactionRef =
    useRef<TurnMeasurementTransaction | null>(null);
  const measurementCommittedHeightsRef = useRef<Readonly<
    Record<string, number>
  > | null>(null);
  const pendingScrollRequestRef = useRef<PendingScrollRequest | null>(null);
  const [pendingScrollRequest, setPendingScrollRequest] =
    useState<PendingScrollRequest | null>(null);
  const visibleContentReadyRef = useRef<unknown>(Symbol("unpainted"));
  const cancelPendingTargetPosition = useCallback(() => {
    const request = pendingScrollRequestRef.current;
    if (request === null) return;
    pendingScrollRequestRef.current = null;
    request.complete("cancelled");
    setPendingScrollRequest((current) =>
      current === request ? null : current,
    );
  }, []);
  useEffect(
    () => () => cancelPendingTargetPosition(),
    [cancelPendingTargetPosition],
  );

  const updateVirtualViewport = useCallback(
    (distance: number, element: HTMLDivElement) => {
      // An in-flight measurement owns the coherent layout/window pair.
      if (pendingMeasurementTransactionRef.current !== null) return;
      const virtualDistance = distanceExcludingBottomPadding(
        distance,
        getBottomScrollPaddingPx(),
      );
      const next = updateTurnViewportState(
        viewportRef.current,
        layoutRef.current,
        virtualDistance,
        element.clientHeight,
      );
      viewportRef.current = next;
      setViewport((current) =>
        sameRenderedViewportWindow(current, next) ? current : next,
      );
    },
    [getBottomScrollPaddingPx],
  );

  useLayoutEffect(
    () =>
      scrollController.subscribe((snapshot) => {
        const element = scrollRef.current;
        if (element !== null)
          updateVirtualViewport(snapshot.distanceFromBottomPx, element);
      }),
    [scrollController, updateVirtualViewport],
  );

  // Register before the first child measurement, not in the parent's later
  // layout effect. DOM resources stay with the platform owner.
  useLayoutEffect(() => {
    viewportOwner.setLatestTurnMeasurementListener(onLatestTurnMeasurement ?? null);
    return () => viewportOwner.setLatestTurnMeasurementListener(null);
  }, [onLatestTurnMeasurement, viewportOwner]);

  const virtualizedTurnListApi = useMemo<WebVirtualizedTurnListApi>(
    () => ({
      cancelPositioning: cancelPendingTargetPosition,
      captureRestoreSnapshot: () => ({
        // Cleanup can interrupt flushSync before the layout effect applies
        // compensation. Save the position belonging to these measured heights.
        distanceFromBottomPx:
          pendingMeasurementTransactionRef.current?.scrollDistanceFromBottomPx
          ?? scrollController.getLastScrollDistanceFromBottomPx(),
        virtualizedTurnList: serializeTurnRestoreState(
          measuredHeightsRef.current,
          layoutRef.current.turnKeys,
          viewportRef.current.renderedRange,
        ),
      }),
      getEntryGeometry: (turnKey) =>
        getTurnGeometry(layoutRef.current, turnKey),
      getViewportState: () => viewportRef.current,
      positionTarget: (options) =>
        new Promise((resolve) => {
          cancelPendingTargetPosition();
          if (options.signal?.aborted === true) {
            resolve("cancelled");
            return;
          }
          let settled = false;
          let request: PendingScrollRequest;
          const handleAbort = () => {
            if (pendingScrollRequestRef.current === request)
              pendingScrollRequestRef.current = null;
            setPendingScrollRequest((current) =>
              current === request ? null : current,
            );
            request.complete("cancelled");
          };
          request = {
            align: options.align ?? "center",
            behavior: options.behavior ?? "instant",
            cancelSettlement: null,
            complete: (result) => {
              if (settled) return;
              settled = true;
              request.cancelSettlement?.();
              request.cancelSettlement = null;
              options.signal?.removeEventListener("abort", handleAbort);
              resolve(result);
            },
            minimumTimelineRevision: Math.max(
              0,
              options.minimumTimelineRevision ?? 0,
            ),
            phase: "awaiting-render",
            targetKey: options.targetKey,
            topAlignmentInsetPx: options.topAlignmentInsetPx,
            turnKey: options.turnKey,
          };
          options.signal?.addEventListener("abort", handleAbort, {
            once: true,
          });
          pendingScrollRequestRef.current = request;
          setPendingScrollRequest(request);
        }),
    }),
    [cancelPendingTargetPosition, scrollController],
  );

  useLayoutEffect(() => {
    onApiChange?.(virtualizedTurnListApi);
    return () => onApiChange?.(null);
  }, [onApiChange, virtualizedTurnListApi]);

  // The distance each transaction was computed from: confirmed model position,
  // or the physical position paired with a sampled text-anchor correction.
  const measurementBasesRef = useRef(new WeakMap<TurnMeasurementTransaction, number | null>());
  const finishTurnMeasurementTransaction = useStableEvent(
    (transaction: TurnMeasurementTransaction) => {
      if (transaction.latestTurnHeightChange !== null) {
        viewportOwner.publishLatestTurnHeightChange(
          transaction.latestTurnHeightChange,
        );
      }
      if (transaction.restoreScrollDistanceFromBottom) {
        restoreScrollDistanceFromBottomPx?.();
      } else if (transaction.scrollDistanceFromBottomPx !== null) {
        const base = measurementBasesRef.current.get(transaction);
        if (base === undefined || base === null)
          scrollController.compensateScrollToDistanceFromBottomPx(
            transaction.scrollDistanceFromBottomPx,
          );
        else
          scrollController.compensateLayoutToDistanceFromBottomPx(
            transaction.scrollDistanceFromBottomPx,
            base,
          );
      }
      if (expandToMountedContent && preserveMeasuredTurnViewport)
        viewportOwner.captureReadingAnchor(transaction.measuredHeightsByKey);
    },
  );

  const commitTurnMeasurements = useStableEvent(
    (
      measurements: readonly {
        readonly turnKey: string;
        readonly heightPx: number;
      }[],
      synchronous = true,
    ) => {
      if (timelineDiagnosticsEnabled()) for (const measurement of measurements) {
        const row = viewportOwner.getTurnElement(measurement.turnKey);
        const geometry = getTurnGeometry(layoutRef.current, measurement.turnKey);
        recordTimelineDiagnostic("turn-measurement", {
          viewport: timelineDiagnosticId(viewportOwner), row: row ? timelineDiagnosticId(row) : null,
          height: measurement.heightPx, previousMeasured: measuredHeightsRef.current[measurement.turnKey] ?? null,
          layoutHeight: geometry ? geometry.endPx - geometry.startPx : null,
        });
      }
      const previousTransaction = pendingMeasurementTransactionRef.current;
      const reflowDistance = expandToMountedContent && preserveMeasuredTurnViewport
        && pendingScrollRequestRef.current === null
        ? viewportOwner.synchronizeReflowAnchor() : null;
      let base: number | null = previousTransaction === null
        ? scrollController.getLastScrollDistanceFromBottomPx()
        : measurementBasesRef.current.get(previousTransaction) ?? null;
      let transaction = createTurnMeasurementTransaction({
        entries: entriesRef.current,
        measurements,
        measuredHeightsByKey: measuredHeightsRef.current,
        layout: layoutRef.current,
        viewport: viewportRef.current,
        currentDistanceFromBottomPx:
          scrollController.getLastScrollDistanceFromBottomPx(),
        bottomPaddingPx: getBottomScrollPaddingPx(),
        preserveMeasuredTurnViewport,
        measuredContentFlowsNaturally: expandToMountedContent,
        getPendingRestoreScrollDistanceFromBottomPx: getPendingRestoreScrollDistanceFromBottomPx ?? null,
        previousPendingTransaction: pendingMeasurementTransactionRef.current,
      });
      if (transaction === null) return;
      const anchorCorrection = reflowDistance === null && expandToMountedContent && preserveMeasuredTurnViewport
        && pendingScrollRequestRef.current === null
        ? viewportOwner.readingAnchorCorrection() : null;
      if (anchorCorrection !== null) base = anchorCorrection.baseDistanceFromBottomPx;
      if (anchorCorrection !== null) transaction = {
        ...transaction,
        scrollDistanceFromBottomPx: anchorCorrection.distanceFromBottomPx,
        preservePlatformScrollForNextLayout: false,
        viewport: updateTurnViewportState(transaction.viewport, transaction.layout,
          distanceExcludingBottomPadding(anchorCorrection.distanceFromBottomPx, getBottomScrollPaddingPx()),
          transaction.viewport.viewportHeightPx),
      };
      if (reflowDistance !== null) transaction = {
        ...transaction,
        // The interaction already compensated the physical scrollport. Never
        // add this row's growth again or reconcile a window from its old height.
        restoreScrollDistanceFromBottom: false,
        scrollDistanceFromBottomPx: null,
        preservePlatformScrollForNextLayout: false,
        viewport: updateTurnViewportState(transaction.viewport, transaction.layout,
          distanceExcludingBottomPadding(reflowDistance, getBottomScrollPaddingPx()),
          transaction.viewport.viewportHeightPx),
      };
      measurementBasesRef.current.set(transaction, base);
      measuredHeightsRef.current = transaction.measuredHeightsByKey;
      layoutRef.current = transaction.layout;
      viewportRef.current = transaction.viewport;
      measurementCommittedHeightsRef.current = transaction.measuredHeightsByKey;

      if (transaction.preservePlatformScrollForNextLayout) {
        scrollController.preserveScrollPositionForNextLayout();
      }

      const commit = () => {
        setMeasuredHeightsByKey(transaction.measuredHeightsByKey);
        setViewport(transaction.viewport);
      };

      if (
        transaction.canUseLatestTurnFastPath &&
        virtualizerSpacerRef.current !== null
      ) {
        if (!expandToMountedContent)
          virtualizerSpacerRef.current.style.height = `${transaction.layout.totalHeightPx}px`;
        commit();
        finishTurnMeasurementTransaction(transaction);
      } else {
        pendingMeasurementTransactionRef.current = transaction;
        if (synchronous) flushSync(commit);
        else commit();
      }
    },
  );
  useLayoutEffect(() => {
    const measurements = viewportOwner.measureNewlyMountedTurns();
    if (measurements.length > 0) commitTurnMeasurements(measurements, false);
  });
  // Conversation passes no latestTurnSynchronousMeasurementKey (the
  // response wrapper's synchronouslyMeasureLatestTurnUpdates is false).
  // A Turn object change is not permission to measure a transitional tree:
  // AnimatePresence may still contain outgoing work beside the new answer.
  // Newly mounted rows are measured above; existing rows commit via the row
  // observer or an explicit renderer measurement request, not every render.
  useLayoutEffect(() => {
    const transaction = pendingMeasurementTransactionRef.current;
    if (
      transaction === null ||
      transaction.measuredHeightsByKey !== measuredHeightsByKey
    )
      return;
    pendingMeasurementTransactionRef.current = null;
    finishTurnMeasurementTransaction(transaction);
  }, [finishTurnMeasurementTransaction, measuredHeightsByKey]);
  useLayoutEffect(() => {
    viewportOwner.setMeasurementListener(({ generation, measurements }) => {
      if (!viewportOwner.isCurrentGeneration(generation)) return;
      commitTurnMeasurements(measurements);
    });
    return () => viewportOwner.setMeasurementListener(null);
  }, [commitTurnMeasurements, viewportOwner]);
  const observeTurn = viewportOwner.observeTurn;

  useLayoutEffect(() => {
    if (pendingMeasurementTransactionRef.current !== null) return;
    const previous = previousLayout.current;
    previousLayout.current = layout;
    const measurementOwnsLayout =
      measurementCommittedHeightsRef.current === measuredHeightsByKey;
    if (measurementOwnsLayout) measurementCommittedHeightsRef.current = null;
    const element = scrollRef.current;
    if (element === null || pendingScrollRequest !== null) return;
    const base = scrollController.getLastScrollDistanceFromBottomPx();
    const distance = reconcileTurnLayoutViewport({
      previousLayout: previous,
      nextLayout: layout,
      measuredHeightsByKey,
      currentDistanceFromBottomPx: base,
      viewportHeightPx: element.clientHeight,
      bottomPaddingPx: getBottomScrollPaddingPx(),
      preserveViewport: preserveMeasuredTurnViewport,
      layoutOwnedByMeasurement: measurementOwnsLayout,
      restorePending: (getPendingRestoreScrollDistanceFromBottomPx?.() ?? null) !== null,
    });
    if (distance !== null)
      scrollController.compensateLayoutToDistanceFromBottomPx(distance, base);
  }, [
    getBottomScrollPaddingPx,
    getPendingRestoreScrollDistanceFromBottomPx,
    layout,
    measuredHeightsByKey,
    pendingScrollRequest,
    preserveMeasuredTurnViewport,
    scrollController,
  ]);

  // Same-count identity handoffs and measurements change the layout too.
  // They cannot wait for a platform scroll event to refresh the window.
  useLayoutEffect(() => {
    if (
      pendingScrollRequest !== null ||
      pendingMeasurementTransactionRef.current !== null
    )
      return;
    const element = scrollRef.current;
    if (element !== null)
      updateVirtualViewport(
        viewportRef.current.distanceFromBottomPx + getBottomScrollPaddingPx(),
        element,
      );
    restoreScrollDistanceFromBottomPx?.();
  }, [
    layout,
    getBottomScrollPaddingPx,
    pendingScrollRequest,
    restoreScrollDistanceFromBottomPx,
    updateVirtualViewport,
  ]);

  useLayoutEffect(() => {
    const request = pendingScrollRequest;
    const element = scrollRef.current;
    if (request === null || element === null) return;
    if (request.phase === "scrolling") return;
    if (timelineRevision < request.minimumTimelineRevision) return;
    const immediateMeasurements = viewportOwner.measureMountedTurns();
    let changed = false;
    for (const [turnKey, height] of Object.entries(immediateMeasurements)) {
      if (Math.abs((measuredHeightsRef.current[turnKey] ?? 0) - height) > 0.5)
        changed = true;
    }
    if (changed) {
      commitTurnMeasurements(
        Object.entries(immediateMeasurements).map(([turnKey, heightPx]) => ({
          turnKey,
          heightPx,
        })),
        false,
      );
      return;
    }
    const currentLayout = layoutRef.current;
    const turnElement = viewportOwner.getTurnElement(request.turnKey);
    // A navigation request is a renderer transaction, not an estimated layout
    // command. Pending state mounts the remote Turn offscreen. Until the exact
    // Turn and requested Item both exist in the committed DOM, keep waiting;
    // completing against the 280px estimate makes the first click inaccurate.
    if (turnElement === null) {
      pendingScrollRequestRef.current = null;
      request.complete("unavailable");
      setPendingScrollRequest((current) =>
        current === request ? null : current,
      );
      return;
    }
    const targetElement =
      request.targetKey === undefined
        ? turnElement
        : findConversationItemElement(turnElement, request.targetKey);
    if (targetElement === null) {
      pendingScrollRequestRef.current = null;
      request.complete("unavailable");
      setPendingScrollRequest((current) =>
        current === request ? null : current,
      );
      return;
    }
    const turnRect = turnElement.getBoundingClientRect();
    const targetRect = targetElement.getBoundingClientRect();
    const distance = distanceFromBottomToTargetWithinTurn({
      align: request.align,
      layout: currentLayout,
      targetHeightPx: targetRect.height,
      targetTopOffsetWithinTurnPx: targetRect.top - turnRect.top,
      topAlignmentInsetPx: request.topAlignmentInsetPx,
      turnKey: request.turnKey,
      viewportHeightPx: element.clientHeight,
    });
    if (distance === null) return;
    // The model ends at the virtualizer spacer. Natural conversation layout
    // can place content padding/footer below it; include that measured tail so
    // a historical prompt is not clipped above the viewport after positioning.
    const spacerRect = virtualizerSpacerRef.current?.getBoundingClientRect();
    const surfaceRect = virtualizerSpacerRef.current?.closest(".thread-scroll-surface")?.getBoundingClientRect();
    const contentTailPx = spacerRect && surfaceRect ? Math.max(0, surfaceRect.bottom - spacerRect.bottom) : 0;
    const destinationDistance = Math.min(
      Math.max(0, element.scrollHeight - element.clientHeight),
      distance + Math.max(getBottomScrollPaddingPx(), contentTailPx),
    );
    onBeforeTargetPosition?.();
    const finishPositioning = () => {
      queueMicrotask(() => {
        if (pendingScrollRequestRef.current !== request) return;
        pendingScrollRequestRef.current = null;
        request.complete("positioned");
        setPendingScrollRequest((current) =>
          current === request ? null : current,
        );
      });
    };
    if (request.behavior === "smooth") {
      request.phase = "scrolling";
      request.cancelSettlement = scrollController.subscribe((metrics) => {
        if (Math.abs(metrics.distanceFromBottomPx - destinationDistance) <= 1)
          finishPositioning();
      });
    }
    scrollController.scrollToDistanceFromBottomPx(
      destinationDistance,
      request.behavior,
      "user",
    );
    updateVirtualViewport(destinationDistance, element);
    if (request.behavior === "instant") finishPositioning();
  }, [
    commitTurnMeasurements,
    layout,
    pendingScrollRequest,
    scrollController,
    timelineRevision,
    updateVirtualViewport,
  ]);

  // Readiness is a layout receipt, not a timer. Initial measurements and scroll
  // restoration above finish in React's layout transaction before browser paint.
  // A stream revision does not revoke a receipt for the same View allocation.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (onVisibleContentReady === undefined
      || visibleContentReadyRef.current === visibleContentReadyKey
      || element === null || element.clientWidth <= 0 || element.clientHeight <= 0
      || pendingMeasurementTransactionRef.current !== null
      || pendingScrollRequestRef.current !== null
      || (entries.length > 0 && rowElements.current.size === 0)) return;
    restoreScrollDistanceFromBottomPx?.();
    if (pendingMeasurementTransactionRef.current !== null || pendingScrollRequestRef.current !== null) return;
    visibleContentReadyRef.current = visibleContentReadyKey;
    onVisibleContentReady();
  });

  useLayoutEffect(() => {
    if (expandToMountedContent && preserveMeasuredTurnViewport
      && pendingMeasurementTransactionRef.current === null && pendingScrollRequestRef.current === null)
      viewportOwner.captureReadingAnchor(measuredHeightsRef.current);
  });

  const liveViewport: VirtualizedTurnViewportState = {
    ...viewport,
    distanceFromBottomPx: viewportRef.current.distanceFromBottomPx,
    viewportHeightPx: viewportRef.current.viewportHeightPx,
  };
  let renderedRange = liveViewport.renderedRange;
  if (pendingScrollRequest !== null) {
    const targetDistance =
      pendingScrollRequest.align === "top"
        ? distanceFromBottomToTopTurn({
            layout,
            turnKey: pendingScrollRequest.turnKey,
            topAlignmentInsetPx: pendingScrollRequest.topAlignmentInsetPx,
            viewportHeightPx: liveViewport.viewportHeightPx,
          })
        : distanceFromBottomToCenterTurn(
            layout,
            pendingScrollRequest.turnKey,
            liveViewport.viewportHeightPx,
          );
    if (targetDistance !== null) {
      renderedRange = computeTurnRange(
        layout,
        targetDistance,
        liveViewport.viewportHeightPx,
        OPENCRAFT_TURN_VIRTUALIZER_CONFIG.overscanTurnCount,
      );
    }
  } else {
    renderedRange = reconcileRenderedRangeForEntries(liveViewport, layout);
    viewportRef.current = {
      ...liveViewport,
      renderedRange,
      turnKeys: layout.turnKeys,
    };
  }
  const windowSlice = createTurnWindowSlice(entries, layout, renderedRange);

  return (
    <ConversationTurnWindow
      viewportOwner={viewportOwner}
      elementRef={virtualizerSpacerRef}
      naturalFlow={expandToMountedContent}
      rowKeys={windowSlice.entries.map(timelineTurnRenderKey)}
      // In natural flow only unmounted rows own synthetic space. A measured
      // total-height floor retains obsolete mounted height when media shrinks,
      // moving the visible tail until the next observer commit catches up.
      style={expandToMountedContent
        ? { paddingTop: windowSlice.marginTopPx, paddingBottom: windowSlice.paddingBottomPx }
        : { height: windowSlice.totalHeightPx }}
    >
      <div
        className="thread-virtualizer-window"
        style={{ gap: windowSlice.gapPx, marginTop: expandToMountedContent ? 0 : windowSlice.marginTopPx }}
      >
        {windowSlice.entries.map((turn, sliceIndex) => {
          const index = windowSlice.range.startIndex + sliceIndex;
          const isLatest = index === entries.length - 1;
          const constrained =
            !isLatest && measuredHeightsByKey[turn.turnKey] === undefined
              ? layout.heightsPx[index]
              : undefined;
          return (
            <MeasuredTurnRow
              key={timelineTurnRenderKey(turn)}
              entry={turn}
              isLatest={isLatest}
              turnKey={turn.turnKey}
              constrainedHeightPx={constrained}
              observeTurn={observeTurn}
              renderTurn={renderTurn}
            />
          );
        })}
      </div>
    </ConversationTurnWindow>
  );
}
