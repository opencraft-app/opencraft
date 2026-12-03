import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useIntl } from "@opencraft/i18n/react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button, IconButton } from "@opencraft/design-system-web/button";
import { isTouchPresentation, subscribeTouchPresentation } from "@opencraft/design-system-web/input-presentation";
import {
  AssetsEditorSurface,
  AssetsProviderPickerSurface,
  AssetsSurface,
  ValdiSurface,
} from "@opencraft/design-system-web/valdi-pages";
import { ModalContent } from "@opencraft/design-system-web/modal-content";
import { AdaptiveSheetHandle } from "@opencraft/design-system-web/adaptive-sheet";
import { useWorkbenchPresentationRoot } from "@opencraft/design-system-web/presentation-root";
import {
  SettingsCollection,
  SettingsCollectionDocument,
  SettingsCollectionNavigation,
  SettingsCollectionSection,
  SettingsCollectionRow,
  SettingsCollectionFooter,
} from "@opencraft/extension-react/settings-collection";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  StandardPage,
  StandardPageTitle,
  SettingsSection,
  SettingsGroup,
  SettingsListItem,
  SettingsButton,
  SettingsNotice,
  SettingsActions,
  SettingsRow,
  SettingsTextInput,
  SettingsChoiceSelect,
  SettingsControlPair,
  SegmentedControl,
  SettingsPanel,
  type ExtensionSettingsViewProps,
} from "@opencraft/extension-react";
import { RefreshIcon, ChevronLeftIcon, AddIcon } from "@opencraft/design-system-web/action-icons";
import {
  assetSource,
  type AssetSource,
  type E2BCredential,
  type SandboxConfiguration,
  type SandboxConfigurationsSnapshot,
  type SandboxConfigurationInput,
} from "./contract";
import { labels, type AssetMessage } from "./messages";
import type { AssetProvider } from "./providers";
import { noAssetConnections, type AssetsViewOptions } from "./ports";
import { parseAssetCatalog, connectionLabel, catalogRevision, mergeAssetCatalog } from "./catalog";
import { ASSETS_CONNECTIONS_RESOURCE, ASSETS_VARIABLES_RESOURCE } from "./navigation";
import { AssetDetails } from "./details";
import { useAssetsModelGateway } from "./use-assets-models";
import { DatabaseIcon, CloudIcon, ServerIcon } from "@opencraft/design-system-web/action-icons";
import "./view.scss";

const snapshotReplicaByScope = new Map<string, SandboxConfigurationsSnapshot>();

export async function warmAssetsCatalog(
  fetcher: typeof fetch,
  scope: string,
  endpoint = "/__opencraft_assets/configurations",
): Promise<void> {
  if (!scope || snapshotReplicaByScope.has(scope)) return;
  try {
    const response = await fetcher(endpoint, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "x-opencraft-account-scope": scope },
    });
    if (!response.ok) return;
    const parsed = parseAssetCatalog(await response.json(), scope);
    snapshotReplicaByScope.set(scope, parsed);
  } catch {
    /* Optional warm-up only. */
  }
}

type Tab = "environments" | "models" | "connections" | "libraries";
type ConnectionDraft = {
  source: AssetSource;
  kind: "connection";
  revision: number;
  id?: string;
  name: string;
  apiUrl: string;
  sandboxUrl: string;
  apiKey: string;
};
type EnvironmentDraft = {
  source: AssetSource;
  kind: "environment";
  revision: number;
  id?: string;
  name: string;
  credentialId: string;
  templateId: string;
};
type Editor = ConnectionDraft | EnvironmentDraft | { kind: "git"; host: string } | { kind: "variables" };
type Deletion = {
  source: AssetSource;
  kind: "connection" | "environment";
  id: string;
  name: string;
  revision: number;
};
const tabFor = (editor: Editor): Tab => (editor.kind === "environment" ? "environments" : "connections");

