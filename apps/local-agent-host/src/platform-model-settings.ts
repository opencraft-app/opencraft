import type { RuntimeSavedModelCheckParams } from "@opencraft/appserver-protocol";
import { fileStateDocumentStore } from "@opencraft/document-storage/state-file";
import { DshModelConfigurationBridge, ProductModelEngine } from "./model-config/dsh-adapter.js";
import { engineModelCredentials } from "./model-config/engine-credentials.js";
import { ModelConfigurationRepository } from "./model-config/repository.js";
import { ModelConfigurationService } from "./model-config/service.js";
import { discoverPublicCatalogModels } from "./model-capability-inspection.js";
import { RuntimeProviderService } from "./runtime-provider-service.js";
import { checkSavedModel } from "./saved-model-check.js";

/** Use the product model owner without exposing or starting either legacy engine. */
export async function openPlatformModelSettings(directory: string) {
  const { credentials, caller } = await engineModelCredentials(directory);
  const configuration = new ModelConfigurationService(
    new ModelConfigurationRepository(fileStateDocumentStore(directory)),
    credentials,
    new ProductModelEngine(),
    caller,
  );
  const bridge = new DshModelConfigurationBridge(
    {
      async call<T>(method: string, payload?: Record<string, unknown>): Promise<T> {
        if (method === "settings.describe") return { namespaces: [] } as T;
        if (method === "llm.providers") return { providers: [] } as T;
        if (method === "llm.discoverModels" && typeof payload?.provider === "string") {
          const { provider } = payload;
          const saved = (await configuration.repository.read()).providers.find((row) => row.id === provider);
          return { models: await discoverPublicCatalogModels(saved?.catalogId ?? provider) } as T;
        }
        throw new Error("Legacy engine methods are disabled");
      },
    },
    configuration,
    false,
  );
  await bridge.initialize();
  // There is no live engine catalog. Saved models are local declarations even
  // when the provider was originally imported from a public catalog.
  const providers = new RuntimeProviderService(bridge, true, { catalogOrigin: "configured" });
  const bridgeMethods = new Map([
    ["runtime/settings/describe", "settings.describe"],
    ["runtime/settings/mutate", "settings.mutate"],
    ["runtime/credentials/describe", "credentials.describe"],
    ["runtime/credentials/set", "credentials.set"],
    ["runtime/credentials/unset", "credentials.unset"],
  ]);
  return async (method: string, params: unknown): Promise<unknown> => {
    const value =
      params && typeof params === "object" && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
    const bridgeMethod = bridgeMethods.get(method);
    if (bridgeMethod) return bridge.call(bridgeMethod, value);
    switch (method) {
      case "runtime/status/read":
        return { engineId: "codex", displayName: "Codex", version: "platform", cwd: "", provider: null, model: null };
      case "runtime/providers/list": {
        const directory = await providers.list();
        return {
          ...directory,
          providers: directory.providers.map((provider) =>
            provider.configuration
              ? {
                  ...provider,
                  configuration: {
                    ...provider.configuration,
                    canCheckSaved: provider.configuration.modelType !== "asr",
                  },
                }
              : provider,
          ),
          application: configuration.application,
        };
      }
      case "runtime/providers/reapply":
        return configuration.synchronize(true);
      case "runtime/providers/apply":
        return providers.apply(params as Parameters<typeof providers.apply>[0]);
      case "runtime/providers/setEnabled":
        return providers.setEnabled(params as Parameters<typeof providers.setEnabled>[0]);
      case "runtime/providers/delete":
        return providers.remove(params as Parameters<typeof providers.remove>[0]);
      case "runtime/models/list":
        return providers.models(value.includeDisabled === true);
      case "runtime/models/discover":
        return providers.discover(params as Parameters<typeof providers.discover>[0]);
      case "runtime/models/probe":
        return providers.probe(params as Parameters<typeof providers.probe>[0]);
      case "runtime/models/check":
        return checkSavedModel(params as RuntimeSavedModelCheckParams, {
          read: () => configuration.repository.read(),
          credential: async (reference) => (await credentials.resolve(reference)) ?? process.env[reference],
        });
      case "runtime/models/setEnabled":
        if (typeof value.enabled !== "boolean") throw new Error("Invalid model enabled state");
        return providers.mutateModel(params as Parameters<typeof providers.mutateModel>[0], value.enabled);
      case "runtime/models/delete":
        return providers.mutateModel(params as Parameters<typeof providers.mutateModel>[0]);
      default:
        return undefined;
    }
  };
}
