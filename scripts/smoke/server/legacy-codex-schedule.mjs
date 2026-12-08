// The controller uses public Headless routes. All persistence and execution
// belong to the release processes, including the scheduler and native Codex.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { permissionModeProfileId } from "@opencraft/appserver-protocol";
import { AuthBrowser, mockIssuer } from "../../../tests/support/human-auth-fixture.ts";
import { startFakeResponsesModel } from "../../../tests/fixtures/fake-responses-model.mjs";
import { reserveHeadlessSmokePort, startHeadlessSmokeProcess } from "./headless-smoke-process.mjs";

export const LEGACY_CODEX_REVISION = "e2bec5d4c1ecee7c4d35725655e8716511a907b1";
const originalPrompt = "Seed the legacy Codex schedule fixture";
const scheduledPrompt = "Deliver the scheduled Codex fixture message";
const hostId = "local-codex";
const modelId = "gpt-test";

async function until(read, label, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await read();
    if (result) return result;
    await delay(200);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

function startReleaseProgram(program, args, cwd, env) {
  const owner = startHeadlessSmokeProcess(process.execPath, [program, ...args], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let failure;
  const record = (chunk) => {
    output = (output + chunk).slice(-12_000);
  };
  owner.child.stdout.on("data", record);
  owner.child.stderr.on("data", record);
  owner.child.on("error", (error) => {
    failure = error;
  });
  return {
    deliveryDiagnostics() {
      return output.split("\n").filter(line => line.startsWith("[conversation-delivery]") || line.startsWith("[thread-orchestration]"));
    },
    async ready(read, label, timeout) {
      try {
        return await until(
          async () => {
            if (failure || owner.child.exitCode !== null || owner.child.signalCode !== null)
              throw new Error(`${label} exited before readiness`, { cause: failure });
            return read(output);
          },
          label,
          timeout,
        );
      } catch (error) {
        throw new Error(`${error.message}\n${output}`, { cause: error });
      }
    },
    async close() {
      await owner.close();
      assert.equal(owner.child.exitCode, 0, `${program} did not shut down cleanly\n${output}`);
    },
  };
}

export async function connect(origin, cookie, selectedHost = hostId) {
  const socket = new WebSocket(origin.replace(/^http/u, "ws") + "/apphost", {
    origin,
    headers: { cookie },
    handshakeTimeout: 5_000,
  });
  const leaseId = randomBytes(8).toString("hex");
  const frames = [];
  let id = 0;
  let failure;
  socket.on("error", (error) => {
    failure = error;
  });
  socket.on("message", (wire) => frames.push(JSON.parse(wire.toString())));
  const send = (frame) => socket.send(JSON.stringify(frame));
  const wait = (find, label) =>
    until(() => {
      if (failure || socket.readyState >= WebSocket.CLOSING)
        throw new Error(`AppHost closed during ${label}`, { cause: failure });
      return frames.find(find);
    }, label);
  try {
    await once(socket, "open");
    send({ type: "hello", protocolVersion: 2, rendererId: leaseId });
    await wait((frame) => frame.type === "ready", "AppHost hello");
    send({ type: "host/connect", requestId: "connect", hostId: selectedHost, leaseId });
    const attached = await wait((frame) => frame.requestId === "connect", "AppHost connection");
    assert.equal(attached.ok, true, JSON.stringify(attached.error));
    const { generation } = attached.result;
    async function request(method, params = {}) {
      const sequence = ++id;
      send({
        type: "host/send",
        requestId: `send-${sequence}`,
        hostId: selectedHost,
        leaseId,
        generation,
        frame: JSON.stringify({ jsonrpc: "2.0", id: sequence, method, params }),
      });
      const frame = await wait(
        (value) => value.type === "host/frame" && JSON.parse(value.frame).id === sequence,
        method,
      );
      const reply = JSON.parse(frame.frame);
      if (reply.error) {
        throw Object.assign(new Error(`${method}: ${reply.error.message}`), {
          code: reply.error.code,
          data: reply.error.data,
        });
      }
      return reply.result;
    }
    const initialized = await request("initialize", {
      clientInfo: { name: "legacy-codex-schedule-fixture", version: "1" },
      capabilities: { experimentalApi: true },
    });
    return { request, initialized, close: () => socket.terminate() };
  } catch (error) {
    socket.terminate();
    throw error;
  }
}

async function login(origin, issuer, lifetimeSeconds, owner, name) {
  const expiresAt = (Math.floor(Date.now() / 1000) + lifetimeSeconds) * 1000;
  issuer.setClaims({ exp: expiresAt / 1000, ...(name ? { name } : {}) });
  const browser = owner ?? new AuthBrowser(origin);
  const result = await browser.call(await browser.start(owner ? "link" : "login"));
  assert.equal(result.status, 303);
  assert.ok(browser.cookies.has("oc_human"), "OIDC did not establish a Human session");
  const identity = await browser.call("/__opencraft_actors/me");
  assert.equal(identity.status, 200, await identity.clone().text());
  const { actor } = await identity.json();
  assert.match(actor.id, /^human:\/\//u);
  return { actorId: actor.id, browser, expiresAt };
}

export async function readHistory(request, threadId) {
  try {
    const turns = [], seen = new Set();
    let cursor = null;
    do {
      const page = await request("thread/turns/list", { threadId, limit: 10, cursor, sortDirection: "desc", itemsView: "full" });
      turns.push(...page.data);
      cursor = page.nextCursor ?? null;
      if (cursor !== null) {
        assert.ok(!seen.has(cursor), "History cursor must advance");
        seen.add(cursor);
      }
    } while (cursor !== null && turns.length < 20);
    return turns;
  } catch (error) {
    if (error?.data?.code === "HISTORY_READ_UNAVAILABLE" && error.data.retryable === true) return undefined;
    throw error;
  }
}

export async function seedLegacyCodexSchedule(request, { expiresAt, workspace, explicitPermission = false }) {
  const models = await request("model/list");
  const model = models.data.find((entry) => entry.model === `configured/schedule-fixture/${modelId}`);
  assert.ok(
    model,
    `The deterministic model must be available through Codex: ${JSON.stringify(models.data.map((entry) => entry.model))}`,
  );
  const permission = explicitPermission ? { permissions: permissionModeProfileId("read-only") } : {};
  const { thread } = await request("thread/start", { cwd: workspace, model: model.model, ...permission });
  assert.match(thread.id, /^bridge:codex:/u);
  const { turn } = await request("turn/start", {
    threadId: thread.id,
    clientUserMessageId: "legacy-schedule-originating-input",
    input: [{ type: "text", text: originalPrompt, text_elements: [] }],
  });
  const turns = await until(async () => {
    const rows = await readHistory(request, thread.id);
    if (!rows) return undefined;
    const original = rows.find((row) => row.id === turn.id);
    if (original?.status === "failed" || original?.status === "interrupted")
      throw new Error(`Original turn ${original.status}: ${JSON.stringify(original.error)}`);
    return original?.status === "completed" ? rows : undefined;
  }, "the original native turn");
  assert.equal(turns.length, 1);
  assert.ok(turns[0].items.some((item) => item.type === "agentMessage" && item.text === `echo: ${originalPrompt}`));
  const firstDueAt = Date.now() + 2_000;
  const dueAt = firstDueAt + 60_000;
  assert.ok(firstDueAt < expiresAt && expiresAt < dueAt, "The Human authorization must expire between occurrences");
  const saved = await request("opencraft/schedules/save", {
    threadId: thread.id,
    expectedRevision: 0,
    prompt: scheduledPrompt,
    nextRunAt: firstDueAt,
    intervalMinutes: 1,
    timeZone: "UTC",
    ...permission,
    window: { startAt: null, endAt: dueAt + 5 * 60_000, weekdays: [0, 1, 2, 3, 4, 5, 6] },
  });
  assert.equal(saved.schedule.status, "active");
  assert.ok(saved.schedule.createdBy, "The schedule must have a Human creator");
  assert.equal(saved.schedule.nextRunAt, firstDueAt);
  assert.deepEqual(saved.runs, []);
  return {
    threadId: thread.id,
    originalTurnId: turn.id,
    scheduleId: saved.schedule.id,
    firstDueAt,
    dueAt,
    scheduledPrompt,
  };
}

async function seedPausedPiSchedule(origin, browser, workspace) {
  const host = await connect(origin, browser.cookie, "opencraft-server");
  try {
    const { data } = await host.request("model/list");
    const model = data.find((entry) => entry.model?.startsWith("pi:") && entry.model.endsWith(modelId));
    assert.ok(model, "The deterministic model must be available through Pi");
    const { thread } = await host.request("thread/start", { cwd: workspace, model: model.model });
    assert.match(thread.id, /^pi_/u);
    const saved = await host.request("opencraft/schedules/save", {
      threadId: thread.id,
      expectedRevision: 0,
      prompt: "Preserve the paused Pi automation",
      nextRunAt: Date.now() + 5 * 60_000,
      intervalMinutes: null,
      timeZone: "Asia/Shanghai",
    });
    const paused = await host.request("opencraft/schedules/action", {
      threadId: thread.id, expectedRevision: saved.schedule.revision, action: "pause",
    });
    assert.equal(paused.schedule.status, "paused");
    assert.deepEqual(paused.runs, []);
    return paused.schedule;
  } finally {
    host.close();
  }
}

async function observeOccurrence(request, seed, scheduledAt) {
  const run = await until(async () => {
    const view = await request("opencraft/schedules/read", { threadId: seed.threadId });
    const due = view.runs.find((row) => row.scheduledAt === scheduledAt);
    return due && !["waiting", "submitting", "running"].includes(due.state) ? due : undefined;
  }, "the naturally due schedule occurrence");
  assert.equal(run.scheduleId, seed.scheduleId);
  assert.ok(Date.now() >= scheduledAt);
  return run;
}

export function assertScheduledTurnDelivered(observation) {
  assert.deepEqual(
    { state: observation.state, newTurns: observation.newTurns },
    { state: "completed", newTurns: 1 },
    "A due occurrence must complete and append one native turn to the original conversation",
  );
}

// The callback runs after all release owners have stopped. It can open the
// same data directory for an offline import and run another release against
// the same model and identity endpoints. The fixture owns temporary cleanup.
export async function withLegacyCodexSchedule(releaseDirectory, use, { seedPausedPi = false, seedCodexPermission = false } = {}) {
  // The release's native-history subprocess resolves python3 through PATH.
  // Select it from the caller's toolchain without carrying the rest of its environment.
  const python = execFileSync(
    "python3",
    [
      "-c",
      'import sqlite3, sys; assert hasattr(sqlite3.Connection, "blobopen"), "Python 3.11+ is required"; print(sys.executable)',
    ],
    { encoding: "utf8", timeout: 5_000 },
  ).trim();
  let release = await realpath(releaseDirectory);
  const provenance = JSON.parse(await readFile(join(release, "release/provenance.json"), "utf8"));
  assert.equal(provenance.sourceRevision, LEGACY_CODEX_REVISION);
  const root = await realpath(await mkdtemp(join(tmpdir(), "oc764-")));
  const processes = [];
  let issuer, model, client, gateway;
  const listeners = [];
  async function stopRelease(verifyExit = false) {
    client?.close();
    client = undefined;
    // Flush Gateway-owned state before retiring native execution and the account Core.
    const owners = processes.splice(0).reverse();
    const gatewayIndex = owners.indexOf(gateway);
    if (gatewayIndex >= 0) owners.unshift(...owners.splice(gatewayIndex, 1));
    gateway = undefined;
    let stopFailure;
    for (const owner of owners) {
      try {
        await owner.close();
      } catch (error) {
        stopFailure ??= error;
      }
    }
    if (stopFailure && verifyExit) throw stopFailure;
  }
  try {
    issuer = await mockIssuer();
    const requests = [];
    const gates = new Map();
    const holdReply = (prompt, { includes = false } = {}) => {
      const requested = Promise.withResolvers(), released = Promise.withResolvers();
      const release = () => { gates.delete(prompt); released.resolve(); };
      gates.set(prompt, { requested, released, release, includes });
      return { requested: requested.promise, release };
    };
    model = await startFakeResponsesModel({
      onRequest: (entry) => requests.push(entry),
      async beforeReply({ title, text }) {
        if (title) return;
        const gate = gates.get(text) ?? [...gates].find(([prompt, gate]) => gate.includes && text.includes(prompt))?.[1];
        if (gate) { gate.requested.resolve(); await gate.released.promise; }
      },
    });
    const dataDirectory = join(root, "data");
    const workspace = join(root, "work");
    const home = join(root, "home");
    const codexDirectory = join(dataDirectory, "codex");
    const modelDirectory = join(dataDirectory, "models");
    for (const directory of [workspace, home, codexDirectory, modelDirectory])
      await mkdir(directory, { recursive: true, mode: 0o700 });
    const json = (path, value) => writeFile(path, JSON.stringify(value), { mode: 0o600 });
    const gatewayPort = await reserveHeadlessSmokePort();
    listeners.push(gatewayPort);
    const proxyPort = await reserveHeadlessSmokePort();
    listeners.push(proxyPort);
    const origin = `http://127.0.0.1:${gatewayPort.port}`;
    const authConfig = join(root, "auth.json");
    const setupTokenFile = join(root, "setup.json");
    const proof = randomBytes(32).toString("base64url");
    const headlessConfig = join(root, "headless.json");
    const launchConfig = join(root, "launch.json");
    const issuerFile = join(dataDirectory, "issuer.json");
    const tokenFile = join(root, "core.token");
    const dshDescriptor = join(root, "dsh-descriptor.json");
    const dshConfig = join(root, "dsh.json");
    let dshExecutable;
    const piConfig = join(root, "pi.json");
    const piDescriptor = join(root, "pi-descriptor.json");
    const coreEndpoint = join(root, "core.sock");
    const appEndpoint = join(root, "app.sock");
    const codexExecutable = () => join(release, "full/codex/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex");
    const executable = codexExecutable();
    await access(executable);
    await json(setupTokenFile, { token: proof });
    await json(authConfig, {
      origin,
      local: true,
      setupTokenFile,
      oidc: [
        {
          id: "enterprise",
          label: "Schedule fixture",
          issuer: issuer.origin,
          clientId: "fixture-client",
          clientSecret: "fixture-client-secret",
        },
      ],
    });
    const configureGateway = (extra = []) => json(headlessConfig, {
      argv: [
        "--host",
        "127.0.0.1",
        "--port",
        String(gatewayPort.port),
        "--data-dir",
        dataDirectory,
        "--engines",
        dshExecutable ? "pi,dsh" : "pi",
        "--default-engine",
        "pi",
        "--human-auth-config",
        authConfig,
        ...extra,
      ],
    });
    await configureGateway();
    await writeFile(tokenFile, randomBytes(48).toString("base64url"), { mode: 0o600 });
    await json(join(modelDirectory, "models.json"), {
      schemaVersion: 1,
      revision: 0,
      defaultModel: null,
      providers: [
        {
          id: "schedule-fixture",
          name: "Schedule fixture",
          enabled: true,
          protocol: "openai-responses",
          baseUrl: model.url + "/v1",
          authentication: "none",
          credentialRef: null,
          models: [{ id: modelId, enabled: true, contextWindow: 8192, maxTokens: 1024 }],
        },
      ],
    });
    const env = {
      PATH: `${dirname(process.execPath)}:${dirname(python)}:/usr/local/bin:/usr/bin:/bin`,
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local/share"),
      GIT_CONFIG_NOSYSTEM: "1",
      HTTP_PROXY: "http://127.0.0.1:1",
      HTTPS_PROXY: "http://127.0.0.1:1",
      ALL_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "127.0.0.1,localhost",
      NODE_USE_ENV_PROXY: "1",
    };
    const launch = (program, args, extra = {}) => {
      const owner = startReleaseProgram(join(release, program), args, workspace, { ...env, ...extra });
      processes.push(owner);
      return owner;
    };
    const shared = () => [
      "--token-file",
      tokenFile,
      "--data-directory",
      codexDirectory,
      "--runtime-directory",
      workspace,
      "--codex-executable",
      codexExecutable(),
    ];
    const startCore = async () => {
      const core = launch("full/core/main.cjs", [
        "--endpoint",
        coreEndpoint,
        "--app-server-endpoint",
        appEndpoint,
        "--proxy-port",
        String(proxyPort.port),
        "--native-codex-home-directory",
        join(home, ".codex"),
        ...shared(),
      ]);
      await core.ready((output) => output.includes("codex-accounts-listening"), "Codex account Core");
    };
    await proxyPort.release();
    await startCore();
    const startPi = async (options = {}) => {
      await json(piConfig, {
        descriptorPath: piDescriptor,
        dataDirectory,
        runtimeDirectory: workspace,
        engines: dshExecutable ? ["pi", "dsh"] : ["pi"],
        ...(dshExecutable ? { dshDescriptorPath: dshDescriptor } : {}),
        defaultEngine: "pi",
        executionContext: "assets",
        ...options,
      });
      const pi = launch("execution/engine-host.mjs", [], { OPENCRAFT_ENGINE_HOST_CONFIG: piConfig });
      await pi.ready((output) => output.includes("Independent execution Host ready"), "independent Pi host");
      return pi;
    };
    const startApp = async (args = []) => {
      const app = launch("full/core/app-server.cjs", [
        "--endpoint",
        appEndpoint,
        "--core-endpoint",
        coreEndpoint,
        ...args,
        ...shared(),
      ]);
      await app.ready((output) => output.includes("codex-app-server-ready"), "native Codex AppServer", 60_000);
      return app;
    };
    async function startGateway() {
      gateway = launch("execution/gateway.mjs", [], {
        OPENCRAFT_HEADLESS_CONFIG: headlessConfig,
        OPENCRAFT_DAEMON_TOKEN_FILE: tokenFile,
        OPENCRAFT_ENGINE_HOST_DESCRIPTOR: piDescriptor,
        OPENCRAFT_CODEX_CORE_ENDPOINT: coreEndpoint,
        OPENCRAFT_CODEX_EXECUTABLE: codexExecutable(),
        OPENCRAFT_DSH_EXECUTABLE: dshExecutable ?? join(root, "unused-dsh"),
        ...(dshExecutable ? { OPENCRAFT_DSH_HOST_DESCRIPTOR: dshDescriptor } : {}),
        OPENCRAFT_RUNTIME_DIRECTORY: workspace,
        OPENCRAFT_ENVIRONMENT_DELIVERY: "opaque",
        OPENCRAFT_ENVIRONMENT_ISSUER_FILE: issuerFile,
      });
      await gateway.ready((output) => output.includes(`[opencraft headless] ${origin}`), "Headless gateway", 60_000);
    }
    // On first boot the Gateway's vault publishes the issuer. The independent
    // owners then restart and pin it, as they do under the deployment supervisor.
    const initialPi = await startPi();
    const initialApp = await startApp();
    await gatewayPort.release();
    await startGateway();
    await access(issuerFile);
    for (const owner of [gateway, initialApp, initialPi]) {
      await owner.close();
      const index = processes.indexOf(owner);
      if (index >= 0) processes.splice(index, 1);
    }
    gateway = undefined;
    const machineId = (await readFile(join(dataDirectory, "machine-id"), "utf8")).trim();
    const configureApp = () => json(launchConfig, {
      environmentIssuerFile: issuerFile,
      instance: `server:${machineId}:codex`,
      directory: dataDirectory,
      admissionWorkerFile: join(release, "runtime/execution-admission-worker.mjs"),
    });
    const startPinnedOwners = async () => {
      await configureApp();
      if (dshExecutable) {
        await json(dshConfig, {
          descriptorPath: dshDescriptor, dataDirectory: join(dataDirectory, "agent"), runtimeDirectory: workspace,
          projectlessWorkspaceDirectory: join(dataDirectory, "workspaces"), modelStorageDirectory: modelDirectory,
          skillsDirectory: join(dataDirectory, "skills"), executionContext: "assets", environmentIssuerFile: issuerFile,
          dshExecutable, dshCapabilityPlugin: join(release, "execution/dsh-capability-plugin.mjs"),
        });
        const dsh = launch("execution/dsh-host.mjs", [], { OPENCRAFT_DSH_HOST_CONFIG: dshConfig });
        await dsh.ready(output => output.includes("Independent OpenCraft DSH Host ready"), "independent DSH host", 60_000);
      }
      await startPi({ environmentIssuerFile: issuerFile });
      await startApp(["--environment-launch-config", launchConfig]);
      await startGateway();
    };
    const waitForCodex = async () => {
      const health = await until(async () => {
        const response = await fetch(origin + "/health", { signal: AbortSignal.timeout(5_000) });
        const state = await response.json();
        return state.hosts?.[hostId]?.state === "ready" && state.ok ? state : undefined;
      }, "Headless Codex health");
      assert.equal(health.core.environmentLaunchVersion, 1);
    };
    await startPinnedOwners();
    await waitForCodex();
    const owner = new AuthBrowser(origin);
    const setup = await owner.call("/__opencraft_account/setup", {
      proof,
      username: "fixture-owner",
      password: randomBytes(36).toString("base64url"),
      mode: "web",
    });
    assert.equal(setup.status, 200, await setup.clone().text());
    const first = await login(origin, issuer, 55, owner);
    const observer = await login(origin, issuer, 3600);
    assert.equal(observer.actorId, first.actorId);
    client = await connect(origin, observer.browser.cookie);
    const seeder = await connect(origin, first.browser.cookie);
    let seed;
    try {
      seed = await seedLegacyCodexSchedule(seeder.request, { expiresAt: first.expiresAt, workspace, explicitPermission: seedCodexPermission });
    } finally {
      // Observe both occurrences through the same session after the original
      // AppHost connection disconnects. Only the historical authorization expires.
      seeder.close();
    }
    const firstRun = await observeOccurrence(client.request, seed, seed.firstDueAt);
    assert.ok(
      firstRun.updatedAt < first.expiresAt,
      "The control occurrence must complete before authorization expires",
    );
    const priorTurns = await until(() => readHistory(client.request, seed.threadId), "history before expiry");
    assertScheduledTurnDelivered({ state: firstRun.state, newTurns: priorTurns.length - 1 });
    assert.ok(priorTurns.some((turn) => turn.id === firstRun.turnId && turn.status === "completed"));
    const scheduledRequests = () =>
      requests.filter((entry) => !entry.title && entry.text.includes(scheduledPrompt)).length;
    assert.equal(scheduledRequests(), 1);
    await delay(Math.max(0, first.expiresAt - Date.now() + 100));
    const expired = await first.browser.call("/__opencraft_actors/me");
    assert.equal(expired.status, 401, "The original message authorization must have expired");
    const run = await observeOccurrence(client.request, seed, seed.dueAt);
    const turns = await until(() => readHistory(client.request, seed.threadId), "history after expiry");
    const observation = { state: run.state, newTurns: turns.length - priorTurns.length };
    assert.deepEqual(observation, { state: "failed", newTurns: 0 });
    assert.deepEqual(
      turns.map((turn) => turn.id),
      priorTurns.map((turn) => turn.id),
    );
    assert.equal(run.turnId, null);
    assert.ok(requests.some((entry) => entry.text === originalPrompt));
    assert.equal(scheduledRequests(), 1, "The failed occurrence must not reach the model");
    const pausedPi = seedPausedPi ? await seedPausedPiSchedule(origin, observer.browser, workspace) : undefined;
    await stopRelease(true);
    return await use({
      pausedPi,
      dataDirectory,
      home,
      workspace,
      authConfig,
      origin,
      actorId: first.actorId,
      modelUrl: model.url,
      seed,
      firstRun,
      run,
      observation,
      serverId: `server:${machineId}:codex`,
      machineId,
      modelRequests: requests,
      holdReply,
      deliveryDiagnostics: () => gateway?.deliveryDiagnostics() ?? [],
      login: () => login(origin, issuer, 3600),
      async loginMember(subject, name) {
        issuer.setSubject(subject);
        try { return await login(origin, issuer, 3600, undefined, name); }
        finally { issuer.setSubject("person-one"); }
      },
      async startCandidate(candidateDirectory, { sshConfig, dsh, agentBridgeConfig } = {}) {
        dshExecutable = dsh;
        if (dshExecutable) {
          const path = join(modelDirectory, "models.json");
          const catalog = JSON.parse(await readFile(path, "utf8"));
          if (!catalog.providers.some(({ id }) => id === "native-schedule-fixture")) {
            catalog.providers.push({
              ...catalog.providers[0], id: "native-schedule-fixture", protocol: "openai-completions",
            });
          }
          catalog.defaultModel = { providerId: "native-schedule-fixture", modelId };
          await json(path, catalog);
        }
        release = await realpath(candidateDirectory);
        await configureGateway([
          "--access-control", "--access-member-provider", "oidc",
          ...(sshConfig ? ["--ssh-config", sshConfig] : []),
          ...(agentBridgeConfig ? ["--agent-bridge-config", agentBridgeConfig] : []),
        ]);
        await startCore();
        await startPinnedOwners();
        await waitForCodex();
      },
      stopCandidate: () => stopRelease(true),
      async restartGateway() {
        await gateway.close();
        processes.splice(processes.indexOf(gateway), 1);
        await startGateway();
        await waitForCodex();
      },
    });
  } finally {
    try {
      await stopRelease();
    } finally {
      await Promise.allSettled([model?.close(), issuer?.close(), ...listeners.map((listener) => listener.release())]);
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [release, mode] = process.argv.slice(2);
  assert.ok(
    release && (mode === undefined || mode === "--expect-delivery") && process.argv.length <= 4,
    "Usage: node --import tsx scripts/smoke/server/legacy-codex-schedule.mjs RELEASE_DIRECTORY [--expect-delivery]",
  );
  await withLegacyCodexSchedule(release, ({ firstRun, observation }) => {
    console.log(JSON.stringify({ revision: LEGACY_CODEX_REVISION, controlState: firstRun.state, ...observation }));
    if (mode === "--expect-delivery") assertScheduledTurnDelivered(observation);
    else assert.throws(() => assertScheduledTurnDelivered(observation), { code: "ERR_ASSERTION" });
  });
}
