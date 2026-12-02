import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ModalContent } from "@opencraft/design-system-web/modal-content";
import { isTouchPresentation, subscribeTouchPresentation } from "@opencraft/design-system-web/input-presentation";
import {
  AssistantMemoryModalSurface,
  CreateGroupModalSurface,
  CrewDeskModalSurface,
  TeamSettingsModalSurface,
  TeamStartModalSurface,
  ValdiSurface,
  type SelectMenuOption,
  type ValdiDeskConversationItem,
  type ValdiDeskMessageItem,
  type ValdiDeskOperationItem,
  type ValdiDeskTaskItem,
  type ValdiGroupCandidateItem,
  type ValdiGroupOptionItem,
  type ValdiMemoryRowItem,
  type ValdiMemorySourceItem,
  type ValdiPhonebookSection,
  type ValdiThreadGrantSection,
} from "@opencraft/design-system-web/valdi";
import { encodeConversationRef } from "@opencraft/appserver-protocol/collaboration";
import type {
  AssistantMemoryDocument,
  AssistantMemoryItem,
  AssistantMemoryResponse,
  AssistantThreadProfile,
  ChannelGroupCreateOption,
  ChannelInviteCandidate,
  ChannelSummary,
  CrewDesk as Desk,
  CrewPhonebook as Phonebook,
  CrewPhonebookEntry,
  CrewTeam,
  PersonalAssistantBinding,
  PersonalAssistantMethodMap,
} from "@opencraft/appserver-protocol";
import { IdentityAvatarContext, type ExtensionSettingsViewProps } from "@opencraft/extension-react";
import { useIntl } from "@opencraft/i18n/react";
import type { ChannelRpc, ChannelsClient } from "./channel-client";
import { clearMemoryDrafts, memoryDraft, type MemoryDraft } from "./assistant-memory-drafts";
import "./inbox-valdi-modals.scss";

export function useValdiTouch(): boolean {
  return useSyncExternalStore(
    (onChange) => (typeof document === "undefined" ? () => {} : subscribeTouchPresentation(document, onChange)),
    () => (typeof document === "undefined" ? false : isTouchPresentation(document)),
    () => false,
  );
}

function readValdiDark(): boolean {
  if (typeof document === "undefined") return false;
  return (
    document.documentElement.dataset.theme === "dark" ||
    document.documentElement.classList.contains("dark")
  );
}

export function useValdiDarkTheme(enabled = true): boolean {
  const [dark, setDark] = useState(readValdiDark);
  useEffect(() => {
    if (!enabled || typeof document === "undefined") return undefined;
    setDark(readValdiDark());
    const observer = new MutationObserver(() => {
      setDark(readValdiDark());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => observer.disconnect();
  }, [enabled]);
  return dark;
}

export function ValdiModalHost({
  open = true,
  title,
  size = "default",
  busy = false,
  onClose,
  children,
}: {
  readonly open?: boolean;
  readonly title: string;
  readonly size?: "compact" | "default" | "wide" | "workspace";
  readonly busy?: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <ModalContent
        overlayClassName="modal-surface__scrim"
        className="modal-surface im-valdi-modal"
        data-size={size}
        aria-describedby={undefined}
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <Dialog.Title className="modal-surface__accessible-title">{title}</Dialog.Title>
        {children}
      </ModalContent>
    </Dialog.Root>
  );
}

const phonebookMessages = {
  title: { id: "crew.phonebook.title", defaultMessage: "Contacts" },
  about: {
    id: "crew.phonebook.about",
    defaultMessage:
      "The people and Agents in its Server this assistant may contact on its own. Whoever gives it work can always hear back.",
  },
  readOnly: { id: "crew.phonebook.readOnly", defaultMessage: "Only the Server owner can change contacts." },
  agent: { id: "crew.phonebook.agent", defaultMessage: "Agent" },
  member: { id: "crew.phonebook.member", defaultMessage: "Member" },
  empty: { id: "crew.phonebook.empty", defaultMessage: "No one else is in this Server yet." },
  error: { id: "crew.phonebook.error", defaultMessage: "Contacts were not saved. Try again." },
} as const;

export function useValdiPhonebook(
  rpc: ChannelRpc,
  botId: string | null,
  enabled: boolean,
  reportError?: ExtensionSettingsViewProps["reportError"],
): {
  section: ValdiPhonebookSection | undefined;
  toggleMember: (actorId: string, present: boolean) => void;
} {
  const intl = useIntl();
  const f = (k: keyof typeof phonebookMessages) => intl.formatMessage(phonebookMessages[k]);
  const [book, setBook] = useState<Phonebook | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const life = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!enabled || !botId) {
      setBook(null);
      return;
    }
    const c = new AbortController();
    life.current = c;
    void (async () => {
      try {
        await rpc.connect();
        const result = await rpc.request("opencraft/crew/phonebook/list", { botId }, c.signal);
        if (!c.signal.aborted) setBook(result);
      } catch {
        if (!c.signal.aborted) setBook(null);
      }
    })();
    return () => {
      c.abort();
      life.current = null;
    };
  }, [rpc, botId, enabled]);

  async function toggleMember(actorId: string, present: boolean) {
    const c = life.current;
    if (!c || !botId || pending.has(actorId)) return;
    setPending((prev) => new Set(prev).add(actorId));
    try {
      const result = await rpc.request("opencraft/crew/phonebook/set", { botId, actorId, present }, c.signal);
      if (!c.signal.aborted) setBook(result);
    } catch {
      if (!c.signal.aborted) reportError?.({ key: "crew-phonebook", message: f("error") });
    } finally {
      if (!c.signal.aborted) {
        setPending((prev) => {
          const next = new Set(prev);
          next.delete(actorId);
          return next;
        });
      }
    }
  }

  const section = useMemo((): ValdiPhonebookSection | undefined => {
    if (!enabled || !book) return undefined;
    const listed = new Set(book.entries.map((e) => e.actorId));
    return {
      title: f("title"),
      description: book.editable ? f("about") : `${f("about")} ${f("readOnly")}`,
      emptyText: f("empty"),
      members: book.members.map((m) => ({
        actorId: m.actorId,
        displayName: m.displayName,
        kindLabel: f(m.kind === "session" ? "agent" : "member"),
        checked: listed.has(m.actorId),
        disabled: !book.editable || pending.has(m.actorId),
      })),
    };
  }, [enabled, book, pending, intl]);

  return { section, toggleMember: (actorId, next) => void toggleMember(actorId, next) };
}

const threadGrantMessages = {
  error: { id: "people.thread.error", defaultMessage: "Access was not saved. Try again." },
  saved: { id: "people.thread.saved", defaultMessage: "Previously selected conversation" },
  title: { id: "people.thread.title", defaultMessage: "Let the assistant start tasks" },
  about: {
    id: "people.thread.about",
    defaultMessage:
      "The assistant can create and follow up on conversations using the selected conversation’s working directory, model and permissions. Turning this off stops new tasks; existing conversations stay yours.",
  },
  source: { id: "people.thread.source", defaultMessage: "Use settings from" },
  choose: { id: "people.thread.choose", defaultMessage: "Choose a conversation" },
  update: { id: "people.thread.update", defaultMessage: "Save" },
  allow: { id: "people.thread.allow", defaultMessage: "Allow" },
  disable: { id: "people.thread.disable", defaultMessage: "Turn off" },
  more: { id: "people.thread.more", defaultMessage: "More conversations" },
} as const;

