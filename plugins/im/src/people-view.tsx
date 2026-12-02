import { isTouchPresentation, subscribeTouchPresentation } from '@opencraft/design-system-web/input-presentation';
import {
  AssistantsSurface,
  InboxSurface,
  ValdiSurface,
  type AssistantActorCardItem,
  type AssistantPresetCardItem,
  type InboxAssistantItem,
  type InboxAssistantPresetItem,
  type InboxGroupItem,
  type InboxTeamSection,
  type InboxWorkGroup,
} from '@opencraft/design-system-web/valdi';
import { PeopleEntryGlyph as EntryGlyph } from '@opencraft/design-system-web/action-icons';
import {
  ManagedBots,
  type AssistantActorBusyState,
  type ManagedBotsActions,
} from './managed-bots';
import {
  ValdiCreateGroupModal,
  ValdiCrewDeskModal,
  ValdiTeamSettingsModal,
  ValdiTeamStartModal,
} from './inbox-valdi-modals';
import { getChannelRuntime, type ChannelRuntime, type ChannelRead, type ChannelReadState } from './channel-runtime';
import { combineAbortSignals } from '@opencraft/appserver-client/transport';
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type {
  AssistantPresetId,
  ChannelGroupCreateOption,
  ChannelIdentityAvatar,
  ChannelPerson,
  CrewInboxItem,
  CrewPhonebookEntry,
  CrewTeam,
} from '@opencraft/appserver-protocol';
import { NavigationList, NavigationItem } from '@opencraft/design-system-web/navigation';
import { IdentityAvatarContext, StandardPage, StandardPageTitle, type ExtensionSettingsViewProps } from '@opencraft/extension-react';
import { useIntl } from '@opencraft/i18n/react';
import type { ChannelRpc } from './channel-client';
import { inboxConversations } from './people-directory';
import { parseChannelResource } from './channel-search';
import {
  formatAssistantDisplayName,
  formatEnvironmentLabel,
  isHostAssistantRunnerUnavailable,
  normalizeAssistantActorList,
  projectAvailableAssistantPresets,
  resolveAssistantTeamPlacement,
} from './assistant-actors';
import './people.scss';

export const PEOPLE_VIEW_ID = 'opencraft.im.people';
export const AGENTS_VIEW_ID = 'opencraft.im.agents';
const agentsTitle = { id: 'agents.title', defaultMessage: 'Assistants' };
const title = { id: 'people.title', defaultMessage: 'Inbox' };

