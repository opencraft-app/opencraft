import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildOpenCraftThemeCssProperties,
  frostThemePalette,
  graphiteThemePalette,
  lavenderThemePalette,
  longingThemePalette,
  mistThemePalette,
  opencraftCanvasThemePalette,
  opencraftNeutralThemePalette,
  porcelainThemePalette,
  seeThemePalette,
} from "../../design-system/src/theme-engine.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const valdiRoot = resolve(scriptDir, "..");
const repoRoot = resolve(valdiRoot, "../..");
const targetFile = resolve(valdiRoot, "src/shell-catalog.generated.ts");

const paperPalette = {
  light: {
    accent: "#3478f6",
    contrast: 46,
    fonts: { code: null, ui: null },
    ink: "#202124",
    opaqueWindows: false,
    surface: "#fbfaf7",
    semanticColors: {
      diffAdded: "#18864b",
      diffRemoved: "#c13a35",
      skill: "#8457c5",
    },
  },
  dark: {
    accent: "#6ea8ff",
    contrast: 58,
    fonts: { code: null, ui: null },
    ink: "#f2f1ed",
    opaqueWindows: false,
    surface: "#1b1b1a",
    semanticColors: {
      diffAdded: "#55bd82",
      diffRemoved: "#f06b65",
      skill: "#b693ef",
    },
  },
};

const THEME_ENTRIES = [
  {
    id: "porcelain",
    label: "Porcelain",
    description: "White content and soft gray navigation with Longing’s translucent material.",
    source: "core",
    palettes: porcelainThemePalette,
  },
  {
    id: "neutral",
    label: "Neutral",
    description: "A neutral palette with light and dark appearances.",
    source: "core",
    palettes: opencraftNeutralThemePalette,
  },
  {
    id: "canvas",
    label: "Canvas",
    description: "A quiet, web-native canvas.",
    source: "core",
    palettes: opencraftCanvasThemePalette,
  },
  {
    id: "frost",
    label: "Frost",
    description: "A cool translucent Sidebar with a lighter fixed material.",
    source: "core",
    palettes: frostThemePalette,
  },
  {
    id: "longing",
    label: "Longing",
    description: "Blue glass with translucent navigation and soft surface transitions.",
    source: "core",
    palettes: longingThemePalette,
  },
  {
    id: "lavender",
    label: "Lavender",
    description: "A soft lavender workspace with a quiet UI palette.",
    source: "core",
    palettes: lavenderThemePalette,
  },
  {
    id: "graphite",
    label: "Graphite",
    description: "Quiet grayscale layers, crisp controls, and an opaque workspace.",
    source: "core",
    palettes: graphiteThemePalette,
  },
  {
    id: "mist",
    label: "Mist",
    description: "Close neutral surfaces with a quiet, unified canvas.",
    source: "core",
    palettes: mistThemePalette,
  },
  {
    id: "see",
    label: "See",
    description: "Sky, warm light, and soft translucent surfaces.",
    source: "core",
    palettes: seeThemePalette,
  },
  {
    id: "opencraft.theme-pack.paper",
    label: "Paper",
    description: "A warmer, softer work surface with consistent light and dark contrast.",
    source: "extension",
    palettes: paperPalette,
  },
];

function parseColorTuple(raw) {
  if (!raw || typeof raw !== "string") return null;
  const s = raw.trim();
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16), 1];
    }
    if (hex.length === 6) {
      return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 1];
    }
    if (hex.length === 8) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        +(parseInt(hex.slice(6, 8), 16) / 255).toFixed(3),
      ];
    }
  }
  const modernMatch = s.match(/^rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/i);
  if (modernMatch) {
    let a = modernMatch[4] !== undefined ? parseFloat(modernMatch[4]) : 1;
    if (modernMatch[5] === "%") a /= 100;
    return [Math.round(+modernMatch[1]), Math.round(+modernMatch[2]), Math.round(+modernMatch[3]), +a.toFixed(3)];
  }
  const legacyMatch = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (legacyMatch) {
    const a = legacyMatch[4] !== undefined ? parseFloat(legacyMatch[4]) : 1;
    return [Math.round(+legacyMatch[1]), Math.round(+legacyMatch[2]), Math.round(+legacyMatch[3]), +a.toFixed(3)];
  }
  return null;
}

