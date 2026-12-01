// Standalone Releases & Version Archive Download Portal for `https://releases.opencraft.app`
// and the Cloudflare Edge Worker (`opencraft-releases-portal`) that serves both the HTML
// portal at `/` and zero-egress R2 binary / channel objects with RFC 9110 Range support.
// Visual design, typography, navigation chrome, and monochrome hairline ledger tokens match
// `https://opencraft.app` (`website/static/site.css` & `website/icons.mjs`) 1:1.
import type { ReleaseArchiveIndex } from "../../packages/app-host-protocol/src/client-updates.ts";

export const DEFAULT_RELEASES_PORTAL_WORKER = "opencraft-releases-portal";

export const OPENCRAFT_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#202020"/><path d="m23 20-12 12 12 12m18-24 12 12-12 12M36 17l-8 30" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const ICONS = {
  apple: `<svg xmlns="http://www.w3.org/2000/svg" class="ico" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M11.18 8.54c-.02-1.59 1.3-2.36 1.36-2.4-.74-1.08-1.89-1.23-2.3-1.25-.97-.1-1.91.58-2.4.58-.5 0-1.26-.57-2.08-.55-1.07.02-2.06.63-2.61 1.59-1.12 1.94-.29 4.81.8 6.38.53.77 1.17 1.63 2 1.6.8-.03 1.11-.52 2.08-.52.97 0 1.25.52 2.09.5.87-.01 1.42-.78 1.95-1.55.61-.9.87-1.77.88-1.82-.02-.01-1.75-.67-1.77-2.56ZM9.59 3.83c.44-.54.74-1.28.66-2.03-.64.03-1.42.43-1.88.96-.41.47-.77 1.23-.67 1.96.71.06 1.45-.36 1.89-.89Z"/></svg>`,
  windows: `<svg xmlns="http://www.w3.org/2000/svg" class="ico" width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1.75 2.25h5.6v5.15h-5.6V2.25Zm6.9 0h5.6v5.15h-5.6V2.25Zm-6.9 6.35h5.6v5.15h-5.6V8.6Zm6.9 0h5.6v5.15h-5.6V8.6Z"/></svg>`,
  linux: `<svg xmlns="http://www.w3.org/2000/svg" class="ico" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" aria-hidden="true"><path d="M8 1.5c-1.95 0-3.1 1.42-3.1 3.55 0 .92-.38 1.72-1.12 2.78-.77 1.1-1.08 2.18-.78 3.22.27.95 1.02 1.62 2.02 1.88-.18.42-.02.87.48 1.02.62.18 1.38.05 1.88-.35.41.05.83.05 1.24 0 .5.4 1.26.53 1.88.35.5-.15.66-.6.48-1.02 1-.26 1.75-.93 2.02-1.88.3-1.04-.01-2.12-.78-3.22-.74-1.06-1.12-1.86-1.12-2.78 0-2.13-1.15-3.55-3.1-3.55Zm-1.15 2.7a.62.62 0 1 0 0 1.24.62.62 0 0 0 0-1.24Zm2.3 0a.62.62 0 1 0 0 1.24.62.62 0 0 0 0-1.24ZM8 5.55c-.62 0-1.18.28-1.35.62-.12.24.16.48.62.58.47.1.99.1 1.46 0 .46-.1.74-.34.62-.58-.17-.34-.73-.62-1.35-.62Zm0 2.05c-1.42 0-2.38 1.18-2.38 2.75 0 1.38.88 2.3 2.38 2.3s2.38-.92 2.38-2.3c0-1.57-.96-2.75-2.38-2.75Z"/></svg>`,
  android: `<svg xmlns="http://www.w3.org/2000/svg" class="ico" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5.12 3.45 3.98 1.74a.38.38 0 1 1 .63-.42l1.18 1.77a5.8 5.8 0 0 1 4.42 0l1.18-1.77a.38.38 0 1 1 .63.42l-1.14 1.71A5.35 5.35 0 0 1 13.6 7.9v.35H2.4V7.9c0-1.95 1.1-3.64 2.72-4.45ZM5.6 5.95a.6.6 0 1 0 0-1.2.6.6 0 0 0 0 1.2Zm4.8 0a.6.6 0 1 0 0-1.2.6.6 0 0 0 0 1.2ZM2.6 9.35h10.8v3.3A1.55 1.55 0 0 1 11.85 14.2h-7.7A1.55 1.55 0 0 1 2.6 12.65v-3.3Z"/></svg>`,
  globe: `<svg xmlns="http://www.w3.org/2000/svg" class="ico" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M2.2 8h11.6M8 2c1.7 1.65 2.65 3.75 2.65 6S9.7 12.35 8 14c-1.7-1.65-2.65-3.75-2.65-6S6.3 3.65 8 2Z"/></svg>`,
  github: `<svg xmlns="http://www.w3.org/2000/svg" class="ico" width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.2a6.8 6.8 0 0 0-2.15 13.25c.34.06.46-.15.46-.33v-1.28c-1.89.41-2.29-.8-2.29-.8-.31-.78-.75-.99-.75-.99-.62-.42.05-.41.05-.41.68.05 1.04.7 1.04.7.6 1.04 1.59.74 1.98.56.06-.44.24-.74.43-.91-1.51-.17-3.1-.76-3.1-3.37 0-.75.27-1.36.7-1.84-.07-.17-.3-.86.07-1.8 0 0 .57-.18 1.87.7a6.5 6.5 0 0 1 3.4 0c1.3-.88 1.87-.7 1.87-.7.37.94.14 1.63.07 1.8.44.48.7 1.09.7 1.84 0 2.62-1.59 3.2-3.11 3.37.25.21.46.63.46 1.27v1.89c0 .18.12.4.47.33A6.8 6.8 0 0 0 8 1.2Z"/></svg>`,
  copy: `<svg xmlns="http://www.w3.org/2000/svg" class="ico ico-copy" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>`,
  check: `<svg xmlns="http://www.w3.org/2000/svg" class="ico ico-check" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.25 8.5 3.1 3.1 6.4-6.7"/></svg>`,
  sun: `<svg xmlns="http://www.w3.org/2000/svg" class="ico ico-sun" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.9"/><path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.58 3.58l1.06 1.06M11.36 11.36l1.06 1.06M12.42 3.58l-1.06 1.06M4.64 11.36l-1.06 1.06"/></svg>`,
  moon: `<svg xmlns="http://www.w3.org/2000/svg" class="ico ico-moon" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 9.85A5.5 5.5 0 0 1 6.15 2.8a5.5 5.5 0 1 0 7.05 7.05Z"/></svg>`,
  search: `<svg xmlns="http://www.w3.org/2000/svg" class="ico" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" aria-hidden="true"><circle cx="7.2" cy="7.2" r="4.6"/><path d="m10.7 10.7 3 3"/></svg>`,
  chevron: `<svg xmlns="http://www.w3.org/2000/svg" class="ico chevron-ico" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>`,
};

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

