// Standalone Releases & Version Archive Download Portal for `https://releases.opencraft.app`
// and the Cloudflare Edge Worker (`opencraft-releases-portal`) that serves both the HTML
// portal at `/` and zero-egress R2 binary / channel objects with RFC 9110 Range support.
import type { ReleaseArchiveIndex } from "../../packages/app-host-protocol/src/client-updates.ts";

export const DEFAULT_RELEASES_PORTAL_WORKER = "opencraft-releases-portal";

export const OPENCRAFT_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#202020"/><path d="m23 20-12 12 12 12m18-24 12 12-12 12M36 17l-8 30" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export type ByteRangeResolution =
  | { readonly kind: "full" }
  | { readonly kind: "partial"; readonly offset: number; readonly length: number }
  | { readonly kind: "unsatisfiable" };

/**
 * Parses a standard single-part HTTP `Range: bytes=start-end` header against `totalSize`
 * in constant time without polynomial backtracking.
 */
export function parseHttpByteRange(rangeHeader: string | null, totalSize: number): ByteRangeResolution {
  if (!rangeHeader) return { kind: "full" };
  const trimmed = rangeHeader.trim();
  const match = /^bytes=(\d{0,20})-(\d{0,20})$/u.exec(trimmed);
  if (!match) return { kind: "full" };
  if (totalSize <= 0) return { kind: "unsatisfiable" };

  const startStr = match[1] ?? "";
  const endStr = match[2] ?? "";
  if (!startStr && !endStr) return { kind: "unsatisfiable" };

  if (!startStr) {
    const suffixLength = Number(endStr);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: "unsatisfiable" };
    }
    const length = Math.min(suffixLength, totalSize);
    return { kind: "partial", offset: totalSize - length, length };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return { kind: "unsatisfiable" };
  }

  if (!endStr) {
    return { kind: "partial", offset: start, length: totalSize - start };
  }

  const requestedEnd = Number(endStr);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return { kind: "unsatisfiable" };
  }
  const clampedEnd = Math.min(requestedEnd, totalSize - 1);
  return { kind: "partial", offset: start, length: clampedEnd - start + 1 };
}

function serializeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

export function createEmptyReleaseArchiveIndex(nowIso = new Date().toISOString()): ReleaseArchiveIndex {
  return {
    schemaVersion: 1,
    updatedAt: nowIso,
    latestStableVersion: null,
    latestBetaVersion: null,
    releases: [],
  };
}

