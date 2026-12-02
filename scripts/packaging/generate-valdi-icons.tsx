import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as prettier from "prettier";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActionGlyph } from "../../packages/design-system-web/src/icon-glyph";

(globalThis as { React?: typeof React }).React = React;
import {
  AddIcon,
  AgentIcon,
  AppearanceIcon,
  ArchiveIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  AtSignIcon,
  AttachmentIcon,
  BellIcon,
  ChatIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ClockIcon,
  CloseIcon,
  CloudIcon,
  ComposeIcon,
  CopyIcon,
  DatabaseIcon,
  DeleteIcon,
  DiffFileIcon,
  DocumentIcon,
  DownloadIcon,
  EditIcon,
  ExternalLinkIcon,
  FilterIcon,
  FolderIcon,
  ForkIcon,
  GaugeIcon,
  GridIcon,
  HomeIcon,
  HookIcon,
  ImageIcon,
  InfoIcon,
  KeyboardIcon,
  LaptopIcon,
  LayersIcon,
  LightningIcon,
  LinkIcon,
  ListIcon,
  LoadingRingIcon,
  LoginIcon,
  LogoutIcon,
  MicrophoneIcon,
  MinusIcon,
  ModelIcon,
  MoreIcon,
  PatchActivityIcon,
  PeopleIcon,
  PermissionShieldIcon,
  PersonIcon,
  PinIcon,
  RedoIcon,
  RefreshIcon,
  ResetIcon,
  SearchIcon,
  ServerIcon,
  SettingsGearIcon,
  ShareIcon,
  SidebarEmptyIcon,
  SidebarToggleIcon,
  SlidersIcon,
  SparklesIcon,
  StopActivityIcon,
  SunriseIcon,
  TargetIcon,
  TerminalIcon,
  UndoIcon,
  WarningIcon,
  ExtensionsIcon,
} from "../../packages/design-system-web/src/action-icons";
import { sidebarToggleGlyphs } from "@opencraft/design-system/sidebar-toggle-glyphs";
import { agentBrandArtwork } from "../../packages/design-system-web/src/agent-brand-artwork";

// StyleLab-only control preview glyphs rendered through the shared ActionGlyph frame.
const styleLabGlyphs = {
  toggle: (
    <ActionGlyph kind="toggle">
      <rect x="3.5" y="7" width="17" height="10" rx="5" />
      <circle cx="15.5" cy="12" r="2.6" fill="currentColor" stroke="none" />
    </ActionGlyph>
  ),
  segmented: (
    <ActionGlyph kind="segmented">
      <rect x="3.5" y="7" width="17" height="10" rx="4" />
      <rect x="5.4" y="8.9" width="7.2" height="6.2" rx="2.2" fill="currentColor" stroke="none" />
    </ActionGlyph>
  ),
  textfield: (
    <ActionGlyph kind="textfield">
      <rect x="3.5" y="6" width="17" height="12" rx="3" />
      <path d="M7.5 9.5v5" />
    </ActionGlyph>
  ),
  tabbar: (
    <ActionGlyph kind="tabbar">
      <rect x="3.5" y="12.5" width="17" height="6.5" rx="3" />
      <circle cx="8" cy="15.75" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="15.75" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="16" cy="15.75" r="1.1" fill="currentColor" stroke="none" />
    </ActionGlyph>
  ),
  pagecontrol: (
    <ActionGlyph kind="pagecontrol">
      <circle cx="6.5" cy="12" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" opacity={0.4} />
      <circle cx="17.5" cy="12" r="1.7" fill="currentColor" stroke="none" opacity={0.4} />
    </ActionGlyph>
  ),
  sheet: (
    <ActionGlyph kind="sheet">
      <rect x="4" y="4.5" width="16" height="15" rx="3" />
      <path d="M4 13.5h16" />
    </ActionGlyph>
  ),
  key: (
    <ActionGlyph kind="key">
      <circle cx="8" cy="15" r="4.25" />
      <path d="M11.1 11.9 19.5 3.5m-2.5 2.5 2.5 2.5M14.5 8.5l2 2" />
    </ActionGlyph>
  ),
  lock: (
    <ActionGlyph kind="lock">
      <rect x="5.25" y="10.5" width="13.5" height="9.25" rx="2.75" />
      <path d="M8.25 10.5V7.75a3.75 3.75 0 0 1 7.5 0v2.75" />
    </ActionGlyph>
  ),
  inbox: (
    <ActionGlyph kind="inbox">
      <path d="M4 13l2.5-7h11L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <path d="M4 13h4.5l1 2h5l1-2H20" />
    </ActionGlyph>
  ),
};

