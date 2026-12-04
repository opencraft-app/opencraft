import { useRef, useState } from "react";
import { createClientId } from "@opencraft/composer-core";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshIcon } from "@opencraft/design-system-web/action-icons";
import {
  SettingsButton,
  SettingsIconButton,
  SettingsNotice,
  SettingsPanel,
  SettingsSelect,
  SettingsTextInput,
} from "@opencraft/extension-react";
import { useIntl } from "@opencraft/i18n/react";
import type { AutomationCommand, AutomationSchedule } from "@opencraft/appserver-protocol/collaboration";
import {
  automationQueryKey,
  listExistingAutomations,
  type AutomationManagementPort,
  type AutomationPage,
  type AutomationRunSummary,
  type ExistingAutomation,
} from "../runtime/automation-management";
import { automationMessages as messages } from "./automation-management-messages";
import { useAsyncNotices } from "./async-notices";
import { ModalSurface } from "./modal";
import "../styles/schedule-create-dialog.scss";
import "../styles/scheduled-tasks-page.scss";
import "../styles/automation-management.scss";

export interface AutomationConversation {
  id: string;
  title: string;
}

interface Props {
  port: AutomationManagementPort;
  conversations: readonly AutomationConversation[];
  current?: AutomationConversation;
  onClose?: () => void;
  returnFocus?: () => HTMLElement | null;
}

