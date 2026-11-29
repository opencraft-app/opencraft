import type { ChannelSummary } from '@opencraft/appserver-protocol';

/** Presentation over the shared Inbox projection, never a second unread owner. */
export function recentGroups(groups: readonly ChannelSummary[]): ChannelSummary[] {
  return groups.filter(group => group.kind === 'group' && group.latestMessage && Number.isFinite(group.latestMessage.at))
    .sort((a,b) => b.latestMessage!.at-a.latestMessage!.at || a.id.localeCompare(b.id)).slice(0,3);
}

/** The Inbox stream: every group with a message, newest first. The assistant's
 * direct channel is pinned by the caller, so it is excluded here. */
export function inboxGroups(groups: readonly ChannelSummary[], pinnedId?: string | null): ChannelSummary[] {
  return groups.filter(group => group.kind === 'group' && group.id !== pinnedId && group.latestMessage && Number.isFinite(group.latestMessage.at))
    .sort((a,b) => b.latestMessage!.at-a.latestMessage!.at || a.id.localeCompare(b.id));
}

/**
 * Unified Inbox message list: includes active group chats (even newly created ones
 * before their first message) and direct conversations (`dm:`) with people or shared
 * bots, excluding channels already rendered as pinned personal/owned assistants.
 */
export function inboxConversations(
  channels: readonly ChannelSummary[],
  excludedChannelIds: ReadonlySet<string> = new Set(),
): ChannelSummary[] {
  return channels
    .filter(channel => {
      if (excludedChannelIds.has(channel.id)) return false;
      if (channel.listState?.hidden) return false;
      if (channel.kind === 'group') return channel.lifecycle?.state !== 'dissolved';
      return Boolean(channel.latestMessage && Number.isFinite(channel.latestMessage.at));
    })
    .sort((a, b) => {
      const aAt = a.latestMessage?.at ?? 0;
      const bAt = b.latestMessage?.at ?? 0;
      return bAt - aAt || a.id.localeCompare(b.id);
    });
}
