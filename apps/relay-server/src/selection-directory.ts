import { createHash } from "node:crypto";
import type { HubNetworkSnapshot, HubPeerView } from "@opencraft/hub-network";
import type { RelayRedis } from "./redis.js";

export interface SelectionServer {
  id: string;
  name: string;
  route: string;
}

export interface ServerObservation {
  server: SelectionServer;
  admission: "admitted" | "denied" | "unavailable";
}

type ServerLabel = Pick<SelectionServer, "id" | "name">;
type PublishedServer = ServerLabel & { origin: string };
type KnownServer = PublishedServer & { nextHop: string };
type DirectoryState = { revision: number; servers: KnownServer[] };

/** Remember labels for enrolled Hub origins across disconnects and relay replicas. */
export class SelectionDirectory {
  #memory: DirectoryState = { revision: -1, servers: [] };

  constructor(readonly redis?: Pick<RelayRedis, "read" | "evaluate">) {}

  async offlineHubs(snapshot: HubNetworkSnapshot, routes: readonly PublishedServer[]): Promise<ServerLabel[]> {
    const enrollment = new Map<string, HubPeerView[]>();
    for (const peer of snapshot.peers) {
      if (!peer.hubId) continue;
      for (const origin of peer.origins) {
        const peers = enrollment.get(origin);
        if (peers) peers.push(peer);
        else enrollment.set(origin, [peer]);
      }
    }
    const published = new Map(snapshot.routes.map((route) => [route.origin, route]));
    const activeHosts = new Set(routes.map((server) => new URL(server.origin).host));
    for (const { origin } of snapshot.routes) activeHosts.add(new URL(origin).host);
    const live = routes.flatMap((server) => {
      const route = published.get(server.origin);
      return route?.hubId === server.id && enrollment.get(server.origin)?.some((peer) => peer.hubId === route.nextHop)
        ? [{ ...server, nextHop: route.nextHop }]
        : [];
    });
    const known = await this.#remember(snapshot.revision, live, enrollment).catch(() => new Map<string, KnownServer>());
    const usedIds = new Set(routes.map((server) => server.id));
    const offline: ServerLabel[] = [];
    for (const [origin, peers] of enrollment) {
      const url = new URL(origin);
      if (activeHosts.has(url.host)) continue;
      const direct = peers.find((peer) => !peer.allowTransit && peer.origins.length === 1);
      const previous = known.get(origin);
      const id = direct?.hubId ?? previous?.id;
      if (id && usedIds.has(id)) continue;
      const name = direct?.name.trim() || previous?.name || url.hostname;
      const rowId = id ?? "offline:" + createHash("sha256").update(origin).digest("hex");
      usedIds.add(rowId);
      offline.push({ id: rowId, name });
    }
    return offline;
  }

  async #remember(revision: number, live: KnownServer[], enrollment: ReadonlyMap<string, HubPeerView[]>) {
    const key = "selection-directory";
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = this.redis ? await this.redis.read(key) : null;
      const stored: DirectoryState | KnownServer[] = raw ? JSON.parse(raw) : this.#memory;
      const previous = Array.isArray(stored) ? { revision: -1, servers: stored } : stored;
      const next = new Map(
        previous.servers
          .filter((server) =>
            enrollment
              .get(server.origin)
              ?.some((peer) => peer.hubId === server.nextHop && (peer.allowTransit || server.id === peer.hubId)),
          )
          .map((server) => [server.origin, server]),
      );
      // A delayed request can still hold a snapshot from before an enrollment change.
      if (previous.revision > revision) return next;
      for (const server of live) next.set(server.origin, server);
      const state: DirectoryState = { revision, servers: [...next.values()] };
      if (!this.redis) {
        this.#memory = state;
        return next;
      }
      const encoded = JSON.stringify(state);
      if (encoded === raw) return next;
      const written = await this.redis.evaluate(
        "local current=redis.call('GET',KEYS[1]) or ''; if current~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1",
        [key],
        [raw ?? "", encoded],
      );
      if (written === 1) return next;
    }
    return new Map<string, KnownServer>();
  }
}
