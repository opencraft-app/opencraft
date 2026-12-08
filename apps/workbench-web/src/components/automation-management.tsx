import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { nextAutomationCronRun } from "@opencraft/appserver-protocol";
import { createClientId } from "@opencraft/composer-core";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { AddIcon, ChevronLeftIcon, ChevronRightIcon, LockIcon, RefreshIcon, ShareIcon } from "@opencraft/design-system-web/action-icons";
import { Button } from "@opencraft/design-system-web/button";
import { NavigationItem, NavigationList } from "@opencraft/design-system-web/navigation";
import {
  SettingsButton,
  SettingsIconButton,
  SettingsNotice,
  SettingsPanel,
  SettingsSelect,
  SegmentedControl,
  SettingsTextInput,
} from "@opencraft/extension-react";
import { useIntl } from "@opencraft/i18n/react";
import { isConversationInitialPermissionMode, type AutomationAccessResult, type AutomationCommand, type AutomationSchedule, type ConversationInitialPermissionMode, type ConversationMetadata, type ConversationRef } from "@opencraft/appserver-protocol/collaboration";
import {
  automationQueryKey,
  listManagedAutomations,
  type AutomationManagementPort,
  type AutomationPage,
  type AutomationRunSummary,
  type ManagedAutomation,
} from "../runtime/automation-management";
import { automationMessages as messages } from "./automation-management-messages";
import { useAsyncNotices } from "./async-notices";
import { ModalSurface } from "./modal";
import { AutomationAvatar, readAutomationPeople } from "./automation-people";
import { AutomationSharing } from "./automation-sharing";
import "../styles/schedule-create-dialog.scss";
import "../styles/automation-management.scss";

