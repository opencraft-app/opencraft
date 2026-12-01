import { AgentHistoryImport } from "./agent-history-import";
import { useEffect, useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AppServerMethodParams,
  AppServerMethodResult,
  OnboardingSnapshot,
} from "@opencraft/appserver-protocol";
import { useIntl } from "@opencraft/i18n/react";
import { SettingsListItem, SettingsSection, SettingsSwitch, SettingsTextInput } from "@opencraft/extension-react";
import { CheckIcon, ResetIcon } from "@opencraft/design-system-web/action-icons";
import { IconButton } from "@opencraft/design-system-web/button";
import { DiscreteSlider } from "@opencraft/design-system-web/discrete-slider";
import {
  chooseFamilyModel,
  modelChoiceFamilies,
  modelEffortLabel,
  type ComposerModelOption,
} from "@opencraft/composer-editor";
import { AgentIdentityIcon, projectAgentDirectory, type AgentCatalogModel } from "./agent-directory";
import { useSilentOnboardingRescan } from "../runtime/use-silent-onboarding-rescan";
import { Button } from "./ui/button";
import "./agent-onboarding.scss";

type OnboardingMethod =
  | "opencraft/agents/onboarding/status"
  | "opencraft/agents/onboarding/act"
  | "opencraft/agents/onboarding/models"
  | "opencraft/agents/onboarding/history"
  | "opencraft/agents/onboarding/import";
type OnboardingRequest = <M extends OnboardingMethod>(
  method: M,
  params: AppServerMethodParams<M>,
) => Promise<AppServerMethodResult<M>>;

const AGENT_NAMES: Record<string, { id: string; defaultMessage: string }> = {
  codex: { id: "onboard.agent.codex", defaultMessage: "Codex" },
  cursor: { id: "onboard.agent.cursor", defaultMessage: "Cursor" },
  claude: { id: "onboard.agent.claude", defaultMessage: "Claude Code" },
  gemini: { id: "onboard.agent.gemini", defaultMessage: "Gemini" },
  codebuddy: { id: "onboard.agent.codebuddy", defaultMessage: "CodeBuddy" },
};

function isSnapshot(value: unknown): value is OnboardingSnapshot {
  return !!value && typeof value === "object" && Array.isArray((value as OnboardingSnapshot).agents);
}

export interface AgentOnboardingProps {
  readonly hostId: string;
  readonly identityScope?: string;
  readonly request: OnboardingRequest;
  readonly presentation: "gate" | "sheet" | "settings" | "history";
  readonly onFinish?: (modelId: string) => void | Promise<void>;
  readonly onUseModels?: () => void;
  readonly onConfigureApiKeys?: () => void;
  readonly onClose?: () => void;
  readonly onImported?: () => void | Promise<void>;
  readonly agentPreferences?: {
    enabled(id: string): boolean;
    setEnabled(id: string, enabled: boolean): void;
    saving: boolean;
    failed: boolean;
  };
  readonly catalogModels?: readonly AgentCatalogModel[];
  readonly onRefreshModels?: () => void;
  readonly catalogError?: boolean;
}

export function AgentOnboarding(props: AgentOnboardingProps) {
  return <AgentOnboardingContent key={`${props.hostId}:${props.identityScope ?? "local"}`} {...props} />;
}