const canonicalGlyphs: Record<string, ReactElement> = {
  home: <HomeIcon />,
  inbox: styleLabGlyphs.inbox,
  gear: <SettingsGearIcon />,
  link: <LinkIcon />,
  arrowLeft: <ArrowLeftIcon />,
  chevronLeft: <ChevronLeftIcon />,
  chevronRight: <ChevronRightIcon />,
  chevronUp: <ChevronUpIcon />,
  chevronDown: <ChevronDownIcon />,
  check: <CheckIcon />,
  info: <InfoIcon />,
  warning: <WarningIcon />,
  close: <CloseIcon />,
  sparkle: <SparklesIcon />,
  appearance: <AppearanceIcon />,
  database: <DatabaseIcon />,
  plus: <AddIcon />,
  minus: <MinusIcon />,
  external: <ExternalLinkIcon />,
  sunDim: <SunriseIcon />,
  sunMax: <AppearanceIcon />,
  toggle: styleLabGlyphs.toggle,
  slider: <SlidersIcon />,
  segmented: styleLabGlyphs.segmented,
  textfield: styleLabGlyphs.textfield,
  tabbar: styleLabGlyphs.tabbar,
  pagecontrol: styleLabGlyphs.pagecontrol,
  list: <ListIcon />,
  sheet: styleLabGlyphs.sheet,
  server: <ServerIcon />,
  laptop: <LaptopIcon />,
  terminal: <TerminalIcon />,
  copy: <CopyIcon />,
  grid: <GridIcon />,
  search: <SearchIcon />,
  bot: <AgentIcon />,
  gauge: <GaugeIcon />,
  refresh: <RefreshIcon />,
  user: <PersonIcon />,
  chat: <ChatIcon />,
  bell: <BellIcon />,
  puzzle: <ExtensionsIcon />,
  key: styleLabGlyphs.key,
  lock: styleLabGlyphs.lock,
  compose: <ComposeIcon />,
  folder: <FolderIcon />,
  pin: <PinIcon />,
  clock: <ClockIcon />,
  target: <TargetIcon />,
  more: <MoreIcon />,
  filter: <FilterIcon />,
  edit: <EditIcon />,
  fork: <ForkIcon />,
  archive: <ArchiveIcon />,
  trash: <DeleteIcon />,
  layers: <LayersIcon />,
  login: <LoginIcon />,
  logout: <LogoutIcon />,
  spinner: <LoadingRingIcon />,
  keyboard: <KeyboardIcon />,
  mic: <MicrophoneIcon />,
  shield: <PermissionShieldIcon />,
  sidebar: <SidebarToggleIcon sidebarOpen={true} />,
  sidebarCollapsed: <SidebarToggleIcon sidebarOpen={false} />,
  sidebarLeft: <SidebarToggleIcon sidebarOpen={false} />,
  sidebarLeftOpen: <SidebarToggleIcon sidebarOpen={true} />,
  panelRight: (
    <svg width="20" height="20" viewBox={sidebarToggleGlyphs.viewBox} fill="none" xmlns="http://www.w3.org/2000/svg">
      <path transform="translate(20 0) scale(-1 1)" d={sidebarToggleGlyphs.hidden} fill="currentColor" />
    </svg>
  ),
  panelRightOpen: (
    <svg width="20" height="20" viewBox={sidebarToggleGlyphs.viewBox} fill="none" xmlns="http://www.w3.org/2000/svg">
      <path transform="translate(20 0) scale(-1 1)" d={sidebarToggleGlyphs.visible} fill="currentColor" />
    </svg>
  ),
  sidebarEmpty: <SidebarEmptyIcon />,
  cloud: <CloudIcon />,
  model: <ModelIcon />,
  lightning: <LightningIcon filled={false} />,
  lightningOutline: <LightningIcon filled={false} />,
  lightningFilled: <LightningIcon filled={true} />,
  reset: <ResetIcon />,
  patch: <PatchActivityIcon />,
  diffFile: <DiffFileIcon />,
  arrowUp: <ArrowUpIcon />,
  arrowDown: <ArrowDownIcon />,
  reply: <UndoIcon />,
  forward: <RedoIcon />,
  download: <DownloadIcon />,
  share: <ShareIcon />,
  users: <PeopleIcon />,
  hook: <HookIcon />,
  stop: <StopActivityIcon />,
  attachment: <AttachmentIcon />,
  image: <ImageIcon />,
  file: <DocumentIcon />,
  at: <AtSignIcon />,
  brandOpenCraft: (
    <svg width="64" height="64" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="m23 20-12 12 12 12m18-24 12 12-12 12M36 17l-8 30" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  qrCode: (
    <ActionGlyph kind="qr-code">
      <rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.4" />
      <rect x="14" y="3.5" width="6.5" height="6.5" rx="1.4" />
      <rect x="3.5" y="14" width="6.5" height="6.5" rx="1.4" />
      <rect x="5.9" y="5.9" width="1.7" height="1.7" rx="0.4" fill="currentColor" stroke="none" />
      <rect x="16.4" y="5.9" width="1.7" height="1.7" rx="0.4" fill="currentColor" stroke="none" />
      <rect x="5.9" y="16.4" width="1.7" height="1.7" rx="0.4" fill="currentColor" stroke="none" />
      <path d="M14 14h2.5v2.5H14V14Zm4 0h2.5v2.5H18V14Zm-2 4h4.5v2.5H16V18Zm-2 1.25v1.25" />
    </ActionGlyph>
  ),
};

function normalizeBrandDataUri(dataUri: string): string {
  const prefix = "data:image/svg+xml;base64,";
  const rawSvg = dataUri.startsWith(prefix) ? Buffer.from(dataUri.slice(prefix.length), "base64").toString("utf8") : dataUri;
  let svg = rawSvg
    .replace(/<title>[\s\S]*?<\/title>/gu, "")
    .replace(/\s+style="[^"]*"/gu, "")
    .replace(/\bwidth="[^"]*"/u, 'width="72"')
    .replace(/\bheight="[^"]*"/u, 'height="72"')
    .replaceAll("currentColor", "#000000");
  if (!svg.includes('xmlns="http://www.w3.org/2000/svg"')) {
    svg = svg.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
  }
  return `${prefix}${Buffer.from(svg, "utf8").toString("base64")}`;
}

const brandDataUris: Record<string, string> = {
  brandCodex: normalizeBrandDataUri(agentBrandArtwork.codex),
  brandClaude: normalizeBrandDataUri(agentBrandArtwork.claude),
  brandCursor: normalizeBrandDataUri(agentBrandArtwork.cursor),
  brandCodebuddy: normalizeBrandDataUri(agentBrandArtwork.codebuddy),
  brandGemini: normalizeBrandDataUri(agentBrandArtwork.gemini),
  brandPi: normalizeBrandDataUri(agentBrandArtwork.pi),
};

function serializeSkiaCompatibleSvg(name: string, element: ReactElement): string {
  let svg = renderToStaticMarkup(element);
  if (!svg.includes('xmlns="http://www.w3.org/2000/svg"')) {
    svg = svg.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
  }
  // SidebarEmptyIcon relies on CSS in Web for stroke/fill defaults; make them explicit for Skia SkSVGDOM.
  if (name === "sidebarEmpty") {
    svg = svg.replace(
      "<svg ",
      '<svg width="72" height="72" fill="none" stroke="#000000" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" ',
    );
  } else {
    // Normalize intrinsic container size to 72x72 (3x Super Retina) while preserving viewBox (24x24 or 20x20).
    svg = svg.replace(/\bwidth="\d+"/u, 'width="72"').replace(/\bheight="\d+"/u, 'height="72"');
  }
  svg = svg
    .replaceAll("currentColor", "#000000")
    .replace(/\s+focusable="[^"]*"/gu, "")
    .replace(/\s+aria-hidden="[^"]*"/gu, "")
    .replace(/\s+class="[^"]*"/gu, "")
    .replace(/\s+data-[a-z-]+="[^"]*"/gu, "");
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

const serializedIcons: Record<string, string> = {
  ...Object.fromEntries(Object.entries(canonicalGlyphs).map(([name, el]) => [name, serializeSkiaCompatibleSvg(name, el)])),
  ...brandDataUris,
};
const iconNames = Object.keys(serializedIcons);
const output = new URL("../../packages/design-system-valdi/src/icons.generated.ts", import.meta.url);

const lines = [
  "// AUTO-GENERATED by scripts/packaging/generate-valdi-icons.tsx — DO NOT EDIT MANUALLY.",
  "// Source of truth: @opencraft/design-system-web/action-icons.",
  "",
  "export type IconName =",
  ...iconNames.map((name, idx) => `  | ${JSON.stringify(name)}${idx === iconNames.length - 1 ? ";" : ""}`),
  "",
  "export const VALDI_ICON_DATA_URIS: Record<IconName, string> = {",
  ...iconNames.map((name) => `  ${JSON.stringify(name)}: ${JSON.stringify(serializedIcons[name]!)},`),
  "};",
  "",
];

const rawContent = lines.join("\n");
const prettierConfig = (await prettier.resolveConfig(fileURLToPath(output))) ?? {};
const content = await prettier.format(rawContent, {
  ...prettierConfig,
  filepath: fileURLToPath(output),
});

if (process.argv.includes("--check")) {
  const existing = readFileSync(output, "utf8");
  if (existing !== content) {
    throw new Error("Valdi SVG icons are stale; run tsx scripts/packaging/generate-valdi-icons.tsx");
  }
  console.log(`Valdi canonical SVG icons verified (${iconNames.length} icons).`);
} else {
  writeFileSync(output, content, "utf8");
  console.log(
    `Generated ${iconNames.length} canonical Valdi SVG icons -> packages/design-system-valdi/src/icons.generated.ts`,
  );
}
