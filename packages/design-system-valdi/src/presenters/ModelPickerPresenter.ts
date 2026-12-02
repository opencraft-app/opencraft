import type {
  ValdiModelPickerEffortOption as ModelPickerEffortOption,
  ValdiModelPickerFamilyItem as ModelPickerFamilyItem,
} from "./types";

export interface ModelPickerPresenterState {
  readonly layer: "models" | "effort";
  readonly query: string;
  readonly selectedFamilyId: string | null;
  readonly activeEffortId: string | null;
  readonly fastModeActive: boolean;
}

/**
 * Pure ES2022 model family filter shared by native Valdi model sheets and Web mounts.
 */
export function filterModelPickerFamilies(
  families: readonly ModelPickerFamilyItem[],
  query: string,
): readonly ModelPickerFamilyItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return families;
  return families.filter(
    (item) =>
      item.label.toLowerCase().includes(needle) ||
      item.id.toLowerCase().includes(needle) ||
      (item.backupLabel?.toLowerCase().includes(needle) ?? false),
  );
}

export function resolveActiveEffortLabel(
  options: readonly ModelPickerEffortOption[],
  activeEffortId: string | null | undefined,
  fallbackLabel = "",
): string {
  if (!activeEffortId) return fallbackLabel;
  for (const option of options) {
    if (option.id === activeEffortId) return option.label;
  }
  return fallbackLabel;
}

/**
 * Framework-free state Presenter for `ModelPickerSurface` (iOS/Android native Valdi sheet + Web).
 */
export class ModelPickerPresenter {
  private state: ModelPickerPresenterState;
  private readonly listeners = new Set<() => void>();

  constructor(initial?: Partial<ModelPickerPresenterState>) {
    this.state = {
      layer: initial?.layer ?? "models",
      query: initial?.query ?? "",
      selectedFamilyId: initial?.selectedFamilyId ?? null,
      activeEffortId: initial?.activeEffortId ?? null,
      fastModeActive: initial?.fastModeActive ?? false,
    };
  }

  getSnapshot(): ModelPickerPresenterState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private update(patch: Partial<ModelPickerPresenterState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  setLayer(layer: "models" | "effort"): void {
    this.update({ layer });
  }

  setQuery(query: string): void {
    this.update({ query });
  }

  selectFamily(familyId: string, hasEffortChoices = false): void {
    this.update({
      selectedFamilyId: familyId,
      layer: hasEffortChoices ? "effort" : "models",
    });
  }

  selectEffort(effortId: string | null): void {
    this.update({ activeEffortId: effortId });
  }

  toggleFastMode(): void {
    this.update({ fastModeActive: !this.state.fastModeActive });
  }

  visibleFamilies(allFamilies: readonly ModelPickerFamilyItem[]): readonly ModelPickerFamilyItem[] {
    const filtered = filterModelPickerFamilies(allFamilies, this.state.query);
    if (this.state.selectedFamilyId === null) return filtered;
    return filtered.map((family) => ({
      ...family,
      selected: family.id === this.state.selectedFamilyId,
    }));
  }
}