export function createAssetsView(options: AssetsViewOptions) {
  const {
    account,
    fetcher,
    providers: assetProviders,
    VariablesEditor,
    initialVariables: personalVariables = false,
  } = options;
  if (personalVariables && !VariablesEditor) throw Error("Asset variable editor unavailable");
  const ids = new Set<string>(),
    hosts = new Set<string>();
  for (const provider of assetProviders) {
    if (
      !provider.id ||
      ids.has(provider.id) ||
      (provider.editor === "git" && (!provider.host || hosts.has(provider.host)))
    )
      throw Error("Conflicting asset provider");
    ids.add(provider.id);
    if (provider.host) hosts.add(provider.host);
  }
  return function AssetsView(props: ExtensionSettingsViewProps) {
    const scope = useSyncExternalStore(account.subscribe, account.getScope, account.getScope),
      intl = useIntl();
    return scope ? (
      <AccountAssets
        key={scope}
        scope={scope}
        personalVariables={personalVariables || (!!VariablesEditor && props.activation.resourceUri === ASSETS_VARIABLES_RESOURCE)}
        options={options}
        fetcher={fetcher}
        {...props}
      />
    ) : (
      <StandardPage
        regions={props.regions}
        header={
          <StandardPageTitle>
            {intl.formatMessage({ id: "assets.title", defaultMessage: labels.title })}
          </StandardPageTitle>
        }
      >
        <SettingsCollectionDocument className="asset-catalog">
          <SettingsNotice>
            {intl.formatMessage({
              id: "assets.identity",
              defaultMessage: labels.identity,
            })}
          </SettingsNotice>
          <SettingsButton onClick={() => void account.refresh()}>
            {intl.formatMessage({
              id: "assets.refresh",
              defaultMessage: labels.refresh,
            })}
          </SettingsButton>
        </SettingsCollectionDocument>
      </StandardPage>
    );
  };
}
function AccountAssets({
  scope,
  personalVariables,
  fetcher,
  options,
  host,
  activation,
  regions,
}: ExtensionSettingsViewProps & {
  scope: string;
  personalVariables: boolean;
  fetcher: typeof fetch;
  options: AssetsViewOptions;
}) {
  const { account, endpoint, providers: assetProviders, VariablesEditor } = options;
  const providersFor = (capability: AssetProvider["capabilities"][number]) =>
    assetProviders.filter((provider) => provider.capabilities.includes(capability));
  const presentationRoot = useWorkbenchPresentationRoot();
  const intl = useIntl(),
    f = (key: AssetMessage) => intl.formatMessage({ id: "assets." + key, defaultMessage: labels[key] }),
    formId = useId();
  const [tab, setTab] = useState<Tab>(() =>
      personalVariables || activation.resourceUri === ASSETS_CONNECTIONS_RESOURCE ? "connections" : "environments",
    ),
    [snapshot, setSnapshot] = useState<SandboxConfigurationsSnapshot | undefined>(() => snapshotReplicaByScope.get(scope));
  useEffect(() => {
    if (snapshot) snapshotReplicaByScope.set(scope, snapshot);
  }, [scope, snapshot]);
  // Resource navigation selects a section, just like the tabs: do not reset drafts.
  useEffect(() => {
    if (activation.resourceUri === ASSETS_CONNECTIONS_RESOURCE) setTab("connections");
  }, [activation.resourceUri]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [catalogReadError, setCatalogReadError] = useState(""),
    [notice, setNotice] = useState("");
  const [showEndpoints, setShowEndpoints] = useState(false);
  const [showUsageNotes, setShowUsageNotes] = useState(false);
  const invalidEndpoint = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const field = invalidEndpoint.current;
    if (!showEndpoints || !field) return;
    invalidEndpoint.current = null;
    if (field.isConnected && field.getClientRects().length) {
      field.focus();
      field.reportValidity();
    }
  }, [showEndpoints]);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const [focusSearch, setFocusSearch] = useState<"environments" | "connections" | null>(null);
  useEffect(() => {
    if (!focusSearch) return;
    (searchInputs.current[focusSearch] ?? addTrigger.current ?? root.current)?.focus();
    setFocusSearch(null);
  }, [focusSearch]);
  const searchInputs = useRef<Partial<Record<"environments" | "connections", HTMLInputElement | null>>>({});
  const [rotation, setRotation] = useState(false);
  const [editor, setEditor] = useState<Editor | undefined>(() =>
      personalVariables ? { kind: "variables" } : undefined,
    ),
    [picker, setPicker] = useState(false),
    [returnEnvironment, setReturnEnvironment] = useState<EnvironmentDraft>();
  const [deletion, setDeletion] = useState<Deletion>(),
    [discard, setDiscard] = useState(false),
    [gitDirty, setGitDirty] = useState(false);
  const [envState, setEnvState] = useState({ dirty: false, writing: false });
  const envStateChanged = useCallback((state: { dirty: boolean; writing: boolean }) => setEnvState(state), []);
  const [queries, setQueries] = useState({ environments: "", connections: "" }),
    [providerFilter, setProviderFilter] = useState("all");
  const life = useRef<AbortController | null>(null),
    lock = useRef<AbortController | null>(null),
    root = useRef<HTMLDivElement>(null);
  const initial = useRef(""),
    pendingNavigation = useRef<() => void>(() => {}),
    trigger = useRef<HTMLElement | null>(null);
  const editorHeading = useRef<HTMLSpanElement>(null),
    mutationUnknown = useRef(false),
    mutationInFlight = useRef(false),
    returnInitial = useRef("");
  const expired = useCallback(() => {
    void account.refresh();
  }, [account]);
  const useConnections = options.useConnections ?? (() => noAssetConnections);
  const git = useConnections(scope, expired);
  const gitDraftChanged = useCallback((dirty: boolean) => setGitDirty(dirty), []);
  const isCurrentAccount = () => {
    return account.getScope() === scope;
  };
  function revokePlatform() {
    setSnapshot((previous) =>
      previous
        ? {
            ...previous,
            canManagePlatform: false,
            credentials: previous.credentials.filter((c) => assetSource(c) !== "platform"),
          }
        : previous,
    );
    setEditor((previous) =>
      previous && previous.kind !== "git" && previous.kind !== "variables" && previous.source === "platform"
        ? undefined
        : previous,
    );
    setReturnEnvironment((previous) => (previous?.source === "platform" ? undefined : previous));
    setDeletion((previous) => (previous?.source === "platform" ? undefined : previous));
    setRotation(false);
    setDiscard(false);
    pendingNavigation.current = () => {};
  }
  async function request(input?: SandboxConfigurationInput): Promise<SandboxConfigurationsSnapshot | undefined> {
    if (lock.current || !life.current || life.current.signal.aborted || !isCurrentAccount()) return;
    mutationInFlight.current = !!input;
    setBusy(true);
    if (!input) setCatalogReadError("");
    setError("");
    setNotice("");
    const abort = new AbortController(),
      parent = life.current;
    lock.current = abort;
    const retire = () => abort.abort();
    parent.signal.addEventListener("abort", retire, { once: true });
    const timer = setTimeout(() => abort.abort(), 15000);
    try {
      const response = await fetcher(endpoint, {
        method: input ? "POST" : "GET",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: abort.signal,
        headers: {
          "x-opencraft-account-scope": scope,
          ...(input ? { "content-type": "application/json" } : {}),
        },
        ...(input ? { body: JSON.stringify(input) } : {}),
      });
      if (parent.signal.aborted || !isCurrentAccount()) return;
      const revoke = () => {
        setSnapshot(undefined);
        setEditor(undefined);
        setReturnEnvironment(undefined);
        setGitDirty(false);
        setEnvState({ dirty: false, writing: false });
        setDeletion(undefined);
        setDiscard(false);
        setRotation(false);
        initial.current = "";
        returnInitial.current = "";
        pendingNavigation.current = () => {};
        expired();
      };
      if (response.status === 401) {
        revoke();
        throw Error("failed");
      }
      let body;
      try {
        body = await response.json();
      } catch (cause) {
        if (response.status === 403) revoke();
        throw cause;
      }
      if (response.status === 403 && body?.error === "administrator_required") revokePlatform();
      if (response.status === 403 && !["custom_endpoint_admin", "administrator_required"].includes(body?.error)) {
        revoke();
        throw Error("failed");
      }
      if (parent.signal.aborted || !isCurrentAccount()) return;
      if (abort.signal.aborted) throw Error("failed");
      if (!response.ok) throw Error(typeof body?.error === "string" ? body.error : "failed");
      const next = parseAssetCatalog(body, scope);
      setCatalogReadError("");
      if (!next.canManagePlatform) revokePlatform();
      setSnapshot((previous) => mergeAssetCatalog(previous, next));
      if (input) setNotice(f("saved"));
      return next;
    } catch (cause) {
      if (!parent.signal.aborted && isCurrentAccount()) {
        const key = cause instanceof Error ? cause.message : "failed";
        if (input && (!Object.hasOwn(labels, key) || key === "failed")) mutationUnknown.current = true;
        if (!input) setCatalogReadError(f("catalogReadFailed"));
        else
          setError(
            f(Object.hasOwn(labels, key) ? (key as AssetMessage) : key === "invalid_template" ? "invalid" : "failed"),
          );
      }
    } finally {
      clearTimeout(timer);
      parent.signal.removeEventListener("abort", retire);
      if (lock.current === abort) {
        lock.current = null;
        mutationInFlight.current = false;
        if (!parent.signal.aborted) setBusy(false);
      }
    }
  }
  useEffect(() => {
    const owner = new AbortController();
    life.current = owner;
    void request();
    return () => {
      owner.abort();
      if (life.current === owner) {
        life.current = null;
        lock.current?.abort();
        lock.current = null;
      }
    };
  }, [scope]);
  const dirty =
    !!editor &&
    (editor.kind === "variables"
      ? envState.dirty
      : editor.kind === "git"
        ? gitDirty
        : JSON.stringify(editor) !== initial.current || mutationUnknown.current);
  const cancelLeave = useRef<(() => void) | null>(null);
  const leaveBypass = useRef(false);
  const leaveState = useRef({ dirty: false, writing: false, current: true });
  leaveState.current = {
    dirty: dirty || !!returnEnvironment,
    writing:
      mutationInFlight.current ||
      (editor?.kind === "git" && git.busy) ||
      (editor?.kind === "variables" && envState.writing),
    current: !!isCurrentAccount(),
  };
  useEffect(
    () =>
      host.registerNavigationGuard?.(
        () =>
          !leaveBypass.current &&
          leaveState.current.current &&
          (leaveState.current.dirty || leaveState.current.writing),
        (attempt) => {
          if (leaveState.current.writing) {
            attempt.cancel();
            return;
          }
          cancelLeave.current?.();
          cancelLeave.current = attempt.cancel;
          rememberTrigger();
          pendingNavigation.current = attempt.proceed;
          setDiscard(true);
        },
      ),
    [host.registerNavigationGuard],
  );
  useEffect(() => {
    if (!dirty && !returnEnvironment && !leaveState.current.writing) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, returnEnvironment, busy, git.busy, envState.writing]);
  useEffect(() => {
    (editorHeading.current ?? root.current?.querySelector<HTMLButtonElement>(".asset-catalog__editor button"))?.focus({
      preventScroll: true,
    });
  }, [editor?.kind, editor && "id" in editor ? editor.id : undefined, picker]);
  function rememberTrigger() {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  function clearFeedback() {
    setError("");
    setNotice("");
  }
  function setDraft(next: Editor | undefined) {
    invalidEndpoint.current = null;
    setShowEndpoints(false);
    setRotation(false);
    setEditor(next);
    initial.current = JSON.stringify(next);
    setGitDirty(false);
    setEnvState({ dirty: false, writing: false });
    setPicker(false);
    mutationUnknown.current = false;
    clearFeedback();
  }
  function guard(action: () => void) {
    if (
      (busy && mutationInFlight.current) ||
      (editor?.kind === "git" && git.busy) ||
      (editor?.kind === "variables" && envState.writing)
    )
      return;
    if (dirty) {
      rememberTrigger();
      pendingNavigation.current = action;
      setDiscard(true);
    } else action();
  }
  function beginConnection(c?: E2BCredential, source: AssetSource = c ? assetSource(c) : "personal") {
    if (!snapshot || busy || !isCurrentAccount()) return;
    setDraft({
      kind: "connection",
      source,
      revision: catalogRevision(snapshot!, source),
      ...(c ? { id: c.id } : {}),
      name: c?.name ?? "",
      apiUrl: c?.apiUrl ?? "https://api.e2b.dev",
      sandboxUrl: c?.sandboxUrl ?? "https://e2b.dev",
      apiKey: "",
    });
    setTab("connections");
  }
  function beginEnvironment(e?: SandboxConfiguration) {
    if (!snapshot || busy || !isCurrentAccount()) return;
    setReturnEnvironment(undefined);
    setDraft({
      kind: "environment",
      source: e ? assetSource(e) : "personal",
      revision: catalogRevision(snapshot!, e ? assetSource(e) : "personal"),
      ...(e ? { id: e.id } : {}),
      name: e?.name ?? "",
      credentialId: e?.credentialId ?? "",
      templateId: e?.templateId ?? "",
    });
    setTab("environments");
  }
  function openProvider(provider: AssetProvider) {
    guard(() => {
      setReturnEnvironment(undefined);
      if (provider.editor === "e2b") beginConnection();
      else if (provider.host) {
        if (!git.available || git.busy || git.unauthorized || !isCurrentAccount()) return;
        setDraft({ kind: "git", host: provider.host });
        setTab("connections");
      }
    });
  }
  function closeEditor() {
    guard(() => {
      if (returnEnvironment) {
        const draft = returnEnvironment;
        setReturnEnvironment(undefined);
        setDraft(draft);
        initial.current = returnInitial.current;
        setTab("environments");
      } else {
        setDraft(undefined);
        root.current?.focus({ preventScroll: true });
      }
    });
  }
  async function save(confirmed = false) {
    if (!editor || editor.kind === "git" || editor.kind === "variables") return;
    if ((editor.source === "platform" || (editor.kind === "connection" && editor.id && editor.apiKey)) && !confirmed) {
      rememberTrigger();
      setRotation(true);
      return;
    }
    const savedEditor = editor,
      previousIds = new Set(snapshot?.credentials.filter((c) => assetSource(c) === editor.source).map((c) => c.id));
    const input: SandboxConfigurationInput =
      editor.kind === "connection"
        ? {
            action: "save-credential",
            revision: editor.revision,
            source: editor.source,
            ...(editor.id ? { id: editor.id } : {}),
            name: editor.name,
            apiUrl: editor.apiUrl,
            sandboxUrl: editor.sandboxUrl,
            ...(editor.apiKey ? { apiKey: editor.apiKey } : {}),
          }
        : {
            action: "save-environment",
            revision: editor.revision,
            source: editor.source,
            ...(editor.id ? { id: editor.id } : {}),
            name: editor.name,
            credentialId: editor.credentialId,
            templateId: editor.templateId,
          };
    const next = await request(input);
    if (!next) return;
    setRotation(false);
    if (returnEnvironment && savedEditor.kind === "connection") {
      const added = next.credentials.find(
        (c) =>
          assetSource(c) === savedEditor.source && (savedEditor.id ? c.id === savedEditor.id : !previousIds.has(c.id)),
      );
      const draft = {
        ...returnEnvironment,
        credentialId: added?.id ?? returnEnvironment.credentialId,
        revision: catalogRevision(next, returnEnvironment.source),
      };
      setReturnEnvironment(undefined);
      setDraft(draft);
      initial.current = "";
      setTab("environments");
      setNotice(f("updatedEnvironment"));
    } else {
      setDraft(undefined);
      setQueries((q) => ({
        ...q,
        [savedEditor.kind === "connection" ? "connections" : "environments"]: "",
      }));
      if (savedEditor.kind === "connection") setProviderFilter("all");
      setNotice(f("saved"));
      root.current?.focus({ preventScroll: true });
    }
  }
  const query = (tab === "libraries" || tab === "models" ? "" : queries[tab]).trim().toLocaleLowerCase();
  const matches = (...fields: string[]) => fields.some((value) => value.toLocaleLowerCase().includes(query));
  const environmentRows =
    snapshot?.environments.filter((e) =>
      matches(
        e.name,
        e.templateId,
        snapshot.credentials.find((c) => c.id === e.credentialId && assetSource(c) === assetSource(e))?.name ?? "",
      ),
    ) ?? [];
  const connections =
    snapshot?.credentials.filter(
      (c) => (providerFilter === "all" || providerFilter === "e2b") && matches(c.name, "E2B", c.apiUrl),
    ) ?? [];
  const gitProviders = assetProviders.filter(
    (p) =>
      p.editor === "git" &&
      !!(p.host && git.configured(p.host)) &&
      (providerFilter === "all" || providerFilter === p.id) &&
      matches(p.id, p.name, p.host ?? "", p.host ? git.description(p.host) : ""),
  );
  const editingHere = !!editor && tabFor(editor) === tab;
  const environmentProvider = providersFor("environments").find((provider) => provider.editor === "e2b");
  const canMutate = !!snapshot && !busy;
  const navigationBusy =
    (busy && mutationInFlight.current) ||
    (editor?.kind === "git" && git.busy) ||
    (editor?.kind === "variables" && envState.writing);
  const canOpenPicker = !navigationBusy && isCurrentAccount();
  const canManageGit = !!git.available && !git.busy && !git.unauthorized;
  function clearFilters(which: "environments" | "connections") {
    setQueries((current) => ({ ...current, [which]: "" }));
    if (which === "connections") setProviderFilter("all");
    // The no-results action disappears; retain focus on a stable control.
    setFocusSearch(which);
  }
  const titleFor = (p: AssetProvider) => (p.nameMessage ? intl.formatMessage(p.nameMessage) : p.name);
  const editorUsage =
    editor?.kind === "connection" && editor.id
      ? (snapshot?.environments.filter((e) => e.credentialId === editor.id && assetSource(e) === editor.source) ?? [])
      : [];
  const editorConnections =
    editor && editor.kind !== "git" && editor.kind !== "variables"
      ? (snapshot?.credentials.filter((c) => assetSource(c) === editor.source) ?? [])
      : [];
  const platformEditor = editor && editor.kind !== "git" && editor.kind !== "variables" && editor.source === "platform";
  const refresh = () => {
    void request();
    void git.load();
  };
  const closeConfirmation = () => {
    trigger.current?.isConnected ? trigger.current.focus() : root.current?.focus();
  };
  function searchControls(which: "environments" | "connections") {
    if (which === "environments")
      return (
        <SettingsTextInput
          ref={(node) => {
            searchInputs.current.environments = node;
          }}
          aria-label={f("search")}
          placeholder={f("search")}
          value={queries.environments}
          onChange={(event) => setQueries({ ...queries, environments: event.target.value })}
        />
      );
    return (
      <SettingsControlPair
        primary={
          <SettingsTextInput
            ref={(node) => {
              searchInputs.current.connections = node;
            }}
            aria-label={f("search")}
            placeholder={f("search")}
            value={queries[which]}
            onChange={(event) => setQueries({ ...queries, [which]: event.target.value })}
          />
        }
        companion={
          which === "connections" ? (
            <SettingsChoiceSelect
              label={f("filter")}
              value={providerFilter}
              options={[
                { value: "all", label: f("allProviders") },
                ...assetProviders.map((p) => ({
                  value: p.id,
                  label: titleFor(p),
                })),
              ]}
              onValueChange={setProviderFilter}
            />
          ) : (
            <span>E2B</span>
          )
        }
      />
    );
  }
  const openPicker = () =>
    guard(() => {
      setEditor(undefined);
      setReturnEnvironment(undefined);
      setPicker(true);
      clearFeedback();
    });
  const actions = (
    <>
      <IconButton aria-label={f("refresh")} title={f("refresh")} disabled={busy || git.busy} onClick={refresh}>
        <RefreshIcon />
      </IconButton>
      {!editingHere && tab !== "libraries" ? (
        <Button
          ref={addTrigger}
          variant="primary"
          size="sm"
          contentLayout="row"
          disabled={tab === "environments" ? !canMutate || navigationBusy : !canOpenPicker}
          onClick={tab === "environments" ? () => environmentProvider && guard(() => beginEnvironment()) : openPicker}
        >
          <AddIcon />
          {f(tab === "environments" ? "addEnvironment" : "addConnection")}
        </Button>
      ) : null}
    </>
  );
  const renderEnvironment = (e: SandboxConfiguration) => {
    const manageable = assetSource(e) === "personal" || snapshot?.canManagePlatform;
    const description = `E2B · ${f("template")} ${e.templateId}`;
    return manageable ? (
      <SettingsCollectionRow
        key={`${assetSource(e)}:${e.id}`}
        label={e.name}
        icon={<CloudIcon />}
        description={description}
        aria-label={`${f("manage")} ${e.name}`}
        disabled={!canMutate}
        onClick={() => guard(() => beginEnvironment(e))}
      />
    ) : (
      <SettingsListItem
        key={`${assetSource(e)}:${e.id}`}
        label={e.name}
        icon={<CloudIcon />}
        description={description}
      />
    );
  };
  const touch = useSyncExternalStore((onChange) => subscribeTouchPresentation(document, onChange), () => isTouchPresentation(document), () => false);
  const modelsGateway = useAssetsModelGateway(fetcher);
  const totalConnections =
    (snapshot?.credentials.length ?? 0) + assetProviders.filter((p) => p.host && git.configured(p.host)).length;
  const valdiAssetsViewModel: import("@opencraft/design-system-web/valdi").AssetsSurfaceProps = {
    touch,
    title: f("title"),
    subtitle: f("catalogAbout"),
    activeTab: tab,
    librariesLabel: f("libraries"),
    environmentsLabel: f("environments"),
    modelsLabel: modelsGateway.available ? intl.formatMessage({ id: "people.model", defaultMessage: "Model" }) : undefined,
    modelsTab: modelsGateway.available ? modelsGateway.viewModel : undefined,
    connectionsLabel: f("connections"),
    refreshLabel: f("refresh"),
    refreshing: tab === "models" ? modelsGateway.viewModel.busy : (busy || git.busy),
    primaryActionLabel: !editingHere && tab !== "libraries"
      ? (tab === "models"
          ? intl.formatMessage({ id: "modelServices.personal.add", defaultMessage: "Add" })
          : f(tab === "environments" ? "addEnvironment" : "addConnection"))
      : undefined,
    primaryActionDisabled: tab === "models"
      ? !modelsGateway.canAdd
      : (tab === "environments" ? !canMutate || navigationBusy : !canOpenPicker),
    errorMessage: error || (catalogReadError && !editingHere ? catalogReadError : undefined) || (tab === "connections" ? git.readError : undefined) || undefined,
    noticeMessage: notice || undefined,
    draftRetainedMessage: editor && !editingHere ? f("draftRetained") : undefined,
    continueEditingLabel: f("continueEditing"),
    editingHere,
    loading: !snapshot || (tab === "connections" && !git.available && git.busy),
    loadingLabel: f("loading"),
    searchQuery: query,
    searchPlaceholder: f("search"),
    showEnvironmentSearch: (snapshot?.environments.length ?? 0) > 6 || Boolean(queries.environments),
    showConnectionSearch: Boolean(totalConnections || queries.connections || providerFilter !== "all"),
    providerFilter,
    providerFilterOptions: [
      { id: "all", title: f("allProviders") },
      ...gitProviders.map((p) => ({ id: p.id, title: titleFor(p) })),
    ],
    libraries: (snapshot?.libraries ?? []).map((library) => ({
      id: library.id,
      name: library.name,
      summary: intl.formatMessage(
        { id: "assets.librarySummary", defaultMessage: "{status} · NFS · {path}" },
        {
          status: library.status === "configured" ? f("libraryConfigured") : f("libraryUnavailable"),
          path: library.mountPath,
        },
      ),
      compatibleText:
        library.environmentIds
          .map((id) => snapshot?.environments.find((e) => e.id === id && assetSource(e) === "platform")?.name)
          .filter(Boolean)
          .join(" · ") || f("libraryUnavailable"),
      verifiedText: `${f("libraryVerified")}: ${library.verifiedAt}`,
    })),
    libraryEmptyText: f("libraryEmpty"),
    libraryBoundaryText: f("libraryBoundary"),
    libraryDetailsTitle: f("libraryCompatible"),
    platformTitle: f("platform"),
    localLabel: f("local"),
    localDescription: f("localAbout"),
    personalEnvironmentsTitle: f("personalEnvironments"),
    environments: environmentRows.map((env) => ({
      id: `${assetSource(env)}:${env.id}`,
      name: env.name,
      description: `E2B · ${f("template")} ${env.templateId}`,
      source: assetSource(env) === "platform" ? "platform" : "personal",
      editable: (assetSource(env) === "personal" || Boolean(snapshot?.canManagePlatform)) && canMutate,
    })),
    emptyEnvironmentText: f("emptyEnvironment"),
    noResultsText: f("noResults"),
    createEnvironmentLabel: f("createEnvironment"),
    createEnvironmentDisabled: !canMutate || !environmentProvider,
    clearFiltersLabel: f("clearFilters"),
    environmentSaveHint: f("environmentSaveHint"),
    viewAssistantsLabel: f("viewAssistants"),
    connectionsTitle: f("connections"),
    connections: [
      ...gitProviders.map((provider) => ({
        id: provider.id,
        key: `git:${provider.id}`,
        name: titleFor(provider),
        description: git.description(provider.host!) || f("configured"),
        kind: "git" as const,
        disabled: !canManageGit || navigationBusy,
      })),
      ...connections.map((c) => ({
        id: c.id,
        key: `cloud:${assetSource(c)}:${c.id}`,
        name: connectionLabel(c, snapshot?.credentials ?? []),
        description: `E2B · ${f(assetSource(c))}`,
        kind: "cloud" as const,
        disabled: !canMutate,
      })),
    ],
    emptyConnectionsText: f("emptyConnections"),
    providerAboutText: f("providerAbout"),
    addAccountLabel: f("addAccount"),
    addAccountDisabled: !canOpenPicker,
    codeAccountFooter: gitProviders.length && git.available ? f("codeAccountShort") : undefined,
    envVariablesTitle: VariablesEditor ? f("envVariables") : undefined,
    envVariablesLabel: VariablesEditor
      ? intl.formatMessage({
          ...(options.variablesTitleMessage ?? {
            id: "assets.envVariables",
            defaultMessage: labels.envVariables,
          }),
        })
      : undefined,
    envVariablesDescription: VariablesEditor ? f("envVariablesAbout") : undefined,
    onTabChange: (nextTab) => setTab(nextTab),
    onRefresh: tab === "models" ? () => void modelsGateway.refresh() : refresh,
    onPrimaryAction: tab === "models"
      ? modelsGateway.startAdd
      : (tab === "environments" ? () => environmentProvider && guard(() => beginEnvironment()) : openPicker),
    onContinueEditing: editor ? () => setTab(tabFor(editor)) : undefined,
    onSearchChange: (nextQuery) => setQueries((prev) => ({ ...prev, [tab]: nextQuery })),
    onProviderFilterChange: (value) => setProviderFilter(value),
    onClearFilters: (targetTab) => clearFilters(targetTab),
    onOpenLibrary: () => guard(() => setTab("environments")),
    onOpenEnvironment: (envKey) => {
      const target = environmentRows.find((e) => `${assetSource(e)}:${e.id}` === envKey);
      if (target) guard(() => beginEnvironment(target));
    },
    onCreateEnvironment: () => environmentProvider && guard(() => beginEnvironment()),
    onViewAssistants: () => guard(() => host.openView(options.assistantViewId ?? "opencraft.im.agents")),
    onOpenConnection: (connKey) => {
      if (connKey.startsWith("git:")) {
        const providerId = connKey.slice(4);
        const provider = gitProviders.find((p) => p.id === providerId);
        if (provider) openProvider(provider);
        return;
      }
      const target = connections.find((c) => `cloud:${assetSource(c)}:${c.id}` === connKey);
      if (target) {
        guard(() => {
          setReturnEnvironment(undefined);
          beginConnection(target);
        });
      }
    },
    onAddAccount: openPicker,
    onOpenVariables: VariablesEditor
      ? () =>
          guard(() => {
            setReturnEnvironment(undefined);
            setDraft({ kind: "variables" });
          })
      : undefined,
  };
  return (
    <StandardPage regions={regions} header={<StandardPageTitle>{f("title")}</StandardPageTitle>}>
      <SettingsCollectionDocument className="asset-catalog" ref={root} tabIndex={-1}>
        <ValdiSurface component={AssetsSurface} viewModel={valdiAssetsViewModel} style={{ width: "100%" }} />
        {editingHere && catalogReadError ? <SettingsNotice tone="error">{catalogReadError}</SettingsNotice> : null}
        <Dialog.Root open={picker} onOpenChange={setPicker}>
          <ModalContent
            data-presentation="adaptive-sheet"
            data-size="default"
            data-viewport-owner={presentationRoot ? undefined : "document"}
            overlayProps={{
              "data-appearance": "utility",
              "data-presentation": "adaptive-sheet",
            }}
            onCloseAutoFocus={(event) => {
              // Provider selection moves focus into the form; Cancel/Escape restores the opener.
              if (editor) {
                event.preventDefault();
                // The Git form owns its heading; use its existing Back action rather
                // than focusing an input and opening the mobile keyboard.
                const destination =
                  editorHeading.current ??
                  root.current?.querySelector<HTMLButtonElement>(".asset-catalog__editor button");
                destination?.focus({ preventScroll: true });
              }
            }}
          >
            <AdaptiveSheetHandle onDismiss={() => setPicker(false)} />
            <Dialog.Title style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0, 0, 0, 0)" }}>
              {f("chooseProvider")}
            </Dialog.Title>
            <Dialog.Description style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0, 0, 0, 0)" }}>
              {f("providerAbout")}
            </Dialog.Description>
            <ValdiSurface
              component={AssetsProviderPickerSurface}
              style={{ width: "100%" }}
              viewModel={{
                touch,
                title: f("chooseProvider"),
                description: f("providerAbout"),
                cancelLabel: f("cancel"),
                groups: (["git", "e2b"] as const).map((kind) => ({
                  id: kind,
                  title: f(kind === "git" ? "codeAccessRole" : "provisioningRole"),
                  items: assetProviders
                    .filter((provider) => provider.editor === kind)
                    .map((provider) => ({
                      id: provider.id,
                      label: titleFor(provider),
                      description: intl.formatMessage(provider.about),
                      kind: provider.id === "e2b" ? ("cloud" as const) : ("git" as const),
                      disabled: navigationBusy || (provider.editor === "git" ? !canManageGit : !canMutate),
                    })),
                })),
                onSelectProvider: (providerId) => {
                  const matched = assetProviders.find((p) => p.id === providerId);
                  if (matched) openProvider(matched);
                },
                onCancel: () => setPicker(false),
              }}
            />
          </ModalContent>
        </Dialog.Root>

        {editor ? (
          <SettingsCollection hidden={!editingHere} className="asset-catalog__sections asset-catalog__editor">
            <span tabIndex={-1} ref={editorHeading} style={{ outline: "none" }} />
            <ValdiSurface
              component={AssetsEditorSurface}
              data-testid="valdi-assets-editor-surface"
              style={{ width: "100%" }}
              viewModel={{
                touch,
                kind: editor.kind,
                busy,
                navigationBusy,
                backLabel: returnEnvironment ? f("editEnvironment") : f("back"),
                subtleHint: editor.kind === "git" ? f("codeAccountHint") : undefined,
                headingTitle:
                  editor.kind === "connection"
                    ? f(editor.id ? "editConnection" : "newConnection")
                    : editor.kind === "environment"
                      ? f(editor.id ? "editEnvironment" : "newEnvironment")
                      : undefined,
                basicInfoTitle: f("basicInfo"),
                sourceLabel:
                  editor.kind === "connection" || editor.kind === "environment"
                    ? f("source")
                    : undefined,
                canSelectSource: Boolean(
                  (editor.kind === "connection" || editor.kind === "environment") &&
                    snapshot?.canManagePlatform &&
                    !editor.id &&
                    !returnEnvironment &&
                    !mutationUnknown.current,
                ),
                sourceValue:
                  editor.kind === "connection" || editor.kind === "environment"
                    ? editor.source
                    : undefined,
                sourceStaticText:
                  editor.kind === "connection" || editor.kind === "environment"
                    ? f(editor.source)
                    : undefined,
                sourceOptions: [
                  { id: "personal", title: f("personal") },
                  { id: "platform", title: f("platform") },
                ],
                nameLabel:
                  editor.kind === "connection" || editor.kind === "environment"
                    ? f("name")
                    : undefined,
                nameValue:
                  editor.kind === "connection" || editor.kind === "environment"
                    ? editor.name
                    : undefined,
                setupSectionTitle:
                  editor.kind === "environment"
                    ? f("environmentSetup")
                    : editor.kind === "connection"
                      ? f("accessCredentials")
                      : undefined,
                connectionLabel: editor.kind === "environment" ? f("connection") : undefined,
                connectionDescription:
                  editor.kind === "environment" ? f("creationConnectionHint") : undefined,
                chooseConnectionLabel:
                  editor.kind === "environment" ? f("chooseConnection") : undefined,
                selectedConnectionId:
                  editor.kind === "environment" ? editor.credentialId : undefined,
                connectionOptions:
                  editor.kind === "environment"
                    ? editorConnections.map((c) => ({
                        id: c.id,
                        title: connectionLabel(c, editorConnections),
                      }))
                    : undefined,
                createConnectionLabel:
                  editor.kind === "environment" ? f("createConnection") : undefined,
                connectionNoticeText:
                  editor.kind === "environment"
                    ? !editorConnections.length
                      ? f("connectionNeeded")
                      : editor.credentialId &&
                          !editorConnections.some((c) => c.id === editor.credentialId)
                        ? f("credential_missing")
                        : undefined
                    : undefined,
                connectionNoticeTone:
                  editor.kind === "environment" &&
                  editorConnections.length > 0 &&
                  editor.credentialId &&
                  !editorConnections.some((c) => c.id === editor.credentialId)
                    ? "danger"
                    : "info",
                templateLabel: editor.kind === "environment" ? f("template") : undefined,
                templateValue: editor.kind === "environment" ? editor.templateId : undefined,
                apiKeyLabel: editor.kind === "connection" ? f("apiKey") : undefined,
                apiKeyDescription: editor.kind === "connection" ? f("secretsHint") : undefined,
                apiKeyPlaceholder:
                  editor.kind === "connection" && editor.id ? f("savedKey") : undefined,
                apiKeyValue: editor.kind === "connection" ? editor.apiKey : undefined,
                sectionFooterHint:
                  editor.kind === "connection" ? f("connectionSaveHint") : undefined,
                endpointSettingsLabel:
                  editor.kind === "connection" ? f("endpointSettings") : undefined,
                endpointsOpen: showEndpoints,
                endpointHintText:
                  editor.kind === "connection"
                    ? f(
                        snapshot?.allowCustomEndpoints || editor.id
                          ? "customHint"
                          : "officialEndpoints",
                      )
                    : undefined,
                apiUrlLabel: editor.kind === "connection" ? f("apiUrl") : undefined,
                apiUrlValue: editor.kind === "connection" ? editor.apiUrl : undefined,
                sandboxUrlLabel: editor.kind === "connection" ? f("sandboxUrl") : undefined,
                sandboxUrlValue: editor.kind === "connection" ? editor.sandboxUrl : undefined,
                endpointsDisabled:
                  editor.kind === "connection"
                    ? Boolean(editor.id || !snapshot?.allowCustomEndpoints)
                    : true,
                environmentSaveHint:
                  editor.kind === "environment" ? f("environmentSaveHint") : undefined,
                usageNotesLabel: editor.kind === "environment" ? f("usageNotes") : undefined,
                usageNotesOpen: showUsageNotes,
                runtimeHintText: editor.kind === "environment" ? f("runtimeHint") : undefined,
                saveLabel: busy
                  ? f(mutationInFlight.current ? "saving" : "loading")
                  : returnEnvironment && editor.kind === "connection"
                    ? f("returnEnvironment")
                    : f("save"),
                saveDisabled:
                  busy ||
                  ((editor.kind === "connection" || editor.kind === "environment") &&
                    (!editor.name.trim() ||
                      (editor.kind === "connection"
                        ? !editor.id && !editor.apiKey
                        : !editor.templateId.trim() ||
                          !editorConnections.some((c) => c.id === editor.credentialId)))),
                cancelLabel: f("cancel"),
                connectionUsageTitle:
                  editor.kind === "connection" && editor.id ? f("connectionUsage") : undefined,
                connectionUsageDescription:
                  editor.kind === "connection" && editor.id
                    ? editorUsage.length
                      ? f("inUse")
                      : f("notUsed")
                    : undefined,
                usageItems:
                  editor.kind === "connection" && editor.id
                    ? editorUsage.map((e) => ({
                        id: `${assetSource(e)}:${e.id}`,
                        name: e.name,
                        providerLabel: "E2B",
                        manageLabel: f("manage"),
                      }))
                    : undefined,
                removeLabel:
                  (editor.kind === "connection" || editor.kind === "environment") && editor.id
                    ? f(editor.kind === "connection" ? "removeConnection" : "removeEnvironment")
                    : undefined,
                removeDisabled: !canMutate || editorUsage.length > 0,
                onBack: closeEditor,
                onCancel: closeEditor,
                onChangeSource: (value) => {
                  if (value !== "personal" && value !== "platform") return;
                  if (
                    !snapshot ||
                    mutationUnknown.current ||
                    busy ||
                    (editor.kind !== "connection" && editor.kind !== "environment")
                  ) {
                    return;
                  }
                  setEditor({
                    ...editor,
                    source: value,
                    revision: catalogRevision(snapshot, value),
                    ...(editor.kind === "environment" ? { credentialId: "" } : { apiKey: "" }),
                  });
                  setRotation(false);
                },
                onChangeName: (name) => {
                  if (editor.kind === "connection" || editor.kind === "environment") {
                    setEditor({ ...editor, name: name.slice(0, 120) });
                  }
                },
                onSelectConnection: (credentialId) => {
                  if (editor.kind === "environment") {
                    setEditor({ ...editor, credentialId });
                  }
                },
                onCreateConnection: () => {
                  if (editor.kind === "environment") {
                    returnInitial.current = initial.current;
                    setReturnEnvironment(editor);
                    beginConnection(undefined, editor.source);
                  }
                },
                onChangeTemplate: (templateId) => {
                  if (editor.kind === "environment") {
                    setEditor({ ...editor, templateId: templateId.slice(0, 128) });
                  }
                },
                onChangeApiKey: (apiKey) => {
                  if (editor.kind === "connection") {
                    setEditor({ ...editor, apiKey: apiKey.slice(0, 4096) });
                  }
                },
                onToggleEndpoints: (open) => setShowEndpoints(open),
                onChangeApiUrl: (apiUrl) => {
                  if (editor.kind === "connection") {
                    setEditor({ ...editor, apiUrl });
                  }
                },
                onChangeSandboxUrl: (sandboxUrl) => {
                  if (editor.kind === "connection") {
                    setEditor({ ...editor, sandboxUrl });
                  }
                },
                onToggleUsageNotes: (open) => setShowUsageNotes(open),
                onSave: () => {
                  void save();
                },
                onManageUsageEnvironment: (compositeId) => {
                  const matched = editorUsage.find(
                    (e) => `${assetSource(e)}:${e.id}` === compositeId,
                  );
                  if (matched) guard(() => beginEnvironment(matched));
                },
                onRemove: () => {
                  if (
                    (editor.kind === "connection" || editor.kind === "environment") &&
                    editor.id
                  ) {
                    rememberTrigger();
                    setDeletion({
                      kind: editor.kind,
                      source: editor.source,
                      id: editor.id,
                      name: editor.name,
                      revision: editor.revision,
                    });
                  }
                },
              }}
            >
              {editor.kind === "variables" && VariablesEditor ? (
                <div slot="contributed-editor">
                  <VariablesEditor scope={scope} onStateChange={envStateChanged} />
                </div>
              ) : editor.kind === "git" ? (
                <div slot="contributed-editor">
                  {git.renderEditor(editor.host, gitDraftChanged)}
                </div>
              ) : null}
            </ValdiSurface>
          </SettingsCollection>
        ) : null}

        <AlertDialog.Root
          open={!!deletion}
          onOpenChange={(open) => {
            if (!open && !busy) setDeletion(undefined);
          }}
        >
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="modal-surface__scrim" data-layer="confirmation" data-appearance="utility" />
            <AlertDialog.Content
              className="modal-surface"
              data-layer="confirmation"
              data-appearance="utility"
              data-size="compact"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                closeConfirmation();
              }}
            >
              <SettingsPanel
                title={
                  <AlertDialog.Title asChild>
                    <span>{f("deleteTitle")}</span>
                  </AlertDialog.Title>
                }
                footer={
                  <>
                    <AlertDialog.Cancel asChild>
                      <SettingsButton disabled={busy}>{f("cancel")}</SettingsButton>
                    </AlertDialog.Cancel>
                    <SettingsButton
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        if (deletion)
                          void request({
                            action: deletion.kind === "connection" ? "delete-credential" : "delete-environment",
                            id: deletion.id,
                            revision: deletion.revision,
                            source: deletion.source,
                          }).then((next) => {
                            if (next) {
                              setDeletion(undefined);
                              setDraft(undefined);
                              setNotice(f("saved"));
                            }
                          });
                      }}
                    >
                      {f("confirmDelete")}
                    </SettingsButton>
                  </>
                }
              >
                <AlertDialog.Description>
                  {deletion?.name} — {f(deletion?.kind === "connection" ? "deleteConnection" : "deleteEnvironment")}
                </AlertDialog.Description>
                {deletion?.source === "platform" ? (
                  <p className="asset-catalog__subtle">{f("platformRemoval")}</p>
                ) : null}
                {error ? <SettingsNotice tone="error">{error}</SettingsNotice> : null}
              </SettingsPanel>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
        <AlertDialog.Root
          open={rotation}
          onOpenChange={(open) => {
            if (!open && !busy) setRotation(false);
          }}
        >
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="modal-surface__scrim" data-layer="confirmation" data-appearance="utility" />
            <AlertDialog.Content
              className="modal-surface"
              data-layer="confirmation"
              data-appearance="utility"
              data-size="compact"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                closeConfirmation();
              }}
            >
              <SettingsPanel
                title={
                  <AlertDialog.Title asChild>
                    <span>{f(platformEditor ? "publicationTitle" : "rotationTitle")}</span>
                  </AlertDialog.Title>
                }
                footer={
                  <>
                    <AlertDialog.Cancel asChild>
                      <SettingsButton disabled={busy}>{f("cancel")}</SettingsButton>
                    </AlertDialog.Cancel>
                    <SettingsButton variant="danger" disabled={busy} onClick={() => void save(true)}>
                      {f(platformEditor ? "confirmPublication" : "confirmRotation")}
                    </SettingsButton>
                  </>
                }
              >
                <AlertDialog.Description>
                  {f(platformEditor ? "publicationAbout" : "rotationAbout")}
                </AlertDialog.Description>
                {editorUsage.length ? (
                  <p className="asset-catalog__subtle">{editorUsage.map((e) => e.name).join(" · ")}</p>
                ) : null}
                {error ? <SettingsNotice tone="error">{error}</SettingsNotice> : null}
              </SettingsPanel>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
        <AlertDialog.Root
          open={discard}
          onOpenChange={(open) => {
            if (!open) {
              cancelLeave.current?.();
              cancelLeave.current = null;
              setDiscard(false);
            }
          }}
        >
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="modal-surface__scrim" data-layer="confirmation" data-appearance="utility" />
            <AlertDialog.Content
              className="modal-surface"
              data-layer="confirmation"
              data-appearance="utility"
              data-size="compact"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (!discard) closeConfirmation();
              }}
            >
              <SettingsPanel
                title={
                  <AlertDialog.Title asChild>
                    <span>{f("discardTitle")}</span>
                  </AlertDialog.Title>
                }
                footer={
                  <>
                    <AlertDialog.Cancel asChild>
                      <SettingsButton>{f("keepEditing")}</SettingsButton>
                    </AlertDialog.Cancel>
                    <SettingsButton
                      variant="danger"
                      onClick={() => {
                        const action = pendingNavigation.current;
                        cancelLeave.current = null;
                        setDiscard(false);
                        // Local discard actions may enter the router synchronously.
                        // The consent covers only this attempt, never a later action.
                        leaveBypass.current = true;
                        try {
                          action();
                        } finally {
                          leaveBypass.current = false;
                        }
                      }}
                    >
                      {f("discard")}
                    </SettingsButton>
                  </>
                }
              >
                <AlertDialog.Description>{f("discardAbout")}</AlertDialog.Description>
              </SettingsPanel>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </SettingsCollectionDocument>
    </StandardPage>
  );
}
