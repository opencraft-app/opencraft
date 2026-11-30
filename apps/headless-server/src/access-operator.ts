import { chmod, lstat, mkdir, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import type { MemberRole } from "@opencraft/access-control";
import type { ActorStore } from "@opencraft/access-control/actors";
import { CommitFenceDenied } from "@opencraft/access-control/commit-fence";
import type { IdentityWrites } from "@opencraft/access-control/identity-writes";
import { decodeUtf8, HttpBodyTooLarge, jsonResponse } from "@opencraft/http-exchange";
import { serveNodeHttpExchange } from "@opencraft/http-exchange/node";
import { parsePrincipal } from "@opencraft/identity-core";

const operator = "local-access-operator";
export const accessOperatorSocket = (directory: string) => {
  const path = join(directory, "access-operator", "owner.sock");
  if (Buffer.byteLength(path) > (process.platform === "linux" ? 107 : 103))
    throw new Error("Instance access operator socket path is too long");
  return path;
};

type Change = {
  role: MemberRole;
  enabled: boolean;
  target: { actorId: string } | { provider: string; subject: string };
};

function parseChange(value: unknown): Change {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid membership change");
  const input = value as Record<string, unknown>;
  const { role, enabled } = input;
  if ((role !== "admin" && role !== "member") || typeof enabled !== "boolean")
    throw new Error("Invalid membership change");
  if (Object.hasOwn(input, "actorId")) {
    if (
      typeof input.actorId !== "string" ||
      input.actorId.length > 512 ||
      Object.keys(input).some((key) => !["actorId", "role", "enabled"].includes(key))
    )
      throw new Error("Invalid Actor target");
    return { role, enabled, target: { actorId: input.actorId } };
  }
  if (Object.keys(input).some((key) => !["provider", "subject", "role", "enabled"].includes(key)))
    throw new Error("Invalid binding target");
  const { provider, subject } = parsePrincipal({
    provider: input.provider,
    subject: input.subject,
    displayName: input.subject,
    expiresAt: 0,
  });
  return { role, enabled, target: { provider, subject } };
}

const send = (status: number, body: unknown) =>
  jsonResponse(status, body, [
    ["content-type", "application/json"],
    ["cache-control", "no-store"],
    ["connection", "close"],
  ]);

/** Called only while holding the installation's owner lock. There is no TCP listener. */
export async function startAccessOperator(
  directory: string,
  ports: {
    actors: Pick<ActorStore, "get" | "findHuman">;
    writes: Pick<IdentityWrites, "setMembership" | "setActorMembership">;
    listInstanceMemberships(): Promise<unknown>;
    readInstanceAccessAudit(): Promise<unknown>;
  },
) {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error("Instance access operator requires Unix permissions");
  const assertPrivateDirectory = async (path: string) => {
    const info = await lstat(path);
    if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o777) !== 0o700)
      throw new Error("Instance access operator requires a service-owned 0700 directory");
  };
  await assertPrivateDirectory(directory);
  const socketDirectory = join(directory, "access-operator");
  await mkdir(socketDirectory, { recursive: true, mode: 0o700 });
  await assertPrivateDirectory(socketDirectory);
  const socketPath = accessOperatorSocket(directory);
  try {
    const previous = await lstat(socketPath);
    if (!previous.isSocket() || previous.uid !== uid) throw new Error("Instance access operator path is occupied");
    // The previous owner left a socket pathname after an unclean exit.
    await unlink(socketPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const pending = new Set<Promise<unknown>>();
  const server = createServer(
    { headersTimeout: 5_000, requestTimeout: 10_000, connectionsCheckingInterval: 1_000 },
    (req, res) => {
      const task = serveNodeHttpExchange(req, res, async (request) => {
        if (request.clientAddress !== null) return send(403, { error: "local_operator_required" });
        try {
          if (request.method === "GET" && request.path === "/members")
            return send(200, await ports.listInstanceMemberships());
          if (request.method === "GET" && request.path === "/audit")
            return send(200, await ports.readInstanceAccessAudit());
          if (request.method !== "POST" || request.path !== "/members") return send(404, { error: "missing" });
          if (request.headers["content-type"] !== "application/json") return send(415, { error: "json_required" });
          let change: Change;
          try {
            change = parseChange(JSON.parse(decodeUtf8(await request.readBody(4096))));
          } catch (error) {
            return error instanceof HttpBodyTooLarge
              ? send(413, { error: "too_large" })
              : send(400, { error: "invalid_membership_change" });
          }
          const { target, role, enabled } = change;
          if ("actorId" in target) {
            const id = target.actorId;
            const human = () => ports.actors.get(id)?.kind === "human";
            if (!human()) return send(400, { error: "human_actor_required" });
            await ports.writes.setActorMembership(
              () => !request.signal.aborted && human(),
              id,
              role,
              enabled,
              operator,
            );
          } else {
            const actor = ports.actors.findHuman(target);
            if (actor && actor.kind !== "human") return send(400, { error: "human_actor_required" });
            const stillBound = () => {
              const current = ports.actors.findHuman(target);
              return !request.signal.aborted && (!current || current.kind === "human") && current?.id === actor?.id;
            };
            await ports.writes.setMembership(stillBound, target, role, enabled, operator, actor?.id ?? null);
          }
          return send(200, { ok: true });
        } catch (error) {
          if (error instanceof CommitFenceDenied) return send(409, { error: "membership_target_changed" });
          return send(503, { error: "membership_owner_unavailable" });
        }
      })
        .catch(() => res.destroy())
        .finally(() => pending.delete(task));
      pending.add(task);
    },
  );
  server.setTimeout(10_000, (socket) => socket.destroy());
  const close = async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await Promise.all(pending);
  };
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
  try {
    await chmod(socketPath, 0o600);
  } catch (error) {
    await close();
    throw error;
  }
  return { close };
}
