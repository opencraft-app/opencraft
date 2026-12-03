import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isTouchInteraction, isTouchPresentation, subscribeTouchPresentation } from "@opencraft/design-system-web/input-presentation";
import type { AgentBrand } from "@opencraft/design-system-web/action-icons";
import { useIntl } from "@opencraft/i18n/react";
import { modelChoiceFamilies, chooseFamilyModel } from "./model-choice-families";
import { modelEffortLabel } from "./model-choice-labels";
import type {
  ComposerAgentCycleDirection,
  ComposerAgentModelGroup,
  ComposerAgentSetupEntry,
  ComposerModelOption,
  ComposerSelectionCatalog,
} from "./composer-editor";
import { composerAgentBrands } from "./agent-menu-sources";
import { hasNativeValdiModelSheet, useNativeValdiModelSheet } from "./native-model-picker-bridge";
import { queryAllMenuFocusables } from "./use-input-auxiliary-menu-focus";

type ValdiWebModule = typeof import("@opencraft/design-system-web/valdi");
type ValdiIconName = import("@opencraft/design-system-web/valdi").IconName;

const brands: Record<string, { brand: AgentBrand; name: string }> = composerAgentBrands;

let cachedValdiModule: ValdiWebModule | null = null;
let pendingValdiImport: Promise<ValdiWebModule> | null = null;

/** Warms the Valdi Web bundle off the critical startup path so opening the picker is synchronous. */
export function preloadValdiModelPicker(): Promise<ValdiWebModule> {
  if (cachedValdiModule) return Promise.resolve(cachedValdiModule);
  if (!pendingValdiImport) {
    pendingValdiImport = import("@opencraft/design-system-web/valdi").then(mod => {
      cachedValdiModule = mod;
      return mod;
    });
  }
  return pendingValdiImport;
}

function useValdiWebModule(enabled: boolean): ValdiWebModule | null {
  const [mod, setMod] = useState<ValdiWebModule | null>(() => cachedValdiModule);
  useEffect(() => {
    if (!enabled || mod) return;
    let cancelled = false;
    void preloadValdiModelPicker().then(loaded => {
      if (!cancelled) setMod(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, mod]);
  return mod;
}

function agentTabIcon(brand: AgentBrand | undefined): ValdiIconName {
  switch (brand) {
    case "codex":
      return "brandCodex";
    case "claude":
      return "brandClaude";
    case "cursor":
      return "brandCursor";
    case "codebuddy":
      return "brandCodebuddy";
    case "gemini":
      return "brandGemini";
    case "pi":
      return "brandPi";
    default:
      return "model";
  }
}

export function postValdiHaptic(style: string): void {
  if (typeof window === "undefined") return;
  const w = window as Window & {
    opencraftMobile?: { version: number; runtimeId: string; capabilities?: { valdi?: boolean } };
    opencraftMobileHost?: { postMessage(raw: string): void };
  };
  if (w.opencraftMobile?.capabilities?.valdi === true && typeof w.opencraftMobileHost?.postMessage === "function") {
    const normalized = style === "warning" ? "warning" : style === "light" ? "light" : "selection";
    w.opencraftMobileHost.postMessage(JSON.stringify({ ...w.opencraftMobile, type: "haptic", style: normalized }));
  }
}

const NOOP_UNSUBSCRIBE = () => () => {};
const FALSE_VALUE = () => false;

export function useComposerTouchDensity(): boolean {
  const subscribe = useCallback(
    (onChange: () => void) =>
      typeof document === "undefined" ? NOOP_UNSUBSCRIBE() : subscribeTouchPresentation(document, onChange),
    [],
  );
  const getSnapshot = useCallback(
    () => (typeof document === "undefined" ? false : isTouchPresentation(document)),
    [],
  );
  return useSyncExternalStore(subscribe, getSnapshot, FALSE_VALUE);
}

function isDarkRoot(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.documentElement;
  const theme = el.getAttribute("data-theme") ?? el.getAttribute("data-color-scheme") ?? "";
  if (theme.toLowerCase().includes("dark")) return true;
  if (theme.toLowerCase().includes("light")) return false;
  return el.classList.contains("dark");
}

export function useComposerDarkMode(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => {};
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-color-scheme", "class"],
    });
    return () => observer.disconnect();
  }, []);
  return useSyncExternalStore(subscribe, isDarkRoot, FALSE_VALUE);
}