function AgentOnboardingContent({
  hostId,
  identityScope = "local",
  request,
  presentation,
  onFinish,
  onUseModels,
  onConfigureApiKeys,
  onClose,
  onImported,
  agentPreferences,
  catalogModels,
  onRefreshModels,
  catalogError,
}: AgentOnboardingProps) {
  const intl = useIntl();
  const queryClient = useQueryClient();
  const continueHintId = useId();
  const queryKey = ["agent-onboarding", hostId, identityScope] as const;
  const [copied, setCopied] = useState<string | null>(null);
  const [authCodes, setAuthCodes] = useState<Record<string, string>>({});
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [requestedStep, setStep] = useState<"agent" | "start">("agent");
  const [chosenAgent, setChosenAgent] = useState<string | null>(null);
  const [chosenModel, setChosenModel] = useState<{ agentId: string; id: string; name: string } | null>(null);
  const [historyAgent, setHistoryAgent] = useState<"codex" | "cursor" | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [finishFailed, setFinishFailed] = useState(false);
  const status = useQuery({
    queryKey,
    retry: false,
    queryFn: async () => {
      const result = await request("opencraft/agents/onboarding/status", {});
      if (!isSnapshot(result)) throw new Error("invalid");
      return result;
    },
    refetchInterval: (query) =>
      query.state.data?.agents.some((agent) => agent.activity?.phase === "running") ? 2000 : false,
  });
  useSilentOnboardingRescan({
    enabled: !status.isPending,
    hostId,
    queryKey,
    queryClient,
    requestRescan: () => request("opencraft/agents/onboarding/status", { rescan: true }),
    onReadinessChanged: onRefreshModels,
  });
  const nameOf = (id: string) =>
    intl.formatMessage(AGENT_NAMES[id] ?? { id: "onboard.agent.unknownName", defaultMessage: "Agent" });
  const run = async (
    id: string,
    action: "sign-in" | "install" | "upgrade" | "submit-code" | "cancel",
    code?: string,
  ) => {
    setPendingId(id);
    try {
      const result = await request("opencraft/agents/onboarding/act", { id, action, ...(code ? { code } : {}) });
      if (isSnapshot(result)) {
        queryClient.setQueryData(queryKey, result);
        if (action === "submit-code") setAuthCodes((previous) => ({ ...previous, [id]: "" }));
      }
    } finally {
      setPendingId(null);
    }
  };
  const copyCode = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(id);
    } catch {
      setCopied(null);
    }
  };
  const agents = projectAgentDirectory(catalogModels ?? [], status.data?.agents ?? [], nameOf);
  const isGate = presentation === "gate";
  const historyOnly = presentation === "history";
  const management = presentation === "settings" || historyOnly;
  const historyReadyAgent = agents.find((agent) => (agent.id === "codex" || agent.id === "cursor") && agent.ready);
  useEffect(() => {
    if (historyOnly && historyAgent === null && historyReadyAgent)
      setHistoryAgent(historyReadyAgent.id as "codex" | "cursor");
  }, [historyOnly, historyAgent, historyReadyAgent?.id]);
  const readyAgents = agents.filter((agent) => agent.ready && agentPreferences?.enabled(agent.id) !== false);
  useEffect(() => {
    if (chosenAgent === null && readyAgents[0]) setChosenAgent(readyAgents[0].id);
  }, [chosenAgent, readyAgents[0]?.id]);
  const expanded = chosenAgent;
  const expandedEntry = agents.find((agent) => agent.id === expanded);
  const expandedReady = readyAgents.some((agent) => agent.id === expanded);
  const agentModels = useQuery({
    queryKey: [...queryKey, "models", expanded],
    enabled: !management && expandedEntry?.native !== undefined && expandedReady,
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      const result = await request("opencraft/agents/onboarding/models", { id: expandedEntry!.native!.id });
      if (
        !result ||
        !Array.isArray(result.models) ||
        result.models.some(
          (model) => !model || typeof model.id !== "string" || !model.id || typeof model.name !== "string",
        )
      ) {
        throw new Error("Invalid agent models");
      }
      return result.models;
    },
  });
  const models = expandedEntry?.native ? (agentModels.data ?? []) : (expandedEntry?.models ?? []);
  const defaults = expandedEntry?.models;
  const defaultEntry = defaults?.find((model) => model.isDefault) ?? defaults?.[0];
  const defaultModel = defaultEntry?.id;
  const selectedChoice = chosenModel?.agentId === expanded ? chosenModel : null;
  const gateFallbackDefault =
    !agentModels.isPending && defaultModel
      ? { id: defaultModel, name: defaultEntry?.name ?? expandedEntry?.label ?? defaultModel }
      : null;
  const selected = !expandedReady
    ? null
    : isGate
      ? (models.find((model) => model.id === defaultModel) ?? models[0] ?? gateFallbackDefault)
      : (models.find((model) => model.id === selectedChoice?.id) ??
        models.find((model) => model.id === defaultModel) ??
        models[0] ??
        (!agentModels.isPending && selectedChoice?.id === defaultModel ? selectedChoice : null));
  const selectedModel = selected?.id ?? null;
  const optionModels: ComposerModelOption[] = models.map((model) => ({
    id: model.id,
    value: model.id,
    label: model.name,
    description: null,
    isDefault: model.id === defaultModel,
    efforts: [],
    defaultEffort: null,
  }));
  const families = modelChoiceFamilies(optionModels);
  const groupedFamilies = families.some((family) => family.variants.length > 1);
  const selectedFamily = families.find((family) => family.models.some((model) => model.id === selectedModel));
  const selectedVariant = selectedFamily?.variants.find((variant) => variant.model.id === selectedModel);
  const selectedModelName =
    selectedFamily && selectedVariant
      ? `${selectedFamily.label} · ${modelEffortLabel(intl, selectedVariant.effort, selectedVariant.effort)}`
      : (selected?.name ?? null);
  const step = !isGate && requestedStep === "start" && selectedModel ? "start" : "agent";
  const handleStartChatting = () => {
    if (!selectedModel || !expandedReady) return;
    setFinishing(true);
    setFinishFailed(false);
    void Promise.resolve()
      .then(() => onFinish?.(selectedModel))
      .catch(() => setFinishFailed(true))
      .finally(() => setFinishing(false));
  };
  const refreshButton = (
    <IconButton
      size="accessory"
      variant="ghost"
      aria-label={intl.formatMessage({ id: "onboard.agent.recheck", defaultMessage: "Check again" })}
      disabled={status.isFetching || finishing}
      onClick={() => {
        void status.refetch();
        onRefreshModels?.();
      }}
    >
      <ResetIcon size={16} />
    </IconButton>
  );
  const content = (
    <>
      {historyOnly ? (
        <Button variant="ghost" size="sm" disabled={historyBusy} onClick={onClose}>
          {intl.formatMessage({ id: "onboard.agent.backToSettings", defaultMessage: "Back to model settings" })}
        </Button>
      ) : null}
      {!management && !isGate ? (
        <>
          {presentation === "sheet" ? (
            <Button variant="ghost" size="sm" disabled={finishing || historyBusy} onClick={onClose}>
              {intl.formatMessage({ id: "onboard.agent.backToSettings", defaultMessage: "Back to model settings" })}
            </Button>
          ) : null}
          <ol className="agent-onboard__steps">
            <li data-current={step === "agent"}>
              {intl.formatMessage({ id: "onboard.agent.stepAgent", defaultMessage: "1 · Agent" })}
            </li>
            <li data-current={step === "start"}>
              {intl.formatMessage({ id: "onboard.agent.stepStart", defaultMessage: "2 · Start" })}
            </li>
          </ol>
        </>
      ) : null}
      {!management || historyOnly ? (
        <header className="agent-onboard__toolbar">
          <h2 id="agent-onboard-title">
            {historyOnly
              ? intl.formatMessage({ id: "onboard.history.open", defaultMessage: "Import local conversations" })
              : intl.formatMessage({ id: "onboard.agent.title", defaultMessage: "Choose an agent" })}
          </h2>
          {refreshButton}
        </header>
      ) : null}
      {isGate ? (
        <p className="agent-onboard__subtitle">
          {intl.formatMessage({
            id: "onboard.agent.gateDescription",
            defaultMessage: "Sign in to an agent on this computer to start chatting. You can switch models anytime.",
          })}
        </p>
      ) : null}
      {step === "start" && !management ? (
        <p className="agent-onboard__selection">
          {expandedEntry?.label} · {selectedModelName}
        </p>
      ) : null}
      {agentPreferences?.failed ? (
        <p role="alert">
          {intl.formatMessage({
            id: "settings.chat.saveError",
            defaultMessage: "Could not save your preference. Please try again.",
          })}
        </p>
      ) : null}
      {finishFailed ? (
        <p role="alert">
          {intl.formatMessage({
            id: "onboard.agent.startFailed",
            defaultMessage: "Could not start the chat. Please try again.",
          })}
        </p>
      ) : null}
      {status.isPending && agents.length === 0 ? (
        <ul className="agent-onboard__list" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <li key={index} className="agent-onboard__skeleton" />
          ))}
        </ul>
      ) : null}
      {status.isError || catalogError ? (
        <p className="agent-onboard__note">
          {intl.formatMessage({
            id: "settings.agents.loadFailed",
            defaultMessage: "Some agents could not be checked. Try checking again.",
          })}
        </p>
      ) : null}
      {(step === "agent" || management) && agents.length > 0 ? (
        <ul className="agent-onboard__list">
          {agents
            .filter((entry) => !historyOnly || entry.id === "codex" || entry.id === "cursor")
            .map((entry) => {
              const agent = entry.native;
              const activity = agent?.activity;
              const ready = entry.ready && (historyOnly || agentPreferences?.enabled(entry.id) !== false);
              const subline =
                activity?.phase === "running"
                  ? intl.formatMessage(
                      activity.kind === "install"
                        ? { id: "onboard.agent.installing", defaultMessage: "Installing…" }
                        : activity.kind === "upgrade"
                          ? { id: "onboard.agent.upgrading", defaultMessage: "Updating…" }
                          : { id: "onboard.agent.signingIn", defaultMessage: "Finish signing in below" },
                    )
                  : activity?.phase === "failed"
                    ? intl.formatMessage(
                        activity.kind === "install"
                          ? { id: "onboard.agent.installFailed", defaultMessage: "Install didn't finish" }
                          : activity.kind === "upgrade"
                            ? { id: "onboard.agent.upgradeFailed", defaultMessage: "Update didn't finish" }
                            : { id: "onboard.agent.signInFailed", defaultMessage: "Sign-in didn't finish" },
                      )
                    : agent && !agent.installed
                      ? intl.formatMessage({ id: "onboard.agent.notInstalled", defaultMessage: "Not installed" })
                      : !agent || agent.authenticated === true
                        ? intl.formatMessage({ id: "onboard.agent.ready", defaultMessage: "Ready" })
                        : agent.authenticated === false
                          ? intl.formatMessage({ id: "onboard.agent.signInNeeded", defaultMessage: "Not signed in" })
                          : intl.formatMessage({
                              id: "onboard.agent.unknown",
                              defaultMessage: "Couldn't check this agent",
                            });
              return (
                <li
                  key={entry.id}
                  data-agent={agent?.id ?? entry.id}
                  data-selected={!management && ready && expanded === entry.id}
                >
                  <SettingsListItem
                    label={entry.label}
                    description={subline}
                    icon={<AgentIdentityIcon id={entry.id} />}
                    actions={
                      <span className="agent-onboard__actions">
                        {management &&
                        entry.ready &&
                        status.data?.historyImport &&
                        (entry.id === "codex" || entry.id === "cursor") ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={historyBusy}
                            aria-expanded={historyAgent === entry.id}
                            onClick={() =>
                              setHistoryAgent(historyAgent === entry.id ? null : (entry.id as "codex" | "cursor"))
                            }
                          >
                            {intl.formatMessage({
                              id: "onboard.history.manage",
                              defaultMessage: "Import conversations",
                            })}
                          </Button>
                        ) : null}
                        {isGate && ready ? (
                          expanded === entry.id ? (
                            expandedEntry?.native && agentModels.isError && !defaultModel ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={agentModels.isFetching || finishing}
                                onClick={() => {
                                  void agentModels.refetch();
                                }}
                              >
                                {intl.formatMessage({ id: "onboard.agent.retry", defaultMessage: "Retry" })}
                              </Button>
                            ) : (
                              <span className="agent-onboard__selected-badge">
                                <CheckIcon size={14} aria-hidden="true" />
                                <span>
                                  {intl.formatMessage({ id: "onboard.agent.selected", defaultMessage: "Selected" })}
                                </span>
                              </span>
                            )
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={finishing}
                              onClick={() => setChosenAgent(entry.id)}
                            >
                              {intl.formatMessage({ id: "onboard.agent.selectAction", defaultMessage: "Select" })}
                            </Button>
                          )
                        ) : null}
                        {ready && !management && !isGate ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-expanded={expanded === entry.id}
                            aria-controls={`agent-models-${entry.id}`}
                            onClick={() => setChosenAgent(entry.id)}
                          >
                            {intl.formatMessage({ id: "onboard.agent.chooseModels", defaultMessage: "Choose models" })}
                          </Button>
                        ) : null}
                        {agent && activity?.phase === "running" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pendingId === agent.id}
                            onClick={() => {
                              void run(agent!.id, "cancel");
                            }}
                          >
                            {intl.formatMessage({ id: "onboard.agent.cancel", defaultMessage: "Cancel" })}
                          </Button>
                        ) : null}
                        {agent && activity?.phase === "failed" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pendingId === agent.id}
                            onClick={() => {
                              void run(agent!.id, activity.kind);
                            }}
                          >
                            {intl.formatMessage({ id: "onboard.agent.retry", defaultMessage: "Retry" })}
                          </Button>
                        ) : null}
                        {agent && !activity && !agent.installed ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pendingId === agent.id}
                            onClick={() => {
                              if (agent.canInstallPackage) void run(agent!.id, "install");
                              else window.open(agent.installUrl, "_blank", "noopener,noreferrer");
                            }}
                          >
                            {intl.formatMessage({ id: "onboard.agent.install", defaultMessage: "Install" })}
                          </Button>
                        ) : null}
                        {agent && !activity && agent.installed && agent.authenticated === false ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pendingId === agent.id}
                            onClick={() => {
                              void run(agent!.id, "sign-in");
                            }}
                          >
                            {intl.formatMessage({ id: "onboard.agent.signIn", defaultMessage: "Sign in" })}
                          </Button>
                        ) : null}
                        {!isGate && agent && !activity && agent.installed && agent.authenticated !== false ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pendingId === agent.id}
                            onClick={() => {
                              void run(agent!.id, "sign-in");
                            }}
                          >
                            {intl.formatMessage({ id: "onboard.agent.signInAgain", defaultMessage: "Sign in again" })}
                          </Button>
                        ) : null}
                        {agentPreferences && !historyOnly && !isGate && entry.ready ? (
                          <SettingsSwitch
                            label={entry.label}
                            checked={agentPreferences.enabled(entry.id)}
                            disabled={agentPreferences.saving || finishing}
                            onCheckedChange={(checked) => agentPreferences.setEnabled(entry.id, checked)}
                          />
                        ) : null}
                      </span>
                    }
                  />
                  {ready && !management && !isGate && expanded === entry.id ? (
                    <div className="agent-onboard__models" id={`agent-models-${entry.id}`}>
                      {expandedEntry?.native && agentModels.isPending ? (
                        <p role="status">
                          {intl.formatMessage({
                            id: "onboard.agent.modelsLoading",
                            defaultMessage: "Reading this agent's models…",
                          })}
                        </p>
                      ) : null}
                      {expandedEntry?.native &&
                      (agentModels.isError || (agentModels.isSuccess && models.length === 0)) ? (
                        <>
                          <p role="status">
                            {defaultEntry?.isDefault
                              ? intl.formatMessage({
                                  id: "onboard.agent.modelsFailed",
                                  defaultMessage:
                                    "Couldn't read this agent's models. You can still continue with its default.",
                                })
                              : intl.formatMessage({
                                  id: "composer.model.failedTitle",
                                  defaultMessage: "Couldn't load models",
                                })}
                          </p>
                          <div className="agent-onboard__model-actions">
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={agentModels.isFetching}
                              onClick={() => {
                                void agentModels.refetch();
                              }}
                            >
                              {intl.formatMessage({ id: "onboard.agent.retry", defaultMessage: "Retry" })}
                            </Button>
                            {defaultModel ? (
                              <Button
                                size="sm"
                                variant="outline"
                                aria-pressed={selectedModel === defaultModel}
                                onClick={() =>
                                  setChosenModel({
                                    agentId: entry.id,
                                    id: defaultModel,
                                    name: defaultEntry?.name ?? entry.label,
                                  })
                                }
                              >
                                {defaultEntry?.isDefault
                                  ? intl.formatMessage({
                                      id: "onboard.agent.useDefault",
                                      defaultMessage: "Use the default model",
                                    })
                                  : defaultEntry?.name}
                              </Button>
                            ) : null}
                          </div>
                        </>
                      ) : null}
                      {models.length > 0 && groupedFamilies ? (
                        <>
                          <ul>
                            {families.map((family) => (
                              <li key={family.id}>
                                <Button
                                  size="sm"
                                  variant={family === selectedFamily ? "outline" : "ghost"}
                                  contentLayout="row"
                                  aria-pressed={family === selectedFamily}
                                  onClick={() => {
                                    const chosen = chooseFamilyModel(family, selectedModel);
                                    setChosenModel({ agentId: entry.id, id: chosen.id, name: chosen.label });
                                  }}
                                >
                                  {family.label}
                                  {family === selectedFamily ? <CheckIcon size={14} aria-hidden="true" /> : null}
                                </Button>
                              </li>
                            ))}
                          </ul>
                          {selectedFamily && selectedFamily.variants.length > 1 ? (
                            <DiscreteSlider
                              appearance="capsule"
                              options={selectedFamily.variants.map((variant) => ({
                                value: variant.model.id,
                                label: modelEffortLabel(intl, variant.effort, variant.effort),
                              }))}
                              value={selectedModel}
                              label={intl.formatMessage({ id: "chat.reasoning", defaultMessage: "Reasoning" })}
                              unsetLabel={intl.formatMessage({
                                id: "composer.effort.unset",
                                defaultMessage: "Select reasoning",
                              })}
                              onValueChange={(id) => {
                                const variant = selectedFamily.variants.find((item) => item.model.id === id);
                                if (variant)
                                  setChosenModel({
                                    agentId: entry.id,
                                    id: variant.model.id,
                                    name: variant.model.label,
                                  });
                              }}
                            />
                          ) : null}
                        </>
                      ) : models.length > 0 ? (
                        <ul>
                          {models.map((model) => (
                            <li key={model.id}>
                              <Button
                                size="sm"
                                variant={selectedModel === model.id ? "outline" : "ghost"}
                                contentLayout="row"
                                aria-pressed={selectedModel === model.id}
                                onClick={() => setChosenModel({ agentId: entry.id, ...model })}
                              >
                                {model.name}
                                {selectedModel === model.id ? <CheckIcon size={14} aria-hidden="true" /> : null}
                              </Button>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                  {activity?.kind === "sign-in" ? (
                    <div className="agent-onboard__guide">
                      {activity.url ? (
                        <a href={activity.url} target="_blank" rel="noreferrer">
                          {intl.formatMessage({ id: "onboard.agent.openLogin", defaultMessage: "Open sign-in page" })}
                        </a>
                      ) : (
                        <span>
                          {intl.formatMessage({
                            id: "onboard.agent.waiting",
                            defaultMessage: "Waiting for the sign-in link…",
                          })}
                        </span>
                      )}
                      {activity.userCode ? (
                        <span className="agent-onboard__code">
                          <code>{activity.userCode}</code>
                          <button
                            type="button"
                            onClick={() => {
                              void copyCode(agent!.id, activity.userCode!);
                            }}
                          >
                            {copied === agent!.id
                              ? intl.formatMessage({ id: "onboard.agent.copied", defaultMessage: "Copied" })
                              : intl.formatMessage({ id: "onboard.agent.copyCode", defaultMessage: "Copy code" })}
                          </button>
                        </span>
                      ) : null}
                      {activity.awaitingCode && agent ? (
                        <form
                          className="agent-onboard__code-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            const submittedCode = (authCodes[agent.id] ?? "").trim();
                            if (submittedCode) void run(agent.id, "submit-code", submittedCode);
                          }}
                        >
                          <SettingsTextInput
                            aria-label={intl.formatMessage({
                              id: "onboard.agent.authCodePlaceholder",
                              defaultMessage: "Paste authorization code or callback URL",
                            })}
                            placeholder={intl.formatMessage({
                              id: "onboard.agent.authCodePlaceholder",
                              defaultMessage: "Paste authorization code or callback URL",
                            })}
                            value={authCodes[agent.id] ?? ""}
                            onChange={(event) =>
                              setAuthCodes((previous) => ({ ...previous, [agent.id]: event.currentTarget.value }))
                            }
                            autoComplete="off"
                            disabled={pendingId === agent.id}
                          />
                          <Button
                            size="sm"
                            type="submit"
                            disabled={pendingId === agent.id || !(authCodes[agent.id] ?? "").trim()}
                          >
                            {intl.formatMessage({ id: "onboard.agent.submitCode", defaultMessage: "Submit code" })}
                          </Button>
                        </form>
                      ) : null}
                      {activity.log ? (
                        <details>
                          <summary className="ui-native-disclosure">
                            {intl.formatMessage({ id: "onboard.agent.viewLog", defaultMessage: "View log" })}
                          </summary>
                          <pre>{activity.log}</pre>
                        </details>
                      ) : null}
                    </div>
                  ) : null}
                  {activity?.kind === "install" && activity.log ? (
                    <details className="agent-onboard__guide">
                      <summary className="ui-native-disclosure">
                        {intl.formatMessage({ id: "onboard.agent.viewLog", defaultMessage: "View log" })}
                      </summary>
                      <pre>{activity.log}</pre>
                    </details>
                  ) : null}
                </li>
              );
            })}
        </ul>
      ) : null}
      {management && historyAgent ? (
        <AgentHistoryImport
          key={`${hostId}:${historyAgent}`}
          hostId={hostId}
          identityScope={identityScope}
          agentId={historyAgent}
          enabled
          request={request}
          onBusyChange={setHistoryBusy}
          onImported={onImported}
        />
      ) : null}
      {!management && !isGate && status.data?.historyImport && (expanded === "codex" || expanded === "cursor") ? (
        <div hidden={step !== "start"}>
          <AgentHistoryImport
            key={`${hostId}:${expanded}`}
            hostId={hostId}
            identityScope={identityScope}
            agentId={expanded}
            enabled={step === "start"}
            request={request}
            onBusyChange={setHistoryBusy}
            onImported={onImported}
          />
        </div>
      ) : null}
      {!management ? (
        <div className="agent-onboard__footer">
          <div className="agent-onboard__footer-secondary">
            {step === "start" ? (
              <Button variant="ghost" disabled={finishing || historyBusy} onClick={() => setStep("agent")}>
                {intl.formatMessage({ id: "onboard.agent.back", defaultMessage: "Back" })}
              </Button>
            ) : (
              <Button variant="ghost" disabled={finishing || historyBusy} onClick={onUseModels}>
                {intl.formatMessage({ id: "onboard.agent.useModels", defaultMessage: "Skip for now" })}
              </Button>
            )}
            {isGate && onConfigureApiKeys ? (
              <Button variant="outline" disabled={finishing || historyBusy} onClick={onConfigureApiKeys}>
                {intl.formatMessage({ id: "onboard.agent.useApiKey", defaultMessage: "Use API key" })}
              </Button>
            ) : null}
          </div>
          <div className="agent-onboard__continue">
            {isGate ? (
              <Button
                aria-describedby={!selectedModel ? continueHintId : undefined}
                disabled={!selectedModel || agentPreferences?.saving || finishing}
                onClick={handleStartChatting}
              >
                {intl.formatMessage({ id: "onboard.agent.enter", defaultMessage: "Start chatting" })}
              </Button>
            ) : step === "agent" ? (
              <Button
                aria-describedby={!selectedModel ? continueHintId : undefined}
                disabled={!selectedModel || agentPreferences?.saving || finishing || historyBusy}
                onClick={() => setStep("start")}
              >
                {intl.formatMessage({ id: "onboard.agent.continue", defaultMessage: "Continue" })}
              </Button>
            ) : (
              <Button
                disabled={!selectedModel || agentPreferences?.saving || finishing || historyBusy}
                onClick={handleStartChatting}
              >
                {intl.formatMessage({ id: "onboard.agent.enter", defaultMessage: "Start chatting" })}
              </Button>
            )}
            {isGate && !selectedModel && !status.isPending ? (
              <p id={continueHintId} className="agent-onboard__continue-hint">
                {expandedReady && agentModels.isPending
                  ? intl.formatMessage({
                      id: "onboard.agent.modelsLoading",
                      defaultMessage: "Reading this agent's models…",
                    })
                  : intl.formatMessage({
                      id: "onboard.agent.readyHint",
                      defaultMessage: "Sign in to an agent above, or use an API key.",
                    })}
              </p>
            ) : !isGate && step === "agent" && !selectedModel ? (
              <p id={continueHintId} className="agent-onboard__continue-hint">
                {intl.formatMessage({
                  id: "onboard.agent.chooseModelHint",
                  defaultMessage: "Choose an enabled agent and model to continue.",
                })}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
  if (presentation === "settings")
    return (
      <SettingsSection
        title={intl.formatMessage({ id: "composer.agent.label", defaultMessage: "Agent" })}
        action={refreshButton}
        actionAlignment="center"
      >
        {content}
      </SettingsSection>
    );
  return (
    <div
      className={
        presentation === "sheet" || historyOnly ? "agent-onboard-gate agent-onboard-gate--sheet" : "agent-onboard-gate"
      }
      role="dialog"
      aria-modal={presentation === "gate"}
      aria-labelledby="agent-onboard-title"
    >
      <section className="agent-onboard" aria-labelledby="agent-onboard-title">
        {content}
      </section>
    </div>
  );
}
