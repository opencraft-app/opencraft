import { useEffect, useState, type ComponentProps } from "react";
import { preloadValdiRuntimeModule } from "@opencraft/design-system-web/timeline-engine";
import type * as SlotsModule from "./valdi-timeline-slots";

type Slots = typeof SlotsModule;

let cachedSlots: Slots | null = null;
let pendingSlots: Promise<Slots> | null = null;

export function loadValdiTimelineSlots(): Promise<Slots> {
  if (cachedSlots) return Promise.resolve(cachedSlots);
  if (!pendingSlots) {
    pendingSlots = Promise.all([
      import("./valdi-timeline-slots"),
      preloadValdiRuntimeModule(),
    ]).then(([mod]) => {
      cachedSlots = mod;
      return mod;
    });
  }
  return pendingSlots;
}

export function useValdiTimelineSlotsModule(enabled = true): Slots | null {
  const [mod, setMod] = useState<Slots | null>(() => cachedSlots);
  useEffect(() => {
    if (!enabled || cachedSlots || mod) return;
    let cancelled = false;
    void loadValdiTimelineSlots().then((loaded) => {
      if (!cancelled) setMod(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, mod]);
  return cachedSlots ?? mod;
}

export function ValdiUserMessageSlot(props: ComponentProps<Slots["ValdiUserMessageSlot"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiUserMessageSlot {...props} /> : null;
}

export function ValdiAgentActivitySlot(props: ComponentProps<Slots["ValdiAgentActivitySlot"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiAgentActivitySlot {...props} /> : <>{props.webFallback}</>;
}

export function ValdiSubagentUnitSlot(props: ComponentProps<Slots["ValdiSubagentUnitSlot"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiSubagentUnitSlot {...props} /> : null;
}

export function ValdiReasoningUnitSlot(props: ComponentProps<Slots["ValdiReasoningUnitSlot"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiReasoningUnitSlot {...props} /> : null;
}

export function ValdiThinkingPlaceholderSlot(props: ComponentProps<Slots["ValdiThinkingPlaceholderSlot"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiThinkingPlaceholderSlot {...props} /> : null;
}

export function ValdiTimelineBlockSlot(props: ComponentProps<Slots["ValdiTimelineBlockSlot"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiTimelineBlockSlot {...props} /> : <>{props.webFallback}</>;
}

export function ValdiTurnActionsSlot(props: ComponentProps<Slots["ValdiTurnActionsSlot"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiTurnActionsSlot {...props} /> : null;
}

export function ValdiApprovalCard(props: ComponentProps<Slots["ValdiApprovalCard"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiApprovalCard {...props} /> : null;
}

export function ValdiQuestionCard(props: ComponentProps<Slots["ValdiQuestionCard"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiQuestionCard {...props} /> : null;
}

export function ValdiOptionPickerCard(props: ComponentProps<Slots["ValdiOptionPickerCard"]>) {
  const mod = useValdiTimelineSlotsModule(true);
  return mod ? <mod.ValdiOptionPickerCard {...props} /> : null;
}