function formatTuple(tuple) {
  const [r, g, b, a] = tuple;
  if (a >= 0.999) {
    return (
      "#" +
      [r, g, b]
        .map((n) =>
          Math.max(0, Math.min(255, Math.round(n)))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
    );
  }
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${+a.toFixed(3)})`;
}

function normalizeValdiColor(raw, css, fallback) {
  if (!raw || typeof raw !== "string") return fallback;
  let value = raw.trim();
  const varMatch = value.match(/^var\((--[a-zA-Z0-9-]+)(?:,\s*([^)]+))?\)$/);
  if (varMatch) {
    value = css[varMatch[1]] ?? varMatch[2] ?? fallback;
  }
  const mixMatch = value.match(
    /^color-mix\(in srgb,\s*(var\(--[a-zA-Z0-9-]+\)|#[0-9a-fA-F]+|rgba?\([^)]+\))\s+([\d.]+)%,\s*transparent\)$/i,
  );
  if (mixMatch) {
    const innerRaw = mixMatch[1].startsWith("var(") ? (css[mixMatch[1].slice(4, -1)] ?? fallback) : mixMatch[1];
    const base = parseColorTuple(innerRaw);
    if (base) {
      return formatTuple([base[0], base[1], base[2], (base[3] * parseFloat(mixMatch[2])) / 100]);
    }
  }
  const tuple = parseColorTuple(value);
  if (tuple) return formatTuple(tuple);
  return fallback;
}

function blendOver(fgRaw, bgRaw) {
  const fg = parseColorTuple(fgRaw);
  const bg = parseColorTuple(bgRaw);
  if (!fg || !bg) return fgRaw || bgRaw;
  const a = fg[3];
  return formatTuple([fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1]);
}

function buildPaletteRecord(mode, def) {
  const isDark = mode === "dark";
  const css = buildOpenCraftThemeCssProperties(mode, def);
  const fallbackCanvas = isDark ? "#181818" : "#f7f7f7";
  const fallbackSurface = isDark ? "#242424" : "#ffffff";
  const canvas = normalizeValdiColor(
    def.surfaces?.window ?? css["--color-background-surface-under"],
    css,
    fallbackCanvas,
  );
  const surface = normalizeValdiColor(def.surfaces?.panel ?? def.surface, css, fallbackSurface);
  const stageSurface = normalizeValdiColor(def.surface ?? css["--color-surface"], css, surface);
  const recessed = normalizeValdiColor(
    def.surfaces?.input ?? css["--color-surface-secondary"],
    css,
    isDark ? "#2b2b2b" : "#f3f3f3",
  );
  const border = normalizeValdiColor(
    css["--color-border-default"],
    css,
    isDark ? "rgba(237, 237, 237, 0.10)" : "rgba(48, 48, 48, 0.09)",
  );
  const tokens = {
    canvas,
    surface: stageSurface,
    recessed,
    border,
    ink: normalizeValdiColor(def.ink, css, isDark ? "#ededed" : "#303030"),
    muted: normalizeValdiColor(css["--color-text-secondary"], css, isDark ? "#a8a8a8" : "#6b6b6b"),
    disabled: normalizeValdiColor(css["--color-text-tertiary"], css, isDark ? "#727272" : "#9a9a9a"),
    accent: normalizeValdiColor(def.accent, css, "#006acb"),
    accentForeground: normalizeValdiColor(css["--color-text-on-accent"], css, "#ffffff"),
    accentSoft: normalizeValdiColor(css["--color-background-accent"], css, "rgba(0, 106, 203, 0.14)"),
    primaryButton: normalizeValdiColor(css["--color-background-button-primary"], css, isDark ? "#ededed" : "#303030"),
    primaryButtonForeground: normalizeValdiColor(
      css["--color-text-button-primary"],
      css,
      isDark ? "#181818" : "#ffffff",
    ),
    toggleOn: normalizeValdiColor(def.accent, css, "#006acb"),
    toggleThumb: "#ffffff",
    segmentThumb: isDark ? "rgba(237, 237, 237, 0.13)" : "#ffffff",
    navCurrent: normalizeValdiColor(
      css["--color-background-navigation-current"],
      css,
      isDark ? "rgba(237, 237, 237, 0.10)" : "rgba(48, 48, 48, 0.08)",
    ),
    info: normalizeValdiColor(css["--color-badge-blue-foreground"], css, def.accent),
    infoSurface: normalizeValdiColor(css["--color-badge-blue-background"], css, "rgba(0, 106, 203, 0.12)"),
    success: normalizeValdiColor(def.semanticColors?.success ?? css["--color-status-success"], css, "#23764f"),
    successSurface: normalizeValdiColor(css["--color-badge-green-background"], css, "rgba(35, 118, 79, 0.14)"),
    warning: normalizeValdiColor(def.semanticColors?.warning ?? css["--color-text-warning"], css, "#946019"),
    warningSurface: normalizeValdiColor(css["--color-badge-orange-background"], css, "rgba(148, 96, 25, 0.14)"),
    danger: normalizeValdiColor(def.semanticColors?.error ?? css["--color-text-danger"], css, "#c73d3a"),
    dangerSurface: normalizeValdiColor(css["--color-badge-red-background"], css, "rgba(199, 61, 58, 0.14)"),
    skill: normalizeValdiColor(def.semanticColors?.skill, css, "#7956c8"),
    skillSurface: normalizeValdiColor(css["--color-badge-purple-background"], css, "rgba(121, 86, 200, 0.14)"),
    trackOff: isDark ? "rgba(237, 237, 237, 0.20)" : "rgba(48, 48, 48, 0.14)",
    trackSoft: normalizeValdiColor(
      css["--color-background-button-secondary"],
      css,
      isDark ? "rgba(237, 237, 237, 0.08)" : "rgba(48, 48, 48, 0.06)",
    ),
    trackSubtle: normalizeValdiColor(
      css["--color-background-navigation-hover"],
      css,
      isDark ? "rgba(237, 237, 237, 0.05)" : "rgba(48, 48, 48, 0.04)",
    ),
    glassTint: isDark ? "rgba(36, 36, 36, 0.76)" : "rgba(255, 255, 255, 0.78)",
    glassBorder: isDark ? "rgba(237, 237, 237, 0.10)" : "rgba(48, 48, 48, 0.08)",
    overlay: isDark ? "rgba(0, 0, 0, 0.38)" : "rgba(0, 0, 0, 0.20)",
    alert: isDark ? "rgba(36, 36, 36, 0.94)" : "rgba(255, 255, 255, 0.95)",
  };

  const rawSidebar = normalizeValdiColor(
    def.shellMaterial?.sidebarBackground ?? css["--opencraft-sidebar-material-background"] ?? canvas,
    css,
    canvas,
  );
  const preview = {
    sidebarBg: blendOver(rawSidebar, canvas),
    headerBg: surface,
    canvasBg: stageSurface,
    pillBg: tokens.primaryButton,
    previewBorder: border,
  };
  return { tokens, preview };
}

const MESSAGE_KEYS = [
  "navigation.home",
  "navigation.applications",
  "navigation.showSidebar",
  "navigation.hideSidebar",
  "overhome.empty",
  "sidebar.start",
  "sidebar.newChat",
  "sidebar.tasks",
  "sidebar.search",
  "sidebar.empty",
  "sidebar.filters",
  "assets.env.scope",
  "sidebar.flow.recent",
  "sidebar.access.mine",
  "settings.servers",
  "sidebar.allServers",
  "settings.title",
  "settings.back",
  "settings.groups.application",
  "settings.groups.general",
  "settings.machines.run",
  "settings.appearance",
  "settings.appearance.description",
  "settings.interface",
  "settings.interface.description",
  "settings.language",
  "settings.language.default",
  "settings.touchFriendly",
  "settings.touchFriendly.description",
  "settings.touchFriendly.auto",
  "settings.touchFriendly.on",
  "settings.touchFriendly.off",
  "settings.light",
  "settings.dark",
  "settings.system",
  "settings.theme",
  "settings.theme.description",
  "settings.appearance.mode",
  "settings.appearance.follow",
  "settings.chat",
  "settings.chat.valdiSubtitle",
  "settings.chat.valdiBehaviorGroup",
  "settings.chat.immediateFollowUp",
  "settings.chat.immediateFollowUp.description",
  "settings.chat.openPagesInRightPanel",
  "settings.chat.openPagesInRightPanel.description",
  "settings.chat.valdiNotificationsGroup",
  "settings.chat.turnNotifications",
  "settings.chat.turnNotifications.description",
  "settings.push.testLabel",
  "settings.push.test",
  "settings.plugins",
  "settings.plugins.description",
  "settings.plugins.badge",
  "settings.plugins.search",
  "settings.plugins.searchPlaceholder",
  "settings.plugins.sourceFilter",
  "settings.plugins.source.all",
  "settings.plugins.source.builtin",
  "settings.plugins.source.installed",
  "settings.plugins.listGroup",
  "settings.plugins.empty",
  "settings.plugins.noMatch",
  "settings.plugins.backToList",
  "settings.plugins.detailGroup",
  "settings.plugins.row.status",
  "settings.plugins.row.intent",
  "settings.plugins.row.capabilities",
  "settings.plugins.row.sourceUrl",
  "settings.plugins.row.updateFailed",
  "settings.plugins.row.updateFailedDetail",
  "settings.plugins.enable",
  "settings.plugins.disable",
  "settings.plugins.reload",
  "settings.plugins.removeConfirm",
  "settings.plugins.status.active",
  "settings.plugins.status.disabled",
  "settings.plugins.intent.enabled",
  "settings.plugins.intent.disabled",
  "settings.plugins.builtinManagedTitle",
  "settings.plugins.builtinManagedMessage",
  "settings.plugins.installGroup",
  "settings.plugins.installUrlLabel",
  "settings.plugins.installAction",
  "shortcuts.title",
  "shortcuts.sidebar",
  "shortcuts.panel",
  "shortcuts.composer",
  "shortcuts.agentNext",
  "shortcuts.agentPrevious",
  "shortcuts.conversationPrevious",
  "shortcuts.conversationNext",
  "shortcuts.aliases",
  "settings.tokenUsage",
  "tokenUsage.title",
  "tokenUsage.subtitleLocal",
  "tokenUsage.refresh",
  "tokenUsage.noHostTitle",
  "tokenUsage.noHostDescription",
  "settings.contributions.voiceInput",
  "settings.voice.web.description",
  "settings.voice.web.service",
  "settings.voice.web.refresh",
  "settings.voice.web.method",
  "settings.voice.web.methodDescription",
  "settings.voice.web.provider.auto",
  "settings.voice.web.provider.hunyuan",
  "settings.voice.web.provider.browser",
  "settings.voice.web.model",
  "settings.voice.web.modelDescription",
  "settings.voice.web.model.none",
  "settings.voice.web.hunyuanDescription",
  "settings.voice.web.status.unavailable",
  "settings.voice.web.duration",
  "settings.voice.web.durationDescription",
  "settings.voice.web.durationValue",
  "settings.machines.title",
  "settings.machines.server",
  "settings.machines.empty",
  "settings.machines.open",
  "settings.machines.resource.active",
  "welcome.title",
  "welcome.server.connect",
  "mobile.welcome.connectDescription",
  "mobile.welcome.explore",
  "mobile.source",
  "mobile.description",
  "mobile.cancel",
  "mobile.connection.title",
  "mobile.connection.description",
  "mobile.connection.badge",
  "mobile.connection.group",
  "mobile.connection.address",
  "mobile.connection.addressPlaceholder",
  "mobile.connection.addressHint",
  "mobile.connection.nameLabel",
  "mobile.connection.namePlaceholder",
  "mobile.connection.clear",
  "mobile.connection.scanQr",
  "mobile.connection.privacyTitle",
  "mobile.connection.privacyMessage",
  "mobile.connection.connecting",
  "mobile.connection.connected",
  "mobile.connection.failed",
  "common.apply",
  "common.cancel",
  "common.close",
  "common.copied",
  "common.done",
  "common.loading",
  "common.refresh",
  "common.rename",
  "common.retry",
  "common.save",
  "draft.heading",
  "draft.project",
  "draft.chooseProject",
  "draft.startNewTask",
  "panel.open",
  "panel.close",
  "panel.maximize",
  "panel.restore",
  "panel.newTab",
  "panel.noActions",
  "panel.noOpenTabs",
  "panel.noTabs",
  "panel.actionFailed",
  "panel.unavailable",
  "panel.unavailableHint",
  "chat.changes.reviewTitle",
  "chat.changes.readOnly",
  "chat.changes.allFiles",
  "chat.changes.filesNav",
  "chat.changes.loadingDetails",
  "chat.changes.detailsUnavailable",
  "chat.changes.view",
  "sidebar.flow.pinned",
  "sidebar.conversations",
  "sidebar.bots",
  "settings.plugins.removeTitle",
  "settings.plugins.removeDescription",
  "assets.about",
  "assets.addAccount",
  "assets.addConnection",
  "assets.addEnvironment",
  "assets.apiKey",
  "assets.apiUrl",
  "assets.back",
  "assets.basicInfo",
  "assets.cancel",
  "assets.chooseConnection",
  "assets.clearFilters",
  "assets.connection",
];

const LOCALES = ["zh-CN", "en-US", "ms-MY", "th-TH"];
const zhFallback = JSON.parse(
  readFileSync(resolve(repoRoot, "apps/workbench-web/src/i18n/locales/zh-CN.json"), "utf8"),
);
const enFallback = JSON.parse(
  readFileSync(resolve(repoRoot, "apps/workbench-web/src/i18n/locales/en-US.json"), "utf8"),
);

const missingCanonical = MESSAGE_KEYS.filter((k) => zhFallback[k] === undefined && enFallback[k] === undefined);
if (missingCanonical.length > 0) {
  throw new Error(`Missing canonical locale keys: ${missingCanonical.join(", ")}`);
}

const localeBundles = {};
for (const locale of LOCALES) {
  const raw = JSON.parse(readFileSync(resolve(repoRoot, `apps/workbench-web/src/i18n/locales/${locale}.json`), "utf8"));
  const picked = {};
  for (const key of MESSAGE_KEYS) {
    const val = raw[key] ?? enFallback[key] ?? zhFallback[key];
    if (val !== undefined) {
      picked[key] = val;
    }
  }
  localeBundles[locale] = picked;
}

const builtThemes = THEME_ENTRIES.map((entry) => ({
  id: entry.id,
  label: entry.label,
  description: entry.description,
  source: entry.source,
  light: buildPaletteRecord("light", entry.palettes.light),
  dark: buildPaletteRecord("dark", entry.palettes.dark),
}));

const output = `// Generated from @opencraft/design-system/theme-engine and apps/workbench-web/src/i18n/locales via scripts/sync-shell-catalog.mjs.
import type { ColorTokens } from "./tokens";

export type ValdiShellLocale = "zh-CN" | "en-US" | "ms-MY" | "th-TH";

export interface ValdiThemeVariantCatalog {
  readonly tokens: ColorTokens;
  readonly preview: {
    readonly sidebarBg: string;
    readonly headerBg: string;
    readonly canvasBg: string;
    readonly pillBg: string;
    readonly previewBorder: string;
  };
}

export interface ValdiThemeCatalogEntry {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly source: "core" | "extension";
  readonly light: ValdiThemeVariantCatalog;
  readonly dark: ValdiThemeVariantCatalog;
}

export const VALDI_THEME_CATALOG: readonly ValdiThemeCatalogEntry[] = ${JSON.stringify(builtThemes, null, 2)};

export const VALDI_SHELL_LOCALE_OPTIONS: ReadonlyArray<{ readonly id: string; readonly label: string }> = [
  { id: "zh-CN", label: "简体中文" },
  { id: "en-US", label: "English" },
  { id: "ms-MY", label: "Bahasa Melayu" },
  { id: "th-TH", label: "ไทย" },
];

export const VALDI_SHELL_MESSAGES: Readonly<Record<ValdiShellLocale, Readonly<Record<string, string>>>> = ${JSON.stringify(
  localeBundles,
  null,
  2,
)};
`;

if (process.argv.includes("--check")) {
  const current = readFileSync(targetFile, "utf8");
  if (current !== output) {
    console.error(
      "shell-catalog.generated.ts is out of date; run: npx tsx packages/design-system-valdi/scripts/sync-shell-catalog.mjs",
    );
    process.exit(1);
  }
  console.log("Valdi shell catalog is in sync.");
} else {
  writeFileSync(targetFile, output);
  console.log("Wrote packages/design-system-valdi/src/shell-catalog.generated.ts");
}