const messages = {
  memory: { id: 'people.memory.title', defaultMessage: 'Memory' },
  agentsAbout: {
    id: 'agents.about',
    defaultMessage: 'Hire an assistant to handle everyday work with you. Each assistant keeps its own private memory.',
  },
  myAgents: { id: 'agents.mine', defaultMessage: 'My assistants' },
  available: { id: 'agents.available', defaultMessage: 'Available to hire' },
  hire: { id: 'agents.hire', defaultMessage: 'Hire' },
  personal: { id: 'agents.personal', defaultMessage: 'Personal assistant' },
  personalAbout: {
    id: 'agents.personalAbout',
    defaultMessage:
      'Manages tasks, remembers your preferences and reads the group chats and conversations you can access. The assistant and its memory belong only to you.',
  },
  presetSingleton: { id: 'agents.presetSingleton', defaultMessage: 'Built-in preset · 1 per account' },
  presetBadge: { id: 'agents.presetBadge', defaultMessage: 'Personal preset' },
  emptyMine: {
    id: 'agents.emptyMine',
    defaultMessage: 'No assistants hired yet. Hire a preset below or create a new assistant.',
  },
  scopePersonalOnly: { id: 'agents.scope.personalOnly', defaultMessage: 'Only you' },
  scopePrivateOnly: { id: 'agents.scope.privateOnly', defaultMessage: 'Private to you' },
  scopeAssignedTeam: { id: 'agents.scope.assignedTeam', defaultMessage: 'Team: {team}' },
  hostRunnerUnavailable: {
    id: 'agents.host.runnerUnavailable',
    defaultMessage:
      'Background assistant runtime is not active in this web preview. Settings and memories are saved automatically.',
  },
  hostPreviewNote: {
    id: 'agents.host.previewNote',
    defaultMessage: 'Settings and memories are saved; connect the Desktop app to run in the background.',
  },
  teamAssistantDispatch: {
    id: 'people.teamAssistantDispatch',
    defaultMessage: 'Team assistant · Message to hand off work',
  },
  deskShort: { id: 'people.deskShort', defaultMessage: 'Desk' },
  teamCount: { id: 'crew.teams.count', defaultMessage: '{count, plural, one {# member} other {# members}}' },
  teamSettings: { id: 'crew.teams.settings', defaultMessage: 'Manage {name}' },
  teamOthers: { id: 'crew.teams.others', defaultMessage: 'Other people' },
  teamCreate: { id: 'crew.teams.create', defaultMessage: 'New team' },
  inviteCollaborators: { id: 'crew.teams.inviteCollaborators', defaultMessage: 'Invite teammates' },
  teamJoin: { id: 'crew.teams.join', defaultMessage: 'Join a team' },
  messagesTab: { id: 'people.messagesTab', defaultMessage: 'Messages' },
  todoTab: { id: 'crew.work.todoTab', defaultMessage: 'To-do' },
  todoTabCount: { id: 'crew.work.todoTabCount', defaultMessage: 'To-do · {count}' },
  directoryTab: { id: 'people.directoryTab', defaultMessage: 'Directory' },
  workWaiting: { id: 'crew.work.waiting', defaultMessage: 'Waiting on you' },
  workOpen: { id: 'crew.work.open', defaultMessage: 'In progress' },
  workClosed: { id: 'crew.work.closed', defaultMessage: 'Done recently' },
  workAsks: { id: 'crew.work.asks', defaultMessage: '{name}: {text}' },
  workFrom: { id: 'crew.work.from', defaultMessage: 'From {name}' },
  workHandedOn: {
    id: 'crew.work.handedOn',
    defaultMessage: '{count, plural, one {Handed # part on} other {Handed # parts on}}',
  },
  workDone: { id: 'crew.work.done', defaultMessage: 'Done' },
  workUntitled: { id: 'crew.work.untitled', defaultMessage: 'Work for {name}' },
  workEmpty: {
    id: 'crew.work.empty',
    defaultMessage: 'No work yet. Message an Agent in your Server to hand it something to do.',
  },
  workFailed: { id: 'crew.work.failed', defaultMessage: 'Could not load work.' },
  workOpenFailed: { id: 'crew.work.openFailed', defaultMessage: 'Could not open this conversation.' },
  groups: { id: 'people.groups', defaultMessage: 'Group chats' },
  noGroups: { id: 'people.noGroups', defaultMessage: 'No messages yet.' },
  searchAll: { id: 'people.searchAll', defaultMessage: 'Search groups, people and assistants' },
  image: { id: 'people.image', defaultMessage: '[Image]' },
  ready: { id: 'people.ready', defaultMessage: 'Open to start a conversation' },
  chooseModel: { id: 'people.chooseModel', defaultMessage: 'Choose a model' },
  members: { id: 'people.members', defaultMessage: 'Members' },
  assistant: { id: 'people.assistant', defaultMessage: 'My assistant' },
  stopped: { id: 'people.stopped', defaultMessage: 'Paused. The assistant and its memory are kept.' },
  config_required: { id: 'people.configRequired', defaultMessage: 'Choose a model and the assistant can start working.' },
  unavailable: { id: 'people.unavailable', defaultMessage: 'The assistant can’t run right now. Its data is kept.' },
  starting: { id: 'people.starting', defaultMessage: 'Starting…' },
  queued: { id: 'people.queued', defaultMessage: 'Waiting to start…' },
  running: { id: 'people.running', defaultMessage: 'Ready. Keeps working after you close this page.' },
  retrying: { id: 'people.retrying', defaultMessage: 'Couldn’t start. Retrying automatically…' },
  retry: { id: 'people.retry', defaultMessage: 'Retry' },
  loading: { id: 'people.loading', defaultMessage: 'Loading…' },
  failed: { id: 'people.failed', defaultMessage: 'Can’t connect right now. Retrying…' },
  actionFailed: { id: 'people.actionFailed', defaultMessage: 'That didn’t go through. Try again.' },
  listFailed: { id: 'people.listFailed', defaultMessage: 'Members could not be loaded.' },
  human: { id: 'people.human', defaultMessage: 'Person' },
  bot: { id: 'people.bot', defaultMessage: 'Assistant' },
  more: { id: 'people.more', defaultMessage: 'Load more' },
  empty: { id: 'people.empty', defaultMessage: 'No matching members.' },
};

function useResource<T>(resource: ChannelRead<T>, interval: number): ChannelReadState<T> {
  const state = useSyncExternalStore(resource.subscribe, resource.get, resource.get);
  useEffect(() => {
    if (!interval) return;
    void resource.refresh();
    const poll = setInterval(() => {
      if (document.visibilityState !== 'hidden') void resource.refresh();
    }, interval);
    return () => clearInterval(poll);
  }, [resource, interval]);
  return state;
}

function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** Shape-preserving placeholders. CSS keeps them invisible for a short grace
 * period, so a warm or fast read never flashes a loading frame. */
function SkeletonLine({ width }: { width: string }) {
  return <span className="people-skeleton people-skeleton-line" style={{ inlineSize: width }} aria-hidden="true" />;
}
function SkeletonRows({ count, variant }: { count: number; variant: 'group' | 'member' | 'card' }) {
  return (
    <div className={'people-skeleton-rows people-skeleton-rows--' + variant} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div className="people-skeleton-row" key={i}>
          <span className="people-skeleton people-skeleton-avatar" />
          <span className="people-skeleton-copy">
            <SkeletonLine width={['9em', '12em', '7em', '10em'][i % 4]!} />
            {variant === 'member' ? null : <SkeletonLine width={['16em', '11em', '14em'][i % 3]!} />}
          </span>
        </div>
      ))}
    </div>
  );
}

