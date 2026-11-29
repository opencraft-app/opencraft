import { watch, type FSWatcher } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExecutionEngineClient } from "@opencraft/appserver-client";
import { permissionModeProfileId } from "@opencraft/appserver-protocol";
import { AcpEngine } from "@opencraft/plugin-acp-engine";
import { ConnectedAgentHistory } from "./connected-agent-history.js";
import type { PiEngine } from "@opencraft/plugin-pi-engine";
import { AgentProviderUsageService } from "./agent-provider-usage.js";
import type { BridgeEngineProvider } from "./bridge-engine-provider.js";
import type { AgentConversationUsage, AgentUsageSnapshot } from "@opencraft/appserver-protocol";
import {
  AgentOnboardingService,
  ONBOARDING_AGENT_ENGINES as ENGINE_BY_AGENT,
  readLocalCodexAuth,
  resolveExecutable,
  localAgentEnvironment,
  type OnboardingAgentId,
  type OnboardingSnapshot,
  type OnboardingDeps,
} from "./agent-onboarding.js";

type EngineId = "codex" | "cursor" | "claude-code" | "codebuddy" | "pi";
type ConnectedEngine = AcpEngine | PiEngine;
type Params = Record<string, unknown>;
interface ConnectedAgentModel {
  id: string;
  name: string;
  inputModalities?: ("text" | "image")[];
  serviceTiers: { id: string; name: string; description: string }[];
  supportedReasoningEfforts: { reasoningEffort: string; description: string }[];
  defaultReasoningEffort: string | null;
  isDefault?: boolean;
}

