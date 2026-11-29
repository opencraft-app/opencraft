import { prepareStartupCode } from "./runtime/startup-code-preparation";
import { startAfterWorkbenchPaint } from "./runtime/optional-feature-startup";
import { subscribeWorkbenchReinitialize } from "./runtime/cloud-relay-banner-state";
import { serverWorkbenchExtensions } from "./runtime/server-product-extensions";
import "./runtime/web-crypto-compat";
import ReactDOM from "react-dom/client";
import { useEffect, useState } from "react";

import { initializeAppearanceTheme, bindWindowAppearanceProjector } from "./appearance-theme";
import { RuntimeErrorBoundary } from "./components/runtime-error-boundary";
import { HostProfileStorageNotice } from "./components/host-profile-storage-notice";
import { LoadingSpinner } from "./components/ui/loading-spinner";
import { recordLocalDiagnostic, isLocalDiagnosticsEnabled, subscribeLocalDiagnostics } from "./runtime/local-diagnostics";
import { setTimelineDiagnosticObserver } from "@opencraft/timeline-host-web";
import { startRuntimeDiagnosticCollection } from "./runtime-diagnostics";
import { reportRuntimeError } from "./runtime-error-reporting";
import { installStaleAssetDetection } from "./runtime/stale-assets";
installStaleAssetDetection();
import { clientProductOptions } from "./runtime/client-product-entry";
import { createClientRuntime } from "./runtime/client-runtime";
import { bindPageLifecycle } from "./runtime/page-lifecycle";
import type { PreparedDeploymentAppHost } from "./runtime/deployment-app-host-startup";
import { bindMobileContainer, mobileContainer } from "./runtime/mobile-container";
import { bindWorkbenchPreview, isMobileWorkbenchPreview } from "./runtime/workbench-preview";
import { bindInteractionDensity } from "./runtime/interaction-density";
import {
  openWorkbenchUiPreferences,
  UiPreferencesProvider,
} from "./runtime/ui-preferences-runtime";
import type { UiPreferencesRuntime } from "@opencraft/ui-preferences";
import { WorkbenchLocaleController, WorkbenchIntlProvider } from "./i18n/workbench-locale";
import { localeCatalogs } from "./i18n/catalogs";
import { withProductCatalogs } from "./i18n/product-catalogs";
import "./fonts";
import "./styles/app.scss";

type WorkbenchModule = typeof import("./workbench-entry");
type WebWorkbenchApplication = Awaited<ReturnType<WorkbenchModule["a"]>>;

type BootstrapState =
  | { readonly phase: "loading" }
  | {
      readonly phase: "ready";
      readonly module: WorkbenchModule;
      readonly application: WebWorkbenchApplication;
      readonly preferences: UiPreferencesRuntime;
      readonly locale: WorkbenchLocaleController;
    }
  | { readonly phase: "error"; readonly error: Error };

const clientRuntime = createClientRuntime(document);
let releaseAppearanceProjector = () => {};
try {
  clientRuntime.start();
  releaseAppearanceProjector = bindWindowAppearanceProjector(clientRuntime);
  initializeAppearanceTheme();
} catch (error) {
  releaseAppearanceProjector();
  try { clientRuntime.dispose(); } catch (cleanup) { reportRuntimeError(cleanup, "application-disposal"); }
  throw error;
}
const releasePreview = bindWorkbenchPreview();
startRuntimeDiagnosticCollection();
const updateTimelineDiagnostics = () => setTimelineDiagnosticObserver(isLocalDiagnosticsEnabled() ? recordLocalDiagnostic : undefined);
subscribeLocalDiagnostics(updateTimelineDiagnostics);
updateTimelineDiagnostics();

window.addEventListener("error", (event) => {
  reportRuntimeError(
    event.error ?? event.message,
    "window-error",
    undefined,
    event.filename || undefined,
  );
});

window.addEventListener("unhandledrejection", (event) => {
  reportRuntimeError(event.reason, "unhandled-rejection");
});

const rootElementCandidate = document.getElementById("root");
if (rootElementCandidate == null) throw new Error("Missing #root application mount");
const rootElement: HTMLElement = rootElementCandidate;

function StartupShell() {
  return (
    <main className="startup-shell" role="status" aria-label="正在加载">
      <LoadingSpinner />
    </main>
  );
}

interface WorkbenchBootstrap {
  readonly deploymentAppHost?: Promise<PreparedDeploymentAppHost>;
  readonly retirePreparation: () => void;
}