export function renderReleasesPortalHtml(
  initialArchive: ReleaseArchiveIndex = createEmptyReleaseArchiveIndex(),
): string {
  const seedJson = serializeJsonForHtmlScript(initialArchive);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#141513" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f6f5f0" media="(prefers-color-scheme: light)">
  <title>OpenCraft Releases — Downloads &amp; Version Archive</title>
  <meta name="description" content="Official OpenCraft desktop and Android installers, SHA-256 checksums, and historical release archive.">
  <link rel="icon" href="/opencraft.svg" type="image/svg+xml">
  <style>
    :root {
      color-scheme: dark light;
      --page: #141513;
      --panel: #181a17;
      --panel-elevated: #1e211d;
      --panel-hover: #232722;
      --ink: #f4f1e9;
      --muted: #b8b8ae;
      --soft: #8d9085;
      --line: #2e312a;
      --line-strong: #43473d;
      --accent: #ffa876;
      --button-bg: #ffac7c;
      --button-bg-hover: #ffc09b;
      --button-fg: #20170f;
      --badge-stable-bg: rgba(74, 222, 128, 0.14);
      --badge-stable-fg: #7ee2a0;
      --badge-beta-bg: rgba(255, 168, 118, 0.15);
      --badge-beta-fg: #ffb58a;
      --badge-revoked-bg: rgba(248, 113, 113, 0.16);
      --badge-revoked-fg: #fca5a5;
      --code-bg: #111310;
      --shadow: 0 20px 48px rgba(0, 0, 0, 0.28);
      --frame: 1120px;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      font-synthesis: none;
    }

    :root[data-theme="light"] {
      color-scheme: light;
      --page: #f6f5f0;
      --panel: #ffffff;
      --panel-elevated: #fbfaf7;
      --panel-hover: #f0efe9;
      --ink: #181916;
      --muted: #55584f;
      --soft: #707369;
      --line: #e2e0d7;
      --line-strong: #cbc8bc;
      --accent: #b84a14;
      --button-bg: #181916;
      --button-bg-hover: #2d2f29;
      --button-fg: #f8f7f3;
      --badge-stable-bg: rgba(22, 163, 74, 0.11);
      --badge-stable-fg: #15803d;
      --badge-beta-bg: rgba(184, 74, 20, 0.11);
      --badge-beta-fg: #b84a14;
      --badge-revoked-bg: rgba(220, 38, 38, 0.11);
      --badge-revoked-fg: #b91c1c;
      --code-bg: #f1f0ea;
      --shadow: 0 14px 34px rgba(24, 25, 22, 0.06);
    }

    @media (prefers-color-scheme: light) {
      :root:not([data-theme="dark"]) {
        color-scheme: light;
        --page: #f6f5f0;
        --panel: #ffffff;
        --panel-elevated: #fbfaf7;
        --panel-hover: #f0efe9;
        --ink: #181916;
        --muted: #55584f;
        --soft: #707369;
        --line: #e2e0d7;
        --line-strong: #cbc8bc;
        --accent: #b84a14;
        --button-bg: #181916;
        --button-bg-hover: #2d2f29;
        --button-fg: #f8f7f3;
        --badge-stable-bg: rgba(22, 163, 74, 0.11);
        --badge-stable-fg: #15803d;
        --badge-beta-bg: rgba(184, 74, 20, 0.11);
        --badge-beta-fg: #b84a14;
        --badge-revoked-bg: rgba(220, 38, 38, 0.11);
        --badge-revoked-fg: #b91c1c;
        --code-bg: #f1f0ea;
        --shadow: 0 14px 34px rgba(24, 25, 22, 0.06);
      }
    }

    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--page);
      color: var(--ink);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    h1, h2, h3, p, pre { margin: 0; }
    a { color: inherit; text-decoration: none; }
    button, input { font: inherit; color: inherit; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }

    .frame { width: min(var(--frame), calc(100% - 48px)); margin-inline: auto; }

    .site-header {
      border-bottom: 1px solid var(--line);
      background: var(--page);
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .header-inner {
      min-height: 68px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      min-height: 44px;
      font-weight: 670;
      font-size: 1.05rem;
      letter-spacing: -0.025em;
    }
    .brand-tag {
      font-weight: 520;
      font-size: 0.82rem;
      color: var(--muted);
      padding: 2px 8px;
      border: 1px solid var(--line);
      border-radius: 999px;
    }
    .nav-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .nav-link, .ghost-btn {
      min-height: 38px;
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 0.86rem;
      color: var(--muted);
      display: inline-flex;
      align-items: center;
      gap: 5px;
      background: transparent;
      border: 1px solid transparent;
      cursor: pointer;
    }
    .nav-link:hover, .ghost-btn:hover {
      color: var(--ink);
      background: var(--panel-hover);
    }
    .ghost-btn { border-color: var(--line); }

    .hero { padding-block: 44px 32px; }
    .hero-top {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 20px;
      flex-wrap: wrap;
      margin-bottom: 24px;
    }
    .eyebrow {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 0.84rem;
      font-weight: 560;
      color: var(--muted);
      margin-bottom: 10px;
    }
    .signal {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--accent);
    }
    h1 {
      font-size: clamp(1.95rem, 3.8vw, 2.85rem);
      line-height: 1.08;
      letter-spacing: -0.035em;
      font-weight: 660;
    }
    .subtitle {
      margin-top: 10px;
      color: var(--muted);
      font-size: 1rem;
      max-width: 58ch;
    }

    .segmented {
      display: inline-flex;
      padding: 4px;
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 10px;
      gap: 4px;
    }
    .seg-btn {
      min-height: 38px;
      padding: 6px 14px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--muted);
      font-size: 0.86rem;
      font-weight: 580;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .seg-btn[aria-selected="true"] {
      background: var(--panel-hover);
      color: var(--ink);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
    }
    .seg-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .featured-card {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 16px;
      padding: 28px;
      box-shadow: var(--shadow);
    }
    .featured-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
      gap: 28px;
      align-items: start;
    }
    .version-row {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 12px;
    }
    .version-title {
      font-size: 1.5rem;
      font-weight: 670;
      letter-spacing: -0.025em;
      font-variant-numeric: tabular-nums;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 0.76rem;
      font-weight: 620;
      letter-spacing: 0.01em;
    }
    .badge-stable { background: var(--badge-stable-bg); color: var(--badge-stable-fg); }
    .badge-beta { background: var(--badge-beta-bg); color: var(--badge-beta-fg); }
    .badge-revoked { background: var(--badge-revoked-bg); color: var(--badge-revoked-fg); }

    .meta-line {
      font-size: 0.85rem;
      color: var(--soft);
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      margin-bottom: 20px;
      font-variant-numeric: tabular-nums;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }
    .meta-line a:hover { color: var(--ink); text-decoration: underline; }

    .cta-box {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      margin-bottom: 14px;
    }
    .btn-primary {
      min-height: 46px;
      padding: 10px 20px;
      border-radius: 10px;
      background: var(--button-bg);
      color: var(--button-fg);
      font-weight: 650;
      font-size: 0.92rem;
      display: inline-flex;
      align-items: center;
      gap: 10px;
      border: 1px solid transparent;
      cursor: pointer;
    }
    .btn-primary:hover { background: var(--button-bg-hover); }
    .btn-secondary {
      min-height: 46px;
      padding: 10px 15px;
      border-radius: 10px;
      background: transparent;
      border: 1px solid var(--line-strong);
      color: var(--ink);
      font-weight: 560;
      font-size: 0.86rem;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
    }
    .btn-secondary:hover { background: var(--panel-hover); }
    .btn-size { opacity: 0.76; font-weight: 520; font-size: 0.84rem; }

    .sha-bar {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      max-width: 100%;
      padding: 7px 11px;
      background: var(--code-bg);
      border: 1px solid var(--line);
      border-radius: 8px;
      font-size: 0.78rem;
      color: var(--muted);
    }
    .sha-bar code {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 36ch;
    }
    .copy-mini {
      min-height: 28px;
      padding: 3px 8px;
      border-radius: 6px;
      border: 1px solid var(--line-strong);
      background: var(--panel);
      color: var(--ink);
      font-size: 0.75rem;
      cursor: pointer;
      white-space: nowrap;
    }
    .copy-mini:hover { background: var(--panel-hover); }

    .notes-box {
      margin-top: 18px;
      padding-top: 16px;
      border-top: 1px solid var(--line);
    }
    .notes-label {
      font-size: 0.78rem;
      font-weight: 610;
      color: var(--soft);
      text-transform: uppercase;
      letter-spacing: 0.04em;
      margin-bottom: 8px;
    }
    .notes-pre {
      white-space: pre-wrap;
      word-break: break-word;
      font-family: inherit;
      font-size: 0.88rem;
      color: var(--muted);
      line-height: 1.6;
      max-height: 220px;
      overflow-y: auto;
    }

    .platform-list {
      background: var(--panel-elevated);
      border: 1px solid var(--line);
      border-radius: 12px;
      overflow: hidden;
    }
    .platform-list-header {
      padding: 11px 15px;
      font-size: 0.8rem;
      font-weight: 610;
      color: var(--soft);
      border-bottom: 1px solid var(--line);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .platform-row {
      padding: 11px 15px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      border-bottom: 1px solid var(--line);
      font-size: 0.86rem;
    }
    .platform-row:last-child { border-bottom: 0; }
    .platform-name { font-weight: 560; }
    .platform-sub { font-size: 0.77rem; color: var(--soft); }
    .platform-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: none;
    }
    .dl-pill {
      min-height: 34px;
      padding: 5px 11px;
      border-radius: 7px;
      border: 1px solid var(--line-strong);
      background: var(--panel);
      font-size: 0.8rem;
      font-weight: 570;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .dl-pill:hover { background: var(--panel-hover); }

    .archive-section { padding-block: 26px 72px; }
    .archive-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }
    .archive-title {
      font-size: 1.3rem;
      font-weight: 650;
      letter-spacing: -0.02em;
    }
    .archive-controls {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .search-input {
      min-height: 38px;
      padding: 7px 12px;
      border-radius: 8px;
      border: 1px solid var(--line);
      background: var(--panel);
      font-size: 0.86rem;
      min-width: 220px;
    }
    .search-input::placeholder { color: var(--soft); }

    .archive-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    details.archive-item {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 12px;
      overflow: hidden;
    }
    details.archive-item > summary {
      list-style: none;
      cursor: pointer;
      padding: 15px 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
      min-height: 56px;
    }
    details.archive-item > summary::-webkit-details-marker { display: none; }
    details.archive-item > summary:hover { background: var(--panel-hover); }
    .summary-left {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .summary-ver {
      font-weight: 650;
      font-size: 1.02rem;
      font-variant-numeric: tabular-nums;
    }
    .summary-right {
      display: flex;
      align-items: center;
      gap: 14px;
      font-size: 0.83rem;
      color: var(--soft);
      font-variant-numeric: tabular-nums;
    }
    .chevron {
      transition: transform 0.16s ease;
      display: inline-block;
      font-size: 0.78rem;
    }
    details[open] .chevron { transform: rotate(90deg); }
    .archive-body {
      padding: 16px 18px 18px;
      border-top: 1px solid var(--line);
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
      gap: 20px;
      background: var(--panel-elevated);
    }

    .empty-box {
      padding: 40px 24px;
      text-align: center;
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 14px;
      color: var(--muted);
    }

    .site-footer {
      border-top: 1px solid var(--line);
      padding-block: 26px;
      color: var(--soft);
      font-size: 0.84rem;
    }
    .footer-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
    }
    .footer-links { display: flex; gap: 18px; flex-wrap: wrap; }
    .footer-links a:hover { color: var(--ink); }

    @media (max-width: 860px) {
      .featured-grid, .archive-body { grid-template-columns: 1fr; }
    }
    @media (max-width: 600px) {
      .frame { width: calc(100% - 28px); }
      .featured-card { padding: 20px; }
      .search-input { width: 100%; }
      .archive-controls { width: 100%; }
    }
    @media (prefers-reduced-motion: reduce) {
      .chevron { transition: none; }
    }
  </style>
</head>
<body>
  <header class="site-header">
    <div class="frame header-inner">
      <a class="brand" href="https://opencraft.app">
        <img src="/opencraft.svg" width="30" height="30" alt="">
        <span>OpenCraft</span>
        <span class="brand-tag" id="hdr-badge">Releases</span>
      </a>
      <nav class="nav-actions">
        <a class="nav-link" href="https://opencraft.app" id="nav-home">Home</a>
        <a class="nav-link" href="https://github.com/opencraft-app/opencraft/blob/main/docs/README.md" id="nav-docs">Docs</a>
        <a class="nav-link" href="https://github.com/opencraft-app/opencraft/releases" target="_blank" rel="noopener noreferrer">GitHub <span aria-hidden="true">↗</span></a>
        <button type="button" class="ghost-btn" id="theme-btn" aria-label="Toggle color theme">☀/☾</button>
        <button type="button" class="ghost-btn" id="lang-btn">中文</button>
      </nav>
    </div>
  </header>

  <main class="frame" id="main">
    <section class="hero">
      <div class="hero-top">
        <div>
          <p class="eyebrow"><span class="signal" aria-hidden="true"></span><span id="hero-eyebrow">Global Edge CDN Mirror</span></p>
          <h1 id="hero-title">Download OpenCraft</h1>
          <p class="subtitle" id="hero-subtitle">Signed desktop and Android packages served directly from Cloudflare R2 with SHA-256 verification.</p>
        </div>
        <div class="segmented" role="tablist" aria-label="Release channel">
          <button type="button" class="seg-btn" role="tab" id="tab-stable" aria-selected="true">Stable</button>
          <button type="button" class="seg-btn" role="tab" id="tab-beta" aria-selected="false">Beta</button>
        </div>
      </div>
      <div id="featured-mount"></div>
      <noscript>
        <div class="empty-box" style="margin-top:16px">
          JavaScript is disabled. Browse direct packages on <a href="https://github.com/opencraft-app/opencraft/releases" style="text-decoration:underline">GitHub Releases</a>.
        </div>
      </noscript>
    </section>

    <section class="archive-section" aria-labelledby="archive-heading">
      <div class="archive-toolbar">
        <h2 class="archive-title" id="archive-heading">Version Archive</h2>
        <div class="archive-controls">
          <div class="segmented" role="group" aria-label="Filter archive">
            <button type="button" class="seg-btn" id="flt-all" aria-selected="true">All</button>
            <button type="button" class="seg-btn" id="flt-stable" aria-selected="false">Stable</button>
            <button type="button" class="seg-btn" id="flt-beta" aria-selected="false">Beta</button>
          </div>
          <input type="search" class="search-input" id="archive-search" placeholder="Filter version or commit…" autocomplete="off">
        </div>
      </div>
      <div class="archive-list" id="archive-mount"></div>
    </section>
  </main>

  <footer class="site-footer">
    <div class="frame footer-inner">
      <span id="footer-copy">OpenCraft · Global R2 Release Archive (releases.opencraft.app)</span>
      <div class="footer-links">
        <a href="/channels/stable.json" class="mono">channels/stable.json</a>
        <a href="/channels/beta.json" class="mono">channels/beta.json</a>
        <a href="/releases/index.json" class="mono">releases/index.json</a>
        <a href="https://github.com/opencraft-app/opencraft/blob/main/LICENSE">MIT-0</a>
      </div>
    </div>
  </footer>

  <script id="oc-archive-seed" type="application/json">${seedJson}</script>
  <script type="module">
    const COPY = {
      en: {
        badge: "Releases",
        home: "Home",
        docs: "Docs",
        langToggle: "中文",
        eyebrow: "Global Edge CDN Mirror",
        title: "Download OpenCraft",
        subtitle: "Signed desktop and Android packages served directly from Cloudflare R2 with SHA-256 verification.",
        stable: "Stable",
        beta: "Beta",
        revoked: "Withdrawn",
        published: "Published",
        commit: "Commit",
        downloadFor: "Download for",
        iosHint: "iOS builds are distributed via TestFlight & App Store. Desktop and Android packages are listed on the right.",
        allPlatforms: "All packages in this release",
        manifest: "Manifest JSON",
        releaseNotes: "Release notes",
        copySha: "Copy SHA-256",
        copied: "Copied ✓",
        archiveTitle: "Version Archive",
        filterAll: "All",
        searchPlaceholder: "Filter version or commit…",
        emptyPublishing: "First release synchronization is in progress. Check back shortly or visit GitHub Releases.",
        noMatch: "No archived releases match your filter.",
        pkgCount: (n) => n + (n === 1 ? " package" : " packages"),
        platforms: {
          darwinUniversalDmg: ["macOS Universal (.dmg)", "Apple Silicon & Intel installer"],
          darwinUniversalZip: ["macOS Archive (.zip)", "Universal bundle archive"],
          win32X64Setup: ["Windows Installer (.exe)", "Windows 10/11 x64 setup"],
          win32X64Zip: ["Windows Portable (.zip)", "Windows x64 zip archive"],
          linuxX64AppImage: ["Linux AppImage", "Linux x86_64 portable"],
          androidArm64Apk: ["Android APK", "Android arm64 direct install"]
        }
      },
      zh: {
        badge: "版本与存档",
        home: "官网",
        docs: "文档",
        langToggle: "EN",
        eyebrow: "Cloudflare R2 全球边缘镜像",
        title: "下载 OpenCraft",
        subtitle: "桌面端与 Android 官方签名安装包高速直连下载，附完整 SHA-256 校验与历史版本存档。",
        stable: "稳定版 Stable",
        beta: "测试版 Beta",
        revoked: "已撤回",
        published: "发布时间",
        commit: "提交",
        downloadFor: "下载",
        iosHint: "iOS 客户端通过 TestFlight 与 App Store 分发；右侧可下载桌面端及 Android 安装包。",
        allPlatforms: "当前版本全平台安装包",
        manifest: "校验清单",
        releaseNotes: "更新说明",
        copySha: "复制 SHA-256",
        copied: "已复制 ✓",
        archiveTitle: "历史版本存档",
        filterAll: "全部",
        searchPlaceholder: "搜索版本号或提交哈希…",
        emptyPublishing: "首个版本正在同步至 R2 镜像，请稍候刷新或前往 GitHub Releases 查看。",
        noMatch: "没有匹配当前筛选条件的历史版本。",
        pkgCount: (n) => n + " 个安装包",
        platforms: {
          darwinUniversalDmg: ["macOS 通用安装包 (.dmg)", "支持 Apple Silicon 与 Intel"],
          darwinUniversalZip: ["macOS 压缩归档 (.zip)", "通用应用归档包"],
          win32X64Setup: ["Windows 安装程序 (.exe)", "Windows 10/11 64 位安装器"],
          win32X64Zip: ["Windows 免安装版 (.zip)", "Windows 64 位压缩包"],
          linuxX64AppImage: ["Linux AppImage", "Linux x86_64 单文件包"],
          androidArm64Apk: ["Android 安装包 (.apk)", "Android arm64 直装包"]
        }
      }
    };

    const PLATFORM_ORDER = [
      "darwinUniversalDmg",
      "darwinUniversalZip",
      "win32X64Setup",
      "win32X64Zip",
      "linuxX64AppImage",
      "androidArm64Apk"
    ];

    function detectLocale() {
      try {
        const saved = localStorage.getItem("oc_releases_lang");
        if (saved === "zh" || saved === "en") return saved;
      } catch {}
      const nav = (navigator.language || "en").toLowerCase();
      return nav.startsWith("zh") ? "zh" : "en";
    }

    function detectOsKey() {
      const ua = (navigator.userAgent || "").toLowerCase();
      const plat = (navigator.platform || "").toLowerCase();
      if (/iphone|ipad|ipod/.test(ua) || (plat === "macintel" && navigator.maxTouchPoints > 1)) return "ios";
      if (/android/.test(ua)) return "androidArm64Apk";
      if (/win/.test(plat) || /windows/.test(ua)) return "win32X64Setup";
      if (/mac/.test(plat) || /macintosh/.test(ua)) return "darwinUniversalDmg";
      if (/linux/.test(plat) || /linux/.test(ua)) return "linuxX64AppImage";
      return "darwinUniversalDmg";
    }

    function safeHref(rawUrl) {
      try {
        const parsed = new URL(String(rawUrl), window.location.origin);
        if (parsed.protocol === "https:" || parsed.origin === window.location.origin) {
          return parsed.href;
        }
      } catch {}
      return "#";
    }

    function formatSize(bytes) {
      if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
      const mb = bytes / (1024 * 1024);
      return (mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)) + " MB";
    }

    function formatDate(iso, lang) {
      try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return iso;
        return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
          year: "numeric",
          month: "short",
          day: "2-digit"
        }).format(d);
      } catch {
        return iso;
      }
    }

    function h(tag, attrs, ...children) {
      const node = document.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (v === null || v === undefined || v === false) continue;
          if (k === "className") node.className = String(v);
          else if (k === "onclick" && typeof v === "function") node.addEventListener("click", v);
          else node.setAttribute(k, v === true ? "" : String(v));
        }
      }
      for (const child of children) {
        if (child === null || child === undefined || child === false) continue;
        if (Array.isArray(child)) {
          for (const nested of child) {
            if (nested) node.appendChild(typeof nested === "string" ? document.createTextNode(nested) : nested);
          }
        } else {
          node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
        }
      }
      return node;
    }

    function makeCopyShaButton(sha256, copyText, copiedText) {
      const btn = h("button", {
        type: "button",
        className: "copy-mini mono",
        title: sha256,
        onclick: async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          try {
            await navigator.clipboard.writeText(sha256);
            btn.textContent = copiedText;
            setTimeout(() => { btn.textContent = copyText; }, 1600);
          } catch {}
        }
      }, copyText);
      return btn;
    }

    function parseSeed() {
      try {
        const el = document.getElementById("oc-archive-seed");
        if (el && el.textContent) return JSON.parse(el.textContent);
      } catch {}
      return { schemaVersion: 1, updatedAt: "", latestStableVersion: null, latestBetaVersion: null, releases: [] };
    }

    let state = {
      lang: detectLocale(),
      osKey: detectOsKey(),
      channel: "stable",
      archiveFilter: "all",
      query: "",
      archive: parseSeed()
    };

    function syncInitialChannel() {
      const releases = state.archive.releases || [];
      const hasStable = releases.some((r) => r.channel === "stable" && !r.revoked);
      const hasBeta = releases.some((r) => r.channel === "beta" && !r.revoked);
      if (state.channel === "stable" && !hasStable && hasBeta) {
        state.channel = "beta";
      } else if (state.channel === "beta" && !hasBeta && hasStable) {
        state.channel = "stable";
      }
    }
    syncInitialChannel();

    function resolveChannelRelease(chan) {
      const list = (state.archive.releases || []).filter((r) => !r.revoked);
      const targetVer = chan === "stable" ? state.archive.latestStableVersion : state.archive.latestBetaVersion;
      if (targetVer) {
        const exact = list.find((r) => r.version === targetVer);
        if (exact) return exact;
      }
      if (chan === "stable") {
        return list.find((r) => r.channel === "stable") || null;
      }
      return list[0] || null;
    }

    function buildPlatformListCard(release, t) {
      const rows = [];
      for (const key of PLATFORM_ORDER) {
        const art = release.platforms && release.platforms[key];
        if (!art) continue;
        const labels = t.platforms[key] || [key, ""];
        rows.push(
          h("div", { className: "platform-row" },
            h("div", null,
              h("div", { className: "platform-name" }, labels[0]),
              h("div", { className: "platform-sub" }, labels[1] + (art.size ? " · " + formatSize(art.size) : ""))
            ),
            h("div", { className: "platform-actions" },
              makeCopyShaButton(art.sha256, "SHA-256", t.copied),
              h("a", { className: "dl-pill", href: safeHref(art.url), download: art.name }, "↓")
            )
          )
        );
      }
      return h("div", { className: "platform-list" },
        h("div", { className: "platform-list-header" },
          h("span", null, t.allPlatforms),
          release.manifestUrl
            ? h("a", { href: safeHref(release.manifestUrl), className: "mono", style: "text-decoration:underline" }, t.manifest)
            : null
        ),
        rows
      );
    }

    function render() {
      const t = COPY[state.lang];
      document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";
      document.getElementById("hdr-badge").textContent = t.badge;
      document.getElementById("nav-home").textContent = t.home;
      document.getElementById("nav-docs").textContent = t.docs;
      document.getElementById("lang-btn").textContent = t.langToggle;
      document.getElementById("hero-eyebrow").textContent = t.eyebrow;
      document.getElementById("hero-title").textContent = t.title;
      document.getElementById("hero-subtitle").textContent = t.subtitle;
      document.getElementById("archive-heading").textContent = t.archiveTitle;
      document.getElementById("flt-all").textContent = t.filterAll;
      document.getElementById("flt-stable").textContent = t.stable;
      document.getElementById("flt-beta").textContent = t.beta;
      document.getElementById("archive-search").placeholder = t.searchPlaceholder;

      const stableRel = resolveChannelRelease("stable");
      const betaRel = resolveChannelRelease("beta");
      const tabStable = document.getElementById("tab-stable");
      const tabBeta = document.getElementById("tab-beta");
      tabStable.textContent = t.stable + (stableRel ? " · v" + stableRel.version : "");
      tabBeta.textContent = t.beta + (betaRel ? " · v" + betaRel.version : "");
      tabStable.disabled = !stableRel;
      tabBeta.disabled = !betaRel;
      tabStable.setAttribute("aria-selected", String(state.channel === "stable"));
      tabBeta.setAttribute("aria-selected", String(state.channel === "beta"));

      document.getElementById("flt-all").setAttribute("aria-selected", String(state.archiveFilter === "all"));
      document.getElementById("flt-stable").setAttribute("aria-selected", String(state.archiveFilter === "stable"));
      document.getElementById("flt-beta").setAttribute("aria-selected", String(state.archiveFilter === "beta"));

      const featuredMount = document.getElementById("featured-mount");
      featuredMount.replaceChildren();
      const activeRel = resolveChannelRelease(state.channel) || stableRel || betaRel;

      if (!activeRel) {
        featuredMount.appendChild(h("div", { className: "empty-box" }, t.emptyPublishing));
      } else {
        const primaryArt =
          state.osKey !== "ios" && activeRel.platforms && activeRel.platforms[state.osKey]
            ? activeRel.platforms[state.osKey]
            : (activeRel.platforms && (
                activeRel.platforms.darwinUniversalDmg ||
                activeRel.platforms.win32X64Setup ||
                activeRel.platforms.linuxX64AppImage ||
                activeRel.platforms.androidArm64Apk
              )) || null;
        const primaryLabel =
          state.osKey !== "ios" && t.platforms[state.osKey]
            ? t.platforms[state.osKey][0]
            : primaryArt ? primaryArt.name : "";

        const commitShort = (activeRel.commit || "").slice(0, 8);
        const leftCol = h("div", null,
          h("div", { className: "version-row" },
            h("span", { className: "version-title" }, "OpenCraft " + activeRel.tag),
            h("span", {
              className: "badge " + (activeRel.channel === "stable" ? "badge-stable" : "badge-beta")
            }, activeRel.channel === "stable" ? t.stable : t.beta)
          ),
          h("div", { className: "meta-line" },
            h("span", null, t.published + ": " + formatDate(activeRel.publishedAt, state.lang)),
            commitShort
              ? h("a", {
                  className: "mono",
                  href: "https://github.com/opencraft-app/opencraft/commit/" + encodeURIComponent(activeRel.commit),
                  target: "_blank",
                  rel: "noopener noreferrer"
                }, t.commit + " " + commitShort + " ↗")
              : null
          ),
          state.osKey === "ios"
            ? h("p", { className: "subtitle", style: "margin:0 0 16px" }, t.iosHint)
            : primaryArt
              ? h("div", null,
                  h("div", { className: "cta-box" },
                    h("a", { className: "btn-primary", href: safeHref(primaryArt.url), download: primaryArt.name },
                      h("span", null, t.downloadFor + " " + primaryLabel),
                      h("span", { className: "btn-size" }, formatSize(primaryArt.size))
                    )
                  ),
                  h("div", { className: "sha-bar" },
                    h("span", { className: "mono" }, "SHA-256:"),
                    h("code", { className: "mono" }, primaryArt.sha256),
                    makeCopyShaButton(primaryArt.sha256, t.copySha, t.copied)
                  )
                )
              : null,
          activeRel.notes
            ? h("div", { className: "notes-box" },
                h("div", { className: "notes-label" }, t.releaseNotes),
                h("pre", { className: "notes-pre" }, activeRel.notes)
              )
            : null
        );

        featuredMount.appendChild(
          h("div", { className: "featured-card" },
            h("div", { className: "featured-grid" }, leftCol, buildPlatformListCard(activeRel, t))
          )
        );
      }

      const archiveMount = document.getElementById("archive-mount");
      archiveMount.replaceChildren();
      const q = state.query.trim().toLowerCase();
      const filtered = (state.archive.releases || []).filter((r) => {
        if (state.archiveFilter !== "all" && r.channel !== state.archiveFilter) return false;
        if (!q) return true;
        return (
          r.version.toLowerCase().includes(q) ||
          r.tag.toLowerCase().includes(q) ||
          (r.commit && r.commit.toLowerCase().startsWith(q))
        );
      });

      if ((state.archive.releases || []).length === 0) {
        archiveMount.appendChild(h("div", { className: "empty-box" }, t.emptyPublishing));
      } else if (filtered.length === 0) {
        archiveMount.appendChild(h("div", { className: "empty-box" }, t.noMatch));
      } else {
        filtered.forEach((rel, idx) => {
          const pkgTotal = PLATFORM_ORDER.filter((k) => rel.platforms && rel.platforms[k]).length;
          const details = h("details", { className: "archive-item", open: idx === 0 },
            h("summary", null,
              h("div", { className: "summary-left" },
                h("span", { className: "chevron", "aria-hidden": "true" }, "▸"),
                h("span", { className: "summary-ver mono" }, rel.tag),
                h("span", {
                  className: "badge " + (rel.revoked ? "badge-revoked" : rel.channel === "stable" ? "badge-stable" : "badge-beta")
                }, rel.revoked ? t.revoked : rel.channel === "stable" ? t.stable : t.beta)
              ),
              h("div", { className: "summary-right" },
                h("span", null, formatDate(rel.publishedAt, state.lang)),
                rel.commit ? h("span", { className: "mono" }, rel.commit.slice(0, 7)) : null,
                h("span", null, t.pkgCount(pkgTotal))
              )
            ),
            h("div", { className: "archive-body" },
              h("div", null,
                h("div", { className: "notes-label" }, t.releaseNotes),
                h("pre", { className: "notes-pre" }, rel.notes || rel.tag)
              ),
              buildPlatformListCard(rel, t)
            )
          );
          archiveMount.appendChild(details);
        });
      }
    }

    document.getElementById("tab-stable").addEventListener("click", () => { state.channel = "stable"; render(); });
    document.getElementById("tab-beta").addEventListener("click", () => { state.channel = "beta"; render(); });
    document.getElementById("flt-all").addEventListener("click", () => { state.archiveFilter = "all"; render(); });
    document.getElementById("flt-stable").addEventListener("click", () => { state.archiveFilter = "stable"; render(); });
    document.getElementById("flt-beta").addEventListener("click", () => { state.archiveFilter = "beta"; render(); });
    document.getElementById("archive-search").addEventListener("input", (e) => {
      state.query = e.target.value || "";
      render();
    });
    document.getElementById("lang-btn").addEventListener("click", () => {
      state.lang = state.lang === "zh" ? "en" : "zh";
      try { localStorage.setItem("oc_releases_lang", state.lang); } catch {}
      render();
    });
    document.getElementById("theme-btn").addEventListener("click", () => {
      const root = document.documentElement;
      const cur = root.getAttribute("data-theme");
      const prefersLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
      const next = cur ? (cur === "dark" ? "light" : "dark") : (prefersLight ? "dark" : "light");
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("oc_releases_theme", next); } catch {}
    });

    try {
      const savedTheme = localStorage.getItem("oc_releases_theme");
      if (savedTheme === "light" || savedTheme === "dark") {
        document.documentElement.setAttribute("data-theme", savedTheme);
      }
    } catch {}

    render();

    fetch("/releases/index.json", { headers: { accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((fresh) => {
        if (fresh && Array.isArray(fresh.releases)) {
          state.archive = fresh;
          syncInitialChannel();
          render();
        }
      })
      .catch(() => {});
  </script>
</body>
</html>
`;
}

/**
 * Generates the standalone Cloudflare Worker module source for `opencraft-releases-portal`.
 * Serves:
 * - `GET|HEAD /` and `/index.html` -> R2 `index.html` (or embedded portal HTML fallback)
 * - `GET|HEAD /opencraft.svg` -> embedded SVG mark
 * - `GET|HEAD /releases/index.json` -> R2 `releases/index.json` (or empty valid catalog)
 * - `GET|HEAD /channels/*` and `/releases/*` -> R2 streaming with RFC 9110 `Range` (`206`) + CORS
 */
export function buildReleasesPortalWorkerSource(fallbackHtml: string = renderReleasesPortalHtml()): string {
  const emptyCatalogJson = JSON.stringify(createEmptyReleaseArchiveIndex("1970-01-01T00:00:00.000Z"));
  return `const FALLBACK_HTML = ${JSON.stringify(fallbackHtml)};
const ICON_SVG = ${JSON.stringify(OPENCRAFT_ICON_SVG)};
const EMPTY_CATALOG = ${JSON.stringify(emptyCatalogJson)};

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "Range, If-None-Match, If-Modified-Since, Content-Type",
  "access-control-expose-headers": "Accept-Ranges, Content-Length, Content-Range, ETag",
  "x-content-type-options": "nosniff",
};

function parseRange(rangeHeader, totalSize) {
  if (!rangeHeader) return { kind: "full" };
  const match = /^bytes=(\\d{0,20})-(\\d{0,20})$/u.exec(rangeHeader.trim());
  if (!match) return { kind: "full" };
  if (totalSize <= 0) return { kind: "unsatisfiable" };
  const startStr = match[1] || "";
  const endStr = match[2] || "";
  if (!startStr && !endStr) return { kind: "unsatisfiable" };
  if (!startStr) {
    const suffix = Number(endStr);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: "unsatisfiable" };
    const length = Math.min(suffix, totalSize);
    return { kind: "partial", offset: totalSize - length, length };
  }
  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return { kind: "unsatisfiable" };
  if (!endStr) return { kind: "partial", offset: start, length: totalSize - start };
  const end = Number(endStr);
  if (!Number.isSafeInteger(end) || end < start) return { kind: "unsatisfiable" };
  const clamped = Math.min(end, totalSize - 1);
  return { kind: "partial", offset: start, length: clamped - start + 1 };
}

function defaultContentType(key) {
  const lower = key.toLowerCase();
  if (lower.endsWith(".html")) return "text/html; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".apk")) return "application/vnd.android.package-archive";
  if (lower.endsWith(".dmg")) return "application/x-apple-diskimage";
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".exe")) return "application/vnd.microsoft.portable-executable";
  if (lower.endsWith(".appimage")) return "application/x-iso9660-appimage";
  if (lower.endsWith(".txt")) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

function defaultCacheControl(key) {
  if (key === "index.html" || key === "releases/index.json") {
    return "public, max-age=30, s-maxage=60, stale-while-revalidate=300";
  }
  if (key.startsWith("channels/")) {
    return "public, max-age=60, s-maxage=120, stale-while-revalidate=600";
  }
  return "public, max-age=31536000, immutable";
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    let rawPath;
    try {
      rawPath = decodeURIComponent(url.pathname);
    } catch {
      return new Response("Bad Request", { status: 400, headers: CORS_HEADERS });
    }

    if (rawPath === "/opencraft.svg") {
      const headers = {
        ...CORS_HEADERS,
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": "public, max-age=86400",
      };
      return new Response(request.method === "HEAD" ? null : ICON_SVG, { status: 200, headers });
    }

    if (rawPath === "/" || rawPath === "/index.html") {
      const stored = await env.RELEASES_BUCKET.get("index.html");
      const headers = {
        ...CORS_HEADERS,
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
      };
      if (stored) {
        headers.etag = stored.httpEtag;
        return new Response(request.method === "HEAD" ? null : stored.body, { status: 200, headers });
      }
      return new Response(request.method === "HEAD" ? null : FALLBACK_HTML, { status: 200, headers });
    }

    if (rawPath === "/releases/index.json") {
      const stored = await env.RELEASES_BUCKET.get("releases/index.json");
      const headers = {
        ...CORS_HEADERS,
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
      };
      if (stored) {
        headers.etag = stored.httpEtag;
        return new Response(request.method === "HEAD" ? null : stored.body, { status: 200, headers });
      }
      return new Response(request.method === "HEAD" ? null : EMPTY_CATALOG, { status: 200, headers });
    }

    const key = rawPath.startsWith("/") ? rawPath.slice(1) : rawPath;
    if (!key || key.includes("..")) {
      return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
    }

    if (request.method === "HEAD") {
      const head = await env.RELEASES_BUCKET.head(key);
      if (!head) return new Response(null, { status: 404, headers: CORS_HEADERS });
      const headers = new Headers(CORS_HEADERS);
      headers.set("content-type", head.httpMetadata?.contentType || defaultContentType(key));
      headers.set("cache-control", head.httpMetadata?.cacheControl || defaultCacheControl(key));
      headers.set("content-length", String(head.size));
      headers.set("accept-ranges", "bytes");
      headers.set("etag", head.httpEtag);
      return new Response(null, { status: 200, headers });
    }

    const rangeHeader = request.headers.get("range");
    if (rangeHeader) {
      const head = await env.RELEASES_BUCKET.head(key);
      if (!head) return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
      const resolved = parseRange(rangeHeader, head.size);
      if (resolved.kind === "unsatisfiable") {
        return new Response("Requested Range Not Satisfiable", {
          status: 416,
          headers: { ...CORS_HEADERS, "content-range": \`bytes */\${head.size}\` },
        });
      }
      if (resolved.kind === "partial") {
        const part = await env.RELEASES_BUCKET.get(key, {
          range: { offset: resolved.offset, length: resolved.length },
        });
        if (!part) return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
        const headers = new Headers(CORS_HEADERS);
        headers.set("content-type", head.httpMetadata?.contentType || defaultContentType(key));
        headers.set("cache-control", head.httpMetadata?.cacheControl || defaultCacheControl(key));
        headers.set("accept-ranges", "bytes");
        headers.set("content-length", String(resolved.length));
        headers.set(
          "content-range",
          \`bytes \${resolved.offset}-\${resolved.offset + resolved.length - 1}/\${head.size}\`,
        );
        headers.set("etag", head.httpEtag);
        if (key.startsWith("releases/") && !key.endsWith(".json")) {
          const fname = key.split("/").pop();
          if (fname) headers.set("content-disposition", \`attachment; filename="\${fname.replace(/"/gu, "")}"\`);
        }
        return new Response(part.body, { status: 206, headers });
      }
    }

    const obj = await env.RELEASES_BUCKET.get(key);
    if (!obj) return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
    const headers = new Headers(CORS_HEADERS);
    headers.set("content-type", obj.httpMetadata?.contentType || defaultContentType(key));
    headers.set("cache-control", obj.httpMetadata?.cacheControl || defaultCacheControl(key));
    headers.set("content-length", String(obj.size));
    headers.set("accept-ranges", "bytes");
    headers.set("etag", obj.httpEtag);
    if (key.startsWith("releases/") && !key.endsWith(".json")) {
      const fname = key.split("/").pop();
      if (fname) headers.set("content-disposition", \`attachment; filename="\${fname.replace(/"/gu, "")}"\`);
    }
    return new Response(obj.body, { status: 200, headers });
  },
};
`;
}