/** One directory replica per authenticated extension lifetime. No claim on mount/login. */
export function createPeopleViews(
  transport: ChannelRpc,
  activation: AbortSignal,
  chatViewId: string,
  runtime: ChannelRuntime = getChannelRuntime(fetch, transport, activation),
  groupCreateOptions: readonly ChannelGroupCreateOption[] = [],
) {
  const { rpc, signal } = runtime;
  let snapshot: { people: ChannelPerson[]; loaded: boolean; failed: boolean } = {
    people: [],
    loaded: false,
    failed: false,
  };
  const listeners = new Set<() => void>();
  let refreshing: Promise<void> | undefined;
  const getSnapshot = () => snapshot;
  const emit = () => listeners.forEach(fn => fn());

  async function refresh() {
    if (refreshing || signal.aborted) return refreshing;
    return (refreshing = (async () => {
      try {
        await rpc.connect();
        const result = await rpc.request('opencraft/channels/people/list', {}, signal);
        if (!signal.aborted) {
          snapshot = { people: result.people, loaded: true, failed: false };
          emit();
        }
      } catch {
        if (!signal.aborted) {
          snapshot = { ...snapshot, failed: true };
          emit();
        }
      }
    })().finally(() => {
      refreshing = undefined;
    }));
  }

  const timer = setInterval(() => {
    if (listeners.size) void refresh();
  }, 30000);
  const retirePeople = () => {
    clearInterval(timer);
    snapshot = { people: [], loaded: false, failed: true };
    emit();
    listeners.clear();
  };
  signal.addEventListener('abort', retirePeople, { once: true });
  if (signal.aborted) retirePeople();

  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    void refresh();
    return () => {
      listeners.delete(fn);
    };
  };

  const groupsResource = runtime.directory;
  const assistantsResource = runtime.assistants;
  const teamsResource = runtime.teams;

  function Entry({ host }: ExtensionSettingsViewProps) {
    const intl = useIntl();
    useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    return (
      <NavigationList label={intl.formatMessage(title)} inset="contained">
        <NavigationItem
          aria-current={[PEOPLE_VIEW_ID, AGENTS_VIEW_ID, chatViewId].includes(host.activeView?.viewId ?? '') ? 'page' : undefined}
          onClick={() => host.openView(PEOPLE_VIEW_ID)}
        >
          <EntryGlyph kind="inbox" />
          <span data-navigation-label="" className="people-entry-label">
            {intl.formatMessage(title)}
          </span>
        </NavigationItem>
      </NavigationList>
    );
  }

  function DirectoryPage({
    host,
    reportError,
    regions,
    mode,
  }: ExtensionSettingsViewProps & { mode: 'inbox' | 'agents' }) {
    const intl = useIntl();
    const f = (key: keyof typeof messages) => intl.formatMessage(messages[key]);
    const fb = (key: string, defaultMessage: string) =>
      intl.formatMessage({ id: 'bots.manage.' + key, defaultMessage });

    const [openingPerson, setOpeningPerson] = useState<string | null>(null);
    const [openingBotId, setOpeningBotId] = useState<string | null>(null);
    const [tab, setTab] = useState('groups');
    const [listRetry, setListRetry] = useState(0);
    const [activeTeamId, setActiveTeamId] = useState<string | null>(null);
    const [workItems, setWorkItems] = useState<CrewInboxItem[] | null>(null);
    const [workFailed, setWorkFailed] = useState(false);
    const [workRetry, setWorkRetry] = useState(0);
    const [openingWorkId, setOpeningWorkId] = useState<string | null>(null);
    const [creatingGroupOpen, setCreatingGroupOpen] = useState(false);
    const [managingTeamId, setManagingTeamId] = useState<string | null>(null);
    const [startingTeamMode, setStartingTeamMode] = useState<'create' | 'join' | null>(null);
    const [deskBot, setDeskBot] = useState<CrewPhonebookEntry | null>(null);
    const [actorMutation, setActorMutation] = useState<AssistantActorBusyState>({
      busy: false,
      activeBotId: null,
      activePresetId: null,
      operation: null,
    });

    const groupsState = useResource(groupsResource, 0);
    const assistantsState = useResource(assistantsResource, 0);
    const teamsState = useResource(teamsResource, 0);
    const groupsPending = !groupsState.value && !groupsState.failed;
    const teams = teamsState.value;

    const lifetime = useRef<AbortController | null>(null);
    const [query, setQuery] = useState('');
    const search = useDebounced(query.trim(), 200);
    const [people, setPeople] = useState<ChannelPerson[]>(() => snapshot.people);
    const [next, setNext] = useState<string | null>(null);
    const [listing, setListing] = useState(!snapshot.loaded);
    const [listFailed, setListFailed] = useState(false);
    const listEpoch = useRef(0);
    const warn = () => reportError?.({ key: 'personal-assistant', message: f('actionFailed') });

    useEffect(() => {
      const controller = new AbortController();
      lifetime.current = controller;
      const retire = () => controller.abort();
      signal.addEventListener('abort', retire, { once: true });
      if (signal.aborted) retire();
      return () => {
        signal.removeEventListener('abort', retire);
        controller.abort();
        lifetime.current = null;
      };
    }, []);

    const assistantRows = assistantsState.value;
    const assistantsLoading = !assistantRows && !assistantsState.failed;
    const assistantsFailed = !assistantRows && assistantsState.failed;
    const normalizedActors = normalizeAssistantActorList(assistantRows ?? []);
    const availablePresets = projectAvailableAssistantPresets(assistantRows ?? []);
    const actorRevisionKey = normalizedActors.map(a => `${a.botId}:${a.paused ? 0 : 1}`).join(',');
    const hostRunnerOffline = isHostAssistantRunnerUnavailable(normalizedActors);

    useEffect(() => {
      if (mode === 'agents') return;
      const controller = new AbortController();
      let inflight = false;
      const refreshWork = () => {
        if (inflight) return;
        inflight = true;
        void rpc
          .connect()
          .then(() => rpc.request('opencraft/crew/work/inbox', {}, controller.signal))
          .then(res => {
            if (!controller.signal.aborted && Array.isArray(res?.items)) {
              setWorkItems(res.items);
              setWorkFailed(false);
            }
          })
          .catch(() => {
            if (!controller.signal.aborted) setWorkFailed(true);
          })
          .finally(() => {
            inflight = false;
          });
      };
      refreshWork();
      const timerId = setInterval(() => {
        if (document.visibilityState !== 'hidden') refreshWork();
      }, 15000);
      return () => {
        clearInterval(timerId);
        controller.abort();
      };
    }, [mode, teams?.length, workRetry]);

    const waitingWorkCount = (workItems ?? []).filter(item => Boolean(item.waiting)).length;

    useEffect(() => {
      if (mode === 'agents') return;
      const controller = new AbortController();
      const epoch = ++listEpoch.current;
      const request = combineAbortSignals([signal, controller.signal]);
      setListing(true);
      setListFailed(false);
      void rpc
        .connect()
        .then(() => rpc.request('opencraft/channels/people/list', search ? { query: search } : {}, request.signal))
        .then(result => {
          if (!controller.signal.aborted && epoch === listEpoch.current) {
            setPeople(result.people);
            setNext(result.next);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setListFailed(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setListing(false);
        });
      return () => {
        controller.abort();
        request.dispose();
      };
    }, [search, actorRevisionKey, listRetry]);

    async function openDirect(actorId: string) {
      if (openingPerson) return;
      setOpeningPerson(actorId);
      try {
        await rpc.connect();
        const channel = await rpc.request('opencraft/channels/direct/open', { actorId }, signal);
        if (!signal.aborted) host.openView(chatViewId, 'opencraft-channel:' + channel.id);
      } catch {
        if (!signal.aborted) {
          reportError?.({
            key: 'people-direct',
            message: intl.formatMessage({
              id: 'people.directFailed',
              defaultMessage: 'Could not open this conversation.',
            }),
          });
        }
      } finally {
        if (!signal.aborted) setOpeningPerson(null);
      }
    }

    async function openAssistantConversation(botId: string, isSingletonPreset: boolean) {
      const current = lifetime.current;
      if (!current || signal.aborted || openingBotId) return;
      setOpeningBotId(botId);
      try {
        await rpc.connect();
        let result = await rpc
          .request('opencraft/personal-assistant/open', { botId }, current.signal)
          .catch(async err => {
            if (isSingletonPreset) return rpc.request('opencraft/personal-assistant/open', {}, current.signal);
            throw err;
          });
        if (!result?.channel?.id && isSingletonPreset) {
          result = await rpc.request('opencraft/personal-assistant/open', {}, current.signal);
        }
        if (!current.signal.aborted && result?.channel?.id) {
          host.openView(chatViewId, 'opencraft-channel:' + result.channel.id);
        }
      } catch {
        if (!current.signal.aborted) warn();
      } finally {
        if (!current.signal.aborted) setOpeningBotId(null);
      }
    }

    const avatars = useContext(IdentityAvatarContext);
    const resolveAvatarUrl = (avatar?: ChannelIdentityAvatar): string | undefined =>
      avatar ? avatars?.resolve(avatar.kind, avatar.name) ?? undefined : undefined;
    const peopleById = new Map(people.map(person => [person.actorId, person] as const));
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const teamedActorIds = new Set((teams ?? []).flatMap(t => t.members.map(m => m.actorId)));
    const ownedActorByActorId = new Map(normalizedActors.map(a => [a.actorId, a] as const));
    const pinnedOwnedChannelIds = new Set(
      normalizedActors.filter(a => !a.paused && Boolean(a.channelId)).map(a => a.channelId!),
    );
    const allConversations = inboxConversations(groupsState.value?.all ?? [], pinnedOwnedChannelIds);
    const visibleConversations = allConversations.filter(channel =>
      channel.title.toLocaleLowerCase().includes(normalizedQuery),
    );
    const visiblePeople = people.filter(
      person =>
        person.canMessage &&
        (Boolean(search) || (!teamedActorIds.has(person.actorId) && !ownedActorByActorId.has(person.actorId))),
    );
    const selectedChannel =
      host.activeView?.viewId === chatViewId ? parseChannelResource(host.activeView.resourceUri)?.id : undefined;
    const touch = useSyncExternalStore(
      onChange => subscribeTouchPresentation(document, onChange),
      () => isTouchPresentation(document),
      () => false,
    );
    const createGroupTriggerRef = useRef<HTMLDivElement | null>(null);
    const managedBotsActionsRef = useRef<ManagedBotsActions | null>(null);

    const formatAt = (at: number) =>
      new Date(at).toDateString() === new Date().toDateString()
        ? intl.formatTime(at, { hour: '2-digit', minute: '2-digit' })
        : intl.formatDate(at, { month: 'numeric', day: 'numeric' });

    const personalLabel = f('personal');
    const inboxAssistantEntries: InboxGroupItem[] = normalizedActors
      .filter(actor => !actor.paused)
      .flatMap((actor): InboxGroupItem[] => {
        const displayTitle =
          actor.isSingletonPreset && (!actor.rawName || actor.rawName === 'Personal assistant')
            ? f('assistant')
            : formatAssistantDisplayName(actor, personalLabel);
        if (normalizedQuery && !displayTitle.toLocaleLowerCase().includes(normalizedQuery)) {
          return [];
        }
        const dmChannel = actor.channelId ? groupsState.value?.all.find(g => g.id === actor.channelId) : undefined;
        return [
          {
            id: `assistant:${actor.botId}`,
            title: displayTitle,
            preview: dmChannel?.latestMessage?.text || f('ready'),
            ...(dmChannel?.latestMessage ? { metaText: formatAt(dmChannel.latestMessage.at) } : {}),
            ...(dmChannel?.unreadCount
              ? { unreadText: dmChannel.unreadCount > 99 ? '99+' : String(dmChannel.unreadCount) }
              : {}),
            selected: Boolean(actor.channelId && selectedChannel === actor.channelId),
            isAssistant: true,
            disabled: openingBotId === actor.botId || !assistantsState.authoritative || !groupsState.authoritative,
          },
        ];
      });

    const inboxGroupsList: InboxGroupItem[] = [
      ...inboxAssistantEntries,
      ...visibleConversations.map(channel => {
        const isDirect = channel.kind === 'direct';
        const peer = channel.participants?.[0];
        const peerKind = peer?.actorKind;
        const iconKind: InboxGroupItem['iconKind'] = isDirect ? (peerKind === 'session' ? 'bot' : 'user') : 'chat';
        const avatarUrl = isDirect && peerKind === 'human' ? resolveAvatarUrl(peer?.avatar) : undefined;
        const previewText = channel.latestMessage
          ? `${channel.mentionUnreadCount ? `[${intl.formatMessage({ id: 'im.channels.mentionedMe', defaultMessage: 'Mentioned you' })}] ` : ''}${channel.latestMessage.text || f('image')}`
          : f('ready');
        return {
          id: channel.id,
          title: channel.title,
          preview: previewText,
          iconKind,
          ...(avatarUrl ? { avatarUrl } : {}),
          ...(channel.latestMessage ? { metaText: formatAt(channel.latestMessage.at) } : {}),
          ...(channel.unreadCount ? { unreadText: channel.unreadCount > 99 ? '99+' : String(channel.unreadCount) } : {}),
          selected: selectedChannel === channel.id,
          disabled: !groupsState.authoritative,
        };
      }),
    ];

    const selectedTeam: CrewTeam | null =
      teams && teams.length > 0 ? (teams.find(t => t.id === activeTeamId) ?? teams[0]!) : null;

    const inboxTeamSections: InboxTeamSection[] = (teams ?? []).map(team => ({
      id: team.id,
      name: team.name,
      countLabel: intl.formatMessage(messages.teamCount, { count: team.members.length }),
      ...(team.role === 'owner'
        ? {
            manageLabel: intl.formatMessage(messages.teamSettings, { name: team.name }),
            manageShortLabel: fb('settings', 'Settings'),
          }
        : {}),
      members: [],
    }));

    const actorCardItems: AssistantActorCardItem[] = normalizedActors.map(actor => {
      const displayTitle = formatAssistantDisplayName(actor, personalLabel);
      const badgeText = actor.isSingletonPreset && displayTitle !== personalLabel ? f('presetBadge') : undefined;
      const placement = resolveAssistantTeamPlacement(actor, teams);
      const scopeText =
        placement.kind === 'assigned'
          ? intl.formatMessage(messages.scopeAssignedTeam, { team: placement.teamName })
          : undefined;
      const modelLabel = actor.model?.modelId;
      const statusText = actor.paused
        ? fb('paused', 'Paused')
        : actor.phase === 'config_required' || !modelLabel
          ? f('chooseModel')
          : actor.phase === 'starting' || actor.phase === 'queued'
            ? `${f(actor.phase).replace(/[。.]+$/u, '')} · ${modelLabel}`
            : actor.environment.kind === 'sandbox'
              ? `${modelLabel} · ${formatEnvironmentLabel(actor.environment, fb('local', 'Local machine'))}`
              : modelLabel;
      const configRequired = !actor.paused && actor.phase === 'config_required';
      const primaryActionKind: AssistantActorCardItem['primaryActionKind'] = actor.paused
        ? 'resume'
        : configRequired
          ? 'choose-model'
          : 'chat';
      const primaryActionLabel = actor.paused
        ? fb('resume', 'Resume')
        : configRequired
          ? f('chooseModel')
          : fb('chat', 'Chat');
      const isTargetBusy = actorMutation.activeBotId === actor.botId || openingBotId === actor.botId;
      return {
        id: actor.botId,
        title: displayTitle,
        ...(badgeText ? { badgeText } : {}),
        ...(scopeText ? { scopeText } : {}),
        statusText,
        ...(actor.duties.trim() ? { dutiesText: actor.duties.trim() } : {}),
        paused: actor.paused,
        configRequired,
        primaryActionKind,
        primaryActionLabel,
        memoryLabel: f('memory'),
        settingsLabel: fb('settings', 'Settings'),
        pauseLabel: fb('pause', 'Pause'),
        busy: actorMutation.busy || Boolean(openingBotId),
        activeOperation: isTargetBusy ? (openingBotId === actor.botId ? 'open' : actorMutation.operation) : null,
      };
    });

    const sharedTeamAssistantItems: InboxAssistantItem[] = (selectedTeam?.members ?? [])
      .filter(
        m =>
          m.kind === 'session' &&
          !ownedActorByActorId.has(m.actorId) &&
          (!normalizedQuery || m.displayName.toLocaleLowerCase().includes(normalizedQuery)),
      )
      .map(m => ({
        id: `shared:${m.actorId}`,
        title: m.displayName,
        subtitle: f('teamAssistantDispatch'),
        memoryLabel: f('memory'),
        isSharedTeamBot: true,
        busy: openingPerson === m.actorId,
      }));

    const inboxAssistantItems: InboxAssistantItem[] = [
      ...actorCardItems
        .filter(
          card =>
            !normalizedQuery ||
            card.title.toLocaleLowerCase().includes(normalizedQuery) ||
            Boolean(card.dutiesText?.toLocaleLowerCase().includes(normalizedQuery)),
        )
        .map(card => {
          const parts = [card.statusText];
          if (card.scopeText) parts.push(card.scopeText);
          return {
            id: card.id,
            title: card.title,
            subtitle: parts.join(' · '),
            memoryLabel: card.memoryLabel,
            settingsLabel: card.settingsLabel,
            busy: card.busy,
          };
        }),
      ...sharedTeamAssistantItems,
    ];

    const directoryHumanItems = (() => {
      const seen = new Set<string>();
      const rows: { id: string; displayName: string; kindLabel: string; isBot: boolean; avatarUrl?: string; reachable: boolean; busy: boolean }[] = [];
      if (selectedTeam) {
        for (const member of selectedTeam.members) {
          if (member.kind !== 'human') continue;
          if (normalizedQuery && !member.displayName.toLocaleLowerCase().includes(normalizedQuery)) continue;
          seen.add(member.actorId);
          const avatarUrl = resolveAvatarUrl(member.avatar ?? peopleById.get(member.actorId)?.avatar);
          rows.push({
            id: member.actorId,
            displayName: member.displayName,
            kindLabel: f('human'),
            isBot: false,
            ...(avatarUrl ? { avatarUrl } : {}),
            reachable: selectedTeam.openContact,
            busy: openingPerson === member.actorId,
          });
        }
      }
      for (const person of visiblePeople) {
        if (seen.has(person.actorId)) continue;
        seen.add(person.actorId);
        const ownedActor = ownedActorByActorId.get(person.actorId);
        const avatarUrl = person.kind === 'human' ? resolveAvatarUrl(person.avatar) : undefined;
        rows.push({
          id: person.actorId,
          displayName: ownedActor ? formatAssistantDisplayName(ownedActor, personalLabel) : person.displayName,
          kindLabel: f(person.kind),
          isBot: person.kind === 'bot',
          ...(avatarUrl ? { avatarUrl } : {}),
          reachable: person.canMessage,
          busy: openingPerson === person.actorId,
        });
      }
      return rows;
    })();

    const presetCardItems: AssistantPresetCardItem[] = availablePresets.map(preset => ({
      id: preset.id,
      title: preset.id === 'personal-assistant' ? personalLabel : preset.id,
      description: f('personalAbout'),
      cardinalityLabel: f('presetSingleton'),
      hireLabel: f('hire'),
      hiring: actorMutation.activePresetId === preset.id && actorMutation.operation === 'hire',
      disabled: actorMutation.busy || assistantsLoading || assistantsFailed,
    }));

    const inboxPresetItems: InboxAssistantPresetItem[] = presetCardItems
      .filter(preset => !normalizedQuery || preset.title.toLocaleLowerCase().includes(normalizedQuery))
      .map(preset => ({
        id: preset.id,
        title: preset.title,
        description: preset.description,
        hireLabel: preset.hireLabel,
        hiring: preset.hiring,
        disabled: preset.disabled,
      }));

    const handleAssistantRowAction = (botId: string) => {
      const actor = normalizedActors.find(item => item.botId === botId);
      if (!actor) return;
      if (actor.paused) {
        void managedBotsActionsRef.current?.togglePause(botId);
      } else if (actor.phase === 'config_required') {
        managedBotsActionsRef.current?.openSettings(botId);
      } else {
        void openAssistantConversation(botId, actor.isSingletonPreset);
      }
    };

    const openWorkItem = async (workId: string) => {
      const item = workItems?.find(w => w.work.id === workId);
      if (!item || openingWorkId) return;
      const actorId = item.waiting?.from.actorId ?? item.work.assigneeId;
      setOpeningWorkId(workId);
      try {
        await rpc.connect();
        const channel = await rpc.request('opencraft/channels/direct/open', { actorId }, signal);
        if (!signal.aborted) host.openView(chatViewId, 'opencraft-channel:' + channel.id);
      } catch {
        if (!signal.aborted) reportError?.({ key: 'crew-work-open', message: f('workOpenFailed') });
      } finally {
        if (!signal.aborted) setOpeningWorkId(null);
      }
    };

    const inboxWorkGroups: InboxWorkGroup[] = (() => {
      if (!workItems) return [];
      const requester = (item: CrewInboxItem) =>
        item.work.chain.find(p => p.actorId === item.work.requesterId)?.displayName;
      const detail = (item: CrewInboxItem) =>
        item.waiting
          ? intl.formatMessage(messages.workAsks, { name: item.waiting.from.displayName, text: item.waiting.content })
          : item.work.state === 'closed'
            ? f('workDone')
            : item.work.openChildren
              ? intl.formatMessage(messages.workHandedOn, { count: item.work.openChildren })
              : requester(item)
                ? intl.formatMessage(messages.workFrom, { name: requester(item)! })
                : f('workOpen');
      const mapRow = (item: CrewInboxItem) => {
        const titleLine =
          item.work.request?.split('\n')[0] ||
          intl.formatMessage(messages.workUntitled, { name: item.work.assignee.displayName });
        const subtitleLine = item.waiting ? detail(item) : `${item.work.assignee.displayName} · ${detail(item)}`;
        if (
          normalizedQuery &&
          !titleLine.toLocaleLowerCase().includes(normalizedQuery) &&
          !subtitleLine.toLocaleLowerCase().includes(normalizedQuery)
        ) {
          return null;
        }
        return {
          id: item.work.id,
          title: titleLine,
          subtitle: subtitleLine,
          metaText: formatAt(item.updatedAt),
          waiting: Boolean(item.waiting),
          busy: openingWorkId === item.work.id,
          runLogLabel: f('deskShort'),
        };
      };
      const buckets: [string, string, CrewInboxItem[]][] = [
        ['waiting', f('workWaiting'), workItems.filter(i => i.waiting)],
        ['open', f('workOpen'), workItems.filter(i => !i.waiting && i.work.state === 'open')],
        ['closed', f('workClosed'), workItems.filter(i => i.work.state === 'closed')],
      ];
      return buckets.flatMap(([id, groupTitle, rows]) => {
        const mapped = rows.map(mapRow).filter((r): r is NonNullable<typeof r> => r !== null);
        return mapped.length > 0 ? [{ id, title: groupTitle, items: mapped }] : [];
      });
    })();

    const surfaceError = assistantsFailed ? f('failed') : actorMutation.error;
    const managingTeam: CrewTeam | null = (teams ?? []).find(t => t.id === managingTeamId) ?? null;

    return (
      <StandardPage
        regions={regions}
        header={<StandardPageTitle>{intl.formatMessage(mode === 'agents' ? agentsTitle : title)}</StandardPageTitle>}
        className={'people-page' + (mode === 'inbox' ? ' people-page--inbox' : '')}
      >
        {mode === 'agents' ? (
          <div className="managed-bots">
            <p className="people-page__description">{f('agentsAbout')}</p>
            <ManagedBots
              rpc={rpc}
              signal={signal}
              onOpen={id => host.openView(chatViewId, 'opencraft-channel:' + id)}
              botsResource={assistantsResource}
              teamsResource={teamsResource}
              actionsRef={managedBotsActionsRef}
              onStateChange={setActorMutation}
            />
            <ValdiSurface
              component={AssistantsSurface}
              style={{ width: '100%' }}
              viewModel={{
                touch,
                ...(hostRunnerOffline ? { hostNoticeText: f('hostRunnerUnavailable') } : {}),
                loading: assistantsLoading,
                ...(surfaceError ? { errorText: surfaceError } : {}),
                retryLabel: f('retry'),
                myAgentsTitle: f('myAgents'),
                myAgentsDescription: fb(
                  'privacy',
                  'Each assistant has its own private conversation and memory. Group membership does not grant access to private memory.',
                ),
                createLabel: fb('create', 'New assistant'),
                createDisabled: actorMutation.busy || assistantsLoading || assistantsFailed,
                emptyMineText: f('emptyMine'),
                actors: actorCardItems,
                availableTitle: f('available'),
                presets: presetCardItems,
                onCreateActor: () => managedBotsActionsRef.current?.create(),
                onRetry: () => void assistantsResource.refresh(),
                onHirePreset: presetId => void managedBotsActionsRef.current?.hirePreset(presetId as AssistantPresetId),
                onPrimaryAction: handleAssistantRowAction,
                onOpenMemory: botId => managedBotsActionsRef.current?.openMemory(botId),
                onOpenSettings: botId => managedBotsActionsRef.current?.openSettings(botId),
                onTogglePause: botId => void managedBotsActionsRef.current?.togglePause(botId),
              }}
            />
          </div>
        ) : (
          <>
            <ManagedBots
              rpc={rpc}
              signal={signal}
              onOpen={id => host.openView(chatViewId, 'opencraft-channel:' + id)}
              botsResource={assistantsResource}
              teamsResource={teamsResource}
              actionsRef={managedBotsActionsRef}
              onStateChange={setActorMutation}
            />
            <ValdiSurface
              component={InboxSurface}
              style={{ width: '100%', minWidth: 0, maxWidth: '100%' }}
              viewModel={{
                touch,
                activeTab: tab as 'groups' | 'work' | 'members',
                searchQuery: query,
                searchPlaceholder: f('searchAll'),
                clearSearchLabel: intl.formatMessage({
                  id: 'settings.remoteAccess.clearInput',
                  defaultMessage: 'Clear',
                }),
                createGroupLabel: '+',
                showCreateGroup: true,
                groupsLabel: f('messagesTab'),
                workLabel:
                  waitingWorkCount > 0
                    ? intl.formatMessage(messages.todoTabCount, { count: waitingWorkCount })
                    : f('todoTab'),
                membersLabel: f('directoryTab'),
                loadingText: f('loading'),
                retryLabel: f('retry'),
                groupsLoading: groupsPending,
                ...(groupsState.failed ? { groupsError: f('failed') } : {}),
                emptyGroupsText: f('noGroups'),
                groups: inboxGroupsList,
                workLoading: !workItems && !workFailed,
                ...(workFailed ? { workError: f('workFailed') } : {}),
                emptyWorkText: f('workEmpty'),
                workGroups: inboxWorkGroups,
                myAssistantsTitle: intl.formatMessage(agentsTitle),
                createAssistantLabel: fb('create', 'New assistant'),
                createAssistantDisabled: actorMutation.busy || assistantsLoading || assistantsFailed,
                emptyAssistantsText: f('emptyMine'),
                assistants: inboxAssistantItems,
                assistantPresets: inboxPresetItems,
                teamsSupported: teams !== null && teams !== undefined,
                ...(selectedTeam ? { activeTeamId: selectedTeam.id } : {}),
                teams: inboxTeamSections,
                createTeamLabel: (teams?.length ?? 0) > 0 ? f('teamCreate') : f('inviteCollaborators'),
                joinTeamLabel: f('teamJoin'),
                otherMembersTitle: f('members'),
                membersLoading: listing,
                ...(listFailed ? { membersError: f('listFailed') } : {}),
                emptyMembersText: f('empty'),
                members: directoryHumanItems,
                loadMoreLabel: f('more'),
                hasMoreMembers: Boolean(next),
                onSearchChange: setQuery,
                onCreateGroup: () => setCreatingGroupOpen(true),
                onTabChange: nextTab => setTab(nextTab),
                onOpenGroup: (id, isAssistant) => {
                  if (isAssistant && id.startsWith('assistant:')) {
                    const botId = id.slice('assistant:'.length);
                    const actor = normalizedActors.find(item => item.botId === botId);
                    void openAssistantConversation(botId, Boolean(actor?.isSingletonPreset));
                  } else {
                    host.openView(chatViewId, 'opencraft-channel:' + id);
                  }
                },
                onRetryGroups: () => void groupsResource.refresh(),
                onRetryWork: () => setWorkRetry(n => n + 1),
                onOpenWorkItem: workId => void openWorkItem(workId),
                onOpenWorkDesk: workId => {
                  const found = workItems?.find(w => w.work.id === workId);
                  if (found) setDeskBot(found.work.assignee);
                },
                onCreateAssistant: () => managedBotsActionsRef.current?.create(),
                onHireAssistantPreset: presetId =>
                  void managedBotsActionsRef.current?.hirePreset(presetId as AssistantPresetId),
                onOpenAssistant: botId => {
                  if (botId.startsWith('shared:')) {
                    void openDirect(botId.slice('shared:'.length));
                    return;
                  }
                  const actor = normalizedActors.find(item => item.botId === botId);
                  if (!actor) return;
                  if (actor.paused) {
                    managedBotsActionsRef.current?.openSettings(botId);
                  } else {
                    void openAssistantConversation(botId, actor.isSingletonPreset);
                  }
                },
                onOpenAssistantMemory: botId => managedBotsActionsRef.current?.openMemory(botId),
                onOpenAssistantSettings: botId => managedBotsActionsRef.current?.openSettings(botId),
                onOpenMember: id => {
                  const ownedActor = ownedActorByActorId.get(id);
                  if (ownedActor) {
                    void openAssistantConversation(ownedActor.botId, ownedActor.isSingletonPreset);
                  } else {
                    void openDirect(id);
                  }
                },
                onRetryMembers: () => setListRetry(n => n + 1),
                onSelectTeam: teamId => setActiveTeamId(teamId),
                onManageTeam: teamId => setManagingTeamId(teamId),
                onOpenBotDesk: actorId => {
                  for (const t of teams ?? []) {
                    const found = t.members.find(m => m.actorId === actorId && m.kind === 'session');
                    if (found) {
                      setDeskBot(found);
                      return;
                    }
                  }
                },
                onCreateTeam: () => setStartingTeamMode('create'),
                onJoinTeam: () => setStartingTeamMode('join'),
                ...(next
                  ? {
                      onLoadMoreMembers: () => {
                        const epoch = listEpoch.current;
                        const controller = lifetime.current;
                        if (!controller) return;
                        setListing(true);
                        void rpc
                          .request(
                            'opencraft/channels/people/list',
                            { after: next, ...(search ? { query: search } : {}) },
                            controller.signal,
                          )
                          .then(result => {
                            if (!controller.signal.aborted && epoch === listEpoch.current) {
                              setPeople(rows => [
                                ...rows,
                                ...result.people.filter(p => !rows.some(r => r.actorId === p.actorId)),
                              ]);
                              setNext(result.next);
                            }
                          })
                          .catch(() => {
                            if (!controller.signal.aborted) warn();
                          })
                          .finally(() => {
                            if (!controller.signal.aborted && epoch === listEpoch.current) setListing(false);
                          });
                      },
                    }
                  : {}),
              }}
            />
            {creatingGroupOpen ? (
              <ValdiCreateGroupModal
                client={runtime.client}
                options={groupCreateOptions}
                reportError={reportError}
                onCreated={group => {
                  void groupsResource.refresh();
                  host.openView(chatViewId, 'opencraft-channel:' + group.id);
                }}
                onClose={() => setCreatingGroupOpen(false)}
              />
            ) : null}
            {startingTeamMode ? (
              <ValdiTeamStartModal
                rpc={rpc}
                mode={startingTeamMode}
                reportError={reportError}
                onChanged={updated => teamsResource.set(updated)}
                onClose={() => setStartingTeamMode(null)}
              />
            ) : null}
            {managingTeam ? (
              <ValdiTeamSettingsModal
                rpc={rpc}
                team={managingTeam}
                reportError={reportError}
                onChanged={updated => teamsResource.set(updated)}
                onClose={() => setManagingTeamId(null)}
                onCreateTeamAssistant={() => {
                  const targetTeamId = managingTeam.id;
                  setManagingTeamId(null);
                  managedBotsActionsRef.current?.create(targetTeamId);
                }}
              />
            ) : null}
            {deskBot ? (
              <ValdiCrewDeskModal
                rpc={rpc}
                bot={deskBot}
                open
                onOpenChange={nextOpen => {
                  if (!nextOpen) setDeskBot(null);
                }}
              />
            ) : null}
          </>
        )}
      </StandardPage>
    );
  }

  function Scoped({ children }: { children: import('react').ReactNode }) {
    const active = useSyncExternalStore(runtime.subscribeScope, runtime.getScope, runtime.getScope);
    return active ? children : null;
  }
  function Page(props: ExtensionSettingsViewProps) {
    return (
      <Scoped>
        <DirectoryPage {...props} mode="inbox" />
      </Scoped>
    );
  }
  function AgentsPage(props: ExtensionSettingsViewProps) {
    return (
      <Scoped>
        <DirectoryPage {...props} mode="agents" />
      </Scoped>
    );
  }
  const RawEntry = Entry;
  function ScopedEntry(props: ExtensionSettingsViewProps) {
    return (
      <Scoped>
        <RawEntry {...props} />
      </Scoped>
    );
  }
  return { Entry: ScopedEntry, Page, AgentsPage };
}
