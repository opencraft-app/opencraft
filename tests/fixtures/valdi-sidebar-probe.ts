/**
 * How browser fixtures and smokes find rows in the Valdi Workbench sidebar.
 *
 * The sidebar renders through `ValdiSurface` into an open shadow root, so the
 * row identity the product owns is the Valdi `accessibilityId` that the web
 * renderer emits as the element id (`WorkbenchSidebarSurface`). Playwright CSS
 * locators pierce open shadow roots; code running inside the page must go
 * through `countValdiSidebarRows`, which is self-contained so it can be passed
 * to `page.evaluate` / `page.waitForFunction` together with `VALDI_SIDEBAR`.
 */
export const VALDI_SIDEBAR = {
  surface: '[data-testid="valdi-workbench-sidebar-surface"]',
  /** A conversation row. Excludes the per-row "more" button and row overlays that share the id prefix. */
  row: '[id^="oc-sidebar-row-"]:not([id^="oc-sidebar-row-more-"]):not([id^="oc-sidebar-row-action-"]):not([id^="oc-sidebar-row-context-"])',
  /** A pending first-message row that the directory has not indexed yet. */
  draftRow: '[id^="oc-sidebar-draft-"]',
} as const;

export type ValdiSidebarSelectors = typeof VALDI_SIDEBAR;

/** Rows that occupy layout in the sidebar's shadow root; runs in the page. */
export function countValdiSidebarRows(selectors: ValdiSidebarSelectors, kind: "row" | "draftRow" = "row"): number {
  const host = document.querySelector(`${selectors.surface} > div`);
  const root = host?.shadowRoot;
  if (!root) return 0;
  let count = 0;
  for (const element of Array.from(root.querySelectorAll(selectors[kind]))) {
    if (element.getClientRects().length > 0) count += 1;
  }
  return count;
}

interface EvaluatingPage {
  evaluate<Result, Arg>(pageFunction: (arg: Arg) => Result, arg: Arg): Promise<Result>;
  addInitScript<Arg>(script: (arg: Arg) => void, arg: Arg): Promise<void>;
}

type RowKind = "row" | "draftRow";

/** Playwright arguments must be one serializable object, so the page-side function travels as source. */
const rowCountInvocation = ({
  source,
  selectors,
  kind,
}: {
  source: string;
  selectors: ValdiSidebarSelectors;
  kind: RowKind;
}) => new Function(`return (${source})`)()(selectors, kind) as number;

/** Rows currently laid out in the sidebar of `page`. */
export function valdiSidebarRowCount(page: EvaluatingPage, kind: RowKind = "row"): Promise<number> {
  return page.evaluate(rowCountInvocation, {
    source: countValdiSidebarRows.toString(),
    selectors: VALDI_SIDEBAR,
    kind,
  });
}

/** Exposes `window.countSidebarRows()` so in-page frame samplers can count rows without leaving the page. */
export function installValdiSidebarRowProbe(page: EvaluatingPage): Promise<void> {
  return page.addInitScript(
    ({ source, selectors }: { source: string; selectors: ValdiSidebarSelectors }) => {
      (window as unknown as { countSidebarRows: () => number }).countSidebarRows = () =>
        new Function(`return (${source})`)()(selectors, "row") as number;
    },
    { source: countValdiSidebarRows.toString(), selectors: VALDI_SIDEBAR },
  );
}

/** The row of one conversation. Row ids end in `_<threadId>` after the section and host tokens. */
export function valdiSidebarConversationRow(threadId: string): string {
  return `${VALDI_SIDEBAR.row}[id$="_${threadId}"]`;
}

/**
 * Sidebar behaviour the retired DOM sidebar guaranteed and the Valdi surface
 * does not provide yet. A gap stays an assertion: every gap is collected and
 * the smoke fails naming all of them, instead of the check being removed.
 */
export function createSidebarContractGaps(scope: string) {
  const gaps: string[] = [];
  return {
    expect(held: boolean, gap: string): boolean {
      if (!held && !gaps.includes(gap)) gaps.push(gap);
      return held;
    },
    /** Record a guaranteed capability that has no Valdi counterpart to exercise. */
    missing(gap: string): void {
      if (!gaps.includes(gap)) gaps.push(gap);
    },
    get gaps(): readonly string[] {
      return gaps;
    },
    /** Throws, naming every gap, if any was recorded. */
    assertNone(): void {
      if (gaps.length === 0) return;
      throw new Error(
        `The Valdi sidebar is missing ${gaps.length} contract(s) ${scope} relies on:\n- ${gaps.join("\n- ")}`,
      );
    },
  };
}