function useInlineAgentReadiness(
  setup: ComposerAgentSetupEntry | undefined,
  touch: boolean,
  dark: boolean,
): import("@opencraft/design-system-web/valdi").AgentReadinessProps | undefined {
  const intl = useIntl();
  const [copied, setCopied] = useState(false);
  const [authCode, setAuthCode] = useState("");
  const setupId = setup?.id;

  useEffect(() => {
    setCopied(false);
    setAuthCode("");
  }, [setupId]);

  return useMemo((): import("@opencraft/design-system-web/valdi").AgentReadinessProps | undefined => {
    if (!setup) return undefined;
    const activity = setup.activity;
    const running = activity?.phase === "running";
    const failed = activity?.phase === "failed";
    const statusTitle = running
      ? intl.formatMessage(
          activity.kind === "install"
            ? { id: "onboard.agent.installing", defaultMessage: "Installing…" }
            : activity.kind === "upgrade"
              ? { id: "onboard.agent.upgrading", defaultMessage: "Updating…" }
              : { id: "onboard.agent.signingIn", defaultMessage: "Finish signing in below" },
        )
      : failed
        ? intl.formatMessage(
            activity.kind === "install"
              ? { id: "onboard.agent.installFailed", defaultMessage: "Install didn't finish" }
              : activity.kind === "upgrade"
                ? { id: "onboard.agent.upgradeFailed", defaultMessage: "Update didn't finish" }
                : { id: "onboard.agent.signInFailed", defaultMessage: "Sign-in didn't finish" },
          )
        : !setup.installed
          ? intl.formatMessage({ id: "onboard.agent.notInstalled", defaultMessage: "Not installed" })
          : setup.authenticated === false
            ? intl.formatMessage({ id: "onboard.agent.signInNeeded", defaultMessage: "Not signed in" })
            : !setup.enabled
              ? intl.formatMessage({ id: "composer.agent.setup.disabledTitle", defaultMessage: "Disabled in settings" })
              : intl.formatMessage({ id: "onboard.agent.unknown", defaultMessage: "Couldn't check this agent" });

    const description =
      running && activity?.kind === "sign-in" && !activity.url
        ? intl.formatMessage({ id: "onboard.agent.waiting", defaultMessage: "Waiting for the sign-in link…" })
        : !setup.installed
          ? intl.formatMessage(
              {
                id: "composer.agent.setup.notInstalledDesc",
                defaultMessage: "Install {agent} on this machine to chat and run tasks directly from the composer.",
              },
              { agent: setup.label },
            )
          : setup.authenticated === false
            ? intl.formatMessage(
                {
                  id: "composer.agent.setup.signInDesc",
                  defaultMessage: "Sign in to your {agent} account to load its available models.",
                },
                { agent: setup.label },
              )
            : !setup.enabled
              ? intl.formatMessage(
                  {
                    id: "composer.agent.setup.disabledDesc",
                    defaultMessage: "Enable {agent} to make its models selectable for new conversations.",
                  },
                  { agent: setup.label },
                )
              : intl.formatMessage({
                  id: "settings.agents.loadFailed",
                  defaultMessage: "Some agents could not be checked. Try checking again.",
                });

    let primaryActionTitle: string | null = null;
    let onPrimaryAction: (() => void) | undefined;
    if (!running) {
      if (failed) {
        primaryActionTitle = intl.formatMessage({ id: "onboard.agent.retry", defaultMessage: "Retry" });
        onPrimaryAction = activity?.kind === "sign-in" ? setup.onSignIn : setup.onInstall;
      } else if (!setup.installed) {
        primaryActionTitle = setup.canInstallPackage
          ? intl.formatMessage({ id: "onboard.agent.install", defaultMessage: "Install" })
          : intl.formatMessage({ id: "composer.agent.setup.download", defaultMessage: "Install guide" });
        onPrimaryAction = setup.onInstall;
      } else if (setup.authenticated === false) {
        primaryActionTitle = intl.formatMessage({ id: "onboard.agent.signIn", defaultMessage: "Sign in" });
        onPrimaryAction = setup.onSignIn;
      } else if (!setup.enabled && setup.onEnable) {
        primaryActionTitle = intl.formatMessage({ id: "composer.agent.setup.enable", defaultMessage: "Enable agent" });
        onPrimaryAction = setup.onEnable;
      }
    }

    const secondaryActionTitle = running
      ? intl.formatMessage({ id: "onboard.agent.cancel", defaultMessage: "Cancel" })
      : setup.onRecheck
        ? intl.formatMessage({ id: "onboard.agent.recheck", defaultMessage: "Check again" })
        : null;
    const onSecondaryAction = running ? setup.onCancel : setup.onRecheck;

    return {
      id: `composer-readiness-${setup.id}`,
      agentName: setup.label,
      statusTitle,
      description,
      icon: !setup.installed ? "terminal" : setup.authenticated === false ? "user" : "bot",
      version: setup.version,
      account: setup.account,
      phase: running ? "running" : failed ? "failed" : "idle",
      errorMessage: failed ? activity?.message ?? null : null,
      primaryActionTitle,
      secondaryActionTitle,
      openLinkTitle:
        activity?.kind === "sign-in" && activity.url
          ? intl.formatMessage({ id: "onboard.agent.openLogin", defaultMessage: "Open sign-in page" })
          : null,
      userCode: activity?.kind === "sign-in" ? activity.userCode : null,
      copyCodeTitle:
        activity?.kind === "sign-in" && activity.userCode
          ? intl.formatMessage(
              copied
                ? { id: "onboard.agent.copied", defaultMessage: "Copied" }
                : { id: "onboard.agent.copyCode", defaultMessage: "Copy code" },
            )
          : null,
      awaitingCode: Boolean(activity?.awaitingCode && setup.onSubmitCode),
      authCodeValue: authCode,
      authCodePlaceholder: intl.formatMessage({
        id: "onboard.agent.authCodePlaceholder",
        defaultMessage: "Paste authorization code or callback URL",
      }),
      submitCodeTitle: intl.formatMessage({ id: "onboard.agent.submitCode", defaultMessage: "Submit code" }),
      touch,
      dark,
      onPrimaryAction,
      onSecondaryAction,
      onOpenLink: activity?.url ? () => window.open(activity.url!, "_blank", "noopener,noreferrer") : undefined,
      onCopyCode: activity?.userCode
        ? () => {
            void navigator.clipboard
              .writeText(activity.userCode!)
              .then(() => setCopied(true))
              .catch(() => setCopied(false));
          }
        : undefined,
      onAuthCodeChange: setAuthCode,
      onSubmitCode: setup.onSubmitCode
        ? () => {
            const trimmed = authCode.trim();
            if (!trimmed) return;
            setup.onSubmitCode!(trimmed);
            setAuthCode("");
          }
        : undefined,
    };
  }, [authCode, copied, dark, intl, setup, touch]);
}

function valdiMachineIcon(
  role?: "local" | "server" | "cloud",
  isLocal?: boolean,
): import("@opencraft/design-system-web/valdi").IconName {
  if (isLocal || role === "local") return "laptop";
  if (role === "cloud") return "cloud";
  return "server";
}

function valdiAgentBrandIcon(brand?: AgentBrand): import("@opencraft/design-system-web/valdi").IconName {
  switch (brand) {
    case "codex":
      return "brandCodex";
    case "claude":
      return "brandClaude";
    case "cursor":
      return "brandCursor";
    case "codebuddy":
      return "brandCodebuddy";
    case "gemini":
      return "brandGemini";
    case "pi":
      return "brandPi";
    default:
      return "model";
  }
}

function depthFor(models: readonly ComposerModelOption[], selectedId: string | null, effort: string | null) {
  const families = modelChoiceFamilies(models);
  const family = families.find(item => item.models.some(model => model.value === selectedId || model.id === selectedId));
  const current = family?.models.find(model => model.value === selectedId || model.id === selectedId);
  const variants = family?.variants ?? [];
  const options = variants.length ? variants.map(variant => ({ value: variant.effort, label: variant.effort })) : current?.efforts ?? [];
  const active = variants.length
    ? variants.find(variant => variant.model.value === selectedId || variant.model.id === selectedId)?.effort ?? null
    : effort;
  const defaultEffort = variants.length
    ? variants.find(variant => variant.model.isDefault)?.effort ?? null
    : current?.defaultEffort ?? null;
  const fast = current?.serviceTiers?.find(tier => tier.id === "fast" || tier.name.toLowerCase() === "fast");
  return { family, current, variants, options, active, defaultEffort, fast, label: family?.label ?? current?.label ?? "" };
}