export interface AutomationConversation {
  id: string;
  title: string;
  ref?: ConversationRef;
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

function taskTitle(task: ManagedAutomation, scriptLabel: string) {
  return task.name?.trim() || (task.target.kind === "script" ? scriptLabel : task.target.prompt.trim().split(/\r?\n/u, 1)[0]!);
}

function taskDefinition(task: ManagedAutomation) {
  if (task.target.kind === "script") return task.target.argv.join("\n");
  const prompt = task.target.prompt;
  if (task.name?.trim()) return prompt;
  // The detail title already carries the first non-empty line.
  const rest = prompt.trimStart().replace(/^[^\n]*(?:\n|$)/u, "");
  return rest.trim() ? rest : undefined;
}

type ManagementAction = "pause" | "resume" | "run" | "access.take-over" | "delete" | "reconcile" | "review";
const confirmHelp = {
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
  const [sharing, setSharing] = useState(false);
  const shareRegionId = useId();
  const [mine, setMine] = useState(false);
  const [selected, select] = useState<string>();
  const [confirmation, confirm] = useState<{ action: Confirmation; task: ManagedAutomation }>();
  const detailFocus = useRef<HTMLSpanElement>(null);
  const listFocus = useRef<HTMLElement | null>(null);
  const listSurface = useRef<HTMLElement>(null);
  const listReturnFocus = useCallback(
    () => listFocus.current?.isConnected
      ? listFocus.current
      : listSurface.current?.querySelector<HTMLButtonElement>("[data-automation-create]") ?? null,
    [],
  );
  const lastMode = useRef(mode);
  useLayoutEffect(() => {
    if (lastMode.current === mode) return;
    lastMode.current = mode;
    if (mode === "list" && onClose) listReturnFocus()?.focus();
    else if (mode !== "list") detailFocus.current?.focus();
  }, [mode, onClose, listReturnFocus]);
  const keys = useRef(new Map<string, string>());
  const catalog = useInfiniteQuery({
    queryKey: [...prefix, "list", current?.id ?? null],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => listManagedAutomations(port, current?.id, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: mode === "list" ? 4000 : false,
  });
  const directory = useQuery({
    queryKey: [...prefix, "people"],
    enabled: port.access,
    queryFn: ({ signal }) => readAutomationPeople(port, signal),
    staleTime: 30_000,
  });
  const person = (id?: string | null) => id ? directory.data?.people.get(id) : undefined;
  const details = useQuery({
    queryKey: [...prefix, "show", selected],
    enabled: selected !== undefined && mode !== "list" && mode !== "create",
    queryFn: () =>
      port.command({ command: "show", arguments: { id: selected! } }).then(result => {
        if (!result.target || !result.schedule) throw new Error("Incomplete automation definition");
        return result as unknown as ManagedAutomation;
      }),
    refetchInterval: mode !== "list" && mode !== "create" ? 4000 : false,
    retry: false,
  });
  const access = useQuery({
    queryKey: [...prefix, "access", selected],
    enabled: sharing && mode === "detail" && details.data?.effectiveRole === "owner" && !details.isError,
    queryFn: () => port.command({ command: "access.read", arguments: { id: selected! } }) as unknown as Promise<AutomationAccessResult>,
    refetchInterval: sharing && mode === "detail" ? 4000 : false,
    retry: false,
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
    retry: false,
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
    onSuccess: async (result) => {
      if (result.effectiveRole === null && typeof result.id === "string") {
        const id = result.id;
        if (id === selected) back();
        cache.setQueriesData<InfiniteData<AutomationPage<ManagedAutomation>>>({ queryKey: [...prefix, "list"] }, current =>
          current && { ...current, pages: current.pages.map(page => ({ ...page, items: page.items.filter(item => item.id !== id) })) },
        );
        cache.removeQueries({ queryKey: [...prefix, "show", id] });
        cache.removeQueries({ queryKey: [...prefix, "access", id] });
        cache.removeQueries({ queryKey: [...prefix, "runs", id] });
      }
      if (sharing && (result.effectiveRole === "editor" || result.effectiveRole === "viewer")) {
        setSharing(false);
        detailFocus.current?.focus({ preventScroll: true });
      }
      await cache.invalidateQueries({ queryKey: prefix });
    },
  });
  const task = details.isError ? undefined : details.data;
  const owner = task?.effectiveRole === undefined ? !port.access : task.effectiveRole === "owner";
  const editor = owner || task?.effectiveRole === "editor";
  const canEdit = editor && (task?.target.kind === "existing-conversation" || task?.target.kind === "new-conversation");
  const detailBack = () => { setMode("detail"); confirm(undefined); };
  const back = () => {
    setMode("list");
    setSharing(false);
    select(undefined);
    confirm(undefined);
  };
  const execute = (action: ManagementAction, snapshot = task) => {
    if (!snapshot) return;
    const id = snapshot.id;
    const build = (): AutomationCommand => {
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
  const title = mode === "detail" && task ? taskTitle(task, text("script")) : text(mode === "create" ? "create" : mode === "edit" ? "edit" : mode === "detail" ? "manage" : "title");
  const status = (item: ManagedAutomation) => {
    if (item.reviewRunKey || item.reviewRequired) return text("reviewNeeded");
    if (item.blockedReason) return text(item.blockedReason === "executor_unavailable" ? "executorUnavailable" : "targetUnavailable");
    if (!item.enabled && item.legacy?.status !== "completed" &&
      !(item.schedule.kind === "once" && item.schedule.at <= Date.now())) return text("paused");
    return undefined;
  };
  const schedule = task?.schedule;
  const noFuture = schedule?.kind === "imported"
    ? task?.legacy?.status === "completed" || schedule.nextRunAt === null
    : schedule?.kind === "once" && schedule.at <= Date.now();
  const needsExecutor = task?.blockedReason === "executor_unavailable";
  const canTakeOver = task && needsExecutor && !noFuture && !task.reviewRunKey && !task.reviewRequired
    && (!task.privateTarget || task.access?.members.some(member => member.role === "owner" && member.actorId === directory.data?.actorId))
    && (task.target.kind !== "script" || directory.data?.canManageScripts === true);

  const formattedDate = (at: number, timeZone?: string) => intl.formatDate(at, timeZone ? {
    dateStyle: "medium", timeStyle: "short", timeZone,
  } : {
    month: "short", day: "numeric", hour: "numeric", minute: "numeric",
    ...(new Date(at).getFullYear() !== new Date().getFullYear() ? { year: "numeric" as const } : {}),
  });
  const cadence = (item: ManagedAutomation) => {
    const schedule = item.schedule;
    if (schedule.kind === "once") return text("once");
    if (schedule.kind === "imported") {
      if (schedule.intervalMinutes === 60) return text("hourly");
      if (schedule.intervalMinutes) return intl.formatMessage(messages.everyMinutes, { count: schedule.intervalMinutes });
      if (schedule.calendar) return text(schedule.calendar.period);
      return text("once");
    }
    const [minute, hour, day, month, weekday] = schedule.expression.trim().split(/\s+/u);
    if (/^\d+$/u.test(minute ?? "") && month === "*") {
      if (hour === "*" && day === "*" && weekday === "*") return text("hourly");
      if (/^\d+$/u.test(hour ?? "")) {
        if (day === "*" && weekday === "*") return text("daily");
        if (day === "*" && /^\d$/u.test(weekday ?? "")) return text("weekly");
        if (weekday === "*" && /^\d+$/u.test(day ?? "")) return text("monthly");
      }
    }
    return text("cron");
  };
  const nextAt = (item: ManagedAutomation) => item.nextRunAt !== undefined ? item.nextRunAt :
    (item.schedule.kind === "once" ? item.schedule.at : item.schedule.kind === "imported" ? item.schedule.nextRunAt :
      item.enabled ? nextAutomationCronRun(item.schedule.expression, item.schedule.timezone, Date.now()) : null);
  const items = catalog.isError ? [] : catalog.data?.pages.flatMap(page => page.items) ?? [];
  const rows = items.filter(item =>
    !mine || Boolean(directory.data && item.access?.members.some(member => member.actorId === directory.data?.actorId && member.role === "owner")),
  );
  const isEmpty = catalog.isSuccess && items.length === 0 && !catalog.hasNextPage;
  const createAction = <SettingsButton data-automation-create="" variant="primary" disabled={!port.targetServers && !current && conversations.length === 0}
    aria-label={text("create")}
    onClick={event => { listFocus.current = event.currentTarget; setMode("create"); }}>
    <AddIcon size={16} aria-hidden="true" /> {text("new")}
  </SettingsButton>;
  const list = (
    <section ref={listSurface} className="automation-management automation-management__collection" aria-label={text("title")}>
      <header className="automation-management__header">
        {!onClose ? <h2>{text("title")}</h2> : null}
        {!isEmpty ? createAction : null}
      </header>
      {directory.data && !isEmpty ? <SegmentedControl className="automation-management__filters" appearance="underline"
        label={text("title")} value={mine ? "mine" : "all"} onValueChange={value => setMine(value === "mine")}
        options={[{ value: "all", label: text("all") }, { value: "mine", label: text("mine") }]} /> : null}
      {catalog.isError ? <SettingsNotice>{text("loadError")}
        <SettingsIconButton label={text("retry")} disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>
          <RefreshIcon size={16} aria-hidden="true" />
        </SettingsIconButton>
      </SettingsNotice> : null}
      {catalog.isPending ? <p role="status" className="automation-management__empty">{text("loading")}</p> : null}
      {isEmpty ? <div className="automation-management__blank">
        <p role="status" className="automation-management__empty">{text("empty")}</p>
        {createAction}
      </div> : catalog.isSuccess && rows.length === 0 && !catalog.hasNextPage ? (
        <p role="status" className="automation-management__empty">{text("mineEmpty")}</p>
      ) : null}
      {rows.length > 0 ? <NavigationList label={text("title")}>
        <ul className="automation-management__list" role="list" aria-busy={catalog.isFetching}>
          {rows.map(item => {
            const general = item.access?.generalAccess;
            const members = item.access?.members;
            const isPrivate = general?.mode === "added-members" && members?.length === 1 && members[0]?.role === "owner";
            const ownerId = members?.find(member => member.actorId === item.creatorActorId && member.role === "owner")?.actorId
              ?? members?.find(member => member.role === "owner")?.actorId ?? (members ? undefined : item.creatorActorId);
            const ownerPerson = person(ownerId);
            const name = ownerPerson?.displayName;
            const nameOfTask = taskTitle(item, text("script"));
            const abnormal = status(item);
            const next = nextAt(item);
            return <li key={item.id}>
              <NavigationItem onClick={event => { listFocus.current = event.currentTarget; select(item.id); setMode("detail"); }}>
                <span className="automation-management__row" data-navigation-label="">
                  <span className="automation-management__identity">
                    <span className="automation-management__name" title={nameOfTask}>{nameOfTask}</span>
                    {isPrivate ? <span className="automation-management__private" role="img" aria-label={text("private")} title={text("private")}><LockIcon size={14} aria-hidden="true" /></span> : null}
                    {abnormal ? <span className="automation-management__state">{abnormal}</span> : null}
                  </span>
                  <span className="automation-management__cadence">{cadence(item)}</span>
                  <span className="automation-management__next">
                    {item.enabled && next !== null && next > Date.now() ? <time dateTime={new Date(next).toISOString()}>{formattedDate(next)}</time> :
                      <span className="automation-management__no-date" role="img" aria-label={text("noNextRun")}>—</span>}
                  </span>
                </span>
                <span className="automation-management__trailing" data-navigation-trailing="">
                  <AutomationAvatar person={ownerPerson} label={name ? intl.formatMessage(messages.ownedBy, { name }) : text("unknownOwner")} />
                  <ChevronRightIcon size={14} aria-hidden="true" />
                </span>
              </NavigationItem>
            </li>;
          })}
        </ul>
      </NavigationList> : null}
      {catalog.hasNextPage ? <SettingsButton variant="quiet" disabled={catalog.isFetching} onClick={() => void catalog.fetchNextPage()}>{text("more")}</SettingsButton> : null}
    </section>
  );

  const definition = task && taskDefinition(task);
  const detailStatus = task && status(task);
  const next = task && nextAt(task);
  const detail = task ? (
    <div className="automation-management automation-management__detail">
      <div className="automation-management__overview">
        <p className="automation-management__facts">
          <span>{cadence(task)}{task.schedule.kind === "cron" ? ` · ${task.schedule.expression} · ${task.schedule.timezone}` : ""}</span>
          {next != null && task.schedule.kind !== "cron" ?
            <time dateTime={new Date(next).toISOString()}>{formattedDate(next, task.schedule.kind === "imported" ? task.schedule.timeZone : undefined)}</time> : null}
          {task.schedule.kind === "imported" ? <span>{task.schedule.timeZone}</span> : null}
          {task.executorActorId !== undefined ? <span>{intl.formatMessage(messages.runsAs, {
            name: person(task.executorActorId)?.displayName || text("unavailableMember"),
          })}</span> : null}
        </p>
        {detailStatus ? <p className="automation-management__state" role="status">{detailStatus}</p> : null}
      </div>
      {port.access && owner ? <div id={shareRegionId} className="automation-management__share" hidden={!sharing}>
        {access.data?.effectiveRole === "owner" && !access.isError ? <AutomationSharing key={selected}
          access={access.data} people={directory.data} privateTarget={task.privateTarget} pending={mutation.isPending}
          change={(command, done) => mutation.mutate(() => command, { onSuccess: () => done?.() })}
          peopleError={directory.isError} retryPeople={() => void directory.refetch()} /> :
          sharing ? <p role="status">{text(access.isError ? "loadError" : "loading")}</p> : null}
      </div> : null}
      {definition ? <p className="automation-management__prompt" aria-label={text(task.target.kind === "script" ? "script" : "prompt")}>
        {definition}
      </p> : null}
      {confirmation && editor && (confirmation.action !== "delete" || owner) ? (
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
      ) : editor ? (
        <div className="automation-management__actions">
          {canEdit ? <SettingsButton disabled={needsExecutor} onClick={() => { setSharing(false); setMode("edit"); }}>
            {text("edit")}
          </SettingsButton> : null}
          <SettingsButton
            disabled={
              mutation.isPending ||
              Boolean(task.blockedReason || task.reviewRunKey || task.reviewRequired) ||
              (!task.enabled && noFuture)
            }
            onClick={() => execute(task.enabled ? "pause" : "resume")}
          >
            {text(task.enabled ? "pause" : "resume")}
          </SettingsButton>
          <SettingsButton disabled={mutation.isPending || !task.enabled} onClick={() => execute("run")}>
            {text("runNow")}
          </SettingsButton>
          {canTakeOver ? <SettingsButton loading={mutation.isPending}
            onClick={() => execute("access.take-over")}>{text("takeOver")}</SettingsButton> : null}
          {owner ? <SettingsButton variant="quiet" disabled={mutation.isPending || Boolean(task.reviewRunKey || task.reviewRequired)}
            onClick={() => confirm({ action: "delete", task })}>
            {text("remove")}
          </SettingsButton> : null}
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
      ) : null}
      {editor && !task.enabled && noFuture ? (
        <SettingsNotice>{text("noFuture")}</SettingsNotice>
      ) : null}
      <section className="automation-management__history">
        <h3>{text("runs")}</h3>
        {history.isError ? <SettingsNotice>{text("loadError")}</SettingsNotice> : null}
        {history.isSuccess && !history.data.pages.some((page) => page.items.length) ? <p>{text("noRuns")}</p> : null}
        <ul className="automation-management__runs" aria-busy={history.isPending}>
          {!history.isError ? history.data?.pages
            .flatMap((page) => page.items)
            .map((run) => (
              <li key={run.key}>
                {intl.formatDate(run.at, { dateStyle: "medium", timeStyle: "short" })} ·{" "}
                {text(run.state === "unknown" && run.reviewedAt !== undefined ? "reviewed" : runStateLabels[run.state])}
              </li>
            )) : null}
        </ul>
        {history.hasNextPage ? (
          <SettingsButton disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>
            {text("more")}
          </SettingsButton>
        ) : null}
      </section>
    </div>
  ) : details.isError ? (
    <SettingsNotice>{text("loadError")}</SettingsNotice>
  ) : <p role="status">{text("loading")}</p>;

  const shareAction = mode === "detail" && task && port.access && owner ? <Button
    size="sm" variant="secondary" disabled={mutation.isPending} aria-expanded={sharing} aria-controls={shareRegionId}
    onClick={() => setSharing(open => !open)}>
    <ShareIcon size={16} aria-hidden="true" /> {text("share")}
  </Button> : null;
  const content = (
    <>
      {mode === "list" ? (
        list
      ) : mode === "detail" ? (
        detail
      ) : mode === "edit" && (!task || !canEdit) ? (
        <SettingsNotice>{text("loadError")}</SettingsNotice>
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
  const panelTitle = mode === "list" ? title : <span ref={detailFocus} tabIndex={-1}>{title}</span>;
  const actions = <>
    {onClose && mode !== "list" ? <SettingsIconButton label={text(mode === "edit" ? "backDetail" : "back")}
      disabled={mutation.isPending} onClick={mode === "edit" ? detailBack : back}>
      <ChevronLeftIcon size={18} />
    </SettingsIconButton> : null}
    {shareAction}
  </>;
  const closeLabel = intl.formatMessage({ id: "common.close", defaultMessage: "Close" });
  const dismiss = () => {
    if (!mutation.isPending) onClose?.();
  };
  if (onClose)
    return (
      <ModalSurface
        label={title}
        closeLabel={closeLabel}
        size="wide"
        appearance="utility"
        onDismiss={dismiss}
        showCloseButton={!mutation.isPending}
        returnFocus={returnFocus}
      >
        <SettingsPanel title={panelTitle} actions={actions}>{content}</SettingsPanel>
      </ModalSurface>
    );
  return mode === "list" ? (
    list
  ) : (
    <>
      {list}
      <ModalSurface
        label={title}
        closeLabel={closeLabel}
        size="wide"
        appearance="utility"
        onDismiss={() => {
          if (!mutation.isPending) { if (mode === "edit") detailBack(); else back(); }
        }}
        showCloseButton={!mutation.isPending}
        returnFocus={listReturnFocus}
      >
        <SettingsPanel title={panelTitle} actions={actions}>{content}</SettingsPanel>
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
  task?: ManagedAutomation;
  pending: boolean;
  submit(build: () => Promise<AutomationCommand>): void;
}) {
  const intl = useIntl();
  const [task] = useState(initialTask);
  const text = (name: keyof typeof messages) => intl.formatMessage(messages[name]);
  const newConversation = task?.target.kind === "new-conversation";
  const initialThread = (task?.target.kind === "existing-conversation" ? task.target.threadId : current?.id) ?? "";
  const initialPermissionMode = task?.target.kind === "new-conversation" ? task.target.initialPermissionMode : undefined;
  const [permissionMode, setPermissionMode] = useState<ConversationInitialPermissionMode>(initialPermissionMode ?? "full");
  const original = task?.schedule;
  const initialAt = localTime(original?.kind === "once" ? original.at : Date.now() + 5 * 60_000);
  const [thread, setThread] = useState(initialThread);
  const [name, setName] = useState(task?.name ?? "");
  const [prompt, setPrompt] = useState(task && task.target.kind !== "script" ? task.target.prompt : "");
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
  const targetCatalog = useQuery({
    queryKey: [...automationQueryKey(port), "targets", task?.id ?? null, current?.id ?? null],
    enabled: !newConversation && !!port.targetServers,
    async queryFn({ signal }) {
      if (!port.targetServers) return [];
      const servers = task?.serverId ? [task.serverId] : current
        ? [(await port.reference(current.id)).serverId] : (await port.targetServers()).map(server => server.serverId);
      const result: AutomationConversation[] = [];
      for (const serverId of servers) {
        let cursor: string | undefined;
        do {
          signal.throwIfAborted();
          const page = await port.command({ command: "targets", arguments: { serverId, id: task?.id, cursor } }) as unknown as {
            conversations: ConversationMetadata[]; nextCursor: string | null;
          };
          for (const item of page.conversations) result.push({
            id: item.ref.threadId, title: item.title ?? "", ref: item.ref,
          });
          const next = page.nextCursor ?? undefined;
          if (next && next === cursor) throw new Error("Automation target cursor did not advance");
          cursor = next;
        } while (cursor);
      }
      return result;
    },
  });
  const targetChanged = !newConversation && thread !== initialThread;
  const permissionChanged = newConversation && permissionMode !== (initialPermissionMode ?? "full");
  const nameChanged = name.trim() !== (task?.name ?? "");
  const promptChanged = prompt !== (task && task.target.kind !== "script" ? task.target.prompt : "");
  const sourceChoices = port.targetServers && !newConversation ? targetCatalog.data ?? [] : conversations;
  const choices =
    sourceChoices.some((item) => item.id === initialThread) || !initialThread
      ? sourceChoices
      : [
          { id: initialThread, title: (current?.id === initialThread ? current.title : "") || text("choose") },
          ...sourceChoices,
        ];
  const canSave = Boolean(
    (newConversation || (thread && (!port.targetServers || task && !targetChanged || targetCatalog.data?.some(item => item.id === thread)))) &&
    prompt.trim() &&
    (kind === "once"
      ? Number.isFinite(date) && (!scheduleChanged || date > Date.now())
      : kind === "imported" || expression.trim() && timezone.trim()) &&
    (!task || scheduleChanged || targetChanged || promptChanged || nameChanged || permissionChanged),
  );
  const reference = () => choices.find(item => item.id === thread)?.ref ?? port.reference(thread);
  const build = async (): Promise<AutomationCommand> => {
    if (task)
      return {
        command: "update",
        arguments: {
          id: task.id,
          revision: task.revision,
          name: nameChanged ? name.trim() || null : undefined,
          initialPermissionMode: permissionChanged ? permissionMode : undefined,
          schedule: scheduleChanged ? schedule : undefined,
          prompt: promptChanged ? prompt : undefined,
          reference: targetChanged ? await reference() : undefined,
        },
        idempotencyKey: "",
      };
    if (!schedule) throw new Error("Creating an automation requires a schedule");
    const { serverId, threadId } = await reference();
    return {
      command: "create",
      arguments: { serverId, name: name.trim() || undefined, target: { kind: "existing-conversation", threadId, prompt }, schedule },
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
        {port.access ? <label>
          {text("name")}
          <SettingsTextInput value={name} maxLength={120} onChange={event => setName(event.target.value)} />
        </label> : null}
        {targetCatalog.isError ? <SettingsNotice>{text("targetUnavailable")}
          <SettingsIconButton label={text("retry")} disabled={targetCatalog.isFetching} onClick={() => void targetCatalog.refetch()}>
            <RefreshIcon size={16} aria-hidden="true" />
          </SettingsIconButton>
        </SettingsNotice> : null}
        {newConversation ? <label>
          {text("permissionMode")}
          <SettingsSelect value={permissionMode} onChange={event => {
            const value = event.target.value;
            if (isConversationInitialPermissionMode(value)) setPermissionMode(value);
          }}>
            <option value="read-only">{text("readOnly")}</option>
            <option value="accept-edits">{text("acceptEdits")}</option>
            <option value="full">{text("fullPermission")}</option>
          </SettingsSelect>
        </label> : <label>
          {text("conversation")}
          <SettingsSelect required value={thread} disabled={Boolean(port.targetServers && !targetCatalog.isSuccess)} onChange={(event) => setThread(event.target.value)}>
            <option value="" disabled>
              {text("choose")}
            </option>
            {choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title || text("choose")}
              </option>
            ))}
          </SettingsSelect>
        </label>}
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
      <div className="schedule-create__actions">
        <SettingsButton type="submit" variant="primary" disabled={!canSave} loading={pending}>
          {text("save")}
        </SettingsButton>
      </div>
    </form>
  );
}