export function useValdiThreadGrant(
  rpc: ChannelRpc,
  botId: string | undefined,
  enabled: boolean,
  reportError?: ExtensionSettingsViewProps["reportError"],
): ValdiThreadGrantSection | undefined {
  const intl = useIntl();
  const f = (k: keyof typeof threadGrantMessages) => intl.formatMessage(threadGrantMessages[k]);
  const [profile, setProfile] = useState<AssistantThreadProfile | null>(null);
  const [selection, setSelection] = useState("");
  const [sources, setSources] = useState<{ id: string; title: string }[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const life = useRef<AbortController | null>(null);
  const busyRef = useRef<AbortController | null>(null);
  const warn = () => reportError?.({ key: "assistant-thread-settings", message: f("error") });

  async function load(more = false) {
    const c = life.current;
    if (!c || busyRef.current === c) return;
    busyRef.current = c;
    setLoading(true);
    try {
      await rpc.connect();
      const [grants, result] = await Promise.all([
        rpc.request("opencraft/personal-assistant/threads/profiles", botId ? { botId } : {}, c.signal),
        rpc.request(
          "opencraft/personal-assistant/threads/sources",
          { ...(botId ? { botId } : {}), ...(more && cursor ? { cursor } : {}) },
          c.signal,
        ),
      ]);
      if (c.signal.aborted) return;
      const current = grants.profiles.find((p) => p.id === "default") ?? null;
      setProfile(current);
      const rows = result.conversations.map((v) => ({
        id: encodeConversationRef(v.ref),
        title: v.title || v.ref.threadId,
      }));
      if (current && !rows.some((v) => v.id === current.source)) {
        rows.unshift({ id: current.source, title: f("saved") });
      }
      setSources((prev) => (more ? [...prev, ...rows.filter((r) => !prev.some((p) => p.id === r.id))] : rows));
      setSelection((prev) => prev || current?.source || "");
      setCursor(result.nextCursor);
      setLoaded(true);
    } catch {
      if (!c.signal.aborted && more) warn();
    } finally {
      if (busyRef.current === c) busyRef.current = null;
      if (!c.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    if (!enabled) {
      setProfile(null);
      setSelection("");
      setSources([]);
      setCursor(null);
      setLoaded(false);
      return;
    }
    const c = new AbortController();
    life.current = c;
    void load();
    return () => {
      c.abort();
      life.current = null;
    };
  }, [enabled, botId, rpc]);

  async function save(revoke = false) {
    const c = life.current;
    if (!c || busyRef.current === c || !loaded) return;
    busyRef.current = c;
    setSaving(true);
    try {
      if (revoke) {
        await rpc.request(
          "opencraft/personal-assistant/threads/profile/revoke",
          { ...(botId ? { botId } : {}), id: "default", expectedRevision: profile?.revision ?? 0 },
          c.signal,
        );
      } else {
        await rpc.request(
          "opencraft/personal-assistant/threads/profile/set",
          {
            ...(botId ? { botId } : {}),
            id: "default",
            reference: selection,
            expectedRevision: profile?.revision ?? 0,
          },
          c.signal,
        );
      }
      if (c.signal.aborted) return;
      const result = await rpc.request(
        "opencraft/personal-assistant/threads/profiles",
        botId ? { botId } : {},
        c.signal,
      );
      if (!c.signal.aborted) {
        setProfile(result.profiles.find((p) => p.id === "default") ?? null);
      }
    } catch {
      if (!c.signal.aborted) {
        setLoaded(false);
        warn();
      }
    } finally {
      if (busyRef.current === c) busyRef.current = null;
      if (!c.signal.aborted) setSaving(false);
    }
  }

  if (!enabled) return undefined;

  const sourceOptions: SelectMenuOption[] = [
    ...(selection ? [] : [{ id: "", title: f("choose"), disabled: true }]),
    ...sources,
  ];
  const needsSave = !profile?.enabled || selection !== profile.source;

  return {
    title: f("title"),
    description: f("about"),
    sourceLabel: f("source"),
    sourceValue: selection,
    sourceOptions: sourceOptions.length > 0 ? sourceOptions : [{ id: "", title: f("choose"), disabled: true }],
    sourceDisabled: saving || loading || sources.length === 0,
    ...(needsSave
      ? {
          saveActionLabel: profile?.enabled ? f("update") : f("allow"),
          saveDisabled: saving || loading || !loaded || !selection,
          saving,
          onSave: () => void save(false),
        }
      : {}),
    ...(profile?.enabled
      ? {
          disableActionLabel: f("disable"),
          disableDisabled: saving || loading,
          onDisable: () => void save(true),
        }
      : {}),
    ...(cursor
      ? {
          moreActionLabel: f("more"),
          moreDisabled: saving || loading,
          moreLoading: loading,
          onLoadMore: () => void load(true),
        }
      : {}),
    onChangeSource: setSelection,
  };
}

const teamMessages = {
  title: { id: "crew.teams.settingsTitle", defaultMessage: "Manage {name}" },
  contact: { id: "crew.teams.contact", defaultMessage: "Members can contact each other" },
  contactAbout: {
    id: "crew.teams.contactAbout",
    defaultMessage: "Anyone in this team can message any member. Agents still reach only the people in their contacts.",
  },
  agents: { id: "crew.teams.agents", defaultMessage: "Agents" },
  agentsAbout: {
    id: "crew.teams.agentsAbout",
    defaultMessage: "Members give an Agent work by messaging it. Choose who each Agent may contact on its own.",
  },
  contacts: { id: "crew.teams.contacts", defaultMessage: "Contacts" },
  hideContacts: { id: "crew.teams.hideContacts", defaultMessage: "Hide contacts" },
  remove: { id: "crew.teams.remove", defaultMessage: "Remove" },
  add: { id: "crew.teams.add", defaultMessage: "Add" },
  emptyTeamAssistants: {
    id: "crew.teams.emptyTeamAssistants",
    defaultMessage:
      "No team assistants yet. Your personal assistant stays private to you; create another assistant to share with this team.",
  },
  createTeamAssistant: { id: "crew.teams.createTeamAssistant", defaultMessage: "New team assistant" },
  close: { id: "crew.teams.close", defaultMessage: "Done" },
  invite: { id: "crew.teams.invite", defaultMessage: "Invite people" },
  inviteAbout: {
    id: "crew.teams.inviteAbout",
    defaultMessage: "Share a link with someone who can sign in here. It works once and expires in 24 hours.",
  },
  inviteCreate: { id: "crew.teams.inviteCreate", defaultMessage: "Create invitation link" },
  copy: { id: "crew.teams.copy", defaultMessage: "Copy" },
  copied: { id: "crew.teams.copied", defaultMessage: "Copied" },
  createTitle: { id: "crew.teams.createTitle", defaultMessage: "New team" },
  createAbout: {
    id: "crew.teams.createAbout",
    defaultMessage:
      "A team is where people and Agents work together. You manage it; invite people and add your Agents after.",
  },
  name: { id: "crew.teams.name", defaultMessage: "Team name" },
  createAction: { id: "crew.teams.createAction", defaultMessage: "Create team" },
  joinTitle: { id: "crew.teams.joinTitle", defaultMessage: "Join a team" },
  joinAbout: {
    id: "crew.teams.joinAbout",
    defaultMessage: "Paste the invitation link or code someone shared with you.",
  },
  joinAction: { id: "crew.teams.joinAction", defaultMessage: "Join" },
  cancel: { id: "crew.teams.cancel", defaultMessage: "Cancel" },
  failed: { id: "crew.teams.failed", defaultMessage: "The team was not changed. Try again." },
  inviteLink: { id: "crew.teams.inviteLink", defaultMessage: "Invitation link" },
} as const;

export function ValdiTeamStartModal({
  rpc,
  mode,
  reportError,
  onChanged,
  onClose,
}: {
  rpc: ChannelRpc;
  mode: "create" | "join";
  reportError: ExtensionSettingsViewProps["reportError"];
  onChanged(teams: CrewTeam[]): void;
  onClose(): void;
}) {
  const intl = useIntl();
  const touch = useValdiTouch();
  const f = (key: keyof typeof teamMessages) => intl.formatMessage(teamMessages[key]);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | undefined>(undefined);
  const life = useRef<AbortController | null>(null);

  useEffect(() => {
    const c = new AbortController();
    life.current = c;
    return () => {
      c.abort();
      life.current = null;
    };
  }, []);

  async function submit() {
    const c = life.current;
    const input = value.trim();
    if (!c || busy || !input) return;
    let code = input;
    try {
      code = new URL(input).searchParams.get("serverInvite") ?? input;
    } catch {
      /* bare code */
    }
    setBusy(true);
    setErrorText(undefined);
    try {
      await rpc.connect();
      const result = await rpc.request(
        "opencraft/crew/team",
        mode === "create" ? { action: "create", name: input } : { action: "join", code },
        c.signal,
      );
      if (c.signal.aborted) return;
      if ("teams" in result) onChanged(result.teams);
      onClose();
    } catch {
      if (!c.signal.aborted) {
        const msg = f("failed");
        setErrorText(msg);
        reportError?.({ key: "crew-team", message: msg });
      }
    } finally {
      if (!c.signal.aborted) setBusy(false);
    }
  }

  const creating = mode === "create";
  const modalTitle = f(creating ? "createTitle" : "joinTitle");

  return (
    <ValdiModalHost title={modalTitle} size="compact" busy={busy} onClose={onClose}>
      <ValdiSurface
        component={TeamStartModalSurface}
        style={{ width: "100%" }}
        viewModel={{
          touch,
          title: modalTitle,
          subtitle: f(creating ? "createAbout" : "joinAbout"),
          closeLabel: f("cancel"),
          inputLabel: f(creating ? "name" : "inviteLink"),
          inputValue: value,
          errorText,
          cancelLabel: f("cancel"),
          submitLabel: f(creating ? "createAction" : "joinAction"),
          submitDisabled: busy || !value.trim(),
          busy,
          onChangeInput: setValue,
          onCancel: onClose,
          onSubmit: () => void submit(),
        }}
      />
    </ValdiModalHost>
  );
}

export function ValdiTeamSettingsModal({
  rpc,
  team,
  reportError,
  onChanged,
  onClose,
  onCreateTeamAssistant,
}: {
  rpc: ChannelRpc;
  team: CrewTeam;
  reportError: ExtensionSettingsViewProps["reportError"];
  onChanged(teams: CrewTeam[]): void;
  onClose(): void;
  onCreateTeamAssistant?: () => void;
}) {
  const intl = useIntl();
  const touch = useValdiTouch();
  const f = (key: keyof typeof teamMessages, values?: Record<string, string>) =>
    intl.formatMessage(teamMessages[key], values);
  const [candidates, setCandidates] = useState<{ actorId: string; displayName: string }[] | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [contactsFor, setContactsFor] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<string | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const life = useRef<AbortController | null>(null);
  const agents = team.members.filter((m) => m.kind === "session");

  const activeContactsBotId = contactsFor && agents.some((a) => a.actorId === contactsFor) ? contactsFor : null;
  const phonebook = useValdiPhonebook(rpc, activeContactsBotId, Boolean(activeContactsBotId), reportError);

  async function loadCandidates() {
    const c = life.current;
    if (!c) return;
    try {
      await rpc.connect();
      const result = await rpc.request("opencraft/crew/team", { action: "candidates", spaceId: team.id }, c.signal);
      if (!c.signal.aborted && "bots" in result) setCandidates(result.bots);
    } catch {
      if (!c.signal.aborted) setCandidates([]);
    }
  }

  useEffect(() => {
    const c = new AbortController();
    life.current = c;
    void loadCandidates();
    return () => {
      c.abort();
      life.current = null;
    };
  }, [rpc, team.id]);

  async function change(key: string, command: Parameters<ChannelRpc["request"]>[1] & object) {
    const c = life.current;
    if (!c || pending.has(key)) return;
    setPending((prev) => new Set(prev).add(key));
    try {
      await rpc.connect();
      const result = await rpc.request("opencraft/crew/team", command as never, c.signal);
      if (c.signal.aborted) return;
      if ("teams" in result) onChanged(result.teams);
      await loadCandidates();
    } catch {
      if (!c.signal.aborted) reportError?.({ key: "crew-team", message: f("failed") });
    } finally {
      if (!c.signal.aborted) {
        setPending((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    }
  }

  async function createInvite() {
    const c = life.current;
    if (!c || pending.has("invite")) return;
    setPending((prev) => new Set(prev).add("invite"));
    try {
      await rpc.connect();
      const result = await rpc.request("opencraft/crew/team", { action: "invite", spaceId: team.id }, c.signal);
      if (c.signal.aborted || !("code" in result)) return;
      const url = new URL(window.location.href);
      url.pathname = "/";
      url.search = "";
      url.hash = "";
      url.searchParams.set("serverInvite", result.code);
      setInvitation(url.href);
      setCopied(false);
      void navigator.clipboard?.writeText(url.href).then(
        () => setCopied(true),
        () => undefined,
      );
    } catch {
      if (!c.signal.aborted) reportError?.({ key: "crew-team", message: f("failed") });
    } finally {
      if (!c.signal.aborted) {
        setPending((prev) => {
          const next = new Set(prev);
          next.delete("invite");
          return next;
        });
      }
    }
  }

  const modalTitle = f("title", { name: team.name });

  return (
    <ValdiModalHost title={modalTitle} size="wide" onClose={onClose}>
      <ValdiSurface
        component={TeamSettingsModalSurface}
        style={{ width: "100%" }}
        viewModel={{
          touch,
          title: modalTitle,
          closeLabel: f("close"),
          doneLabel: f("close"),
          inviteTitle: f("invite"),
          inviteDescription: f("inviteAbout"),
          inviteCreateLabel: f("inviteCreate"),
          inviteCreating: pending.has("invite"),
          invitationUrl: invitation,
          copyLabel: f("copy"),
          copiedLabel: f("copied"),
          copied,
          agentsTitle: f("agents"),
          agentsDescription: f("agentsAbout"),
          agents: agents.map((agent) => ({
            actorId: agent.actorId,
            displayName: agent.displayName,
            ...(team.members.length > 1
              ? { contactsActionLabel: f(contactsFor === agent.actorId ? "hideContacts" : "contacts") }
              : {}),
            removeLabel: f("remove"),
            busy: pending.has(agent.actorId),
          })),
          candidates: (candidates ?? []).map((bot) => ({
            actorId: bot.actorId,
            displayName: bot.displayName,
            addLabel: f("add"),
            busy: pending.has(bot.actorId),
          })),
          ...(candidates ? { emptyAgentsText: f("emptyTeamAssistants") } : {}),
          ...(onCreateTeamAssistant ? { createTeamAssistantLabel: f("createTeamAssistant") } : {}),
          phonebook: phonebook.section,
          openContactTitle: f("contact"),
          openContactDescription: f("contactAbout"),
          openContactValue: team.openContact,
          openContactDisabled: pending.has("contact"),
          onCreateInvite: () => void createInvite(),
          onCopyInvite: () => {
            if (!invitation) return;
            void navigator.clipboard?.writeText(invitation).then(
              () => setCopied(true),
              () => undefined,
            );
          },
          onToggleAgentContacts: (actorId) => setContactsFor((prev) => (prev === actorId ? null : actorId)),
          onRemoveAgent: (actorId) => void change(actorId, { action: "removeAgent", spaceId: team.id, actorId }),
          onAddAgent: (actorId) => void change(actorId, { action: "addAgent", spaceId: team.id, actorId }),
          onCreateTeamAssistant,
          onTogglePhonebookMember: phonebook.toggleMember,
          onChangeOpenContact: (open) => void change("contact", { action: "contact", spaceId: team.id, open }),
          onClose,
        }}
      />
    </ValdiModalHost>
  );
}

const groupMessages = {
  create: { id: "im.channels.group.create", defaultMessage: "New group chat" },
  createAction: { id: "im.channels.group.createAction", defaultMessage: "Create group" },
  name: { id: "im.channels.group.name", defaultMessage: "Group name" },
  search: { id: "im.channels.group.search", defaultMessage: "Search people and bots" },
  candidates: { id: "im.channels.group.candidates", defaultMessage: "People and bots" },
  bot: { id: "im.channels.group.bot", defaultMessage: "Bot" },
  person: { id: "im.channels.group.person", defaultMessage: "Person" },
  selected: { id: "im.channels.group.selected", defaultMessage: "Selected ({count})" },
  none: { id: "im.channels.group.noCandidates", defaultMessage: "No people or bots found." },
  loadFailed: { id: "im.channels.group.loadFailed", defaultMessage: "Could not load the list." },
  retry: { id: "im.channels.group.retry", defaultMessage: "Retry" },
  remove: { id: "im.channels.group.remove", defaultMessage: "Remove" },
  cancel: { id: "im.channels.group.cancel", defaultMessage: "Cancel" },
  close: { id: "im.channels.group.close", defaultMessage: "Close" },
  createFailed: { id: "im.channels.group.createFailed", defaultMessage: "Could not create the group. Try again." },
  clearSearch: { id: "settings.remoteAccess.clearInput", defaultMessage: "Clear" },
  personal: { id: "agents.personal", defaultMessage: "Personal assistant" },
} as const;

export function ValdiCreateGroupModal({
  client,
  options = [],
  reportError,
  onCreated,
  onClose,
}: {
  client: ChannelsClient;
  options?: readonly ChannelGroupCreateOption[];
  reportError: ExtensionSettingsViewProps["reportError"];
  onCreated: (group: ChannelSummary) => void;
  onClose: () => void;
}) {
  const intl = useIntl();
  const avatars = useContext(IdentityAvatarContext);
  const touch = useValdiTouch();
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<ChannelInviteCandidate[]>([]);
  const [choices, setChoices] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(options.map((o) => [o.id, o.defaultSelected])),
  );
  const [result, setResult] = useState<{ query: string; candidates: ChannelInviteCandidate[] | null }>();
  const attempt = useRef<{ key: string; payload: string } | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  const search = query.trim();
  useEffect(() => {
    const owner = new AbortController();
    void client
      .inviteCandidates(search, owner.signal)
      .then(({ candidates }) => {
        if (!owner.signal.aborted) setResult({ query: search, candidates });
      })
      .catch(() => {
        if (!owner.signal.aborted) setResult({ query: search, candidates: null });
      });
    return () => owner.abort();
  }, [client, search, retry]);

  const formatActorName = (actor: ChannelInviteCandidate) =>
    actor.actorKind === "session" && actor.displayName === "Personal assistant"
      ? intl.formatMessage(groupMessages.personal)
      : actor.displayName;

  async function submit() {
    const name = (title.trim() || selected.slice(0, 3).map(formatActorName).join("、")).slice(0, 128);
    if (!name || !selected.length || request.current) return;
    const ids = selected.map((a) => a.actorId).sort();
    const payload = JSON.stringify([name, ids, choices]);
    const key = attempt.current?.payload === payload ? attempt.current.key : crypto.randomUUID();
    attempt.current = { key, payload };
    const owner = new AbortController();
    request.current = owner;
    setBusy(true);
    try {
      const group = await client.createGroup(name, ids, key, owner.signal, choices);
      if (!owner.signal.aborted) {
        onCreated(group);
        onClose();
      }
    } catch {
      if (!owner.signal.aborted) {
        reportError?.({ key: "create-channel", message: intl.formatMessage(groupMessages.createFailed) });
      }
    } finally {
      if (!owner.signal.aborted) setBusy(false);
      request.current = null;
    }
  }

  const rawCandidates = result?.query === search ? result.candidates : undefined;
  const selectedIds = new Set(selected.map((s) => s.actorId));

  const mapCandidate = (actor: ChannelInviteCandidate): ValdiGroupCandidateItem => {
    const avatarUrl =
      actor.actorKind === "human" && actor.avatar
        ? avatars?.resolve(actor.avatar.kind, actor.avatar.name) ?? undefined
        : undefined;
    return {
      actorId: actor.actorId,
      displayName: formatActorName(actor),
      kindLabel: intl.formatMessage(actor.actorKind === "session" ? groupMessages.bot : groupMessages.person),
      isBot: actor.actorKind === "session",
      ...(avatarUrl ? { avatarUrl } : {}),
      selected: selectedIds.has(actor.actorId),
      disabled: busy || (!selectedIds.has(actor.actorId) && selected.length >= 63),
    };
  };

  const optionItems: ValdiGroupOptionItem[] = options.map((opt) => ({
    id: opt.id,
    label: intl.formatMessage(opt.label),
    ...(opt.description ? { description: intl.formatMessage(opt.description) } : {}),
    checked: choices[opt.id] === true,
  }));

  const modalTitle = intl.formatMessage(groupMessages.create);

  return (
    <ValdiModalHost title={modalTitle} size="default" busy={busy} onClose={onClose}>
      <ValdiSurface
        component={CreateGroupModalSurface}
        style={{ width: "100%" }}
        viewModel={{
          touch,
          title: modalTitle,
          closeLabel: intl.formatMessage(groupMessages.close),
          nameLabel: intl.formatMessage(groupMessages.name),
          nameValue: title,
          namePlaceholder: selected.slice(0, 3).map(formatActorName).join("、") || undefined,
          options: optionItems,
          selectedTitle:
            selected.length > 0 ? intl.formatMessage(groupMessages.selected, { count: selected.length }) : undefined,
          selectedMembers: selected.map(mapCandidate),
          removeLabel: intl.formatMessage(groupMessages.remove),
          searchLabel: intl.formatMessage(groupMessages.search),
          searchQuery: query,
          clearSearchLabel: intl.formatMessage(groupMessages.clearSearch),
          candidatesTitle: intl.formatMessage(groupMessages.candidates),
          candidatesLoading: rawCandidates === undefined,
          candidatesFailed: rawCandidates === null,
          candidatesEmptyText: intl.formatMessage(
            rawCandidates === null ? groupMessages.loadFailed : groupMessages.none,
          ),
          retryLabel: intl.formatMessage(groupMessages.retry),
          candidates: (rawCandidates ?? []).map(mapCandidate),
          cancelLabel: intl.formatMessage(groupMessages.cancel),
          createLabel: intl.formatMessage(groupMessages.createAction),
          createDisabled: busy || selected.length === 0,
          busy,
          onChangeName: setTitle,
          onToggleOption: (id, next) => setChoices((prev) => ({ ...prev, [id]: next })),
          onChangeSearch: setQuery,
          onToggleCandidate: (actorId, next) => {
            if (!next) {
              setSelected((prev) => prev.filter((item) => item.actorId !== actorId));
              return;
            }
            const found = rawCandidates?.find((c) => c.actorId === actorId);
            if (found) {
              setSelected((prev) => (prev.some((p) => p.actorId === actorId) ? prev : [...prev, found]));
            }
          },
          onRetryCandidates: () => {
            setResult(undefined);
            setRetry((n) => n + 1);
          },
          onCancel: onClose,
          onCreate: () => void submit(),
        }}
      />
    </ValdiModalHost>
  );
}

const deskMessages = {
  title: { id: "crew.desk.title", defaultMessage: "{name}’s desk" },
  about: {
    id: "crew.desk.about",
    defaultMessage:
      "What this Agent works with, and its conversations as it sees them. Everyone in its Server can look.",
  },
  environment: { id: "crew.desk.environment", defaultMessage: "Environment" },
  local: { id: "crew.desk.local", defaultMessage: "Host machine" },
  sandbox: { id: "crew.desk.sandbox", defaultMessage: "Sandbox · {template}" },
  model: { id: "crew.desk.model", defaultMessage: "Model" },
  noModel: { id: "crew.desk.noModel", defaultMessage: "Not selected" },
  contacts: { id: "crew.desk.contacts", defaultMessage: "Contacts" },
  contactCount: { id: "crew.desk.contactCount", defaultMessage: "{count, plural, one {# person} other {# people}}" },
  conversations: { id: "crew.desk.conversations", defaultMessage: "Conversations" },
  tasks: { id: "crew.desk.tasks", defaultMessage: "Tasks" },
  noTasks: { id: "crew.desk.noTasks", defaultMessage: "No tasks in this conversation" },
  empty: { id: "crew.desk.empty", defaultMessage: "No one has given this Agent work yet." },
  unavailable: {
    id: "crew.desk.unavailable",
    defaultMessage: "This Agent is not running, so its desk cannot be shown.",
  },
  failed: { id: "crew.desk.failed", defaultMessage: "Could not load the desk." },
  retry: { id: "crew.desk.retry", defaultMessage: "Try again" },
  close: { id: "crew.desk.close", defaultMessage: "Close" },
  operations: { id: "crew.desk.operations", defaultMessage: "Operations" },
  operationsAbout: {
    id: "crew.desk.operationsAbout",
    defaultMessage:
      "What this Agent did with its own access while working for teammates. Only the Agent’s owner and the team’s owner can see this.",
  },
  noOperations: { id: "crew.desk.noOperations", defaultMessage: "No operations yet." },
  onBehalfOf: { id: "crew.desk.onBehalfOf", defaultMessage: "For {name}" },
  formerMember: { id: "crew.desk.formerMember", defaultMessage: "For someone who left the team" },
  to: { id: "crew.desk.to", defaultMessage: "To {name}" },
  toFormerMember: { id: "crew.desk.toFormerMember", defaultMessage: "To someone who left the team" },
} as const;

const deskTools = {
  environment_run: { id: "crew.desk.tool.environmentRun", defaultMessage: "Ran a command" },
  platform_read: { id: "crew.desk.tool.platformRead", defaultMessage: "Read conversations" },
  thread_command: { id: "crew.desk.tool.threadCommand", defaultMessage: "Worked with a task" },
  crew_dispatch: { id: "crew.desk.tool.crewDispatch", defaultMessage: "Handed work on" },
  crew_message: { id: "crew.desk.tool.crewMessage", defaultMessage: "Sent a message" },
} as const;

const deskStatuses = {
  queued: { id: "crew.desk.status.queued", defaultMessage: "Waiting to start" },
  running: { id: "crew.desk.status.running", defaultMessage: "Working" },
  waiting_input: { id: "crew.desk.status.waitingInput", defaultMessage: "Waiting for an answer" },
  awaiting_review: { id: "crew.desk.status.review", defaultMessage: "Checking the result" },
  awaiting_delivery: { id: "crew.desk.status.delivery", defaultMessage: "Preparing the result" },
  blocked: { id: "crew.desk.status.blocked", defaultMessage: "Needs attention" },
  completed: { id: "crew.desk.status.completed", defaultMessage: "Completed" },
  cancelled: { id: "crew.desk.status.cancelled", defaultMessage: "Stopped" },
  failed: { id: "crew.desk.status.failed", defaultMessage: "Could not complete" },
} as const;

export function ValdiCrewDeskModal({
  rpc,
  bot,
  open,
  onOpenChange,
}: {
  rpc: ChannelRpc;
  bot: CrewPhonebookEntry;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const intl = useIntl();
  const avatars = useContext(IdentityAvatarContext);
  const touch = useValdiTouch();
  const f = (key: keyof typeof deskMessages, values?: Record<string, string | number>) =>
    intl.formatMessage(deskMessages[key], values);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<"unavailable" | "failed" | null>(null);
  const [actorId, setActorId] = useState<string | undefined>();
  const [auditing, setAuditing] = useState(false);
  const life = useRef<AbortController | null>(null);
  const latest = useRef(0);
  const wanted = useRef<string | undefined>(undefined);
  wanted.current = actorId;

  async function load() {
    const c = life.current;
    const asked = wanted.current;
    const ticket = ++latest.current;
    if (!c) return;
    try {
      await rpc.connect();
      const result = await rpc.request(
        "opencraft/crew/desk",
        { botId: bot.actorId, ...(asked ? { actorId: asked } : {}) },
        c.signal,
      );
      if (!c.signal.aborted && ticket === latest.current) {
        setDesk(result);
        setFailure(null);
        setLoading(false);
      }
    } catch (error) {
      if (!c.signal.aborted && ticket === latest.current) {
        setFailure(
          (error as { code?: string })?.code === "crew_desk_unavailable" || /crew_desk_unavailable/.test(String(error))
            ? "unavailable"
            : "failed",
        );
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const c = new AbortController();
    life.current = c;
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      clearInterval(timer);
      c.abort();
      life.current = null;
    };
  }, [open, rpc, bot.actorId]);

  useEffect(() => {
    if (open) void load();
  }, [actorId]);

  if (!open) return null;

  const selected = desk?.selected ?? null;
  const environmentValue = desk
    ? desk.environment.kind === "sandbox"
      ? f("sandbox", { template: desk.environment.templateId })
      : f("local")
    : undefined;

  const statusMessage = !desk
    ? failure
      ? f(failure)
      : undefined
    : desk.conversations.length === 0
      ? f("empty")
      : undefined;

  const conversationItems: ValdiDeskConversationItem[] = (desk?.conversations ?? []).map((c) => {
    const avatarUrl =
      c.actor.kind === "human" && c.actor.avatar
        ? avatars?.resolve(c.actor.avatar.kind, c.actor.avatar.name) ?? undefined
        : undefined;
    return {
      actorId: c.actor.actorId,
      displayName: c.actor.displayName,
      isBot: c.actor.kind === "session",
      ...(avatarUrl ? { avatarUrl } : {}),
      selected: c.actor.actorId === selected?.actor.actorId,
    };
  });

  const taskItems: ValdiDeskTaskItem[] = (selected?.works ?? []).map((w) => ({
    id: w.id,
    title: w.title,
    statusLabel:
      w.status in deskStatuses ? intl.formatMessage(deskStatuses[w.status as keyof typeof deskStatuses]) : w.status,
  }));

  const operationItems: ValdiDeskOperationItem[] | undefined = desk?.operations
    ? desk.operations.map((o) => {
        const baseTitle = intl.formatMessage(deskTools[o.tool]);
        const targetPart =
          o.to !== undefined ? ` · ${o.to ? f("to", { name: o.to.displayName }) : f("toFormerMember")}` : "";
        return {
          id: o.id,
          title: baseTitle + targetPart,
          summary: o.summary,
          timeText: intl.formatDate(o.at, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
          behalfText: o.onBehalfOf ? f("onBehalfOf", { name: o.onBehalfOf.displayName }) : f("formerMember"),
        };
      })
    : undefined;

  const messageItems: ValdiDeskMessageItem[] = (selected?.messages ?? []).map((m) => {
    const own = m.role === "assistant";
    const who = own ? bot : (m.author ?? selected!.actor);
    return {
      id: m.id,
      authorName: who.displayName,
      isAssistant: own,
      timeText: intl.formatTime(m.at, { hour: "2-digit", minute: "2-digit" }),
      text: m.text,
    };
  });

  const modalTitle = f("title", { name: bot.displayName });

  return (
    <ValdiModalHost open={open} title={modalTitle} size="workspace" onClose={() => onOpenChange(false)}>
      <ValdiSurface
        component={CrewDeskModalSurface}
        style={{ width: "100%" }}
        viewModel={{
          touch,
          title: modalTitle,
          subtitle: f("about"),
          closeLabel: f("close"),
          ...(desk
            ? {
                environmentLabel: f("environment"),
                environmentValue,
                modelLabel: f("model"),
                modelValue: desk.model?.modelId ?? f("noModel"),
                contactsLabel: f("contacts"),
                contactsValue: f("contactCount", { count: desk.contacts }),
              }
            : {}),
          loading,
          statusMessage,
          isError: failure === "failed" && !desk,
          retryLabel: f("retry"),
          conversationsTitle: f("conversations"),
          conversations: conversationItems,
          ...(desk?.operations
            ? {
                operationsNavLabel: f("operations"),
                operationsAbout: f("operationsAbout"),
                noOperationsText: f("noOperations"),
                operations: operationItems,
                onSelectOperations: () => setAuditing(true),
              }
            : {}),
          auditing,
          tasksTitle: f("tasks"),
          noTasksText: f("noTasks"),
          tasks: taskItems,
          messages: messageItems,
          onSelectConversation: (nextActorId) => {
            setAuditing(false);
            setActorId(nextActorId);
          },
          onRetry: () => void load(),
          onClose: () => onOpenChange(false),
        }}
      />
    </ValdiModalHost>
  );
}

type MemoryParams = PersonalAssistantMethodMap["opencraft/personal-assistant/memory"]["params"];
type FileResponse = Extract<AssistantMemoryResponse, { action: "file" }>;
type SourceResponse = Extract<AssistantMemoryResponse, { action: "sources" }>;

const memoryLabels = {
  title: "Memory",
  back: "Back to memories",
  profileDocument: "Personal profile",
  logDocument: "Dated notes",
  previousValue: "Memory before this edit",
  search: "Search memory",
  all: "All memories",
  profile: "Long-term profile",
  log: "Dated records",
  refresh: "Refresh",
  empty: "No matching memories.",
  more: "Load more",
  original: "Original document",
  sources: "Sources",
  correct: "Correct",
  forget: "Forget",
  forgetAbout: "Remove this memory? It will stop being recalled; this does not delete the source conversation.",
  confirm: "Confirm forgetting",
  cancel: "Cancel",
  save: "Save correction",
  effective: "Available for recall",
  unknown: "Source not recorded",
  explicit: "Explicitly recorded",
  automatic: "Learned from conversation",
  sourceMissing: "The original source is unavailable.",
  moreText: "Continue reading",
  rawAbout: "Read-only Markdown source. Use Correct to change a remembered fact.",
  saved: "Memory updated.",
  forgotten: "Memory forgotten.",
  facts: "Remembered facts",
  documents: "Documents",
  noDocuments: "No memory documents yet.",
  count: "Showing {shown} of {total}",
  total: "{total} memories",
  order: "Most recently updated first",
  fileCount: "{count} recognized facts · {characters} characters",
  newer: "Memory has changed. Your current view and draft have not been replaced.",
  offline:
    "Read-only: the assistant is not running. Browsing works without starting a model; changes require the original runtime.",
  discard: "You have an unsaved correction. Discard it and continue?",
  restored: "Your unsaved correction was restored in this session.",
  originalEvidence:
    "The following messages are the original basis. The current wording was explicitly corrected later; it is not a quote from these messages.",
  manualEvidence: "This memory was explicitly recorded or corrected. No original conversation evidence is attached.",
  latest: "Read latest version (keep draft)",
  latestValue: "Latest remembered value",
  adopt: "Use this version as the editing base",
  compare:
    "The memory changed while you were editing. Compare the latest version, then explicitly choose it as your editing base. Your draft is unchanged.",
  missing: "This memory was removed. Your draft is kept, but cannot overwrite a forgotten entry.",
  error: "Memory could not be read. Please retry.",
  uncertain:
    "The change has not been confirmed. Keep this page open and retry the same change, or read the latest version.",
  conflict: "The memory was updated elsewhere. Your correction was not applied; your draft is kept.",
  snapshot_changed: "The list changed. Refresh to start a new consistent page.",
  document_changed: "The document changed. Reload the original instead of joining different versions.",
  not_provisioned: "The assistant has not created a memory profile yet. Run it once before browsing.",
  busy: "Memory is currently being committed. Please retry shortly.",
  recovery_required:
    "An interrupted memory transaction needs recovery by the original assistant runtime. Nothing has been repaired or overwritten here.",
  storage: "Memory storage could not be safely read. Check the runtime health; this is not an empty memory result.",
  duplicate: "The corrected content already exists as another memory. Your draft is kept.",
  invalid: "The request is invalid. Corrections must contain 1–500 characters.",
  entry_missing: "This memory or document is no longer available.",
  access: "Your assistant binding or authorization changed. Reopen the view after signing in.",
} as const;

class MemoryModalError extends Error {
  constructor(readonly kind: string) {
    super(kind);
  }
}

function memoryErrorKind(error: unknown, mutation = false) {
  if (error instanceof MemoryModalError) return error.kind;
  const value = error as { code?: string; message?: string };
  if (
    /assistant_changed|denied|UNAUTHORIZED|FORBIDDEN|SESSION_EXPIRED/.test(
      (value.code ?? "") + " " + (value.message ?? ""),
    )
  ) {
    return "access";
  }
  return mutation ? "uncertain" : "error";
}

export function ValdiAssistantMemoryModal({
  rpc,
  binding,
  displayName,
  privacyHint,
  closeLabel,
  onClose,
}: {
  rpc: ChannelRpc;
  binding: PersonalAssistantBinding;
  displayName: string;
  privacyHint: string;
  closeLabel: string;
  onClose: () => void;
}) {
  const intl = useIntl();
  const touch = useValdiTouch();
  const f = (k: keyof typeof memoryLabels, values?: Record<string, string | number>) =>
    intl.formatMessage({ id: "people.memory." + k, defaultMessage: memoryLabels[k] }, values);

  const [mode, setMode] = useState<"facts" | "documents">("facts");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [rows, setRows] = useState<AssistantMemoryItem[]>([]);
  const [docs, setDocs] = useState<AssistantMemoryDocument[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<AssistantMemoryItem | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [writable, setWritable] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const [newer, setNewer] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<MemoryDraft | null>(null);
  const [latestItem, setLatestItem] = useState<AssistantMemoryItem | null>(null);
  const [removed, setRemoved] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);
  const [file, setFile] = useState<FileResponse | null>(null);
  const [source, setSource] = useState<SourceResponse | null>(null);

  const life = useRef<AbortController | null>(null);
  const listEpoch = useRef(0);
  const detailEpoch = useRef(0);
  const connected = useRef(false);
  const version = useRef("");
  const criteria = useRef({ mode: "facts" as "facts" | "documents", query: "", kind: "all" });
  const draftRef = useRef<MemoryDraft | null>(null);
  const mutationBusy = useRef(false);
  const mutationRequest = useRef<{ signature: string; requestId: string } | null>(null);
  const discarded = useRef(false);
  draftRef.current = draft;

  const dirty = Boolean(draft && draft.value !== draft.base.value);

  function storeDraft(value: MemoryDraft | null) {
    draftRef.current = value;
    setDraft(value);
    if (connected.current && value && value.value !== value.base.value) memoryDraft(rpc, binding, value);
    else memoryDraft(rpc, binding, null);
  }

  function clearDetails() {
    detailEpoch.current++;
    setSelected(null);
    setFile(null);
    setSource(null);
    setConfirmForget(false);
    setLatestItem(null);
    setRemoved(false);
    setBusy(false);
  }

  function allowDiscard() {
    const d = draftRef.current;
    if (d && d.value !== d.base.value && !window.confirm(f("discard"))) return false;
    discarded.current = true;
    storeDraft(null);
    return true;
  }

  function fail(err: unknown, mutation = false) {
    const code = memoryErrorKind(err, mutation);
    setError(code);
    if (code === "access") {
      connected.current = false;
      clearMemoryDrafts(rpc);
      storeDraft(null);
      setRows([]);
      setDocs([]);
      clearDetails();
      setLoaded(false);
      setSuspended(true);
    }
  }

  async function call(p: Omit<MemoryParams, "botId" | "assignmentId">) {
    const c = life.current;
    if (!c) throw new MemoryModalError("access");
    await rpc.connect();
    c.signal.throwIfAborted();
    const response = await rpc.request(
      "opencraft/personal-assistant/memory",
      { ...p, botId: binding.botId, assignmentId: binding.assignmentId },
      c.signal,
    );
    if (response.action === "error") throw new MemoryModalError(response.code);
    return response;
  }

  async function load(more = false, options = criteria.current, restore = false) {
    const c = life.current;
    if (!c) return;
    const epoch = ++listEpoch.current;
    setLoading(true);
    setError("");
    if (!more) {
      criteria.current = options;
      clearDetails();
      setNotice("");
      setNext(null);
    }
    try {
      const res = await call(
        options.mode === "facts"
          ? {
              action: "list",
              query: options.query,
              ...(options.kind === "all" ? {} : { kind: options.kind as "profile" | "log" }),
              ...(more && next ? { after: next } : {}),
            }
          : { action: "documents", ...(more && next ? { after: next } : {}) },
      );
      if (c.signal.aborted || epoch !== listEpoch.current) return;
      if (res.action !== "list" && res.action !== "documents") throw new MemoryModalError("error");
      if (res.action === "list") setRows((old) => (more ? [...old, ...res.items] : res.items));
      else setDocs((old) => (more ? [...old, ...res.items] : res.items));
      setTotal(res.total);
      setNext(res.next);
      version.current = res.version;
      setWritable(res.writable);
      setNewer(false);
      connected.current = true;
      setLoaded(true);
      setSuspended(false);
      const saved = restore ? (draftRef.current ?? memoryDraft(rpc, binding)) : null;
      if (saved) {
        const entry = await call({ action: "entry", key: saved.base.key });
        if (c.signal.aborted || epoch !== listEpoch.current) return;
        if (entry.action !== "entry") throw new MemoryModalError("error");
        storeDraft(saved);
        setSelected(saved.base);
        setNotice(f("restored"));
        setRemoved(!entry.item);
        if (entry.item && entry.item.revision !== saved.base.revision) {
          setLatestItem(entry.item);
          setError("conflict");
        }
      }
    } catch (err) {
      if (!c.signal.aborted && epoch === listEpoch.current) fail(err);
    } finally {
      if (!c.signal.aborted && epoch === listEpoch.current) setLoading(false);
    }
  }

  useEffect(() => {
    const c = new AbortController();
    life.current = c;
    discarded.current = false;
    void load(false, criteria.current, true);
    const off = rpc.onDisconnect(() => {
      if (c.signal.aborted) return;
      listEpoch.current++;
      detailEpoch.current++;
      connected.current = false;
      clearMemoryDrafts(rpc);
      setRows([]);
      setDocs([]);
      clearDetails();
      setLoaded(false);
      setSuspended(true);
      setWritable(false);
      setLoading(false);
      setError("error");
    });
    return () => {
      const d = draftRef.current;
      if (connected.current && !discarded.current && d && d.value !== d.base.value) {
        memoryDraft(rpc, binding, d);
      }
      c.abort();
      off();
      life.current = null;
      listEpoch.current++;
      detailEpoch.current++;
    };
  }, [rpc, binding.botId, binding.assignmentId]);

  async function readDetail(action: "file" | "sources", path?: string, more = false) {
    if (busy || !life.current) return;
    const c = life.current;
    const epoch = ++detailEpoch.current;
    setBusy(true);
    setError("");
    try {
      const res = await call(
        action === "sources"
          ? { action, key: selected!.key }
          : {
              action,
              path: path ?? selected?.document?.path ?? "profile.md",
              ...(more && file && file.nextOffset !== null ? { offset: file.nextOffset, version: file.version } : {}),
            },
      );
      if (c.signal.aborted || epoch !== detailEpoch.current) return;
      if (res.action === "file") setFile((old) => (more && old ? { ...res, content: old.content + res.content } : res));
      else if (res.action === "sources") setSource(res);
      else throw new MemoryModalError("error");
    } catch (err) {
      if (!c.signal.aborted && epoch === detailEpoch.current) fail(err);
    } finally {
      if (!c.signal.aborted && epoch === detailEpoch.current) setBusy(false);
    }
  }

  async function readLatest() {
    const d = draftRef.current;
    if (!d || busy || !life.current) return;
    const c = life.current;
    const epoch = ++detailEpoch.current;
    setBusy(true);
    try {
      const res = await call({ action: "entry", key: d.base.key });
      if (c.signal.aborted || epoch !== detailEpoch.current) return;
      if (res.action !== "entry") throw new MemoryModalError("error");
      setRemoved(!res.item);
      setLatestItem(res.item);
      setWritable(res.writable);
      setError(res.item ? "conflict" : "entry_missing");
    } catch (err) {
      if (!c.signal.aborted && epoch === detailEpoch.current) fail(err);
    } finally {
      if (!c.signal.aborted && epoch === detailEpoch.current) setBusy(false);
    }
  }

  async function mutate(action: "set" | "forget") {
    const item = action === "set" ? draftRef.current?.base : selected;
    if (!item || mutationBusy.current || !writable || removed || latestItem || !life.current) return;
    const c = life.current;
    const value = draftRef.current?.value.trim();
    const signature = JSON.stringify([item.key, item.revision, action, action === "set" ? value : null]);
    let req = draftRef.current?.pending ?? mutationRequest.current;
    if (!req || req.signature !== signature) req = { signature, requestId: crypto.randomUUID() };
    mutationRequest.current = req;
    if (draftRef.current) storeDraft({ ...draftRef.current, pending: req });
    mutationBusy.current = true;
    setSaving(true);
    setError("");
    try {
      const res = await call({
        action,
        key: item.key,
        expectedRevision: item.revision,
        requestId: req.requestId,
        ...(action === "set" ? { value } : {}),
      });
      if (c.signal.aborted) return;
      if (res.action !== action) throw new MemoryModalError("uncertain");
      mutationRequest.current = null;
      storeDraft(null);
      clearDetails();
      await load();
      if (!c.signal.aborted) setNotice(f(action === "set" ? "saved" : "forgotten"));
    } catch (err) {
      if (!c.signal.aborted) fail(err, true);
    } finally {
      mutationBusy.current = false;
      if (!c.signal.aborted) setSaving(false);
    }
  }

  function tryClose() {
    if (mutationBusy.current) return;
    if (allowDiscard()) onClose();
  }

  const originText = (r: AssistantMemoryItem) =>
    f(r.origin === "automatic" ? "automatic" : r.origin === "explicit" ? "explicit" : "unknown");

  const valdiRows: ValdiMemoryRowItem[] =
    mode === "facts"
      ? rows.map((r) => ({
          id: r.key,
          kindBadge: f(r.kind),
          title: r.value,
          subtitle:
            originText(r) +
            (r.updatedAt > 0
              ? " · " + intl.formatDate(r.updatedAt, { year: "numeric", month: "short", day: "numeric" })
              : ""),
          selected: selected?.key === r.key,
          disabled: saving || loading,
        }))
      : docs.map((d) => ({
          id: d.path,
          kindBadge: f(d.path === "profile.md" ? "profileDocument" : "logDocument"),
          title: d.path,
          subtitle: f("fileCount", { count: d.facts, characters: d.characters }),
          selected: file?.path === d.path,
          disabled: loading || busy,
        }));

  const shownCount = mode === "facts" ? rows.length : docs.length;
  const countText =
    loaded && !suspended
      ? `${mode === "facts" ? f("order") : f("documents")} · ${f(shownCount === total ? "total" : "count", { shown: shownCount, total })}`
      : undefined;

  const sourceItems: ValdiMemorySourceItem[] | undefined = source
    ? source.sources.map((s) => ({
        id: s.id,
        text: s.unavailable ? f("sourceMissing") : (s.text ?? ""),
        metaText: `${s.at ? intl.formatDate(s.at) + " · " : ""}${s.id}${s.truncated ? " …" : ""}`,
      }))
    : undefined;

  const modalTitle = `${displayName} · ${f("title")}`;

  return (
    <ValdiModalHost title={modalTitle} size="wide" busy={saving} onClose={tryClose}>
      <ValdiSurface
        component={AssistantMemoryModalSurface}
        style={{ width: "100%" }}
        viewModel={{
          touch,
          title: modalTitle,
          privacyHint,
          closeLabel,
          mode,
          factsTabLabel: f("facts"),
          documentsTabLabel: f("documents"),
          searchPlaceholder: f("search"),
          clearSearchLabel: intl.formatMessage({ id: "settings.remoteAccess.clearInput", defaultMessage: "Clear" }),
          searchQuery: query,
          kindLabel: f("all"),
          kindValue: kind,
          kindOptions: [
            { id: "all", title: f("all") },
            { id: "profile", title: f("profile") },
            { id: "log", title: f("log") },
          ],
          refreshLabel: f("refresh"),
          refreshing: loading,
          offlineHint: loaded && !writable ? f("offline") : undefined,
          newerText: newer ? f("newer") : undefined,
          noticeText: notice || undefined,
          errorText: error ? f(error in memoryLabels ? (error as keyof typeof memoryLabels) : "error") : undefined,
          retryLabel: f("refresh"),
          countText,
          loading,
          emptyText: f(mode === "facts" ? "empty" : "noDocuments"),
          rows: suspended ? [] : valdiRows,
          loadMoreLabel: f("more"),
          hasMore: Boolean(next),
          detailOpen: !suspended && Boolean(selected || file),
          backLabel: f("back"),
          ...(selected
            ? {
                detailHeading: f(removed || latestItem ? "previousValue" : "effective"),
                detailValue: selected.value,
                detailMeta: `${originText(selected)} · v${selected.revision}`,
                originalActionLabel: f("original"),
                sourcesActionLabel: f("sources"),
                correctActionLabel: f("correct"),
                forgetActionLabel: f("forget"),
              }
            : {}),
          writable,
          saving,
          ...(draft
            ? {
                draftValue: draft.value,
                missingDraftError: removed ? f("missing") : undefined,
                ...(latestItem
                  ? {
                      latestCompareTitle: f("latestValue"),
                      latestCompareValue: `${latestItem.value} (v${latestItem.revision})`,
                      latestCompareHint: f("compare"),
                      adoptLatestLabel: f("adopt"),
                    }
                  : {}),
                saveCorrectionLabel: f("save"),
                saveCorrectionDisabled:
                  saving || !writable || !draft.value.trim() || !dirty || Boolean(latestItem) || removed,
                readLatestLabel: f("latest"),
                cancelEditLabel: f("cancel"),
              }
            : {}),
          ...(confirmForget
            ? {
                confirmForgetPrompt: f("forgetAbout"),
                confirmForgetLabel: f("confirm"),
                cancelEditLabel: f("cancel"),
              }
            : {}),
          ...(file
            ? {
                documentHeading: f("original"),
                documentMeta: `${file.path} · ${f("rawAbout")}`,
                documentContent: file.content,
                ...(file.nextOffset !== null ? { documentMoreLabel: f("moreText") } : {}),
              }
            : {}),
          ...(source
            ? {
                sourcesHeading: f("sources"),
                sourcesHint:
                  source.item.origin === "explicit"
                    ? f(source.sources.length ? "originalEvidence" : "manualEvidence")
                    : !source.sources.length
                      ? f("unknown")
                      : undefined,
                sources: sourceItems,
              }
            : {}),
          onModeChange: (nextMode) => {
            if (nextMode === mode || !allowDiscard()) return;
            setMode(nextMode);
            void load(false, { mode: nextMode, query: query.trim(), kind });
          },
          onSearchChange: setQuery,
          onSubmitSearch: () => {
            if (!allowDiscard()) return;
            void load(false, { mode, query: query.trim(), kind });
          },
          onKindChange: (nextKind) => {
            if (!allowDiscard()) return;
            setKind(nextKind);
            void load(false, { mode, query: query.trim(), kind: nextKind });
          },
          onRefresh: () => {
            if (!allowDiscard()) return;
            void load(false, { mode, query: query.trim(), kind });
          },
          onSelectRow: (id) => {
            if (mode === "facts") {
              const found = rows.find((r) => r.key === id);
              if (!found || found.key === selected?.key || !allowDiscard()) return;
              clearDetails();
              setSelected(found);
              setNotice("");
              setError("");
            } else {
              clearDetails();
              void readDetail("file", id);
            }
          },
          onLoadMore: () => void load(true),
          onBackToList: () => {
            if (allowDiscard()) clearDetails();
          },
          onReadOriginal: () => void readDetail("file"),
          onReadSources: () => void readDetail("sources"),
          onStartCorrect: () => {
            if (!selected || draft) return;
            storeDraft({ base: selected, value: selected.value });
            setConfirmForget(false);
          },
          onStartForget: () => {
            if (!allowDiscard()) return;
            setConfirmForget(true);
          },
          onChangeDraft: (val) => {
            if (!draft) return;
            discarded.current = false;
            storeDraft({ ...draft, value: val, pending: undefined });
          },
          onAdoptLatest: () => {
            if (!draft || !latestItem) return;
            storeDraft({ ...draft, base: latestItem, pending: undefined });
            setSelected(latestItem);
            setLatestItem(null);
            setError("");
            setNewer(false);
          },
          onSaveCorrection: () => void mutate("set"),
          onReadLatest: () => void readLatest(),
          onCancelDraft: () => {
            if (allowDiscard()) {
              setLatestItem(null);
              setRemoved(false);
              setError("");
            }
          },
          onConfirmForget: () => void mutate("forget"),
          onCancelForget: () => setConfirmForget(false),
          onLoadMoreDocument: () => {
            if (file) void readDetail("file", file.path, true);
          },
          onClose: tryClose,
        }}
      />
    </ValdiModalHost>
  );
}