/** Browsing sources/search is local. Only an explicit choice writes a model. */
export function ComposerModelMenu({
  catalog,
  selected,
  onSelect,
  effort,
  onEffortChange,
  serviceTier,
  onServiceTierChange,
  switchingAgentId,
  agentSelectionError,
  onConfigure,
  agentCycleRequest,
  preferEffortLayer,
  onEffortLayerArmed,
  forceValdiPicker: _forceValdiPicker,
  onRequestClose,
}: {
  readonly catalog?: ComposerSelectionCatalog;
  readonly selected: string | null;
  readonly onSelect: (model: ComposerModelOption, group?: ComposerAgentModelGroup) => void;
  readonly effort: string | null;
  readonly onEffortChange: (value: string) => void;
  readonly serviceTier: string | null;
  readonly onServiceTierChange: (value: string | null) => void;
  readonly switchingAgentId: string | null;
  readonly agentSelectionError: { id: string; message: string } | null;
  readonly onConfigure?: () => void;
  readonly agentCycleRequest?: { readonly direction: ComposerAgentCycleDirection; readonly nonce: number } | null;
  /** Existing threads and a new thread after its first model choice open on the slider. */
  readonly preferEffortLayer?: boolean;
  readonly onEffortLayerArmed?: () => void;
  readonly forceValdiPicker?: boolean;
  readonly onRequestClose?: () => void;
}) {
  const intl = useIntl();
  const valdiTouch = useComposerTouchDensity();
  const valdiDark = useComposerDarkMode();
  const nativeSheetSupported = hasNativeValdiModelSheet();
  const valdiMod = useValdiWebModule(!nativeSheetSupported);
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const apiLabel = intl.formatMessage({ id: "composer.model.api", defaultMessage: "API models" });
  const currentAgentId = catalog?.currentAgentId ?? null;
  const currentAgentLabel = catalog?.currentAgentLabel ?? null;
  const currentAgentFallbackLabel =
    currentAgentLabel ||
    (currentAgentId === null
      ? ""
      : currentAgentId === "dsh" || currentAgentId === "api"
        ? apiLabel
        : brands[currentAgentId]?.name || currentAgentId);

  type GroupItem = Omit<ComposerAgentModelGroup, "select"> & { readonly select?: ComposerAgentModelGroup["select"] };
  const groups: readonly GroupItem[] = catalog?.agentGroups?.length
    ? catalog.agentGroups
    : [
        {
          id: "active",
          label: "",
          active: true,
          models: catalog?.models ?? [],
          residentAgents: catalog?.residentAgents,
          loading: catalog?.isFetching,
          error: catalog?.modelError,
          errorKind: catalog?.modelErrorKind,
          retry: catalog?.retryModels,
        },
      ];

  type Source = {
    id: string;
    agentId: string | null;
    agentLabel: string;
    label: string;
    brand?: AgentBrand;
    group: GroupItem;
    models: ComposerModelOption[];
    setup?: ComposerAgentSetupEntry;
  };

  const sourceId = (groupId: string, agentId: string | null) => JSON.stringify([groupId, agentId]);
  const currentGroup = groups.find(group => group.active);
  const currentAgent = (item: Source) => currentAgentId !== null && item.group === currentGroup && item.agentId === currentAgentId;
  const machineOrder = new Map<string, number>();
  for (const group of groups) {
    const machineKey = group.machineId ?? group.id;
    if (!machineOrder.has(machineKey)) machineOrder.set(machineKey, machineOrder.size);
  }
  const multiMachine = machineOrder.size > 1 && groups.some(group => Boolean(group.machineLabel));
  const sources: Source[] = [];
  for (const group of groups) {
    const scoped = new Map<string | null, Source>();
    for (const model of group.models) {
      const identity = model.agentId ? brands[model.agentId] : undefined;
      const key = model.agentId ?? null;
      let src = scoped.get(key);
      if (!src) {
        const name =
          key === "dsh"
            ? apiLabel
            : model.agentLabel || group.label || intl.formatMessage({ id: "composer.agent.label", defaultMessage: "Agent" });
        src = {
          id: sourceId(group.id, key),
          agentId: key,
          agentLabel: name,
          label: !multiMachine && groups.length > 1 && group.label !== name ? `${name} · ${group.label}` : name,
          brand: identity?.brand,
          group,
          models: [],
        };
        scoped.set(key, src);
        sources.push(src);
      }
      src.models.push(model);
    }
    const groupResidents = group.residentAgents ?? (group.active ? catalog?.residentAgents : undefined) ?? [];
    for (const resident of groupResidents) {
      const existing = scoped.get(resident.engineId);
      if (existing) {
        existing.setup = resident;
        continue;
      }
      const identity = brands[resident.engineId];
      const item: Source = {
        id: sourceId(group.id, resident.engineId),
        agentId: resident.engineId,
        agentLabel: resident.label,
        label:
          !multiMachine && groups.length > 1 && group.label && group.label !== resident.label
            ? `${resident.label} · ${group.label}`
            : resident.label,
        brand: identity?.brand,
        group,
        models: [],
        setup: resident,
      };
      scoped.set(resident.engineId, item);
      sources.push(item);
    }
    if (
      !scoped.size &&
      (currentAgentId === null || group !== currentGroup) &&
      (group.loading || group.error || !catalog?.onConfigureAgents)
    ) {
      const fallbackLabel = multiMachine ? apiLabel : group.label || apiLabel;
      sources.push({ id: sourceId(group.id, null), agentId: null, agentLabel: apiLabel, label: fallbackLabel, group, models: [] });
    }
  }
  if (currentAgentId !== null && currentGroup && !sources.some(currentAgent)) {
    sources.push({
      id: sourceId(currentGroup.id, currentAgentId),
      agentId: currentAgentId,
      agentLabel: currentAgentFallbackLabel,
      label: currentAgentFallbackLabel,
      brand: brands[currentAgentId]?.brand,
      group: currentGroup,
      models: [],
    });
  }

  const brandOrder: Record<string, number> = { codex: 0, claude: 1, cursor: 2, codebuddy: 3, pi: 4 };
  sources.sort((left, right) => {
    const leftMachine = machineOrder.get(left.group.machineId ?? left.group.id) ?? 0;
    const rightMachine = machineOrder.get(right.group.machineId ?? right.group.id) ?? 0;
    if (multiMachine && leftMachine !== rightMachine) return leftMachine - rightMachine;
    return (brandOrder[left.brand ?? ""] ?? 5) - (brandOrder[right.brand ?? ""] ?? 5);
  });

  const hasSelection = (item: Source) => item.models.some(model => model.value === selected || model.id === selected);
  const selectedSource =
    sources.find(item => currentAgent(item) && hasSelection(item)) ??
    sources.find(item => item.group.active && (currentAgentId === null || item.agentId === null) && hasSelection(item)) ??
    sources.find(item => item.group.active && hasSelection(item));
  const depth = depthFor(selectedSource?.models ?? [], selected, effort);
  const hasDepth = depth.options.length > 0;
  const [browsing, setBrowsing] = useState<{ id: string; groupId: string } | null>(null);
  const [view, setView] = useState<"models" | "effort">(() =>
    agentCycleRequest || !preferEffortLayer || !hasDepth ? "models" : "effort",
  );
  const browse = (item: Source) => setBrowsing({ id: item.id, groupId: item.group.id });
  const source =
    sources.find(item => item.id === browsing?.id) ??
    sources.find(item => item.group.id === browsing?.groupId && item.models.length > 0) ??
    selectedSource ??
    sources.find(item => currentAgent(item) && item.models.length > 0) ??
    sources.find(item => item.group.active && item.models.length > 0) ??
    sources.find(currentAgent) ??
    sources.find(item => item.group.active) ??
    sources[0];

  const showInlineSetup = Boolean(source && source.models.length === 0 && source.setup);
  const readinessViewModel = useInlineAgentReadiness(
    showInlineSetup ? source?.setup : undefined,
    valdiTouch,
    valdiDark,
  );

  const lastCycleNonce = useRef(0);
  useEffect(() => {
    if (view === "effort" && !hasDepth && !switchingAgentId) setView("models");
  }, [switchingAgentId, view, hasDepth]);

  useEffect(() => {
    if (!agentCycleRequest || agentCycleRequest.nonce === lastCycleNonce.current || !source || sources.length === 0) return;
    lastCycleNonce.current = agentCycleRequest.nonce;
    const index = sources.findIndex(item => item.id === source.id);
    const next = sources[(index + agentCycleRequest.direction + sources.length) % sources.length];
    if (next) {
      browse(next);
      setQuery("");
      setView("models");
    }
  }, [agentCycleRequest, source, sources]);

  const valdiLoaded = valdiMod !== null;
  useEffect(() => {
    if (!valdiLoaded || nativeSheetSupported) return;
    const node = root.current;
    if (!node) return;
    const doc = node.ownerDocument;
    const active = doc.activeElement;
    if (!(active instanceof Node) || (!node.contains(active) && active !== node.parentElement)) return;
    const touchMode = isTouchInteraction(doc) || isTouchPresentation(doc);
    const selector =
      view === "effort"
        ? '.oc-segment-option[aria-checked="true"], .oc-segment-option'
        : touchMode
          ? '.oc-model-choice-row[data-selected="true"], .oc-model-choice-row:not([aria-disabled="true"])'
          : 'input#oc-model-search, .oc-model-choice-row:not([aria-disabled="true"])';
    queryAllMenuFocusables(node, selector)[0]?.focus({ preventScroll: true });
  }, [nativeSheetSupported, valdiLoaded, view]);

  const requestCloseMenu = useCallback(() => {
    if (onRequestClose) {
      onRequestClose();
      return;
    }
    root.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  }, [onRequestClose]);

  const reasoningLabel = intl.formatMessage({ id: "chat.reasoning", defaultMessage: "Reasoning" });
  const searchLabel = intl.formatMessage({ id: "composer.model.search", defaultMessage: "Search models" });
  const modelButtonLabel = depth.label || intl.formatMessage({ id: "chat.model", defaultMessage: "Model" });
  const configureLabel = onConfigure
    ? groups.find(g => g.active)?.models.length === 0
      ? intl.formatMessage({ id: "composer.model.add", defaultMessage: "Add a model…" })
      : intl.formatMessage({ id: "workIn.manageModels", defaultMessage: "Manage models…" })
    : undefined;

  const valdiPickerViewModel: import("@opencraft/design-system-web/valdi").ModelPickerSurfaceProps = (() => {
    if (!source) {
      const emptyCatalogTitle = catalog?.agentsDisabled
        ? intl.formatMessage({
            id: "composer.agent.none",
            defaultMessage: "No enabled agents have available models. Enable an agent or check its setup in settings.",
          })
        : intl.formatMessage({ id: "composer.model.emptyTitle", defaultMessage: "No models available yet" });
      const emptyCatalogHint = catalog?.agentsDisabled
        ? undefined
        : intl.formatMessage({ id: "composer.model.setupHint", defaultMessage: "Add a model to start chatting." });
      return {
        dark: valdiDark,
        touch: nativeSheetSupported ? true : valdiTouch,
        presentation: nativeSheetSupported ? "sheet" : "popover",
        layer: "models",
        reasoningLabel,
        effortOptions: [],
        currentModelLabel: modelButtonLabel,
        changeModelAriaLabel: intl.formatMessage(
          { id: "composer.model.change", defaultMessage: "Change model, {model}" },
          { model: modelButtonLabel },
        ),
        machineTabs: [],
        agentSectionLabel: intl.formatMessage({ id: "composer.agent.label", defaultMessage: "Agent" }),
        agentTabs: [],
        searchLabel,
        query: "",
        modelsHeading: intl.formatMessage({ id: "chat.model", defaultMessage: "Model" }),
        families: [],
        emptyCatalogTitle,
        emptyCatalogHint,
        manageAgentsLabel: catalog?.onConfigureAgents
          ? intl.formatMessage({ id: "composer.agent.manage", defaultMessage: "Manage agents…" })
          : undefined,
        configureLabel,
        onSwitchToModels: () => {},
        onSelectEffort: () => {},
        onSelectMachine: () => {},
        onSelectAgent: () => {},
        onQueryChange: () => {},
        onSelectFamily: () => {},
        onManageAgents: catalog?.onConfigureAgents
          ? () => {
              requestCloseMenu();
              catalog.onConfigureAgents?.();
            }
          : undefined,
        onConfigure: onConfigure
          ? () => {
              requestCloseMenu();
              onConfigure();
            }
          : undefined,
        onHaptic: postValdiHaptic,
      };
    }

    const machineSections = (() => {
      const sections = new Map<
        string,
        {
          key: string;
          label: string;
          role?: "local" | "server" | "cloud";
          isLocal?: boolean;
          isOrigin?: boolean;
          isActiveTarget: boolean;
          items: Source[];
        }
      >();
      for (const item of sources) {
        const key = item.group.machineId ?? item.group.id;
        const existing = sections.get(key);
        if (existing) {
          existing.items.push(item);
          if (item.group.active) existing.isActiveTarget = true;
        } else {
          sections.set(key, {
            key,
            label: item.group.machineLabel || item.group.label,
            role: item.group.machineRole,
            isLocal: item.group.isLocalMachine,
            isOrigin: item.group.isConversationMachine,
            isActiveTarget: Boolean(item.group.active),
            items: [item],
          });
        }
      }
      return [...sections.values()];
    })();

    const showMachineSections = multiMachine && machineSections.length > 1;
    const selectedMachineKey = source.group.machineId ?? source.group.id;
    const selectedMachineSection = showMachineSections
      ? machineSections.find(section => section.key === selectedMachineKey) ?? machineSections[0]
      : undefined;
    const visibleSources = selectedMachineSection ? selectedMachineSection.items : sources;

    const selectMachineSection = (section: (typeof machineSections)[number]) => {
      const matched =
        section.items.find(item => (source.brand && item.brand === source.brand) || item.agentLabel === source.agentLabel) ??
        section.items.find(item => item.group.active && item.models.length > 0) ??
        section.items.find(item => item.models.length > 0) ??
        section.items[0];
      if (matched) {
        browse(matched);
        setQuery("");
      }
    };

    const families = modelChoiceFamilies(source.models);
    const selectedFamily =
      source === selectedSource
        ? families.find(family => family.models.some(model => model.value === selected || model.id === selected))
        : undefined;
    const matches = families.filter(family =>
      `${family.label} ${family.models.map(model => model.value).join(" ")}`
        .toLocaleLowerCase(intl.locale)
        .includes(query.trim().toLocaleLowerCase(intl.locale)),
    );

    const choose = (model: ComposerModelOption) => {
      onSelect(model, catalog?.agentGroups?.length ? (source.group as ComposerAgentModelGroup) : undefined);
      onEffortLayerArmed?.();
      const next = depthFor(source.models, model.value, null);
      setView(next.options.length ? "effort" : "models");
    };

    const applyEffort = (value: string) => {
      const variant = depth.variants.find(item => item.effort === value);
      if (variant) choose(variant.model);
      else onEffortChange(value);
    };

    const startsNewThread = catalog?.agentContinuation?.startsNewThread === true;
    const showHandoffNotice =
      startsNewThread && currentAgentId !== null && source.agentId !== null && !currentAgent(source) && source.models.length > 0;
    const fast = depth.fast;
    const showEffort = view === "effort" && hasDepth;
    const activeEffortOption = depth.options.find(opt => opt.value === depth.active);
    const activeEffortDisplay = activeEffortOption
      ? modelEffortLabel(intl, activeEffortOption.value, activeEffortOption.label)
      : intl.formatMessage({ id: "composer.effort.unset", defaultMessage: "Select reasoning" });

    const unavailableSelected =
      !source.group.loading &&
      !source.group.error &&
      source.models.length > 0 &&
      selected !== null &&
      !groups.some(group => group.active && group.models.some(model => model.value === selected || model.id === selected));

    const emptyModels = !source.group.loading && !source.group.error && source.models.length === 0 && !showInlineSetup;
    const statusMessage =
      agentSelectionError?.id === source.group.id
        ? agentSelectionError.message
        : switchingAgentId === source.group.id
          ? intl.formatMessage({ id: "workIn.switchingAgent", defaultMessage: "Switching Agent…" })
          : source.group.error
            ? source.group.errorKind === "preferences"
              ? intl.formatMessage({
                  id: "composer.model.preferencesFailedTitle",
                  defaultMessage: "Couldn't load your model preferences",
                })
              : intl.formatMessage({ id: "composer.model.failedTitle", defaultMessage: "Couldn't load models" })
            : emptyModels
              ? intl.formatMessage({ id: "composer.model.emptyTitle", defaultMessage: "No models available yet" })
              : unavailableSelected
                ? intl.formatMessage({
                    id: "composer.model.unavailable",
                    defaultMessage: "The selected model is unavailable. Choose another model.",
                  })
                : undefined;

    const effortAtDefault = Boolean(
      depth.defaultEffort &&
        (depth.defaultEffort === depth.active || depth.current?.policyRestrictedEfforts?.includes(depth.defaultEffort)),
    );

    return {
      dark: valdiDark,
      touch: nativeSheetSupported ? true : valdiTouch,
      presentation: nativeSheetSupported ? "sheet" : "popover",
      layer: showEffort ? "effort" : "models",
      reasoningLabel,
      activeEffortId: depth.active,
      activeEffortDisplayLabel: activeEffortDisplay,
      effortOptions: depth.options.map(opt => ({
        id: opt.value,
        label: modelEffortLabel(intl, opt.value, opt.label),
      })),
      currentModelLabel: modelButtonLabel,
      changeModelAriaLabel: intl.formatMessage(
        { id: "composer.model.change", defaultMessage: "Change model, {model}" },
        { model: modelButtonLabel },
      ),
      fastModeAvailable: Boolean(fast),
      fastModeActive: Boolean(fast && serviceTier === fast.id),
      fastModeLabel: intl.formatMessage({ id: "composer.model.fastMode", defaultMessage: "Fast mode" }),
      canResetEffort: Boolean(depth.defaultEffort && depth.options.some(option => option.value === depth.defaultEffort)),
      effortAtDefault,
      resetEffortLabel: intl.formatMessage({
        id: "composer.resetEffort",
        defaultMessage: "Reset reasoning to model default",
      }),
      effortDisabled: !!switchingAgentId || depth.current?.policyRestricted === true,
      machineSectionLabel: showMachineSections
        ? intl.formatMessage({ id: "composer.model.machineSection", defaultMessage: "Execution machine" })
        : undefined,
      machineTabs: showMachineSections
        ? machineSections.map(section => ({
            id: section.key,
            label: section.label,
            badgeLabel: section.isLocal
              ? intl.formatMessage({ id: "composer.model.localMachine", defaultMessage: "Local" })
              : intl.formatMessage({ id: "settings.agents.remote", defaultMessage: "Remote" }),
            icon: section.isLocal || section.role === "local" ? "laptop" : section.role === "cloud" ? "cloud" : "server",
            activeTarget: section.isActiveTarget,
          }))
        : [],
      selectedMachineId: selectedMachineSection?.key,
      agentSectionLabel: intl.formatMessage({ id: "composer.agent.label", defaultMessage: "Agent" }),
      agentTabs: visibleSources.map(item => ({
        id: item.id,
        label: showMachineSections ? item.agentLabel : item.label,
        icon: agentTabIcon(item.brand),
        currentConversation: currentAgent(item),
        unready: item.models.length === 0 && Boolean(item.setup),
      })),
      selectedAgentId: source.id,
      crossMachineNotice:
        source.group.crossDevice && !selectedMachineSection?.isActiveTarget
          ? intl.formatMessage({
              id: "composer.model.crossMachineHint",
              defaultMessage:
                "Only conversation context (JSONL) is synced. Execution machine and system environment will change, so tasks may not run as before.",
            })
          : undefined,
      handoffNotice: showHandoffNotice
        ? intl.formatMessage({
            id: "composer.agent.newThreadNotice",
            defaultMessage: "Choosing a model from another Agent starts a new conversation with this thread's context.",
          })
        : undefined,
      readiness: readinessViewModel,
      searchLabel,
      clearSearchLabel: intl.formatMessage({ id: "mobile.connection.clear", defaultMessage: "Clear" }),
      query,
      modelsHeading: intl.formatMessage({ id: "chat.model", defaultMessage: "Model" }),
      families: matches.map(family => ({
        id: family.id,
        label: family.label,
        backupLabel: family.models.some(m => m.configuredRole === "fallback")
          ? intl.formatMessage({ id: "composer.model.fallbackShort", defaultMessage: "Backup" })
          : undefined,
        selected: family === selectedFamily,
        disabled: !!switchingAgentId || family.models.every(m => m.policyRestricted),
      })),
      loading: Boolean(source.group.loading),
      loadingLabel: intl.formatMessage({ id: "workIn.loadingModels", defaultMessage: "Loading models…" }),
      emptySearchText:
        query.trim() && !matches.length && families.length
          ? intl.formatMessage({ id: "composer.model.noResults", defaultMessage: "No models match your search." })
          : undefined,
      statusMessage,
      statusError: Boolean(agentSelectionError?.id === source.group.id || source.group.error || unavailableSelected),
      retryLabel: source.group.retry ? intl.formatMessage({ id: "workIn.retry", defaultMessage: "Retry" }) : undefined,
      configureLabel,
      busy: Boolean(switchingAgentId),
      onSwitchToModels: () => setView("models"),
      onSelectEffort: effortId => applyEffort(effortId),
      onToggleFastMode: fast ? () => onServiceTierChange(serviceTier === fast.id ? null : fast.id) : undefined,
      onResetEffort: depth.defaultEffort ? () => applyEffort(depth.defaultEffort!) : undefined,
      onSelectMachine: machineId => {
        const target = machineSections.find(s => s.key === machineId);
        if (target) selectMachineSection(target);
      },
      onSelectAgent: agentId => {
        const next = visibleSources.find(item => item.id === agentId);
        if (next) {
          browse(next);
          setQuery("");
        }
      },
      onQueryChange: next => setQuery(next),
      onSelectFamily: familyId => {
        const target = matches.find(f => f.id === familyId);
        if (target) choose(chooseFamilyModel(target, selected));
      },
      onRetry: source.group.retry,
      onConfigure: onConfigure
        ? () => {
            requestCloseMenu();
            onConfigure();
          }
        : undefined,
      onHaptic: postValdiHaptic,
    };
  })();

  const delegatedToNativeSheet = useNativeValdiModelSheet(
    nativeSheetSupported,
    valdiPickerViewModel,
    requestCloseMenu,
  );

  if (delegatedToNativeSheet) {
    return <div ref={root} data-native-valdi-sheet="true" hidden />;
  }

  const showEffortLayer = valdiPickerViewModel.layer === "effort";
  return (
    <div
      className="opencraft-composer-model-browser"
      ref={root}
      data-layer={showEffortLayer ? "effort" : "models"}
      onKeyDown={event => {
        if (event.key !== "Escape") event.stopPropagation();
      }}
    >
      {valdiMod ? (
        <valdiMod.ValdiSurface
          component={valdiMod.ModelPickerSurface}
          viewModel={valdiPickerViewModel}
          className="opencraft-composer-valdi-model-picker"
          data-testid="composer-valdi-model-picker"
        />
      ) : (
        <div style={{ minHeight: showEffortLayer ? 88 : 180 }} aria-busy="true" />
      )}
    </div>
  );
}