function ApplicationBootstrap({ deploymentAppHost, retirePreparation }: WorkbenchBootstrap) {
  const [state, setState] = useState<BootstrapState>({ phase: "loading" });
  const [reinitEpoch, setReinitEpoch] = useState(0);

  useEffect(() => {
    return subscribeWorkbenchReinitialize(() => {
      setState({ phase: "loading" });
      setReinitEpoch((prev) => prev + 1);
    });
  }, []);

  useEffect(() => {
    const preparation = new AbortController();
    if (clientRuntime.kind === "web" && import.meta.env.VITE_INCLUDE_HEADLESS_APPHOST === "true") prepareStartupCode([
      ...serverWorkbenchExtensions.flatMap(extension => extension.preload ? [() => extension.preload!()] : []),

        () => import("@opencraft/plugin-builtin-agents"),
        () => import("@opencraft/plugin-im"),
        () => import("./runtime/channels-rpc"),
        () => import("./runtime/ssh-server-catalog"),
    ], preparation.signal);
    let disposed = false;
    let application: WebWorkbenchApplication | null = null;
    let preferences: UiPreferencesRuntime | null = null;
    let disposeDensity: (() => void) | undefined;
    let locale: WorkbenchLocaleController | null = null;
    let mobileBinding: ReturnType<typeof bindMobileContainer> | null = null;
    // The query gives the bootstrap boundary its own module identity after a
    // dev-server allowlist or dependency-graph restart. Vite strips it into
    // the normal hashed production chunk; TypeScript does not model Vite
    // resource queries.
    // @ts-expect-error Vite resource query
    void import("./workbench-entry?opencraft-entry=1")
      .then(async (module) => {
        const assetsPlugin = clientRuntime.kind === "web"
          && import.meta.env.VITE_INCLUDE_HEADLESS_APPHOST === "true"
          && !mobileContainer()
          && !serverWorkbenchExtensions.some(extension => extension.assets)
          && document.getElementById("opencraft-workbench-assets-plugin")
          ? await import("./runtime/workbench-assets-plugin")
            .then(({ loadWorkbenchAssetsPlugin }) => loadWorkbenchAssetsPlugin(document, preparation.signal))
            .catch(error => {
              if (!preparation.signal.aborted) reportRuntimeError(error, "workbench-assets-plugin");
              return undefined;
            })
          : undefined;
        if (disposed) return;
        preferences = await openWorkbenchUiPreferences();
        if (!disposed) disposeDensity = bindInteractionDensity(document, preferences, isMobileWorkbenchPreview() ? { touchFriendly: "on" } : undefined);
        locale = new WorkbenchLocaleController(preferences, {},
          assetsPlugin?.localeCatalogs ? withProductCatalogs(localeCatalogs, assetsPlugin.localeCatalogs) : localeCatalogs);
        await locale.initialize();
        if (disposed) {
          locale.dispose();
          await preferences.close();
          return;
        }
        const productOptions = await clientProductOptions(import.meta.env, clientRuntime.kind === "electron" ? "electron" : undefined);
        if (disposed) return;
        const created = await module.a({
          ...productOptions,
          ...(mobileContainer() ? { navigationMode: "memory", hostProfileMode: "configured", isPresentationActive: () => mobileBinding?.active() ?? true } : {}),
          serverExtensions: serverWorkbenchExtensions,
          serverAssetsContribution: assetsPlugin?.assets,
          pushDevice: clientRuntime.pushDevice ?? undefined,
          deferOptionalFeatures: true,
          shouldAutoPresentBrowserPanel: () => preferences?.get("chat.openPagesInRightPanel") ?? true,
          deploymentAppHost,
        });
        application = created;
        if (disposed) {
          locale.dispose();
          await Promise.all([created.dispose(), preferences.close()]);
          return;
        }
        if (created.supervisor.hostProfileStorageError) {
          reportRuntimeError(created.supervisor.hostProfileStorageError, "host-profile-storage-recovery");
        }
        mobileBinding = bindMobileContainer(created.supervisor.navigation);
        setState({ phase: "ready", module, application: created, preferences, locale });
      })
      .catch((cause) => {
        preparation.abort();
        retirePreparation();
        disposeDensity?.();
        locale?.dispose();
        void preferences?.close().catch(error => reportRuntimeError(error, "application-disposal"));
        if (disposed) return;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        reportRuntimeError(error, "application-bootstrap");
        setState({ phase: "error", error });
      });
    return () => {
      preparation.abort();
      retirePreparation();
      disposed = true;
      mobileBinding?.dispose();
      locale?.dispose();
      disposeDensity?.();
      if (application !== null) void application.dispose().catch(error => reportRuntimeError(error, "application-disposal"));
      if (preferences !== null) void preferences.close().catch(error => reportRuntimeError(error, "application-disposal"));
    };
  }, [deploymentAppHost, retirePreparation, reinitEpoch]);

  useEffect(() => {
    if (state.phase !== "ready") return;
    const owner = new AbortController();
    const cancel = startAfterWorkbenchPaint(() => state.application.startOptionalFeatures(), owner.signal);
    const cancelOffline = import.meta.env.PROD && clientRuntime.kind === "web" && !mobileContainer()
      ? startAfterWorkbenchPaint(async () => {
        try { const module = await import("./runtime/offline-shell"); if (!owner.signal.aborted) await module.prepareOfflineShell(owner.signal); }
        catch (error) { if (!owner.signal.aborted) reportRuntimeError(error, "offline-shell"); }
      }, owner.signal) : () => {};
    return () => { owner.abort(); cancel(); cancelOffline(); };
  }, [state]);

  if (state.phase === "error") throw state.error;
  if (state.phase === "loading") return <StartupShell />;
  const WorkbenchRoot = state.module.b;
  return (
    <UiPreferencesProvider runtime={state.preferences}>
      <WorkbenchIntlProvider controller={state.locale} target={document.documentElement}>
        <WorkbenchRoot application={state.application} />
        {state.application.supervisor.hostProfileStorageError ? <HostProfileStorageNotice /> : null}
      </WorkbenchIntlProvider>
    </UiPreferencesProvider>
  );
}

export function mountWorkbench(startup: WorkbenchBootstrap) {
  const reactRoot = ReactDOM.createRoot(rootElement);
  const retirePage = bindPageLifecycle(window, () => {
    startup.retirePreparation();
    releasePreview();
    releaseAppearanceProjector();
    try { clientRuntime.dispose(); } finally { reactRoot.unmount(); }
  });
  reactRoot.render(
    <RuntimeErrorBoundary>
      <ApplicationBootstrap {...startup} />
    </RuntimeErrorBoundary>,
  );
  window.requestAnimationFrame(() => {
    document.getElementById("opencraft-bootstrap")?.remove();
  });
  import.meta.hot?.dispose(retirePage);
}