const ARCHIVE_SEED_OPEN = '<script id="oc-archive-seed" type="application/json">';
const ARCHIVE_SEED_CLOSE = "</script>";

export function renderReleasesPortalHtml(
  initialArchive: ReleaseArchiveIndex = createEmptyReleaseArchiveIndex(),
): string {
  const seedJson = serializeJsonForHtmlScript(initialArchive);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0b0c0b" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#fafafa" media="(prefers-color-scheme: light)">
  <title>OpenCraft Releases — Version Archive &amp; Checksums</title>
  <meta name="description" content="Official OpenCraft release archive, R2 binary mirror, signed manifests, and SHA-256 checksums.">
  <link rel="icon" href="/opencraft.svg" type="image/svg+xml">
  <style>
    :root {
      color-scheme: dark;
      --page: #0b0c0b;
      --surface: #121312;
      --surface-elevated: #181a18;
      --surface-hover: #1f211f;
      --code-bg: #0d0e0d;
      --ink: #f4f4f2;
      --muted: #949792;
      --soft: #666964;
      --line: rgba(255, 255, 255, 0.08);
      --line-strong: rgba(255, 255, 255, 0.15);
      --accent: #f4f4f2;
      --accent-dim: rgba(255, 255, 255, 0.06);
      --accent-border: rgba(255, 255, 255, 0.16);
      --live: #4ade80;
      --danger: #f87171;
      --danger-dim: rgba(248, 113, 113, 0.12);
      --danger-border: rgba(248, 113, 113, 0.28);
      --solid-bg: #f4f4f2;
      --solid-hover: #ffffff;
      --solid-ink: #0e0f0e;
      --hero-glow: radial-gradient(58% 38% at 50% 0%, rgba(255, 255, 255, 0.055), transparent 72%);
      --frame: 1120px;
      --ledger: 848px;
      font-family:
        -apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei",
        system-ui, sans-serif;
      font-synthesis: none;
      font-feature-settings: "cv02", "cv03", "cv04", "cv11";
    }

    :root[data-theme="light"] {
      color-scheme: light;
      --page: #fafafa;
      --surface: #ffffff;
      --surface-elevated: #f3f3f2;
      --surface-hover: #eaeae8;
      --code-bg: #f4f4f3;
      --ink: #121312;
      --muted: #5c5e5a;
      --soft: #868984;
      --line: rgba(18, 19, 18, 0.08);
      --line-strong: rgba(18, 19, 18, 0.16);
      --accent: #121312;
      --accent-dim: rgba(18, 19, 18, 0.05);
      --accent-border: rgba(18, 19, 18, 0.16);
      --live: #16a34a;
      --danger: #dc2626;
      --danger-dim: rgba(220, 38, 38, 0.08);
      --danger-border: rgba(220, 38, 38, 0.24);
      --solid-bg: #121312;
      --solid-hover: #272927;
      --solid-ink: #fafafa;
      --hero-glow: radial-gradient(58% 38% at 50% 0%, rgba(18, 19, 18, 0.035), transparent 72%);
    }

    @media (prefers-color-scheme: light) {
      :root:not([data-theme="dark"]) {
        color-scheme: light;
        --page: #fafafa;
        --surface: #ffffff;
        --surface-elevated: #f3f3f2;
        --surface-hover: #eaeae8;
        --code-bg: #f4f4f3;
        --ink: #121312;
        --muted: #5c5e5a;
        --soft: #868984;
        --line: rgba(18, 19, 18, 0.08);
        --line-strong: rgba(18, 19, 18, 0.16);
        --accent: #121312;
        --accent-dim: rgba(18, 19, 18, 0.05);
        --accent-border: rgba(18, 19, 18, 0.16);
        --live: #16a34a;
        --danger: #dc2626;
        --danger-dim: rgba(220, 38, 38, 0.08);
        --danger-border: rgba(220, 38, 38, 0.24);
        --solid-bg: #121312;
        --solid-hover: #272927;
        --solid-ink: #fafafa;
        --hero-glow: radial-gradient(58% 38% at 50% 0%, rgba(18, 19, 18, 0.035), transparent 72%);
      }
    }

    * { box-sizing: border-box; }
    body {
      margin: 0;
      background-color: var(--page);
      background-image: var(--hero-glow);
      background-repeat: no-repeat;
      background-size: 100% 760px;
      color: var(--ink);
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
    }
    h1, h2, h3, p, pre, ul { margin: 0; }
    a { color: inherit; text-decoration: none; }
    button, input { font: inherit; color: inherit; background: none; border: 0; padding: 0; }
    button { cursor: pointer; }
    a:focus-visible, button:focus-visible, input:focus-visible, summary:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 3px;
      border-radius: 6px;
    }
    img { display: block; max-width: 100%; }
    [hidden] { display: none !important; }

    .ico { flex: none; display: block; }
    .ico-moon, .ico-check { display: none; }
    :root[data-theme="light"] .ico-sun { display: none; }
    :root[data-theme="light"] .ico-moon { display: block; }
    @media (prefers-color-scheme: light) {
      :root:not([data-theme="dark"]) .ico-sun { display: none; }
      :root:not([data-theme="dark"]) .ico-moon { display: block; }
    }
    [data-copied="true"] .ico-copy { display: none; }
    [data-copied="true"] .ico-check { display: block; }

    .frame { width: min(var(--frame), 100% - 80px); margin-inline: auto; }
    .ledger-container { width: min(var(--ledger), 100% - 48px); margin-inline: auto; }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }

    /* Unified Top Navigation (1:1 with opencraft.app) */
    .site-header {
      position: sticky;
      top: 0;
      z-index: 10;
      background: color-mix(in srgb, var(--page) 82%, transparent);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-bottom: 1px solid var(--line);
    }
    .header-inner {
      min-height: 60px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      min-height: 38px;
      font-size: 0.98rem;
      font-weight: 660;
      letter-spacing: -0.025em;
      white-space: nowrap;
    }
    .brand img { border-radius: 6px; }
    .brand--small { font-size: 0.9rem; color: var(--ink); }

    .navigation {
      display: flex;
      align-items: center;
      gap: 20px;
      font-size: 0.845rem;
      color: var(--muted);
    }
    .nav-link, .nav-icon-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 36px;
      white-space: nowrap;
      transition: color 0.14s ease;
    }
    .nav-link:hover, .nav-icon-link:hover, .nav-link[aria-current="page"] {
      color: var(--ink);
    }
    .nav-link[aria-current="page"] { font-weight: 590; }
    .nav-divider { width: 1px; height: 15px; background: var(--line-strong); }
    .nav-pill, .icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      height: 30px;
      padding-inline: 9px;
      border-radius: 7px;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--muted);
      font-size: 0.78rem;
      font-weight: 560;
      transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
    }
    .icon-btn { width: 30px; padding: 0; }
    .nav-pill:hover, .icon-btn:hover {
      border-color: var(--line-strong);
      color: var(--ink);
      background: var(--surface-hover);
    }

    /* Ledger Page Header & Controls */
    .ledger-page { padding-block: 52px 24px; min-height: calc(100vh - 180px); }
    .dl-header { margin-bottom: 24px; }
    .dl-top-bar {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      flex-wrap: wrap;
      gap: 16px;
    }
    .ledger-title {
      font-size: clamp(2.15rem, 3.8vw, 2.95rem);
      line-height: 1.05;
      font-weight: 675;
      letter-spacing: -0.042em;
    }
    .ledger-meta {
      margin-top: 9px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      font-size: 0.84rem;
      color: var(--muted);
    }
    .ledger-meta strong {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--ink);
    }
    .ledger-meta a {
      color: var(--ink);
      text-decoration: underline;
      text-decoration-color: var(--line-strong);
      text-underline-offset: 4px;
    }
    .ledger-meta a:hover { text-decoration-color: var(--ink); }
    .ledger-subtitle {
      margin-top: 12px;
      color: var(--muted);
      font-size: 0.95rem;
      line-height: 1.58;
    }

    .channel-pill {
      display: inline-flex;
      padding: 3px;
      border-radius: 999px;
      border: 1px solid var(--line-strong);
      background: var(--surface);
    }
    .ch-btn {
      height: 30px;
      padding-inline: 14px;
      border-radius: 999px;
      font-size: 0.81rem;
      font-weight: 590;
      color: var(--muted);
      transition: background-color 0.14s ease, color 0.14s ease;
    }
    .ch-btn:hover { color: var(--ink); }
    .ch-btn[aria-selected="true"] {
      background: var(--solid-bg);
      color: var(--solid-ink);
    }

    .toolbar-row {
      margin-top: 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .search-box {
      flex: 1 1 260px;
      height: 36px;
      padding-inline: 12px;
      border-radius: 9px;
      border: 1px solid var(--line-strong);
      background: var(--surface);
      display: flex;
      align-items: center;
      gap: 9px;
      color: var(--soft);
      transition: border-color 0.14s ease;
    }
    .search-box:focus-within {
      border-color: var(--ink);
      color: var(--ink);
    }
    .search-input {
      width: 100%;
      height: 100%;
      font-size: 0.84rem;
      color: var(--ink);
      outline: none;
    }
    .search-input::placeholder { color: var(--soft); }
    .endpoint-pills {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    /* Release Ledger Accordion Panels */
    .ledger-stack {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .ledger-panel {
      border-radius: 14px;
      border: 1px solid var(--line);
      background: var(--surface);
      overflow: hidden;
    }
    details.ledger-panel > summary {
      list-style: none;
      cursor: pointer;
      padding: 16px 22px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
      user-select: none;
      transition: background-color 0.12s ease;
    }
    details.ledger-panel > summary::-webkit-details-marker { display: none; }
    details.ledger-panel > summary:hover {
      background: color-mix(in srgb, var(--surface-hover) 55%, transparent);
    }
    details.ledger-panel[open] > summary {
      border-bottom: 1px solid var(--line);
    }
    .summary-left {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .chevron-ico {
      color: var(--soft);
      transition: transform 0.16s ease;
    }
    details[open] .chevron-ico { transform: rotate(90deg); color: var(--ink); }
    .summary-ver {
      font-size: 1.02rem;
      font-weight: 660;
      letter-spacing: -0.02em;
    }
    .summary-right {
      display: flex;
      align-items: center;
      gap: 14px;
      font-size: 0.8rem;
      color: var(--soft);
      flex-wrap: wrap;
    }
    .summary-link {
      color: var(--muted);
      text-decoration: underline;
      text-decoration-color: var(--line-strong);
      text-underline-offset: 3px;
    }
    .summary-link:hover {
      color: var(--ink);
      text-decoration-color: var(--ink);
    }

    .subtle-tag {
      display: inline-flex;
      align-items: center;
      height: 19px;
      padding-inline: 7px;
      border-radius: 999px;
      font-size: 0.68rem;
      font-weight: 600;
      letter-spacing: 0.01em;
      background: var(--accent-dim);
      color: var(--accent);
      border: 1px solid var(--accent-border);
    }
    .subtle-tag.stable {
      background: var(--surface-elevated);
      color: var(--muted);
      border-color: var(--line-strong);
    }
    .subtle-tag.revoked {
      background: var(--danger-dim);
      color: var(--danger);
      border-color: var(--danger-border);
    }

    /* Hairline Platform Rows inside each Release */
    .ledger-rows { display: flex; flex-direction: column; }
    .ledger-row {
      padding: 13px 22px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      transition: background-color 0.12s ease;
    }
    .ledger-row + .ledger-row { border-top: 1px solid var(--line); }
    .ledger-row:hover {
      background: color-mix(in srgb, var(--surface-hover) 45%, transparent);
    }
    .row-lead {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .os-glyph {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      border: 1px solid var(--line);
      background: var(--surface-elevated);
      color: var(--ink);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
    }
    .row-lead h3 {
      font-size: 0.9rem;
      font-weight: 615;
      letter-spacing: -0.01em;
    }
    .row-sub {
      margin-top: 2px;
      font-size: 0.74rem;
      color: var(--soft);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 56ch;
    }
    .row-actions {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-shrink: 0;
    }

    .pill-action {
      height: 30px;
      padding-inline: 12px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.79rem;
      font-weight: 610;
      white-space: nowrap;
      transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .pill-action.solid {
      background: var(--solid-bg);
      color: var(--solid-ink);
    }
    .pill-action.solid:hover { background: var(--solid-hover); }
    .pill-action.quiet {
      border: 1px solid var(--line-strong);
      background: transparent;
      color: var(--muted);
    }
    .pill-action.quiet:hover {
      border-color: var(--ink);
      color: var(--ink);
    }
    .pill-size {
      font-size: 0.71rem;
      font-weight: 520;
      opacity: 0.68;
    }

    .sha-chip {
      height: 28px;
      padding-inline: 9px;
      border-radius: 6px;
      border: 1px solid var(--line);
      background: var(--code-bg);
      color: var(--soft);
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 0.71rem;
      white-space: nowrap;
      transition: border-color 0.14s ease, color 0.14s ease;
    }
    .sha-chip:hover {
      border-color: var(--line-strong);
      color: var(--ink);
    }
    .sha-chip[data-copied="true"] {
      border-color: var(--live);
      color: var(--live);
    }

    .release-meta-foot {
      padding: 13px 22px 15px;
      border-top: 1px solid var(--line);
      background: color-mix(in srgb, var(--code-bg) 55%, transparent);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .release-links-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 14px;
      font-size: 0.77rem;
      color: var(--soft);
    }
    .release-notes {
      white-space: pre-wrap;
      word-break: break-word;
      font-family: inherit;
      font-size: 0.82rem;
      color: var(--muted);
      line-height: 1.58;
    }

    .empty-box {
      padding: 36px 24px;
      text-align: center;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 14px;
      color: var(--muted);
      font-size: 0.9rem;
    }
    .empty-box a {
      color: var(--ink);
      text-decoration: underline;
      text-underline-offset: 3px;
    }

    /* Unified Footer (1:1 with opencraft.app) */
    .footer {
      margin-top: 72px;
      min-height: 80px;
      border-top: 1px solid var(--line);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 16px;
      color: var(--soft);
    }
    .footer-links {
      display: flex;
      flex-wrap: wrap;
      gap: 18px;
      font-size: 0.8rem;
    }
    .footer-links a {
      min-height: 36px;
      display: inline-flex;
      align-items: center;
    }
    .footer-links a:hover { color: var(--ink); }

    @media (max-width: 720px) {
      .frame, .ledger-container { width: calc(100% - 32px); }
      .header-inner {
        min-height: 0;
        flex-wrap: wrap;
        padding-block: 10px 8px;
        gap: 8px;
      }
      .navigation {
        width: 100%;
        justify-content: space-between;
        gap: 8px;
        padding-top: 6px;
        border-top: 1px solid var(--line);
        font-size: 0.8rem;
      }
      .nav-divider, .nav-icon-link span { display: none; }
      .ledger-row {
        flex-direction: column;
        align-items: flex-start;
        padding: 14px 18px;
      }
      .row-sub { max-width: 100%; }
      .row-actions {
        width: 100%;
        justify-content: flex-end;
        flex-wrap: wrap;
      }
      details.ledger-panel > summary { padding: 14px 18px; }
      .release-meta-foot { padding: 12px 18px 14px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .chevron-ico { transition: none; }
    }
  </style>
</head>
<body>
  <header class="site-header">
    <div class="frame header-inner">
      <a class="brand" id="brand-link" href="https://opencraft.app">
        <img src="/opencraft.svg" width="28" height="28" alt="">
        <span>OpenCraft</span>
      </a>
      <nav class="navigation" aria-label="Primary">
        <a class="nav-link" id="nav-download" href="https://opencraft.app/download/">Download</a>
        <a class="nav-link" id="nav-changelog" href="https://opencraft.app/changelog/">Changelog</a>
        <a class="nav-link" id="nav-archive" href="/" aria-current="page">Archive</a>
        <a class="nav-link" id="nav-docs" href="https://github.com/opencraft-app/opencraft/blob/main/docs/README.md">Docs</a>
        <span class="nav-divider" aria-hidden="true"></span>
        <a class="nav-icon-link" href="https://github.com/opencraft-app/opencraft" aria-label="GitHub">${ICONS.github}<span>GitHub</span></a>
        <button type="button" class="nav-pill" id="lang-btn" aria-label="Switch language">${ICONS.globe}<span id="lang-label">中文</span></button>
        <button type="button" class="icon-btn" id="theme-btn" aria-label="Switch color theme">${ICONS.sun}${ICONS.moon}</button>
      </nav>
    </div>
  </header>

  <main class="ledger-page" id="main">
    <section class="ledger-container dl-header">
      <div class="dl-top-bar">
        <div>
          <h1 class="ledger-title" id="hero-title">Release Archive</h1>
          <p class="ledger-meta">
            <strong id="meta-latest">v0.3.0-beta.4</strong>
            <span aria-hidden="true">·</span>
            <span id="meta-count">R2 Edge Mirror</span>
            <span aria-hidden="true">·</span>
            <a id="meta-installers-link" href="https://opencraft.app/download/">Latest installers →</a>
          </p>
        </div>
        <div class="channel-pill" role="group" aria-label="Filter channel">
          <button type="button" class="ch-btn" id="flt-all" aria-selected="true">All</button>
          <button type="button" class="ch-btn" id="flt-stable" aria-selected="false">Stable</button>
          <button type="button" class="ch-btn" id="flt-beta" aria-selected="false">Beta</button>
        </div>
      </div>

      <p class="ledger-subtitle" id="hero-subtitle">Immutable desktop and Android packages, signed release manifests, and SHA-256 digests served from Cloudflare R2.</p>

      <div class="toolbar-row">
        <label class="search-box" for="archive-search">
          ${ICONS.search}
          <input type="search" class="search-input" id="archive-search" placeholder="Filter by version, tag, or commit hash…" autocomplete="off">
        </label>
        <div class="endpoint-pills">
          <a class="sha-chip mono" href="/channels/stable.json">stable.json ↗</a>
          <a class="sha-chip mono" href="/channels/beta.json">beta.json ↗</a>
          <a class="sha-chip mono" href="/releases/index.json">index.json ↗</a>
        </div>
      </div>
    </section>

    <section class="ledger-container ledger-stack" id="archive-mount" aria-live="polite">
      <noscript>
        <div class="empty-box">
          JavaScript is disabled. Download current installers on <a href="https://opencraft.app/download/">opencraft.app/download</a> or inspect <a href="/releases/index.json">releases/index.json</a>.
        </div>
      </noscript>
    </section>
  </main>

  <footer class="frame footer">
    <a class="brand brand--small" id="footer-brand" href="https://opencraft.app">
      <img src="/opencraft.svg" width="22" height="22" alt="">
      <span>OpenCraft</span>
    </a>
    <div class="footer-links">
      <a id="ft-download" href="https://opencraft.app/download/">Download</a>
      <a id="ft-changelog" href="https://opencraft.app/changelog/">Changelog</a>
      <a class="mono" href="/releases/index.json">releases/index.json</a>
      <a href="https://github.com/opencraft-app/opencraft/blob/main/LICENSE">MIT-0</a>
      <a href="https://github.com/opencraft-app/opencraft/releases">GitHub Releases ↗</a>
    </div>
  </footer>

  ${ARCHIVE_SEED_OPEN}${seedJson}${ARCHIVE_SEED_CLOSE}
  <script type="module">
    const SVG_MAP = ${JSON.stringify({
      apple: ICONS.apple,
      windows: ICONS.windows,
      linux: ICONS.linux,
      android: ICONS.android,
      copy: ICONS.copy,
      check: ICONS.check,
      chevron: ICONS.chevron,
    })};

    const COPY = {
      en: {
        homeHref: "https://opencraft.app/",
        downloadHref: "https://opencraft.app/download/",
        changelogHref: "https://opencraft.app/changelog/",
        navDownload: "Download",
        navChangelog: "Changelog",
        navArchive: "Archive",
        navDocs: "Docs",
        langToggle: "中文",
        title: "Release Archive",
        subtitle: "Immutable desktop and Android packages, signed release manifests, and SHA-256 digests served from Cloudflare R2.",
        installersLink: "Latest installers →",
        filterAll: "All",
        stable: "Stable",
        beta: "Beta",
        revoked: "Withdrawn",
        searchPlaceholder: "Filter by version, tag, or commit hash…",
        downloadBtn: "Download",
        copySha: "SHA-256",
        copied: "Copied",
        manifest: "release-manifest.json ↗",
        ghRelease: "GitHub Release ↗",
        commit: "Commit",
        emptyPublishing: "First release synchronization is in progress. Visit GitHub Releases for packages.",
        noMatch: "No archived releases match your filter.",
        releaseCount: (n) => n + (n === 1 ? " release" : " releases"),
        pkgCount: (n) => n + (n === 1 ? " build" : " builds"),
        platforms: {
          darwinUniversalDmg: ["macOS Universal (.dmg)", "apple", true],
          darwinUniversalZip: ["macOS Archive (.zip)", "apple", false],
          win32X64Setup: ["Windows Setup (.exe)", "windows", true],
          win32X64Zip: ["Windows Portable (.zip)", "windows", false],
          linuxX64AppImage: ["Linux AppImage", "linux", true],
          androidArm64Apk: ["Android APK", "android", true]
        }
      },
      zh: {
        homeHref: "https://opencraft.app/zh/",
        downloadHref: "https://opencraft.app/zh/download/",
        changelogHref: "https://opencraft.app/zh/changelog/",
        navDownload: "下载",
        navChangelog: "更新日志",
        navArchive: "历史归档",
        navDocs: "文档",
        langToggle: "EN",
        title: "版本归档与校验",
        subtitle: "由 Cloudflare R2 全球边缘分发的历代桌面端与 Android 签名安装包、清单文件与 SHA-256 摘要台账。",
        installersLink: "前往下载页 →",
        filterAll: "全部",
        stable: "Stable",
        beta: "Beta",
        revoked: "已撤回",
        searchPlaceholder: "搜索版本号、Tag 或提交哈希…",
        downloadBtn: "下载",
        copySha: "SHA-256",
        copied: "已复制",
        manifest: "release-manifest.json ↗",
        ghRelease: "GitHub Release ↗",
        commit: "提交",
        emptyPublishing: "版本正在同步至 R2 归档，请稍候刷新或前往 GitHub Releases 查看。",
        noMatch: "没有匹配当前筛选条件的历史版本。",
        releaseCount: (n) => "共 " + n + " 个版本",
        pkgCount: (n) => n + " 个产物",
        platforms: {
          darwinUniversalDmg: ["macOS 通用安装包 (.dmg)", "apple", true],
          darwinUniversalZip: ["macOS 免挂载归档 (.zip)", "apple", false],
          win32X64Setup: ["Windows 安装程序 (.exe)", "windows", true],
          win32X64Zip: ["Windows 免安装版 (.zip)", "windows", false],
          linuxX64AppImage: ["Linux AppImage", "linux", true],
          androidArm64Apk: ["Android 安装包 (.apk)", "android", true]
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

    const parser = new DOMParser();
    function svgNode(key) {
      const markup = SVG_MAP[key];
      if (!markup) return document.createTextNode("");
      const doc = parser.parseFromString(markup, "text/html");
      const el = doc.body.firstElementChild;
      return el ? document.importNode(el, true) : document.createTextNode("");
    }

    function detectLocale() {
      try {
        const params = new URLSearchParams(window.location.search);
        const qLang = params.get("lang");
        if (qLang === "zh" || qLang === "en") return qLang;
        const saved = localStorage.getItem("oc_releases_lang");
        if (saved === "zh" || saved === "en") return saved;
      } catch {}
      const nav = (navigator.language || "en").toLowerCase();
      return nav.startsWith("zh") ? "zh" : "en";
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
      return (mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + " MB";
    }

    function formatDate(iso, lang) {
      try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return iso;
        return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
          timeZone: "UTC"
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

    function makeShaChip(sha256, copyText, copiedText) {
      const labelSpan = h("span", null, copyText);
      const btn = h("button", {
        type: "button",
        className: "sha-chip mono",
        title: sha256,
        onclick: async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          try {
            await navigator.clipboard.writeText(sha256);
            labelSpan.textContent = copiedText;
            btn.dataset.copied = "true";
            setTimeout(() => {
              labelSpan.textContent = copyText;
              delete btn.dataset.copied;
            }, 1600);
          } catch {}
        }
      }, svgNode("copy"), svgNode("check"), labelSpan);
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
      filter: "all",
      query: "",
      archive: parseSeed()
    };

    function buildReleasePanel(rel, idx, t) {
      const rows = [];
      for (const key of PLATFORM_ORDER) {
        const art = rel.platforms && rel.platforms[key];
        if (!art) continue;
        const meta = t.platforms[key] || [key, "apple", true];
        const [title, iconKey, isPrimary] = meta;
        const shaShort = art.sha256 ? art.sha256.slice(0, 12) + "…" : "";
        rows.push(
          h("div", { className: "ledger-row" },
            h("div", { className: "row-lead" },
              h("span", { className: "os-glyph" }, svgNode(iconKey)),
              h("div", null,
                h("h3", null, title),
                h("p", { className: "row-sub mono" }, art.name + (shaShort ? " · " + shaShort : ""))
              )
            ),
            h("div", { className: "row-actions" },
              art.sha256 ? makeShaChip(art.sha256, t.copySha, t.copied) : null,
              h("a", {
                className: isPrimary ? "pill-action solid" : "pill-action quiet",
                href: safeHref(art.url),
                download: art.name
              },
                h("span", null, t.downloadBtn),
                art.size ? h("span", { className: "pill-size" }, formatSize(art.size)) : null
              )
            )
          )
        );
      }

      const tagClass = rel.revoked
        ? "subtle-tag revoked"
        : rel.channel === "stable"
          ? "subtle-tag stable"
          : "subtle-tag";
      const tagLabel = rel.revoked ? t.revoked : rel.channel === "stable" ? t.stable : t.beta;
      const commitShort = (rel.commit || "").slice(0, 8);
      const ghTagHref = "https://github.com/opencraft-app/opencraft/releases/tag/" + encodeURIComponent(rel.tag);

      const cleanNotes = String(rel.notes || "")
        .split(/\\r?\\n/)
        .filter((line) => !line.trim().startsWith("The release manifest identifies"))
        .join("\\n")
        .trim();

      return h("details", { className: "ledger-panel", open: idx === 0 },
        h("summary", null,
          h("div", { className: "summary-left" },
            svgNode("chevron"),
            h("span", { className: "summary-ver mono" }, rel.tag),
            h("span", { className: tagClass }, tagLabel)
          ),
          h("div", { className: "summary-right" },
            h("span", null, formatDate(rel.publishedAt, state.lang)),
            commitShort ? h("span", { className: "mono" }, commitShort) : null,
            h("span", null, t.pkgCount(rows.length))
          )
        ),
        h("div", { className: "ledger-rows" }, rows),
        h("div", { className: "release-meta-foot" },
          h("div", { className: "release-links-row" },
            rel.manifestUrl
              ? h("a", { className: "summary-link mono", href: safeHref(rel.manifestUrl) }, t.manifest)
              : null,
            h("a", { className: "summary-link", href: ghTagHref }, t.ghRelease),
            commitShort
              ? h("a", {
                  className: "summary-link mono",
                  href: "https://github.com/opencraft-app/opencraft/commit/" + encodeURIComponent(rel.commit)
                }, t.commit + " " + commitShort + " ↗")
              : null
          ),
          cleanNotes ? h("pre", { className: "release-notes" }, cleanNotes) : null
        )
      );
    }

    function render() {
      const t = COPY[state.lang];
      document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";

      document.getElementById("brand-link").href = t.homeHref;
      document.getElementById("footer-brand").href = t.homeHref;
      const navDl = document.getElementById("nav-download");
      const navCl = document.getElementById("nav-changelog");
      navDl.textContent = t.navDownload;
      navDl.href = t.downloadHref;
      navCl.textContent = t.navChangelog;
      navCl.href = t.changelogHref;
      document.getElementById("ft-download").textContent = t.navDownload;
      document.getElementById("ft-download").href = t.downloadHref;
      document.getElementById("ft-changelog").textContent = t.navChangelog;
      document.getElementById("ft-changelog").href = t.changelogHref;
      document.getElementById("nav-archive").textContent = t.navArchive;
      document.getElementById("nav-docs").textContent = t.navDocs;
      document.getElementById("lang-label").textContent = t.langToggle;

      document.getElementById("hero-title").textContent = t.title;
      document.getElementById("hero-subtitle").textContent = t.subtitle;
      const installersLink = document.getElementById("meta-installers-link");
      installersLink.textContent = t.installersLink;
      installersLink.href = t.downloadHref;

      document.getElementById("flt-all").textContent = t.filterAll;
      document.getElementById("flt-stable").textContent = t.stable;
      document.getElementById("flt-beta").textContent = t.beta;
      document.getElementById("flt-all").setAttribute("aria-selected", String(state.filter === "all"));
      document.getElementById("flt-stable").setAttribute("aria-selected", String(state.filter === "stable"));
      document.getElementById("flt-beta").setAttribute("aria-selected", String(state.filter === "beta"));
      document.getElementById("archive-search").placeholder = t.searchPlaceholder;

      const allReleases = Array.isArray(state.archive.releases) ? state.archive.releases : [];
      const newestActive = allReleases.find((r) => !r.revoked) || allReleases[0] || null;
      document.getElementById("meta-latest").textContent = newestActive ? newestActive.tag : "OpenCraft";
      document.getElementById("meta-count").textContent = t.releaseCount(allReleases.length);

      const q = state.query.trim().toLowerCase();
      const filtered = allReleases.filter((r) => {
        if (state.filter !== "all" && r.channel !== state.filter) return false;
        if (!q) return true;
        return (
          r.version.toLowerCase().includes(q) ||
          r.tag.toLowerCase().includes(q) ||
          (r.commit && r.commit.toLowerCase().includes(q))
        );
      });

      const mount = document.getElementById("archive-mount");
      mount.replaceChildren();
      if (allReleases.length === 0) {
        mount.appendChild(h("div", { className: "empty-box" }, t.emptyPublishing));
      } else if (filtered.length === 0) {
        mount.appendChild(h("div", { className: "empty-box" }, t.noMatch));
      } else {
        filtered.forEach((rel, idx) => {
          mount.appendChild(buildReleasePanel(rel, idx, t));
        });
      }
    }

    document.getElementById("flt-all").addEventListener("click", () => { state.filter = "all"; render(); });
    document.getElementById("flt-stable").addEventListener("click", () => { state.filter = "stable"; render(); });
    document.getElementById("flt-beta").addEventListener("click", () => { state.filter = "beta"; render(); });
    document.getElementById("archive-search").addEventListener("input", (e) => {
      state.query = e.target.value || "";
      render();
    });
    document.getElementById("lang-btn").addEventListener("click", () => {
      state.lang = state.lang === "zh" ? "en" : "zh";
      try { localStorage.setItem("oc_releases_lang", state.lang); } catch {}
      render();
    });

    function applyTheme(next) {
      document.documentElement.setAttribute("data-theme", next);
      for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
        meta.removeAttribute("media");
        meta.setAttribute("content", next === "light" ? "#fafafa" : "#0b0c0b");
      }
    }

    document.getElementById("theme-btn").addEventListener("click", () => {
      const root = document.documentElement;
      const cur = root.getAttribute("data-theme");
      const prefersLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
      const next = cur ? (cur === "dark" ? "light" : "dark") : (prefersLight ? "dark" : "light");
      applyTheme(next);
      try {
        localStorage.setItem("oc_releases_theme", next);
        localStorage.setItem("opencraft.website.theme", next);
      } catch {}
    });

    try {
      const savedTheme =
        localStorage.getItem("oc_releases_theme") || localStorage.getItem("opencraft.website.theme");
      if (savedTheme === "light" || savedTheme === "dark") {
        applyTheme(savedTheme);
      }
    } catch {}

    render();

    fetch("/releases/index.json", { headers: { accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((fresh) => {
        if (fresh && Array.isArray(fresh.releases)) {
          state.archive = fresh;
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
 * - `GET|HEAD /` and `/index.html` -> Unified portal HTML hydrated at the edge from `releases/index.json`
 * - `GET|HEAD /opencraft.svg` -> embedded SVG mark
 * - `GET|HEAD /releases/index.json` -> R2 `releases/index.json` (or empty valid catalog)
 * - `GET|HEAD /channels/*` and `/releases/*` -> R2 streaming with RFC 9110 `Range` (`206`) + CORS
 */
export function buildReleasesPortalWorkerSource(fallbackHtml: string = renderReleasesPortalHtml()): string {
  const emptyCatalogJson = JSON.stringify(createEmptyReleaseArchiveIndex("1970-01-01T00:00:00.000Z"));
  const seedStart = fallbackHtml.indexOf(ARCHIVE_SEED_OPEN);
  const seedEnd = seedStart >= 0 ? fallbackHtml.indexOf(ARCHIVE_SEED_CLOSE, seedStart) : -1;
  const htmlPrefix =
    seedStart >= 0 && seedEnd >= 0 ? fallbackHtml.slice(0, seedStart + ARCHIVE_SEED_OPEN.length) : null;
  const htmlSuffix = seedStart >= 0 && seedEnd >= 0 ? fallbackHtml.slice(seedEnd) : null;

  return `const FALLBACK_HTML = ${JSON.stringify(fallbackHtml)};
const HTML_PREFIX = ${JSON.stringify(htmlPrefix)};
const HTML_SUFFIX = ${JSON.stringify(htmlSuffix)};
const ICON_SVG = ${JSON.stringify(OPENCRAFT_ICON_SVG)};
const EMPTY_CATALOG = ${JSON.stringify(emptyCatalogJson)};

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "Range, If-None-Match, If-Modified-Since, Content-Type",
  "access-control-expose-headers": "Accept-Ranges, Content-Length, Content-Range, ETag",
  "x-content-type-options": "nosniff",
};

function escapeSeedJson(rawText) {
  return String(rawText)
    .replaceAll("<", "\\\\u003c")
    .replaceAll(">", "\\\\u003e")
    .replaceAll("&", "\\\\u0026")
    .replaceAll("\\u2028", "\\\\u2028")
    .replaceAll("\\u2029", "\\\\u2029");
}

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
      const headers = {
        ...CORS_HEADERS,
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
      };
      if (HTML_PREFIX !== null && HTML_SUFFIX !== null) {
        const indexObj = await env.RELEASES_BUCKET.get("releases/index.json");
        if (indexObj) {
          headers.etag = \`W/"portal-\${indexObj.httpEtag}"\`;
          if (request.method === "HEAD") return new Response(null, { status: 200, headers });
          const rawCatalog = await indexObj.text();
          return new Response(HTML_PREFIX + escapeSeedJson(rawCatalog) + HTML_SUFFIX, { status: 200, headers });
        }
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