function localTime(at: number) {
  return new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function taskTitle(task: ExistingAutomation) {
  return task.target.prompt.trim().split("\n", 1)[0]!.slice(0, 100);
}

type ManagementAction = "pause" | "resume" | "run" | "revoke" | "reauthorize" | "delete" | "reconcile" | "review";
const confirmHelp = {
  revoke: "revokeHelp",
  reauthorize: "authorizeHelp",
  delete: "deleteHelp",
  review: "reviewHelp",
} as const;
type Confirmation = keyof typeof confirmHelp;
const runStateLabels = {
  planned: "waiting",
  admitted: "waiting",
  running: "running",
  completed: "completed",
  failed: "runFailed",
  unknown: "reviewNeeded",
  skipped: "skipped",
} as const;

export function AutomationManagement({ port, conversations, current, onClose, returnFocus }: Props) {
  const intl = useIntl();
  const text = (name: keyof typeof messages) => intl.formatMessage(messages[name]);
  const notices = useAsyncNotices(),
    cache = useQueryClient();
  const prefix = automationQueryKey(port);
  const [mode, setMode] = useState<"list" | "create" | "detail" | "edit">("list");
  const [selected, select] = useState<string>();
  const [confirmation, confirm] = useState<{ action: Confirmation; task: ExistingAutomation }>();
  const listFocus = useRef<HTMLElement | null>(null);
  const keys = useRef(new Map<string, string>());
  const catalog = useInfiniteQuery({
    queryKey: [...prefix, "list", current?.id ?? null],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => listExistingAutomations(port, current?.id, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const details = useQuery({
    queryKey: [...prefix, "show", selected],
    enabled: selected !== undefined && (mode === "detail" || mode === "edit"),
    queryFn: () =>
      port.command({ command: "show", arguments: { id: selected! } }) as unknown as Promise<ExistingAutomation>,
    refetchInterval: mode === "detail" ? 4000 : false,
  });
  const history = useInfiniteQuery({
    queryKey: [...prefix, "runs", selected],
    enabled: mode === "detail" && selected !== undefined,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      port.command({ command: "runs", arguments: { id: selected!, cursor: pageParam } }) as unknown as Promise<
        AutomationPage<AutomationRunSummary>
      >,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: mode === "detail" ? 4000 : false,
  });
  const mutation = useMutation({
    mutationFn: async (build: () => AutomationCommand | Promise<AutomationCommand>) => {
      const command = await build();
      if (!("idempotencyKey" in command)) return port.command(command);
      const identity = JSON.stringify([command.command, command.arguments]);
      const key = keys.current.get(identity) ?? createClientId();
      keys.current.set(identity, key);
      const result = await port.command({ ...command, idempotencyKey: key });
      keys.current.delete(identity);
      return result;
    },
    onError: () => notices.error({ key: "automation-management", message: text("failed") }),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: prefix });
    },
  });
  const task = details.data;
  const back = () => {
    setMode("list");
    select(undefined);
    confirm(undefined);
  };
  const execute = (action: ManagementAction, snapshot = task) => {
    if (!snapshot) return;
    const id = snapshot.id;
    const build = (): AutomationCommand => {
      if (action === "reauthorize")
        return { command: action, arguments: { id, revision: snapshot.revision }, idempotencyKey: "" };
      if (action === "review")
        return { command: action, arguments: { id, runKey: snapshot.reviewRunKey! }, idempotencyKey: "" };
      if (action === "reconcile") return { command: action, arguments: { id } };
      return { command: action, arguments: { id }, idempotencyKey: "" };
    };
    mutation.mutate(build, {
      onSuccess: () => {
        confirm(undefined);
        if (action === "delete") back();
      },
    });
  };
  const submit = (build: () => Promise<AutomationCommand>) =>
    mutation.mutate(build, {
      onSuccess: (result) => {
        select(String(result.id));
        setMode("detail");
      },
    });
  const title = text(mode === "create" ? "create" : mode === "edit" ? "edit" : mode === "detail" ? "manage" : "title");
  const status = (item: ExistingAutomation) => {
    if (item.reviewRunKey) return text("reviewNeeded");
    if (item.schedule.kind === "imported" && item.legacy?.status === "completed") return text("completed");
    if (item.blockedReason) return text("authority");
    return text(item.enabled ? "upcoming" : "paused");
  };
  const schedule = task?.schedule;
  const noFuture = schedule?.kind === "imported"
    ? task?.legacy?.status === "completed" || schedule.nextRunAt === null
    : schedule?.kind === "once" && schedule.at <= Date.now();
  const authorizationRequired = task?.blockedReason === "authorization_required";

  const list = (
    <section className="automation-management" aria-label={title}>
      <header className="scheduled-tasks-page__group-heading">
        {!onClose ? <h3>{title}</h3> : null}
        <div className="automation-management__actions">
          <SettingsIconButton
            label={intl.formatMessage({ id: "schedules.catalog.refresh", defaultMessage: "Refresh" })}
            disabled={catalog.isFetching}
            onClick={() => void catalog.refetch()}
          >
            <RefreshIcon size={16} aria-hidden="true" />
          </SettingsIconButton>
          <SettingsButton
            variant="primary"
            disabled={!current && conversations.length === 0}
            onClick={(event) => {
              listFocus.current = event.currentTarget;
              setMode("create");
            }}
          >
            {text("create")}
          </SettingsButton>
        </div>
      </header>
      {catalog.isError ? <SettingsNotice>{text("loadError")}</SettingsNotice> : null}
      {catalog.isSuccess && !catalog.data.pages.some((page) => page.items.length) ? <p>{text("empty")}</p> : null}
      <ul className="scheduled-tasks-page__list" aria-busy={catalog.isPending}>
        {catalog.data?.pages
          .flatMap((page) => page.items)
          .map((item) => (
            <li key={item.id} className="scheduled-tasks-page__row" data-automation-id={item.id}>
              <header className="scheduled-tasks-page__card-heading">
                <h4 className="scheduled-tasks-page__copy">{taskTitle(item)}</h4>
                <span className="scheduled-tasks-page__task-state">{status(item)}</span>
              </header>
              <code>{item.id}</code>
              <footer className="scheduled-tasks-page__card-actions">
                <SettingsButton
                  onClick={(event) => {
                    listFocus.current = event.currentTarget;
                    select(item.id);
                    setMode("detail");
                  }}
                >
                  {text("manage")}
                </SettingsButton>
              </footer>
            </li>
          ))}
      </ul>
      {catalog.hasNextPage ? (
        <SettingsButton disabled={catalog.isFetching} onClick={() => void catalog.fetchNextPage()}>
          {text("more")}
        </SettingsButton>
      ) : null}
    </section>
  );

  const detail = task ? (
    <div className="automation-management">
      <h3>{taskTitle(task)}</h3>
      <code>{task.id}</code>
      <p role="status">{status(task)}</p>
      {task.schedule.kind === "once" ? (
        <p>{intl.formatDate(task.schedule.at, { dateStyle: "medium", timeStyle: "short" })}</p>
      ) : task.schedule.kind === "cron" ? (
        <p>
          {task.schedule.expression} · {task.schedule.timezone}
        </p>
      ) : task.schedule.nextRunAt !== null ? (
        <p>
          {intl.formatDate(task.schedule.nextRunAt, {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: task.schedule.timeZone,
          })}{" "}
          · {task.schedule.timeZone}
        </p>
      ) : null}
      <p className="automation-management__prompt">{task.target.prompt}</p>
      {confirmation ? (
        <SettingsNotice>
          {text(confirmHelp[confirmation.action])}
          <div className="automation-management__actions">
            <SettingsButton disabled={mutation.isPending} onClick={() => confirm(undefined)}>
              {text("cancel")}
            </SettingsButton>
            <SettingsButton
              loading={mutation.isPending}
              onClick={() => execute(confirmation.action, confirmation.task)}
            >
              {text("confirm")}
            </SettingsButton>
          </div>
        </SettingsNotice>
      ) : (
        <div className="automation-management__actions">
          <SettingsButton disabled={authorizationRequired} onClick={() => setMode("edit")}>
            {text("edit")}
          </SettingsButton>
          <SettingsButton
            disabled={
              mutation.isPending ||
              Boolean(task.blockedReason || task.reviewRunKey) ||
              (!task.enabled && noFuture)
            }
            onClick={() => execute(task.enabled ? "pause" : "resume")}
          >
            {text(task.enabled ? "pause" : "resume")}
          </SettingsButton>
          <SettingsButton disabled={mutation.isPending || !task.enabled} onClick={() => execute("run")}>
            {text("runNow")}
          </SettingsButton>
          <SettingsButton disabled={mutation.isPending} onClick={() => confirm({ action: "reauthorize", task })}>
            {text("reauthorize")}
          </SettingsButton>
          <SettingsButton
            disabled={mutation.isPending || authorizationRequired || task.blockedReason === "grant_revoked"}
            onClick={() => confirm({ action: "revoke", task })}
          >
            {text("revoke")}
          </SettingsButton>
          <SettingsButton
            disabled={mutation.isPending || authorizationRequired || Boolean(task.reviewRunKey)}
            onClick={() => confirm({ action: "delete", task })}
          >
            {text("remove")}
          </SettingsButton>
          {task.reviewRunKey ? (
            <>
              <SettingsButton disabled={mutation.isPending} onClick={() => execute("reconcile")}>
                {text("reconcile")}
              </SettingsButton>
              <SettingsButton disabled={mutation.isPending} onClick={() => confirm({ action: "review", task })}>
                {text("review")}
              </SettingsButton>
            </>
          ) : null}
        </div>
      )}
      {!task.enabled && noFuture ? (
        <SettingsNotice>{text("noFuture")}</SettingsNotice>
      ) : null}
      <h4>{text("runs")}</h4>
      {history.isError ? <SettingsNotice>{text("loadError")}</SettingsNotice> : null}
      {history.isSuccess && !history.data.pages.some((page) => page.items.length) ? <p>{text("noRuns")}</p> : null}
      <ul className="automation-management__runs" aria-busy={history.isPending}>
        {history.data?.pages
          .flatMap((page) => page.items)
          .map((run) => (
            <li key={run.key}>
              {intl.formatDate(run.at, { dateStyle: "medium", timeStyle: "short" })} ·{" "}
              {text(run.state === "unknown" && run.reviewedAt !== undefined ? "reviewed" : runStateLabels[run.state])}
            </li>
          ))}
      </ul>
      {history.hasNextPage ? (
        <SettingsButton disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>
          {text("more")}
        </SettingsButton>
      ) : null}
    </div>
  ) : details.isError ? (
    <SettingsNotice>{text("loadError")}</SettingsNotice>
  ) : null;

  const content = (
    <>
      {mode !== "list" && (
        <SettingsButton variant="quiet" disabled={mutation.isPending} onClick={back}>
          {text("back")}
        </SettingsButton>
      )}
      {mode === "list" ? (
        list
      ) : mode === "detail" ? (
        detail
      ) : (
        <AutomationEditor
          key={mode === "edit" ? selected : "create"}
          port={port}
          conversations={conversations}
          current={current}
          task={mode === "edit" ? task : undefined}
          pending={mutation.isPending}
          submit={submit}
        />
      )}
    </>
  );
  const dismiss = () => {
    if (!mutation.isPending) onClose?.();
  };
  if (onClose)
    return (
      <ModalSurface
        label={title}
        size="wide"
        appearance="utility"
        onDismiss={dismiss}
        showCloseButton={!mutation.isPending}
        returnFocus={returnFocus}
      >
        <SettingsPanel title={title}>{content}</SettingsPanel>
      </ModalSurface>
    );
  return mode === "list" ? (
    list
  ) : (
    <>
      {list}
      <ModalSurface
        label={title}
        size="wide"
        appearance="utility"
        onDismiss={() => {
          if (!mutation.isPending) back();
        }}
        showCloseButton={!mutation.isPending}
        returnFocus={() => listFocus.current}
      >
        <SettingsPanel title={title}>{content}</SettingsPanel>
      </ModalSurface>
    </>
  );
}

function AutomationEditor({
  port,
  conversations,
  current,
  task: initialTask,
  pending,
  submit,
}: {
  port: AutomationManagementPort;
  conversations: readonly AutomationConversation[];
  current?: AutomationConversation;
  task?: ExistingAutomation;
  pending: boolean;
  submit(build: () => Promise<AutomationCommand>): void;
}) {
  const intl = useIntl();
  const [task] = useState(initialTask);
  const text = (name: keyof typeof messages) => intl.formatMessage(messages[name]);
  const initialThread = task?.target.threadId ?? current?.id ?? "";
  const original = task?.schedule;
  const initialAt = localTime(original?.kind === "once" ? original.at : Date.now() + 5 * 60_000);
  const [thread, setThread] = useState(initialThread);
  const [prompt, setPrompt] = useState(task?.target.prompt ?? "");
  const [kind, setKind] = useState<AutomationSchedule["kind"] | "imported">(original?.kind ?? "once");
  const [when, setWhen] = useState(initialAt);
  const [expression, setExpression] = useState(original?.kind === "cron" ? original.expression : "");
  const initialZone = original?.kind === "imported" ? original.timeZone : original?.kind === "cron"
    ? original.timezone : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [timezone, setTimezone] = useState(initialZone);
  const date = new Date(when).getTime();
  const schedule: AutomationSchedule | undefined =
    kind === "once"
      ? { kind, at: original?.kind === "once" && when === initialAt ? original.at : date }
      : kind === "cron" ? { kind, expression: expression.trim(), timezone: timezone.trim() } : undefined;
  const scheduleChanged = schedule !== undefined && JSON.stringify(schedule) !== JSON.stringify(original);
  const targetChanged = thread !== initialThread;
  const promptChanged = prompt !== task?.target.prompt;
  const choices =
    conversations.some((item) => item.id === initialThread) || !initialThread
      ? conversations
      : [
          { id: initialThread, title: (current?.id === initialThread ? current.title : "") || initialThread },
          ...conversations,
        ];
  const canSave = Boolean(
    thread &&
    prompt.trim() &&
    (kind === "once"
      ? Number.isFinite(date) && (!scheduleChanged || date > Date.now())
      : kind === "imported" || expression.trim() && timezone.trim()) &&
    (!task || scheduleChanged || targetChanged || promptChanged),
  );
  const build = async (): Promise<AutomationCommand> => {
    if (task)
      return {
        command: "update",
        arguments: {
          id: task.id,
          revision: task.revision,
          schedule: scheduleChanged ? schedule : undefined,
          prompt: promptChanged ? prompt : undefined,
          reference: targetChanged ? await port.reference(thread) : undefined,
        },
        idempotencyKey: "",
      };
    if (!schedule) throw new Error("Creating an automation requires a schedule");
    const { serverId, threadId } = await port.reference(thread);
    return {
      command: "create",
      arguments: { serverId, target: { kind: "existing-conversation", threadId, prompt }, schedule },
      idempotencyKey: "",
    };
  };
  return (
    <form
      className="schedule-create"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave && !pending) submit(build);
      }}
    >
      <fieldset className="schedule-create__fields" disabled={pending}>
        <label>
          {text("conversation")}
          <SettingsSelect required value={thread} onChange={(event) => setThread(event.target.value)}>
            <option value="" disabled>
              {text("choose")}
            </option>
            {choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title || item.id}
              </option>
            ))}
          </SettingsSelect>
        </label>
        <label>
          {text("prompt")}
          <textarea
            className="settings-control-input"
            required
            maxLength={16384}
            rows={4}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
          />
        </label>
        <label>
          {text("trigger")}
          <SettingsSelect
            value={kind}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "once" || value === "cron" || value === "imported") setKind(value);
            }}
          >
            {original?.kind === "imported" ? <option value="imported">{text("legacy")}</option> : null}
            <option value="once">{text("once")}</option>
            <option value="cron">{text("cron")}</option>
          </SettingsSelect>
        </label>
        {kind === "once" ? (
          <label>
            {text("date")}
            <SettingsTextInput
              type="datetime-local"
              required
              value={when}
              onChange={(event) => setWhen(event.target.value)}
            />
          </label>
        ) : kind === "cron" ? (
          <>
            <label>
              {text("expression")}
              <SettingsTextInput
                required
                maxLength={128}
                value={expression}
                onChange={(event) => setExpression(event.target.value)}
              />
            </label>
            <label>
              {text("timezone")}
              <SettingsTextInput
                required
                maxLength={128}
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
              />
            </label>
          </>
        ) : null}
      </fieldset>
      <SettingsNotice>{text("grantHelp")}</SettingsNotice>
      <div className="schedule-create__actions">
        <SettingsButton type="submit" variant="primary" disabled={!canSave} loading={pending}>
          {text("save")}
        </SettingsButton>
      </div>
    </form>
  );
}
