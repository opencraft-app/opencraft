import { DEFAULT_SERVER_SPACE, type ServerSpaceDirectory } from "@opencraft/appserver-protocol/server-spaces";
import type { SidebarThread } from "../components/sidebar";

type ThreadIdentity = Pick<SidebarThread, "id" | "engineServerId" | "serverOrigin" | "connectionHostId">;

export function filterThreadsByServerSpace<T extends ThreadIdentity>(
  threads: readonly T[],
  directory: ServerSpaceDirectory,
  selected: string,
  hostId: string,
): T[] {
  return threads.filter((thread) => {
    const assignment = directory.assignments.find((candidate) => {
      if (candidate.threadId !== thread.id) return false;
      if (thread.engineServerId !== undefined) return candidate.engineServerId === thread.engineServerId;
      return (
        candidate.engineServerId === thread.serverOrigin.serverId ||
        candidate.engineServerId === thread.connectionHostId ||
        (candidate.engineServerId === "local" && thread.connectionHostId === hostId)
      );
    });
    return (assignment?.spaceId ?? DEFAULT_SERVER_SPACE) === selected;
  });
}
