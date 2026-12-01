import { build, type Plugin } from "vite";
import { createWorkbenchWebConfig } from "@opencraft/workbench-web/vite-config";
import { realpathSync } from "node:fs";
import { mkdir, writeFile, rm, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageModules } from "./packaged-modules.mjs";
import { startPackagedModules } from "./packaged-module-runtime.mjs";
import type { PackagedAssetInput } from "./packaged-resources.mjs";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.resolve(packageRoot, "../..");
const webRoot = path.join(repoRoot, "apps/workbench-web");

export const DEFAULT_PACKAGED_WORKBENCH_OUT_DIR = path.join(packageRoot, "dist/web-bundle");
export const PACKAGED_WORKBENCH_ICON_PATH = path.join(packageRoot, "assets/icon-1024.png");

export interface BuildPackagedWorkbenchOptions {
  readonly outDir?: string;
  readonly legacyExpoAppRoot?: string;
  readonly endpoint?: string;
  readonly hostId?: string;
}

export async function buildPackagedWorkbench(options: BuildPackagedWorkbenchOptions = {}): Promise<{
  readonly outDir: string;
  readonly htmlPath: string;
  readonly manifestPath: string;
  readonly resourcesDir: string;
  readonly moduleCount: number;
  readonly totalBytes: number;
}> {
  const outDir = path.resolve(options.outDir ?? DEFAULT_PACKAGED_WORKBENCH_OUT_DIR);
  const endpoint = (
    options.endpoint ??
    process.env.OPENCRAFT_MOBILE_APPSERVER_WS_URL ??
    process.env.EXPO_PUBLIC_APPSERVER_WS_URL
  )?.trim();
  if (endpoint) {
    const url = new URL(endpoint);
    if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("Mobile AppServer must be a credential-free ws/wss URL");
    }
  }
  const hostId =
    (
      options.hostId ??
      process.env.OPENCRAFT_MOBILE_APPSERVER_HOST_ID ??
      process.env.EXPO_PUBLIC_APPSERVER_HOST_ID
    )?.trim() || "local";
  const hosts = endpoint ? [{ hostId, label: "AppServer", kind: "remote-control", url: endpoint }] : [];

  // Reuse the canonical Web compiler, aliases and browser compatibility checks.
  // Keep Web's lazy graph, with native reads restricted to generated package IDs.
  process.env.OPENCRAFT_BUILD_TARGET = "mobile";
  const config = createWorkbenchWebConfig({ mode: "production", command: "build" }, { pluginBranding: false });
  const plugins = (config.plugins ?? [])
    .flat()
    .filter(
      (plugin) =>
        plugin &&
        !(
          typeof plugin === "object" &&
          "name" in plugin &&
          [
            "opencraft-startup-resources",
            "opencraft-optional-web-assets",
            "opencraft-preview-bridge-asset",
            "opencraft-release-metadata",
          ].includes(plugin.name)
        ),
    );

  let moduleCount = 0;
  let totalBytes = 0;

  const capture: Plugin = {
    name: "opencraft-packaged-mobile-workbench",
    enforce: "post",
    generateBundle: {
      order: "post",
      async handler(_outputOptions, bundle) {
        const bundleItems = Object.values(bundle);
        const chunks = bundleItems.filter(
          (item): item is Extract<(typeof bundleItems)[number], { type: "chunk" }> => item.type === "chunk",
        );
        const assets = bundleItems.filter(
          (item): item is Extract<(typeof bundleItems)[number], { type: "asset" }> => item.type === "asset",
        );
        const css = assets
          .filter((item) => item.fileName.endsWith(".css"))
          .map((item) => (typeof item.source === "string" ? item.source : Buffer.from(item.source).toString()))
          .join("\n");
        // Reject emitted executable/style/worker resources outside the document.
        const unbundled: PackagedAssetInput[] = assets
          .filter((item) => !item.fileName.endsWith(".css") && !item.fileName.endsWith(".md"))
          .map((item) => ({ fileName: item.fileName, source: item.source }));
        // Default branding is a public-path contract rather than a Vite import.
        // Close this asset too; the packaged document has no HTTP public directory.
        unbundled.push({
          fileName: "opencraft-icon.svg",
          source: await readFile(path.join(webRoot, "public/opencraft-icon.svg")),
        });
        const { manifest, resources } = packageModules(chunks, unbundled);
        const script = `(${startPackagedModules.toString()})(${JSON.stringify(manifest)});`.replace(
          /<\/script/giu,
          "<\\/script",
        );
        const styles = css.replace(/<\/style/giu, "<\\/style");
        const csp =
          "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline'; img-src https: http: data: blob:; font-src data:; connect-src https: http: wss: ws: data: blob:; media-src https: http: data: blob:; worker-src blob: data:; frame-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'";
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content"><meta http-equiv="Content-Security-Policy" content="${csp}"><title>OpenCraft</title><style>${styles}</style></head><body><div id="root"></div><script>/*OPENCRAFT_MOBILE_IDENTITY*/</script><script type="module">${script}</script></body></html>`;

        const resourcesDir = path.join(outDir, "mobile-resources");
        await rm(outDir, { recursive: true, force: true });
        await mkdir(resourcesDir, { recursive: true });
        for (const [id, code] of resources) {
          await writeFile(path.join(resourcesDir, `${id}.ocasset`), code);
        }
        const manifestJson = JSON.stringify(manifest);
        await writeFile(path.join(outDir, "mobile-resources.json"), manifestJson);
        await writeFile(path.join(outDir, "mobile-workbench.html"), html);

        if (options.legacyExpoAppRoot) {
          const expoRoot = path.resolve(options.legacyExpoAppRoot);
          const assetRoot = path.join(expoRoot, "assets/mobile-resources");
          const publicRoot = path.join(expoRoot, "public/mobile-resources");
          await Promise.all([
            rm(assetRoot, { recursive: true, force: true }),
            rm(publicRoot, { recursive: true, force: true }),
          ]);
          await Promise.all([mkdir(assetRoot, { recursive: true }), mkdir(publicRoot, { recursive: true })]);
          for (const [id, code] of resources) {
            await Promise.all([
              writeFile(path.join(assetRoot, `${id}.ocasset`), code),
              writeFile(path.join(publicRoot, `${id}.ocasset`), code),
            ]);
          }
          await writeFile(
            path.join(expoRoot, "assets/mobile-resources.cjs"),
            "module.exports = {\n" +
              [...resources.keys()]
                .map((id) => `${JSON.stringify(id)}: require(${JSON.stringify(`./mobile-resources/${id}.ocasset`)}),`)
                .join("\n") +
              "\n};\n",
          );
          await writeFile(path.join(expoRoot, "assets/mobile-resources.json"), manifestJson);
          await writeFile(path.join(expoRoot, "assets/mobile-workbench.html"), html);
          await writeFile(path.join(expoRoot, "public/mobile-workbench.html"), html);
        }

        moduleCount = resources.size;
        totalBytes = [...resources.values()].reduce(
          (total, code) => total + Buffer.byteLength(code),
          Buffer.byteLength(html),
        );
        console.log(
          `Packaged Web Workbench: bootstrap ${Buffer.byteLength(html)} bytes, ${moduleCount} lazy modules, total ${totalBytes} bytes -> ${outDir}`,
        );
      },
    },
  };

  await build({
    ...config,
    configFile: false,
    root: webRoot,
    base: "./",
    publicDir: false,
    plugins: [...plugins, capture],
    define: {
      ...config.define,
      "import.meta.env.VITE_APPSERVER_HOSTS_JSON": JSON.stringify(hosts.length ? JSON.stringify(hosts) : ""),
      "import.meta.env.VITE_APPSERVER_WS_URL": JSON.stringify(endpoint ?? ""),
      // The packaged document's synthetic origin is not a server. Only explicitly
      // configured Host profiles may connect; do not invent a HyperNode there.
      "import.meta.env.VITE_HYPERNODE_PLUGIN": JSON.stringify("disabled"),
    },
    build: {
      ...config.build,
      write: false,
      manifest: false,
      sourcemap: false,
      outDir: path.join(packageRoot, ".cache/web-workbench"),
      copyPublicDir: false,
      assetsInlineLimit: () => true,
      cssCodeSplit: false,
      modulePreload: false,
      rolldownOptions: { input: path.join(webRoot, "src/mobile-main.ts"), output: { format: "es" } },
    },
  });

  return {
    outDir,
    htmlPath: path.join(outDir, "mobile-workbench.html"),
    manifestPath: path.join(outDir, "mobile-resources.json"),
    resourcesDir: path.join(outDir, "mobile-resources"),
    moduleCount,
    totalBytes,
  };
}

function parseCliOutDir(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out-dir") {
      const next = argv[i + 1];
      if (!next) throw new Error("Missing value after --out-dir");
      return next;
    }
    if (arg?.startsWith("--out-dir=")) {
      return arg.slice("--out-dir=".length);
    }
  }
  return undefined;
}

const entryArg = process.argv[1];
if (entryArg && realpathSync(entryArg) === realpathSync(fileURLToPath(import.meta.url))) {
  await buildPackagedWorkbench({ outDir: parseCliOutDir(process.argv.slice(2)) });
}
