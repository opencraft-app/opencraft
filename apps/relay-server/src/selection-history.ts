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

type Latest = { id: string; name: string | null; checkedAt: number };
const historyLifetime = 7 * 24 * 60 * 60 * 1000;
const denialLifetime = 120_000;
const expiresAt = (server: Latest) => server.checkedAt + (server.name === null ? denialLifetime : historyLifetime);

/** Presentation history for one verified identity. It is never a routing input. */
export class SelectionHistory {
  readonly #memory = new Map<string, Latest[]>();

  constructor(readonly redis?: Pick<RelayRedis, "read" | "evaluate">) {}

  async observe(
    identity: string,
    checkedAt: number,
    observations: readonly ServerObservation[],
  ): Promise<Pick<SelectionServer, "id" | "name">[]> {
    const key = "selection-history:" + identity;
    const now = Date.now();
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = this.redis ? await this.redis.read(key) : null;
      const history: Latest[] = (raw ? JSON.parse(raw) : this.#memory.get(key)) ?? [];
      const servers = new Map(history.filter((server) => expiresAt(server) > now).map((server) => [server.id, server]));
      let changed = false;
      for (const { server, admission } of observations) {
        if (admission === "unavailable") continue;
        const latest = servers.get(server.id);
        if (latest && (latest.checkedAt > checkedAt || (latest.checkedAt === checkedAt && latest.name === null)))
          continue;
        servers.set(server.id, { id: server.id, name: admission === "admitted" ? server.name : null, checkedAt });
        changed = true;
      }
      const recent = [...servers.values()].sort((a, b) => b.checkedAt - a.checkedAt);
      const admitted = recent
        .flatMap((row) => (row.name === null ? [] : [{ id: row.id, name: row.name }]))
        .slice(0, 128);
      if (!changed) return admitted;
      const next = [
        ...recent.filter((row) => row.name !== null).slice(0, 128),
        ...recent.filter((row) => row.name === null).slice(0, 128),
      ];
      if (this.redis) {
        const retention = Math.max(1, ...next.map((row) => expiresAt(row) - now));
        // A concurrent replica may have settled a newer probe while this one was in flight.
        const stored = await this.redis.evaluate(
          "local current=redis.call('GET',KEYS[1]) or ''; if current~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2],'PX',ARGV[3]); return 1",
          [key],
          [raw ?? "", JSON.stringify(next), retention],
        );
        if (stored !== 1) continue;
      } else {
        this.#memory.delete(key);
        this.#memory.set(key, next);
        if (this.#memory.size > 4096) this.#memory.delete(this.#memory.keys().next().value!);
      }
      return admitted;
    }
    return [];
  }
}