function parseConfiguredCodexModel(configToml: string): string | null {
  for (const rawLine of configToml.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[")) break;
    const match = /^model\s*=\s*["']([^"']+)["']/u.exec(line);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return null;
}

export async function readNativeCodexModelsCache(env: NodeJS.ProcessEnv, home: string): Promise<ConnectedAgentModel[]> {
  const codexHome = env.CODEX_HOME?.trim() || join(home, ".codex");
  try {
    const [cacheRaw, configRaw] = await Promise.all([
      readFile(join(codexHome, "models_cache.json"), "utf8"),
      readFile(join(codexHome, "config.toml"), "utf8").catch(() => ""),
    ]);
    if (cacheRaw.length > 4 * 1024 * 1024) return [];
    const parsed = JSON.parse(cacheRaw) as { models?: unknown };
    if (!Array.isArray(parsed.models)) return [];
    const configuredModel = parseConfiguredCodexModel(configRaw);
    const visible = parsed.models
      .filter((entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
      )
      .filter(
        (entry) =>
          typeof entry.slug === "string" &&
          entry.slug.trim().length > 0 &&
          (!entry.visibility || entry.visibility === "list"),
      )
      .sort((left, right) => {
        const lp = typeof left.priority === "number" ? left.priority : Number.MAX_SAFE_INTEGER;
        const rp = typeof right.priority === "number" ? right.priority : Number.MAX_SAFE_INTEGER;
        return lp - rp;
      });
    return visible.map((entry, index) => {
      const slug = String(entry.slug).trim();
      const name =
        typeof entry.display_name === "string" && entry.display_name.trim() ? entry.display_name.trim() : slug;
      const levels = Array.isArray(entry.supported_reasoning_levels)
        ? entry.supported_reasoning_levels.flatMap((item) => {
            if (!item || typeof item !== "object") return [];
            const level = item as { effort?: unknown; reasoningEffort?: unknown; description?: unknown };
            const effort =
              typeof level.effort === "string"
                ? level.effort
                : typeof level.reasoningEffort === "string"
                  ? level.reasoningEffort
                  : null;
            return effort
              ? [
                  {
                    reasoningEffort: effort,
                    description: typeof level.description === "string" ? level.description : "",
                  },
                ]
              : [];
          })
        : [];
      const speedTiers = Array.isArray(entry.additional_speed_tiers) ? entry.additional_speed_tiers : [];
      const rawServiceTiers = Array.isArray(entry.service_tiers) ? entry.service_tiers : [];
      const hasFast =
        speedTiers.includes("fast") ||
        rawServiceTiers.some(
          (tier) => tier === "fast" || (tier && typeof tier === "object" && (tier as { id?: unknown }).id === "fast"),
        );
      const modalities: ("text" | "image")[] =
        Array.isArray(entry.input_modalities) && entry.input_modalities.includes("image")
          ? ["text", "image"]
          : ["text"];
      return {
        id: `codex:${slug}`,
        name,
        inputModalities: modalities,
        supportedReasoningEfforts: levels,
        defaultReasoningEffort:
          typeof entry.default_reasoning_level === "string" ? entry.default_reasoning_level : null,
        serviceTiers: hasFast ? [{ id: "fast", name: "Fast", description: "Faster responses" }] : [],
        isDefault: configuredModel ? slug === configuredModel : index === 0,
      };
    });
  } catch {
    return [];
  }
}

const PLACEHOLDER = ":current";

export function connectedAgentModelId(agentId: OnboardingAgentId): string {
  return `${ENGINE_BY_AGENT[agentId]}${PLACEHOLDER}`;
}

export function connectedAgentEngineId(modelOrThread: string): EngineId | null {
  if (modelOrThread.startsWith("claude-code:") || modelOrThread.startsWith("claude_")) return "claude-code";
  if (modelOrThread.startsWith("cursor:") || modelOrThread.startsWith("cursor_")) return "cursor";
  if (modelOrThread.startsWith("codebuddy:") || modelOrThread.startsWith("codebuddy_")) return "codebuddy";
  if (modelOrThread.startsWith("pi:") || modelOrThread.startsWith("pi_")) return "pi";
  if (modelOrThread.startsWith("codex:") || modelOrThread.startsWith("codex_")) return "codex";
  return null;
}

const LABELS: Record<EngineId, string> = {
  codex: "Codex",
  cursor: "Cursor",
  "claude-code": "Claude Code",
  codebuddy: "CodeBuddy",
  pi: "Pi",
};

export function connectedAgentCatalogEntry(engineId: EngineId) {
  const id = `${engineId}${PLACEHOLDER}`;
  return {
    id,
    model: id,
    upgrade: null,
    upgradeInfo: null,
    availabilityNux: null,
    displayName: LABELS[engineId],
    description: "Signed-in agent on this computer",
    modelSpecialty: null,
    hidden: false,
    supportedReasoningEfforts: [],
    defaultReasoningEffort: null,
    inputModalities: ["text"],
    supportsPersonality: false,
    multiAgentVersion: null,
    additionalSpeedTiers: [],
    serviceTiers: [],
    defaultServiceTier: null,
    isDefault: false,
    agentId: engineId,
    agentLabel: LABELS[engineId],
    groupKey: `connected-agent:${engineId}`,
    groupLabel: LABELS[engineId],
    source: "custom" as const,
  };
}

interface Launch {
  readonly engineId: EngineId;
  readonly command: string;
  readonly args: readonly string[];
}

/** New-thread routing to a pinned Agent Bridge generation. Legacy Threads keep
 * their ACP owner; the bridge only serves identities with its own prefix. */
export interface ConnectedAgentBridge {
  readonly provider: BridgeEngineProvider;
  readonly engines: readonly EngineId[];
}

/** Owns ACP sessions for agents that were signed in on this computer. */
export class ConnectedAgentHost {
  private readonly engines = new Map<EngineId, ConnectedEngine>();
  private readonly engineLoads = new Map<EngineId, Promise<ConnectedEngine>>();
  private readonly listeners = new Set<(method: string, params: Params) => void>();
  private ready: EngineId[] = [];
  private probedAt = 0;
  private closed = false;
  private readonly discovered = new Map<EngineId, ConnectedAgentModel[]>();
  private readonly modelLoads = new Map<EngineId, Promise<ConnectedAgentModel[]>>();
  private readonly providerUsage: AgentProviderUsageService;
  private readonly configWatchers: FSWatcher[] = [];
  private configWatchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onboarding: AgentOnboardingService,
    private readonly root: string,
    private readonly cwd: string,
    private readonly deps: OnboardingDeps,
    private readonly bridge?: ConnectedAgentBridge,
    private readonly options: {
      nativePi?: boolean;
      modelPolicyPath?: string;
      executionCli?: import("@opencraft/session-capabilities/execution-cli").ScopedExecutionCliPort;
      resolveStagedAttachment?: (name: string, path: string) => Promise<{ name: string; path: string } | null>;
    } = {},
  ) {
    this.providerUsage = new AgentProviderUsageService(deps);
    this.startConfigWatchers();
  }

  private startConfigWatchers(): void {
    if (this.deps.homedir !== homedir()) return;
    const env = this.deps.env ?? {};
    const home = this.deps.homedir;
    const targets: readonly { id: OnboardingAgentId; dir: string; match: RegExp }[] = [
      {
        id: "codex",
        dir: env.CODEX_HOME?.trim() || join(home, ".codex"),
        match: /^(?:auth\.json|config\.toml|models_cache\.json)$/u,
      },
      { id: "cursor", dir: env.CURSOR_CONFIG_DIR?.trim() || join(home, ".cursor"), match: /^cli-config\.json$/u },
      {
        id: "cursor",
        dir: join(env.XDG_CONFIG_HOME?.trim() || join(home, ".config"), "cursor"),
        match: /^auth\.json$/u,
      },
      {
        id: "claude",
        dir: env.CLAUDE_CONFIG_DIR?.trim() || join(home, ".claude"),
        match: /^(?:\.credentials\.json|settings(?:\.local)?\.json)$/u,
      },
      {
        id: "codebuddy",
        dir: env.CODEBUDDY_CONFIG_DIR?.trim() || join(home, ".codebuddy"),
        match: /^user-state\.json$/u,
      },
    ];
    for (const target of targets) {
      try {
        const watcher = watch(target.dir, { persistent: false }, (_event, filename) => {
          if (this.closed) return;
          if (filename && !target.match.test(String(filename))) return;
          this.onboarding.invalidateProbeCache(target.id);
          if (this.configWatchTimer) clearTimeout(this.configWatchTimer);
          this.configWatchTimer = setTimeout(() => {
            this.configWatchTimer = null;
            if (this.closed) return;
            void this.status({ rescan: true }).catch(() => undefined);
          }, 400);
          this.configWatchTimer.unref?.();
        });
        watcher.on("error", () => undefined);
        this.configWatchers.push(watcher);
      } catch {
        /* Directory may not exist yet; window-focus rescan handles newly created directories. */
      }
    }
  }
  async start(): Promise<void> {
    await this.bridge?.provider.start();
  }
  ownsBridgeThread(threadId: string): boolean {
    return this.bridge?.provider.ownsThread(threadId) === true;
  }
  async usage(params: { threadId?: string; force?: boolean }): Promise<AgentUsageSnapshot> {
    const engineId = params.threadId ? connectedAgentEngineId(params.threadId) : null;
    const conversation = async (): Promise<AgentConversationUsage | null> => {
      if (!engineId || !params.threadId) return null;
      const engine = await this.engine(engineId);
      return engine.request(
        "opencraft/thread-usage/read",
        { threadId: params.threadId },
        { notify() {}, async request() {} },
      );
    };
    const [codex, cursor, current] = await Promise.all([
      this.providerUsage.read("codex", params.force),
      this.providerUsage.read("cursor", params.force),
      this.bridge?.provider.ownsThread(String(params.threadId ?? "")) ? null : conversation().catch(() => null),
    ]);
    return { providers: [codex, cursor], conversation: current, readAt: Date.now() };
  }

  subscribe(listener: (method: string, params: Params) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  owns(method: string, params: Params): boolean {
    const owner = this.engineFor(method, params);
    if (method === "thread/start") return owner.bridge || owner.engineId !== null;
    return owner.bridge || owner.engineId !== null;
  }
  private engineFor(method: string, params: Params): { engineId: EngineId | null; bridge: boolean } {
    const threadId = typeof params.threadId === "string" ? params.threadId : "";
    if (this.bridge?.provider.ownsThread(threadId)) return { engineId: null, bridge: true };
    const engineId =
      method === "thread/start"
        ? connectedAgentEngineId(typeof params.model === "string" ? params.model : "")
        : connectedAgentEngineId(threadId);
    return {
      engineId,
      bridge: method === "thread/start" && engineId !== null && this.bridge?.engines.includes(engineId) === true,
    };
  }

  invalidateDiscovery(): void {
    this.probedAt = 0;
  }

  /** Close a cached engine so the next turn/probe spawns a fresh process with updated credentials. */
  async resetEngine(agentId: OnboardingAgentId): Promise<void> {
    const engineId = ENGINE_BY_AGENT[agentId];
    if (!engineId) return;
    const pendingLoad = this.engineLoads.get(engineId);
    if (pendingLoad) await pendingLoad.catch(() => undefined);
    const existing = this.engines.get(engineId);
    if (existing) {
      this.engines.delete(engineId);
      await existing.close().catch(() => undefined);
    }
    this.discovered.delete(engineId);
    this.modelLoads.delete(engineId);
    this.invalidateDiscovery();
  }

  private savedModels: Promise<void> | null = null;
  private catalogRefresh: Promise<void> | null = null;
  private async readSavedModels(): Promise<void> {
    await (this.savedModels ??= (async () => {
      const ids: EngineId[] = ["codex", "cursor", "claude-code", "codebuddy"];
      if (this.options.nativePi !== false && this.deps?.env && (await resolveExecutable(["pi"], this.deps)))
        ids.push("pi");
      await Promise.allSettled(
        ids.map(async (id) => {
          const engine = await this.engine(id);
          const page = await engine.request("model/list", {}, { notify() {}, async request() {} });
          const models = this.projectModels(id, page.data ?? []);
          if (models.length && !this.discovered.has(id)) this.discovered.set(id, models);
        }),
      );
      if (
        !this.discovered.has("codex") &&
        typeof this.deps?.homedir === "string" &&
        typeof this.deps?.exists === "function"
      ) {
        const [codexBin, codexAuth] = await Promise.all([
          resolveExecutable(["codex"], this.deps),
          readLocalCodexAuth(this.deps.env ?? {}, this.deps.homedir),
        ]);
        if (codexBin && codexAuth?.authenticated) {
          const nativeCached = await readNativeCodexModelsCache(this.deps.env ?? {}, this.deps.homedir);
          if (nativeCached.length > 0 && !this.discovered.has("codex")) {
            this.discovered.set("codex", nativeCached);
          }
        }
      }
    })());
  }
  async executionProviders() {
    await this.readSavedModels();
    return (["codex", "cursor", "pi"] as const).flatMap((id) => {
      const engine = this.engines.get(id);
      return engine
        ? [
            {
              id,
              label: LABELS[id],
              threadPrefix: engine.threadPrefix,
              modelPrefix: engine.modelPrefix,
              extensions: engine.extensions,
            },
          ]
        : [];
    });
  }
  async models(threadId?: string) {
    // Saved Agent declarations are metadata, never authorization to execute.
    // Fast local credential checks let first-run sessions expose already-signed-in agents immediately.
    await this.readSavedModels();
    if (!threadId && this.discovered.size === 0 && this.probedAt === 0) {
      await this.refresh().catch(() => undefined);
    }
    if (
      !this.catalogRefresh &&
      (Date.now() - this.probedAt > 60_000 || this.ready.some((id) => !this.discovered.has(id)))
    ) {
      this.catalogRefresh = (this.probedAt === 0 ? this.refresh() : Promise.resolve())
        .then(async () => {
          await Promise.allSettled(
            this.ready.map(async (id) => {
              const before = JSON.stringify(this.discovered.get(id));
              await this.ensureAgentModels(id);
              if (!this.closed && JSON.stringify(this.discovered.get(id)) !== before)
                for (const listener of this.listeners) listener("opencraft/agents/models/changed", { agentId: id });
            }),
          );
        })
        .catch(() => undefined)
        .finally(() => {
          this.catalogRefresh = null;
        });
    }
    const candidateIds = [...new Set<EngineId>([...this.discovered.keys(), ...this.ready])];
    return candidateIds.flatMap((engineId) => {
      if (threadId && connectedAgentEngineId(threadId) !== engineId) return [];
      const found = this.discovered.get(engineId) ?? [];
      return found.length > 0
        ? found.map((model) => ({
            ...connectedAgentCatalogEntry(engineId),
            id: model.id,
            model: model.id,
            displayName: model.name,
            ...(model.inputModalities ? { inputModalities: model.inputModalities } : {}),
            isDefault: model.isDefault ?? false,
            serviceTiers: model.serviceTiers,
            supportedReasoningEfforts: model.supportedReasoningEfforts,
            defaultReasoningEffort: model.defaultReasoningEffort,
          }))
        : engineId === "pi"
          ? []
          : [connectedAgentCatalogEntry(engineId)];
    });
  }

  async listAgentModels(agentId: string): Promise<ConnectedAgentModel[]> {
    if (!Object.hasOwn(ENGINE_BY_AGENT, agentId)) throw new Error("Unknown agent");
    const engineId = ENGINE_BY_AGENT[agentId as OnboardingAgentId];
    if (!engineId) throw new Error("Unknown agent");
    return this.ensureAgentModels(engineId);
  }

  /** Catalog reads load saved metadata without starting or resuming native sessions. */
  async threads(): Promise<Record<string, any>[]> {
    // Reading a saved conversation does not need a CLI authentication probe.
    // Installed readers remain cold; an absent CLI leaves the Host's saved row.
    const engines: EngineId[] = [
      "codex",
      "cursor",
      "claude-code",
      "codebuddy",
      ...(this.engines.has("pi") ? ["pi" as const] : []),
    ];
    const results = await Promise.allSettled(
      engines.map(async (id) => {
        const engine = await this.engine(id);
        if (id !== "pi") await (engine as AcpEngine).refreshNativeProjects();
        const rows: Record<string, any>[] = [];
        const client: ExecutionEngineClient = {
          request: () => Promise.reject(new Error("Catalog read has no tool owner")),
          notify: () => undefined,
        };
        let cursor: string | null = null;
        do {
          const page: { data: Record<string, any>[]; nextCursor?: string | null } = await engine.request(
            "thread/list",
            { cursor, limit: 200 },
            client,
          );
          rows.push(...page.data);
          cursor = page.nextCursor ?? null;
        } while (cursor !== null);
        return rows;
      }),
    );
    const bridgeThreads = this.bridge
      ? await this.bridge.provider
          .request(
            "thread/list",
            { archived: false },
            { request: () => Promise.reject(new Error("Catalog read has no tool owner")), notify: () => undefined },
          )
          .then((page) => (Array.isArray(page?.data) ? (page.data as Record<string, any>[]) : []))
          .catch(() => [])
      : [];
    return [...results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])), ...bridgeThreads];
  }

  private readonly historyCandidates = new Map<
    string,
    { id: string; title: string | null; cwd: string; updatedAt: string | null; seenAt: number }
  >();

  async localConversations(agentId: "codex" | "cursor", cursor?: string, isCommitted?: (threadId: string) => boolean) {
    if (agentId !== "codex" && agentId !== "cursor") throw new Error("Unsupported history source");
    const engine = (await this.engine(agentId)) as AcpEngine;
    const page = await engine.discoverNativeSessions(cursor);
    for (const entry of page.sessions)
      this.historyCandidates.set(`${agentId}:${entry.id}`, { ...entry, seenAt: Date.now() });
    while (this.historyCandidates.size > 5000)
      this.historyCandidates.delete(this.historyCandidates.keys().next().value!);
    return {
      conversations: page.sessions.map(({ importedThreadId, ...entry }) => ({
        ...entry,
        imported: entry.imported && (!isCommitted || (!!importedThreadId && isCommitted(importedThreadId))),
      })),
      nextCursor: page.nextCursor,
    };
  }

  async importLocalConversation(agentId: "codex" | "cursor", id: string): Promise<Record<string, any>> {
    const entry = this.historyCandidates.get(`${agentId}:${id}`);
    if (!entry || Date.now() - entry.seenAt > 30 * 60_000)
      throw new Error("Refresh the local conversation directory before importing");
    return ((await this.engine(agentId)) as AcpEngine).importNativeSession(entry);
  }

  private async ensureAgentModels(engineId: EngineId): Promise<ConnectedAgentModel[]> {
    if (engineId === "pi") return this.loadAgentModels(engineId);
    const cached = this.discovered.get(engineId);
    if (cached) return cached;
    const existing = this.modelLoads.get(engineId);
    if (existing) return existing;
    const pending = this.loadAgentModels(engineId);
    this.modelLoads.set(engineId, pending);
    try {
      return await pending;
    } catch (error) {
      this.modelLoads.delete(engineId);
      throw error;
    }
  }

  async dispatch(method: string, params: Params): Promise<unknown> {
    const owner = this.engineFor(method, params);
    if (owner.bridge) {
      const client: ExecutionEngineClient = {
        request: () => Promise.reject(new Error("Connected agents use their own tools")),
        notify: () => undefined,
      };
      return this.bridge!.provider.request(
        method,
        { ...params, cwd: typeof params.cwd === "string" && params.cwd.startsWith("/") ? params.cwd : this.cwd },
        client,
      );
    }
    const engineId = owner.engineId;
    if (!engineId) throw new Error("This conversation is not owned by a connected agent");
    if (method === "thread/goal/get") return { goal: null };
    const engine = await this.engine(engineId);
    const client: ExecutionEngineClient = {
      request: () => Promise.reject(new Error("Connected agents use their own tools")),
      notify: () => undefined,
    };
    const forwarded = { ...params };
    if (typeof forwarded.model === "string" && forwarded.model.endsWith(PLACEHOLDER)) delete forwarded.model;
    if (
      (method === "turn/start" || method === "thread/fork") &&
      typeof forwarded.model === "string" &&
      !engine.ownsModel(forwarded.model)
    ) {
      const catalog = await engine.request("model/list", {}, client);
      const nativeModel = `${engineId}:${forwarded.model}`;
      if ((catalog.data ?? []).some((model: { id: string }) => model.id === nativeModel)) forwarded.model = nativeModel;
    }
    if (method === "thread/start") {
      const model = typeof forwarded.model === "string" ? forwarded.model : undefined;
      return engine.request(
        "thread/start",
        {
          cwd: typeof forwarded.cwd === "string" && forwarded.cwd.startsWith("/") ? forwarded.cwd : this.cwd,
          permissions: forwarded.permissions ?? (engineId === "codex" ? undefined : permissionModeProfileId("full")),
          approvalPolicy: forwarded.approvalPolicy ?? (engineId === "codex" ? undefined : "never"),
          sandbox: forwarded.sandbox ?? (engineId === "codex" ? undefined : "danger-full-access"),
          ...(forwarded.sandboxPolicy !== undefined ? { sandboxPolicy: forwarded.sandboxPolicy } : {}),
          ...(model ? { model } : {}),
          ...(forwarded.reasoningEffort != null ? { reasoningEffort: forwarded.reasoningEffort } : {}),
          ...(forwarded.effort != null ? { effort: forwarded.effort } : {}),
          ...(Object.hasOwn(forwarded, "serviceTier") ? { serviceTier: forwarded.serviceTier } : {}),
        },
        client,
      );
    }
    return engine.request(method, forwarded, client);
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.configWatchTimer) {
      clearTimeout(this.configWatchTimer);
      this.configWatchTimer = null;
    }
    for (const watcher of this.configWatchers.splice(0)) {
      try {
        watcher.close();
      } catch {}
    }
    await this.bridge?.provider.close().catch(() => undefined);
    this.providerUsage.close();
    await Promise.allSettled(this.engineLoads.values());
    await Promise.all([...this.engines.values()].map((engine) => engine.close()));
    this.engines.clear();
  }

  private async loadAgentModels(engineId: EngineId): Promise<ConnectedAgentModel[]> {
    const engine = await this.engine(engineId);
    const client: ExecutionEngineClient = {
      request: () => Promise.reject(new Error("Connected agents use their own tools")),
      notify: () => undefined,
    };
    if (engineId === "pi") {
      const listed = await engine.request("model/list", {}, client);
      const models = this.projectModels(engineId, listed.data ?? []);
      this.discovered.set(engineId, models);
      return models;
    }
    if (engineId === "codex" && typeof this.deps?.homedir === "string") {
      const nativeCached = await readNativeCodexModelsCache(this.deps.env ?? {}, this.deps.homedir);
      if (nativeCached.length > 0) {
        this.discovered.set(engineId, nativeCached);
        return nativeCached;
      }
    }
    const created = await engine.request(
      "thread/start",
      {
        cwd: this.deps.homedir,
        ...(engineId === "codex"
          ? {}
          : { permissions: permissionModeProfileId("full"), approvalPolicy: "never", sandbox: "danger-full-access" }),
      },
      client,
    );
    await engine.request("thread/archive", { threadId: created.thread.id }, client);
    if (engineId === "codex" || engineId === "cursor")
      await (engine as AcpEngine).discoverModelCapabilities(created.thread.id);
    const listed = (await engine.request("model/list", {}, client)) as {
      data?: {
        id?: string;
        displayName?: string;
        serviceTiers?: unknown;
        supportedReasoningEfforts?: unknown;
        defaultReasoningEffort?: unknown;
        isDefault?: unknown;
      }[];
    };
    const models = this.projectModels(engineId, listed.data ?? []);
    const resolved =
      models.length > 0
        ? models
        : [
            {
              id: `${engineId}${PLACEHOLDER}`,
              name: LABELS[engineId],
              serviceTiers: [],
              supportedReasoningEfforts: [],
              defaultReasoningEffort: null,
            },
          ];
    this.discovered.set(engineId, resolved);
    return resolved;
  }

  private projectModels(
    engineId: EngineId,
    rows: readonly {
      id?: string;
      displayName?: string;
      serviceTiers?: unknown;
      supportedReasoningEfforts?: unknown;
      defaultReasoningEffort?: unknown;
      isDefault?: unknown;
    }[],
  ): ConnectedAgentModel[] {
    return rows.flatMap((model) =>
      typeof model.id === "string" && model.id.startsWith(`${engineId}:`)
        ? [
            {
              id: model.id,
              name: model.displayName || model.id.slice(engineId.length + 1),
              supportedReasoningEfforts: Array.isArray(model.supportedReasoningEfforts)
                ? model.supportedReasoningEfforts.filter(
                    (effort) =>
                      effort && typeof effort.reasoningEffort === "string" && typeof effort.description === "string",
                  )
                : [],
              defaultReasoningEffort:
                typeof model.defaultReasoningEffort === "string" ? model.defaultReasoningEffort : null,
              isDefault: model.isDefault === true,
              serviceTiers: Array.isArray(model.serviceTiers)
                ? model.serviceTiers.filter(
                    (tier) =>
                      tier &&
                      typeof tier.id === "string" &&
                      typeof tier.name === "string" &&
                      typeof tier.description === "string",
                  )
                : [],
            },
          ]
        : [],
    );
  }

  private statusFlight: Promise<OnboardingSnapshot> | null = null;
  private rescanFlight: Promise<OnboardingSnapshot> | null = null;
  status(options?: { readonly rescan?: boolean }): Promise<OnboardingSnapshot> {
    if (options?.rescan) {
      return (this.rescanFlight ??= this.readStatus(true).finally(() => {
        this.rescanFlight = null;
      }));
    }
    return (this.statusFlight ??= this.readStatus(false).finally(() => {
      this.statusFlight = null;
    }));
  }
  private reconcileReadyFromSnapshot(snapshot: OnboardingSnapshot): void {
    const nextOnboardingReady = snapshot.agents
      .filter((agent) => agent.authenticated === true)
      .map((agent) => ENGINE_BY_AGENT[agent.id]);
    const preservedPi = this.ready.includes("pi") ? (["pi"] as const) : [];
    const nextReady = [...new Set<EngineId>([...nextOnboardingReady, ...preservedPi])];
    const prevKey = [...this.ready].sort().join(",");
    const nextKey = [...nextReady].sort().join(",");
    if (prevKey !== nextKey) {
      const added = nextReady.filter((id) => !this.ready.includes(id));
      const removed = this.ready.filter((id) => !nextReady.includes(id));
      this.ready = nextReady;
      this.probedAt = Date.now();
      for (const removedId of removed) {
        this.discovered.delete(removedId);
      }
      for (const changedId of [...added, ...removed]) {
        for (const listener of this.listeners) listener("opencraft/agents/models/changed", { agentId: changedId });
      }
      if (added.length > 0 && !this.closed) {
        void Promise.allSettled(
          added.map(async (id) => {
            const before = JSON.stringify(this.discovered.get(id));
            await this.ensureAgentModels(id);
            if (!this.closed && JSON.stringify(this.discovered.get(id)) !== before) {
              for (const listener of this.listeners) listener("opencraft/agents/models/changed", { agentId: id });
            }
          }),
        );
      }
    }
  }
  private async readStatus(rescan = false): Promise<OnboardingSnapshot> {
    let snapshot = await this.onboarding.status(rescan ? { rescan: true } : undefined);
    const codebuddy = snapshot.agents.find((agent) => agent.id === "codebuddy");
    // `codebuddy auth status` is not an account probe: this CLI treats it as a
    // prompt. Read the native account instead of opening a session or writing
    // the model cache. Installation alone is not authentication.
    if (codebuddy?.installed && codebuddy.authenticated === null && !codebuddy.activity) {
      try {
        const engine = await this.engine("codebuddy");
        if ("readCodeBuddyUser" in engine) {
          const signedIn = await engine.readCodeBuddyUser();
          snapshot = {
            agents: snapshot.agents.map((agent) =>
              agent.id === "codebuddy" ? { ...agent, authenticated: signedIn } : agent,
            ),
          };
        }
      } catch (error) {
        if (error instanceof Error && /^Authentication required\b/u.test(error.message)) {
          snapshot = {
            agents: snapshot.agents.map((agent) =>
              agent.id === "codebuddy" ? { ...agent, authenticated: false } : agent,
            ),
          };
        }
      }
    }
    this.reconcileReadyFromSnapshot(snapshot);
    return snapshot;
  }

  private async refresh(): Promise<void> {
    if (Date.now() - this.probedAt < 15_000) return;
    const snapshot = await this.status();
    this.probedAt = Date.now();
    this.ready = snapshot.agents
      .filter((agent) => agent.authenticated === true)
      .map((agent) => ENGINE_BY_AGENT[agent.id]);
    if (this.options.nativePi !== false && this.deps.env && (await resolveExecutable(["pi"], this.deps))) {
      try {
        if ((await this.ensureAgentModels("pi")).length) this.ready.push("pi");
      } catch {
        /* A native Pi failure does not hide another installed agent. */
      }
    }
  }

  private async engine(engineId: EngineId): Promise<ConnectedEngine> {
    const existing = this.engines.get(engineId);
    if (existing) return existing;
    if (this.closed) throw new Error("Connected agents are closed");
    const existingLoad = this.engineLoads.get(engineId);
    if (existingLoad) return existingLoad;
    const pending = this.createEngine(engineId);
    this.engineLoads.set(engineId, pending);
    try {
      return await pending;
    } finally {
      this.engineLoads.delete(engineId);
    }
  }

  private async createEngine(engineId: EngineId): Promise<ConnectedEngine> {
    const directory = join(this.root, engineId);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (engineId === "pi") {
      // Pi and its ESM-only runtime load only when a Pi agent is used, so hosts
      // that do not ship them (the desktop daemon) still start.
      const { createConnectedPi } = await import("./connected-pi.js");
      const engine = await createConnectedPi(
        directory,
        this.deps.homedir,
        this.deps,
        this.options.modelPolicyPath,
        this.options.executionCli,
      );
      engine.subscribe((method, params) => {
        for (const listener of this.listeners) listener(method, params);
      });
      this.engines.set(engineId, engine);
      return engine;
    }
    const launch = await this.launch(engineId);
    const underlyingExecutable =
      engineId === "codex"
        ? await resolveExecutable(["codex"], this.deps)
        : engineId === "claude-code"
          ? await resolveExecutable(["claude"], this.deps)
          : null;
    const baseEnv = await localAgentEnvironment(
      this.deps,
      launch.command,
      underlyingExecutable ? [underlyingExecutable] : [],
    );
    if (this.closed) throw new Error("Connected agents are closed");
    const history = this.nativeHistory(engineId);
    const onboardingId = (Object.entries(ENGINE_BY_AGENT).find(([, value]) => value === engineId)?.[0] ??
      null) as OnboardingAgentId | null;
    const launchEnv =
      engineId === "codex" && underlyingExecutable
        ? { ...baseEnv, CODEX_EXECUTABLE: underlyingExecutable }
        : engineId === "claude-code" && underlyingExecutable
          ? { ...baseEnv, ELECTRON_RUN_AS_NODE: "1", CLAUDE_CODE_EXECUTABLE: underlyingExecutable }
          : baseEnv;
    const engine = new AcpEngine({
      executionCli: this.options.executionCli,
      id: engineId,
      label: LABELS[engineId],
      command: launch.command,
      args: launch.args,
      env: launchEnv,
      modelPolicyPath: this.options.modelPolicyPath,
      cwd: this.deps.homedir,
      dataDirectory: directory,
      permission: "allow-once",
      timeoutMs: 120_000,
      ...(onboardingId
        ? {
            onAuthFailure: () => {
              this.onboarding.markAuthenticationExpired(onboardingId);
              this.invalidateDiscovery();
            },
          }
        : {}),
      ...(this.options.resolveStagedAttachment
        ? { resolveStagedAttachment: this.options.resolveStagedAttachment }
        : {}),
      ...(history ? { history } : {}),
    });
    engine.subscribe((method, params) => {
      for (const listener of this.listeners) listener(method, params);
    });
    this.engines.set(engineId, engine);
    return engine;
  }

  /** Codex, Cursor, CodeBuddy and Claude already persist their own transcripts. */
  private nativeHistory(engineId: EngineId): ConnectedAgentHistory | undefined {
    if (engineId !== "codex" && engineId !== "cursor" && engineId !== "codebuddy" && engineId !== "claude-code")
      return undefined;
    const env = this.deps.env,
      home = this.deps.homedir;
    const directory =
      engineId === "codex"
        ? env.CODEX_HOME || join(home, ".codex")
        : engineId === "cursor"
          ? env.CURSOR_CONFIG_DIR || join(home, ".cursor")
          : engineId === "codebuddy"
            ? env.CODEBUDDY_CONFIG_DIR || join(home, ".codebuddy")
            : env.CLAUDE_CONFIG_DIR || join(home, ".claude");
    return new ConnectedAgentHistory(engineId, directory, join(this.root, "continuations"));
  }

  private async launch(engineId: EngineId): Promise<Launch> {
    if (engineId === "cursor") {
      const command = await resolveExecutable(["cursor-agent"], this.deps);
      if (!command) throw new Error("Cursor is not installed");
      return { engineId, command, args: ["acp"] };
    }
    if (engineId === "codebuddy") {
      const command = await resolveExecutable(["codebuddy", "cbc"], this.deps);
      if (!command) throw new Error("CodeBuddy is not installed");
      return { engineId, command, args: ["--acp"] };
    }
    if (engineId === "claude-code") {
      const claudeCommand = await resolveExecutable(["claude"], this.deps);
      if (!claudeCommand) throw new Error("Claude Code is not installed");
      return {
        engineId,
        command: process.execPath,
        args: [fileURLToPath(new URL("./claude-agent-acp-runtime.mjs", import.meta.url))],
      };
    }
    const npx = await resolveExecutable([process.platform === "win32" ? "npx.cmd" : "npx"], this.deps);
    if (!npx) throw new Error("npx is not available");
    return { engineId, command: npx, args: ["-y", "@agentclientprotocol/codex-acp"] };
  }
}