export function useValdiModelPickerModel({
  open,
  catalog,
  selected,
  onSelect,
  effort,
  onEffortChange,
  serviceTier,
  onServiceTierChange,
  switchingAgentId,
  agentSelectionError,
  onConfigure,
  agentCycleRequest,
  preferEffortLayer,
  onEffortLayerArmed,
  sessionOnly = false,
  onRequestClose,
}: {
  readonly open: boolean;
  readonly catalog?: ComposerSelectionCatalog;
  readonly selected: string | null;
  readonly onSelect: (model: ComposerModelOption, group?: ComposerAgentModelGroup) => void;
  readonly effort: string | null;
  readonly onEffortChange: (value: string) => void;
  readonly serviceTier: string | null;
  readonly onServiceTierChange: (value: string | null) => void;
  readonly switchingAgentId: string | null;
  readonly agentSelectionError: { id: string; message: string } | null;
  readonly onConfigure?: () => void;
  readonly agentCycleRequest?: { readonly direction: ComposerAgentCycleDirection; readonly nonce: number } | null;
  readonly preferEffortLayer?: boolean;
  readonly onEffortLayerArmed?: () => void;
  readonly sessionOnly?: boolean;
  readonly onRequestClose: () => void;
}): {
  readonly viewModel: import("@opencraft/design-system-web/valdi").ModelPickerSurfaceProps | null;
  readonly delegatedToNativeSheet: boolean;
} {
  const intl = useIntl();
  const valdiTouch = useComposerTouchDensity();
  const valdiDark = useComposerDarkMode();
  const [query, setQuery] = useState("");
  const apiLabel = intl.formatMessage({ id: "composer.model.api", defaultMessage: "API models" });
  const currentAgentId = catalog?.currentAgentId ?? null;
  const currentAgentLabel = catalog?.currentAgentLabel ?? null;
  const currentAgentFallbackLabel =
    currentAgentLabel ||
    (currentAgentId === null
      ? ""
      : currentAgentId === "dsh" || currentAgentId === "api"
        ? apiLabel
        : brands[currentAgentId]?.name || currentAgentId);

  type GroupItem = Omit<ComposerAgentModelGroup, "select"> & { readonly select?: ComposerAgentModelGroup["select"] };
  const groups: readonly GroupItem[] = catalog?.agentGroups?.length
    ? catalog.agentGroups
    : [
        {
          id: "active",
          label: "",
          active: true,
          models: catalog?.models ?? [],
          residentAgents: catalog?.residentAgents,
          loading: catalog?.isFetching,
          error: catalog?.modelError,
          errorKind: catalog?.modelErrorKind,
          retry: catalog?.retryModels,
        },
      ];
  type Source = {
    id: string;
    agentId: string | null;
    agentLabel: string;
    label: string;
    brand?: AgentBrand;
    group: GroupItem;
    models: ComposerModelOption[];
    setup?: ComposerAgentSetupEntry;
  };
  const sourceId = (groupId: string, agentId: string | null) => JSON.stringify([groupId, agentId]);
  const currentGroup = groups.find(group => group.active);
  const currentAgent = (item: Source) => currentAgentId !== null && item.group === currentGroup && item.agentId === currentAgentId;
  const machineOrder = new Map<string, number>();
  for (const group of groups) {
    const machineKey = group.machineId ?? group.id;
    if (!machineOrder.has(machineKey)) machineOrder.set(machineKey, machineOrder.size);
  }
  const multiMachine = machineOrder.size > 1 && groups.some(group => Boolean(group.machineLabel));
  const sources: Source[] = [];
  for (const group of groups) {
    if (sessionOnly) {
      if (group.active) {
        sources.push({
          id: sourceId(group.id, null),
          agentId: null,
          agentLabel: apiLabel,
          label: group.label || apiLabel,
          group,
          models: [...group.models],
        });
      }
      continue;
    }
    const scoped = new Map<string | null, Source>();
    for (const model of group.models) {
      const identity = model.agentId ? brands[model.agentId] : undefined;
      const key = model.agentId ?? null;
      let src = scoped.get(key);
      if (!src) {
        const name = key === "dsh" ? apiLabel : model.agentLabel || group.label || intl.formatMessage({ id: "composer.agent.label", defaultMessage: "Agent" });
        src = {
          id: sourceId(group.id, key),
          agentId: key,
          agentLabel: name,
          label: !multiMachine && groups.length > 1 && group.label !== name ? `${name} · ${group.label}` : name,
          brand: identity?.brand,
          group,
          models: [],
        };
        scoped.set(key, src);
        sources.push(src);
      }
      src.models.push(model);
    }
    const groupResidents = group.residentAgents ?? (group.active ? catalog?.residentAgents : undefined) ?? [];
    for (const resident of groupResidents) {
      const existing = scoped.get(resident.engineId);
      if (existing) {
        existing.setup = resident;
        continue;
      }
      const identity = brands[resident.engineId];
      const item: Source = {
        id: sourceId(group.id, resident.engineId),
        agentId: resident.engineId,
        agentLabel: resident.label,
        label: !multiMachine && groups.length > 1 && group.label && group.label !== resident.label ? `${resident.label} · ${group.label}` : resident.label,
        brand: identity?.brand,
        group,
        models: [],
        setup: resident,
      };
      scoped.set(resident.engineId, item);
      sources.push(item);
    }
    if (!scoped.size && (currentAgentId === null || group !== currentGroup) && (group.loading || group.error || !catalog?.onConfigureAgents)) {
      const fallbackLabel = multiMachine ? apiLabel : (group.label || apiLabel);
      sources.push({ id: sourceId(group.id, null), agentId: null, agentLabel: apiLabel, label: fallbackLabel, group, models: [] });
    }
  }
  if (currentAgentId !== null && currentGroup && !sources.some(currentAgent)) {
    sources.push({
      id: sourceId(currentGroup.id, currentAgentId),
      agentId: currentAgentId,
      agentLabel: currentAgentFallbackLabel,
      label: currentAgentFallbackLabel,
      brand: brands[currentAgentId]?.brand,
      group: currentGroup,
      models: [],
    });
  }
  const brandOrder: Record<string, number> = { codex: 0, claude: 1, cursor: 2, codebuddy: 3, pi: 4 };
  sources.sort((left, right) => {
    const leftMachine = machineOrder.get(left.group.machineId ?? left.group.id) ?? 0;
    const rightMachine = machineOrder.get(right.group.machineId ?? right.group.id) ?? 0;
    if (multiMachine && leftMachine !== rightMachine) return leftMachine - rightMachine;
    return (brandOrder[left.brand ?? ""] ?? 5) - (brandOrder[right.brand ?? ""] ?? 5);
  });

  const hasSelection = (item: Source) => item.models.some(model => model.value === selected || model.id === selected);
  const selectedSource =
    sources.find(item => currentAgent(item) && hasSelection(item)) ??
    sources.find(item => item.group.active && (currentAgentId === null || item.agentId === null) && hasSelection(item)) ??
    sources.find(item => item.group.active && hasSelection(item));
  const depth = depthFor(selectedSource?.models ?? [], selected, effort);
  const hasDepth = !sessionOnly && depth.options.length > 0;
  const [browsing, setBrowsing] = useState<{ id: string; groupId: string } | null>(null);
  const [view, setView] = useState<"models" | "effort">(() =>
    sessionOnly || agentCycleRequest || !preferEffortLayer || !hasDepth ? "models" : "effort",
  );
  const browse = (item: Source) => setBrowsing({ id: item.id, groupId: item.group.id });
  const source =
    sources.find(item => item.id === browsing?.id) ??
    sources.find(item => item.group.id === browsing?.groupId && item.models.length > 0) ??
    selectedSource ??
    sources.find(item => currentAgent(item) && item.models.length > 0) ??
    sources.find(item => item.group.active && item.models.length > 0) ??
    sources.find(currentAgent) ??
    sources.find(item => item.group.active) ??
    sources[0];

  const lastCycleNonce = useRef(0);
  useEffect(() => {
    if (view === "effort" && !hasDepth) setView("models");
  }, [view, hasDepth]);
  useEffect(() => {
    if (!open) {
      setQuery("");
      setView(sessionOnly || !preferEffortLayer || !hasDepth ? "models" : "effort");
    }
  }, [open, sessionOnly, preferEffortLayer, hasDepth]);
  useEffect(() => {
    if (!agentCycleRequest || agentCycleRequest.nonce === lastCycleNonce.current || !source || sources.length === 0) return;
    lastCycleNonce.current = agentCycleRequest.nonce;
    const index = sources.findIndex(item => item.id === source.id);
    const next = sources[(index + agentCycleRequest.direction + sources.length) % sources.length];
    if (next) {
      browse(next);
      setQuery("");
      setView("models");
    }
  }, [agentCycleRequest, source, sources]);

  const viewModel: import("@opencraft/design-system-web/valdi").ModelPickerSurfaceProps | null = (() => {
    if (!open || !source) return null;
    const machineSections = (() => {
      const sections = new Map<
        string,
        {
          key: string;
          label: string;
          role?: "local" | "server" | "cloud";
          isLocal?: boolean;
          isOrigin?: boolean;
          isActiveTarget: boolean;
          items: Source[];
        }
      >();
      for (const item of sources) {
        const key = item.group.machineId ?? item.group.id;
        const existing = sections.get(key);
        if (existing) {
          existing.items.push(item);
          if (item.group.active) existing.isActiveTarget = true;
        } else {
          sections.set(key, {
            key,
            label: item.group.machineLabel || item.group.label,
            role: item.group.machineRole,
            isLocal: item.group.isLocalMachine,
            isOrigin: item.group.isConversationMachine,
            isActiveTarget: Boolean(item.group.active),
            items: [item],
          });
        }
      }
      return [...sections.values()];
    })();
    const showMachineSections = multiMachine && machineSections.length > 1;
    const selectedMachineKey = source.group.machineId ?? source.group.id;
    const selectedMachineSection = showMachineSections
      ? (machineSections.find(section => section.key === selectedMachineKey) ?? machineSections[0])
      : undefined;
    const visibleSources = selectedMachineSection ? selectedMachineSection.items : sources;
    const selectMachineSection = (section: (typeof machineSections)[number]) => {
      const matched =
        section.items.find(item => (source.brand && item.brand === source.brand) || item.agentLabel === source.agentLabel) ??
        section.items.find(item => item.group.active && item.models.length > 0) ??
        section.items.find(item => item.models.length > 0) ??
        section.items[0];
      if (matched) {
        browse(matched);
        setQuery("");
      }
    };

    const families = modelChoiceFamilies(source.models);
    const selectedFamily =
      source === selectedSource
        ? families.find(family => family.models.some(model => model.value === selected || model.id === selected))
        : undefined;
    const reasoningLabel = intl.formatMessage({ id: "chat.reasoning", defaultMessage: "Reasoning" });
    const matches = families.filter(family =>
      `${family.label} ${family.models.map(model => model.value).join(" ")}`
        .toLocaleLowerCase(intl.locale)
        .includes(query.trim().toLocaleLowerCase(intl.locale)),
    );
    const searchLabel = intl.formatMessage({ id: "composer.model.search", defaultMessage: "Search models" });
    const choose = (model: ComposerModelOption) => {
      onSelect(model, catalog?.agentGroups?.length ? (source.group as ComposerAgentModelGroup) : undefined);
      if (sessionOnly) {
        onRequestClose();
        return;
      }
      onEffortLayerArmed?.();
      const next = depthFor(source.models, model.value, null);
      if (next.options.length > 0) {
        setView("effort");
      } else {
        onRequestClose();
      }
    };
    const applyEffort = (value: string) => {
      const variant = depth.variants.find(item => item.effort === value);
      if (variant) choose(variant.model);
      else onEffortChange(value);
    };
    const startsNewThread = catalog?.agentContinuation?.startsNewThread === true;
    const showHandoffNotice =
      startsNewThread && currentAgentId !== null && source.agentId !== null && !currentAgent(source) && source.models.length > 0;
    const fast = sessionOnly ? undefined : depth.fast;
    const showEffort = view === "effort" && hasDepth;
    const modelButtonLabel = depth.label || intl.formatMessage({ id: "chat.model", defaultMessage: "Model" });
    const activeEffortOption = depth.options.find(opt => opt.value === depth.active);
    const activeEffortDisplay = activeEffortOption
      ? modelEffortLabel(intl, activeEffortOption.value, activeEffortOption.label)
      : intl.formatMessage({ id: "composer.effort.unset", defaultMessage: "Select reasoning" });
    const unavailableSelected =
      !source.group.loading &&
      !source.group.error &&
      source.models.length > 0 &&
      selected !== null &&
      !groups.some(group => group.active && group.models.some(model => model.value === selected || model.id === selected));
    const statusMessage =
      agentSelectionError?.id === source.group.id
        ? agentSelectionError.message
        : switchingAgentId === source.group.id
          ? intl.formatMessage({ id: "workIn.switchingAgent", defaultMessage: "Switching Agent…" })
          : source.group.error
            ? String(source.group.error)
            : unavailableSelected
              ? intl.formatMessage({ id: "composer.model.unavailable", defaultMessage: "The selected model is unavailable. Choose another model." })
              : source.models.length === 0 && source.setup
                ? `${source.setup.label}: ${
                    !source.setup.installed
                      ? intl.formatMessage({ id: "onboard.agent.notInstalled", defaultMessage: "Not installed" })
                      : source.setup.authenticated === false
                        ? intl.formatMessage({ id: "onboard.agent.signInNeeded", defaultMessage: "Not signed in" })
                        : intl.formatMessage({ id: "composer.agent.setup.disabledTitle", defaultMessage: "Disabled in settings" })
                  }`
                : undefined;

    return {
      dark: valdiDark,
      touch: valdiTouch,
      layer: showEffort ? "effort" : "models",
      reasoningLabel,
      activeEffortId: depth.active,
      activeEffortDisplayLabel: activeEffortDisplay,
      effortOptions: depth.options.map(opt => ({
        id: opt.value,
        label: modelEffortLabel(intl, opt.value, opt.label),
      })),
      currentModelLabel: modelButtonLabel,
      changeModelAriaLabel: intl.formatMessage({ id: "composer.model.change", defaultMessage: "Change model, {model}" }, { model: modelButtonLabel }),
      fastModeAvailable: Boolean(fast),
      fastModeActive: Boolean(fast && serviceTier === fast.id),
      fastModeLabel: intl.formatMessage({ id: "composer.model.fastMode", defaultMessage: "Fast mode" }),
      canResetEffort: Boolean(depth.defaultEffort && depth.options.some(option => option.value === depth.defaultEffort)),
      resetEffortLabel: intl.formatMessage({ id: "composer.resetEffort", defaultMessage: "Reset reasoning to model default" }),
      effortDisabled: !!switchingAgentId || depth.current?.policyRestricted === true,
      machineSectionLabel: !sessionOnly && showMachineSections
        ? intl.formatMessage({ id: "composer.model.machineSection", defaultMessage: "Execution machine" })
        : undefined,
      machineTabs: !sessionOnly && showMachineSections
        ? machineSections.map(section => ({
            id: section.key,
            label: section.label,
            badgeLabel: section.isLocal
              ? intl.formatMessage({ id: "composer.model.localMachine", defaultMessage: "Local" })
              : intl.formatMessage({ id: "settings.agents.remote", defaultMessage: "Remote" }),
            icon: valdiMachineIcon(section.role, section.isLocal),
            activeTarget: section.isActiveTarget,
          }))
        : [],
      selectedMachineId: !sessionOnly ? selectedMachineSection?.key : undefined,
      agentSectionLabel: sessionOnly ? "" : intl.formatMessage({ id: "composer.agent.label", defaultMessage: "Agent" }),
      agentTabs: sessionOnly
        ? []
        : visibleSources.map(item => ({
            id: item.id,
            label: showMachineSections ? item.agentLabel : item.label,
            icon: valdiAgentBrandIcon(item.brand),
            currentConversation: currentAgent(item),
            unready: item.models.length === 0 && Boolean(item.setup),
          })),
      selectedAgentId: sessionOnly ? undefined : source.id,
      crossMachineNotice:
        source.group.crossDevice && !selectedMachineSection?.isActiveTarget
          ? intl.formatMessage({
              id: "composer.model.crossMachineHint",
              defaultMessage:
                "Only conversation context (JSONL) is synced. Execution machine and system environment will change, so tasks may not run as before.",
            })
          : undefined,
      handoffNotice: showHandoffNotice
        ? intl.formatMessage({
            id: "composer.agent.newThreadNotice",
            defaultMessage: "Choosing a model from another Agent starts a new conversation with this thread's context.",
          })
        : undefined,
      searchLabel,
      clearSearchLabel: intl.formatMessage({ id: "mobile.connection.clear", defaultMessage: "Clear" }),
      query,
      modelsHeading: intl.formatMessage({ id: "chat.model", defaultMessage: "Model" }),
      families: matches.map(family => ({
        id: family.id,
        label: family.label,
        backupLabel: family.models.some(m => m.configuredRole === "fallback")
          ? intl.formatMessage({ id: "composer.model.fallbackShort", defaultMessage: "Backup" })
          : undefined,
        selected: family === selectedFamily,
        disabled: !!switchingAgentId || family.models.every(m => m.policyRestricted),
      })),
      emptySearchText:
        query.trim() && !matches.length && families.length
          ? intl.formatMessage({ id: "composer.model.noResults", defaultMessage: "No models match your search." })
          : undefined,
      statusMessage,
      statusError: Boolean(agentSelectionError?.id === source.group.id || source.group.error || unavailableSelected),
      retryLabel: source.group.retry ? intl.formatMessage({ id: "onboard.agent.retry", defaultMessage: "Retry" }) : undefined,
      configureLabel: onConfigure
        ? groups.find(g => g.active)?.models.length === 0
          ? intl.formatMessage({ id: "composer.model.add", defaultMessage: "Add a model…" })
          : intl.formatMessage({ id: "workIn.manageModels", defaultMessage: "Manage models…" })
        : undefined,
      busy: Boolean(switchingAgentId),
      onSwitchToModels: () => setView("models"),
      onSelectEffort: effortId => applyEffort(effortId),
      onToggleFastMode: fast ? () => onServiceTierChange(serviceTier === fast.id ? null : fast.id) : undefined,
      onResetEffort: depth.defaultEffort ? () => applyEffort(depth.defaultEffort!) : undefined,
      onSelectMachine: machineId => {
        const target = machineSections.find(s => s.key === machineId);
        if (target) selectMachineSection(target);
      },
      onSelectAgent: agentId => {
        const next = visibleSources.find(item => item.id === agentId);
        if (next) {
          browse(next);
          setQuery("");
        }
      },
      onQueryChange: next => setQuery(next),
      onSelectFamily: familyId => {
        const target = matches.find(f => f.id === familyId);
        if (target) choose(chooseFamilyModel(target, selected));
      },
      onRetry: source.group.retry,
      onConfigure: onConfigure
        ? () => {
            onRequestClose();
            onConfigure();
          }
        : undefined,
      onHaptic: postValdiHaptic,
    };
  })();

  const delegatedToNativeSheet = useNativeValdiModelSheet(
    open && Boolean(viewModel) && hasNativeValdiModelSheet(),
    viewModel,
    onRequestClose,
  );

  return { viewModel, delegatedToNativeSheet };
}
