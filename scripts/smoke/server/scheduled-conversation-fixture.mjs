import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function migrateLegacySchedules(candidate, directory, action) {
  const { stdout } = await exec(process.execPath, [
    join(candidate, "runtime/automation-migrate.mjs"), directory, action,
  ]);
  return JSON.parse(stdout);
}

export async function waitFor(read, label, timeout = 40_000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    const observation = await read();
    if (observation.done) return observation.value;
    last = observation.value;
    await delay(200);
  } while (Date.now() < deadline);
  assert.fail(label + ": " + JSON.stringify(last));
}

export function userInputs(turn) {
  return turn.items
    .filter((item) => item.type === "userMessage")
    .flatMap((item) => item.content.filter((part) => part.type === "text").map((part) => part.text));
}

export async function startScheduledFixture(fixture, candidate, options = {}) {
  const { home, origin, actorId } = fixture;
  const hostKey = join(home, "fixture-host"),
    userKey = join(home, "fixture-user");
  for (const key of [hostKey, userKey]) await exec("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
  const hostPublic = (await readFile(hostKey + ".pub", "utf8")).trim();
  const userPublic = (await readFile(userKey + ".pub", "utf8")).trim();
  const sshConfig = join(home, "ingress.json"),
    cliSshConfig = join(home, "ssh.conf"),
    knownHosts = join(home, "known_hosts");
  const { hostname, port } = new URL(origin);
  await writeFile(sshConfig, JSON.stringify({ hostKeyFile: hostKey, authorizedKeys: { bootstrap: [hostPublic] } }), {
    mode: 0o600,
  });
  await writeFile(knownHosts, `[${hostname}]:${port} ${hostPublic}\n`, { mode: 0o600 });
  await writeFile(
    cliSshConfig,
    [
      "Host fixture",
      `  HostName ${hostname}`,
      `  Port ${port}`,
      "  User fixture",
      `  IdentityFile ${userKey}`,
      `  UserKnownHostsFile ${knownHosts}`,
      "  IdentitiesOnly yes",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  const startRelease = () => fixture.startCandidate(candidate, { ...options, sshConfig });
  await startRelease();
  const login = await fixture.login();
  assert.equal(login.actorId, actorId);
  const browser = login.browser;
  const key = await browser.call("/__opencraft_ssh_keys", {
    name: "Smoke test",
    publicKey: userPublic,
    expectedActorId: actorId,
  });
  assert.equal(key.status, 201, await key.clone().text());
  const env = { PATH: process.env.PATH, HOME: home, OPENCRAFT_CONFIG: join(home, "connections.json") };
  async function cli(...args) {
    try {
      const { stdout } = await exec(
        process.execPath,
        [join(candidate, "runtime/opencraft-cli.mjs"), ...args, "--json"],
        { env, timeout: 30_000 },
      );
      const reply = JSON.parse(stdout);
      assert.equal(reply.ok, true);
      return reply.data;
    } catch (error) {
      throw new Error(`CLI ${args.slice(0, 2).join(" ")} failed: ${error.stdout ?? error.message}`, { cause: error });
    }
  }
  const connection = await cli(
    "connection",
    "add",
    "isolated",
    "--ssh",
    "fixture",
    "--ssh-config",
    cliSshConfig,
    "--default",
  );
  assert.equal(connection.actor.id, actorId);
  return { browser, cli, startRelease };
}
