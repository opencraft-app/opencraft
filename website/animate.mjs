import { animate } from "motion/mini";
import { icons } from "./icons.mjs";

const RELEASES_INDEX_URL = "https://releases.opencraft.app/releases/index.json";
const GITHUB_RELEASES_BASE = "https://github.com/opencraft-app/opencraft/releases/tag/";
const GITHUB_COMMIT_BASE = "https://github.com/opencraft-app/opencraft/commit/";
const THEME_STORAGE_KEY = "opencraft.website.theme";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const prefersLight = window.matchMedia("(prefers-color-scheme: light)");

function setSvgIcon(container, svgMarkup) {
  if (!container || !svgMarkup) return;
  const doc = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
  const svg = doc.documentElement;
  if (svg && svg.tagName.toLowerCase() === "svg") {
    container.replaceChildren(document.importNode(svg, true));
  }
}

function readStoredTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage access errors.
  }
  return null;
}

function resolveInitialTheme() {
  return readStoredTheme() ?? (prefersLight.matches ? "light" : "dark");
}

function applyTheme(theme) {
  const root = document.documentElement;
  root.dataset.theme = theme === "light" ? "light" : "dark";
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.removeAttribute("media");
    meta.setAttribute("content", theme === "light" ? "#fafafa" : "#0b0c0b");
  }
}

function setupThemeToggle() {
  let activeTheme = resolveInitialTheme();
  applyTheme(activeTheme);

  prefersLight.addEventListener?.("change", (event) => {
    if (readStoredTheme()) return;
    activeTheme = event.matches ? "light" : "dark";
    applyTheme(activeTheme);
  });

  for (const button of document.querySelectorAll("[data-theme-toggle]")) {
    button.addEventListener("click", () => {
      activeTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, activeTheme);
      } catch {
        // Ignore storage write errors.
      }
      applyTheme(activeTheme);
    });
  }
}

function syncLocaleSwitchSearch() {
  const search = window.location.search || "";
  for (const link of document.querySelectorAll("[data-locale-switch]")) {
    const base = link.dataset.baseHref || link.getAttribute("href")?.split("?")[0] || "/";
    link.dataset.baseHref = base;
    link.setAttribute("href", search ? `${base}${search}` : base);
  }
}

function detectClientPlatform() {
  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";
  const isIPad = /iPad/i.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (/iPhone|iPod/i.test(ua) || isIPad) {
    return { id: "ios", osName: isIPad ? "iPadOS" : "iOS", assetKey: null, icon: icons.apple };
  }
  if (/Android/i.test(ua)) {
    return { id: "android", osName: "Android", assetKey: "androidArm64Apk", icon: icons.android };
  }
  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
    return { id: "mac", osName: "macOS", assetKey: "darwinUniversalDmg", icon: icons.apple };
  }
  if (/Win/i.test(platform) || /Windows/i.test(ua)) {
    return { id: "win", osName: "Windows", assetKey: "win32X64Setup", icon: icons.windows };
  }
  if (/Linux/i.test(platform) || /Linux/i.test(ua)) {
    return { id: "linux", osName: "Linux", assetKey: "linuxX64AppImage", icon: icons.linux };
  }
  return { id: "unknown", osName: "", assetKey: null, icon: icons.desktop };
}

function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(String(version || "").replace(/^v/, ""));
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    beta: match[4] !== undefined ? Number(match[4]) : null,
  };
}

function compareVersions(left, right) {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.beta === null && b.beta === null) return 0;
  if (a.beta === null) return 1;
  if (b.beta === null) return -1;
  return a.beta - b.beta;
}

function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const lang = document.documentElement.lang || "en";
  return new Intl.DateTimeFormat(lang, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

async function copyTextWithFeedback(button, text, copiedLabel) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    const labelTarget = button.querySelector("[data-copy-text]");
    const previous = labelTarget ? labelTarget.textContent : null;
    if (labelTarget && !button.classList.contains("cmd-pill")) {
      labelTarget.textContent = copiedLabel;
    }
    button.dataset.copied = "true";
    window.setTimeout(() => {
      if (labelTarget && previous !== null && !button.classList.contains("cmd-pill")) {
        labelTarget.textContent = previous;
      }
      delete button.dataset.copied;
    }, 1600);
  } catch {
    // Clipboard unavailable.
  }
}

function pickBestRelease(archive, preferredChannel) {
  const active = Array.isArray(archive?.releases) ? archive.releases.filter((r) => !r.revoked) : [];
  if (!active.length) return null;
  const byChannel = active.filter((r) => r.channel === preferredChannel);
  if (byChannel.length) {
    return byChannel.slice().sort((a, b) => compareVersions(b.version, a.version))[0];
  }
  return active.slice().sort((a, b) => compareVersions(b.version, a.version))[0];
}

function pickRecommendedChannel(archive) {
  const stable = pickBestRelease(archive, "stable");
  const beta = pickBestRelease(archive, "beta");
  if (!stable && beta) return "beta";
  if (stable && !beta) return "stable";
  if (stable && beta) {
    const s = parseSemver(stable.version);
    const b = parseSemver(beta.version);
    if (s && b && (b.major > s.major || (b.major === s.major && b.minor > s.minor))) {
      return "beta";
    }
  }
  return "stable";
}

function pickServerRelease(archive, currentRelease) {
  if (currentRelease && compareVersions(currentRelease.version, "0.3.0-beta.1") >= 0) {
    return currentRelease;
  }
  const active = Array.isArray(archive?.releases) ? archive.releases.filter((r) => !r.revoked) : [];
  const serverCapable = active
    .filter((r) => compareVersions(r.version, "0.3.0-beta.1") >= 0)
    .sort((a, b) => compareVersions(b.version, a.version));
  return serverCapable[0] ?? currentRelease ?? null;
}

function hydrateHomeHeroClientOnly() {
  const heroBtn = document.querySelector("[data-hero-download]");
  const client = detectClientPlatform();
  const osIconSlot = document.querySelector("[data-hero-os-icon]");
  if (osIconSlot && client.icon) {
    setSvgIcon(osIconSlot, client.icon);
  }
  if (!heroBtn || !client.osName) return;

  const isZh = (document.documentElement.lang || "").toLowerCase().startsWith("zh");
  const labelEl = heroBtn.querySelector("[data-hero-download-label]");
  if (client.id === "ios") {
    if (labelEl) labelEl.textContent = heroBtn.dataset.iosCta || "iOS & iPadOS options";
    const baseHref = (heroBtn.getAttribute("href") || "/download/").split("#")[0];
    heroBtn.href = `${baseHref}#mobile`;
    return;
  }
  if (labelEl) {
    labelEl.textContent = isZh
      ? `${heroBtn.dataset.prefix || "下载"} ${client.osName} 版`
      : `${heroBtn.dataset.prefix || "Download for"} ${client.osName}`;
  }
}

function hydrateHomeHeroArchive(archive) {
  const heroBtn = document.querySelector("[data-hero-download]");
  const client = detectClientPlatform();
  const recommendedChannel = pickRecommendedChannel(archive);
  const targetRelease = pickBestRelease(archive, recommendedChannel);
  if (!targetRelease) return;

  const pillVersion = document.querySelector("[data-latest-version]");
  if (pillVersion) {
    pillVersion.textContent = `OpenCraft ${targetRelease.tag}`;
  }

  if (!heroBtn || !client.assetKey) return;
  const asset = targetRelease?.platforms?.[client.assetKey];
  if (asset?.url) {
    heroBtn.href = asset.url;
  }
}

function setupDownloadInteractions() {
  const root = document.querySelector("[data-download-root]");
  if (!root) return null;

  const copiedLabel = root.dataset.copiedLabel || "Copied";
  const client = detectClientPlatform();
  const shaRegistry = new Map();

  for (const shaBtn of root.querySelectorAll("[data-asset-sha]")) {
    if (shaBtn.dataset.shaValue) {
      shaRegistry.set(shaBtn, shaBtn.dataset.shaValue);
    }
  }

  for (const card of root.querySelectorAll("[data-platform-card]")) {
    if (card.dataset.platformCard === client.id) {
      card.classList.add("is-detected");
    }
  }

  root.addEventListener("click", (event) => {
    const shaTarget = event.target.closest("[data-asset-sha]");
    if (shaTarget && shaRegistry.has(shaTarget)) {
      void copyTextWithFeedback(shaTarget, shaRegistry.get(shaTarget), copiedLabel);
      return;
    }
    const snippetBtn = event.target.closest("[data-copy-snippet]");
    if (snippetBtn && snippetBtn.dataset.snippet) {
      void copyTextWithFeedback(snippetBtn, snippetBtn.dataset.snippet, copiedLabel);
    }
  });

  return { root, shaRegistry };
}

function hydrateDownloadPage(archive, ctx) {
  if (!ctx || !archive) return;
  const { root, shaRegistry } = ctx;

  const stableLatest = pickBestRelease(archive, "stable");
  const betaLatest = pickBestRelease(archive, "beta");
  const recommendedChannel = pickRecommendedChannel(archive);

  const params = new URLSearchParams(window.location.search);
  const requestedChannel = params.get("channel");
  let activeChannel =
    requestedChannel === "beta" || requestedChannel === "stable" ? requestedChannel : recommendedChannel;

  function renderChannel(channel) {
    activeChannel = channel;
    const release = pickBestRelease(archive, channel) || betaLatest || stableLatest;
    if (!release) return;
    const serverRelease = pickServerRelease(archive, release);

    for (const btn of root.querySelectorAll("[data-channel-select]")) {
      const selected = btn.dataset.channelSelect === release.channel;
      btn.classList.toggle("is-active", selected);
      btn.setAttribute("aria-pressed", selected ? "true" : "false");
    }

    const versionEl = root.querySelector("[data-active-version]");
    const dateEl = root.querySelector("[data-active-date]");
    if (versionEl) versionEl.textContent = release.tag;
    if (dateEl) dateEl.textContent = formatDate(release.publishedAt);

    const callout = root.querySelector("[data-beta-callout]");
    const newerBetaEl = root.querySelector("[data-newer-beta-version]");
    if (callout && newerBetaEl) {
      const hasNewerBeta =
        release.channel === "stable" && betaLatest && compareVersions(betaLatest.version, release.version) > 0;
      if (hasNewerBeta) {
        newerBetaEl.textContent = betaLatest.tag;
        callout.hidden = false;
      } else {
        callout.hidden = true;
      }
    }

    const ghReleaseUrl = `${GITHUB_RELEASES_BASE}${encodeURIComponent(release.tag)}`;
    for (const link of root.querySelectorAll("[data-gh-release-link]")) {
      link.href = ghReleaseUrl;
    }

    const iosIpaLink = root.querySelector("[data-ios-ipa-link]");
    if (iosIpaLink) {
      iosIpaLink.href = `https://github.com/opencraft-app/opencraft/releases/download/${encodeURIComponent(release.tag)}/OpenCraft-${encodeURIComponent(release.version)}-ios-unsigned.ipa`;
    }

    if (serverRelease) {
      const serverTarLink = root.querySelector("[data-server-tar-link]");
      if (serverTarLink) {
        serverTarLink.href = `https://github.com/opencraft-app/opencraft/releases/download/${encodeURIComponent(serverRelease.tag)}/OpenCraft-server-${encodeURIComponent(serverRelease.version)}-linux-amd64.tar.gz`;
      }

      const dockerCode = root.querySelector("[data-docker-cmd]");
      const dockerCopyBtn = dockerCode?.closest("[data-copy-snippet]");
      const dockerCmd = `docker pull ghcr.io/opencraft-app/opencraft-server:${serverRelease.version}`;
      if (dockerCode) dockerCode.textContent = dockerCmd;
      if (dockerCopyBtn) dockerCopyBtn.dataset.snippet = dockerCmd;
    }

    for (const key of [
      "darwinUniversalDmg",
      "darwinUniversalZip",
      "win32X64Setup",
      "win32X64Zip",
      "linuxX64AppImage",
      "androidArm64Apk",
    ]) {
      const artifact = release.platforms?.[key];
      for (const link of root.querySelectorAll(`[data-asset-link="${key}"]`)) {
        if (artifact?.url) link.href = artifact.url;
      }
      for (const sizeEl of root.querySelectorAll(`[data-asset-size="${key}"]`)) {
        sizeEl.textContent = artifact?.size ? formatBytes(artifact.size) : "";
      }
      for (const shaBtn of root.querySelectorAll(`[data-asset-sha="${key}"]`)) {
        if (artifact?.sha256) {
          shaBtn.dataset.shaValue = artifact.sha256;
          shaRegistry.set(shaBtn, artifact.sha256);
          shaBtn.hidden = false;
        } else {
          shaBtn.hidden = true;
        }
      }
    }
  }

  function selectChannelWithUrl(next) {
    if (next !== "stable" && next !== "beta") return;
    const url = new URL(window.location.href);
    url.searchParams.set("channel", next);
    window.history.replaceState(null, "", url);
    syncLocaleSwitchSearch();
    renderChannel(next);
  }

  for (const btn of root.querySelectorAll("[data-channel-select]")) {
    btn.addEventListener("click", () => selectChannelWithUrl(btn.dataset.channelSelect));
  }

  const switchToBetaBtn = root.querySelector("[data-switch-to-beta]");
  switchToBetaBtn?.addEventListener("click", () => selectChannelWithUrl("beta"));

  renderChannel(activeChannel);
}

function appendRichNoteText(parent, rawText) {
  const parts = String(rawText).split(/(`[^`]+`|\[[^\]]+\]\(https:\/\/[^)]+\))/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const code = document.createElement("code");
      code.textContent = part.slice(1, -1);
      parent.append(code);
      continue;
    }
    const linkMatch = /^\[([^\]]+)\]\((https:\/\/[^)]+)\)$/.exec(part);
    if (linkMatch) {
      const a = document.createElement("a");
      a.href = linkMatch[2];
      a.textContent = linkMatch[1];
      parent.append(a);
      continue;
    }
    parent.append(document.createTextNode(part));
  }
}

function hydrateChangelogPage(archive) {
  const root = document.querySelector("[data-changelog-root]");
  if (!root || !Array.isArray(archive?.releases)) return;

  const staticVersions = new Set(
    Array.from(root.querySelectorAll("[data-static-version]")).map((el) => el.dataset.staticVersion),
  );
  const dynamicReleases = archive.releases
    .filter((r) => !r.revoked && !staticVersions.has(r.version))
    .sort((a, b) => compareVersions(b.version, a.version));

  const seededVersions = Array.from(root.querySelectorAll("[data-seeded-version]")).map(
    (el) => el.dataset.seededVersion,
  );
  if (
    seededVersions.length === dynamicReleases.length &&
    seededVersions.every((v, idx) => v === dynamicReleases[idx]?.version)
  ) {
    return;
  }

  if (!dynamicReleases.length) return;

  const list = root.querySelector("[data-live-releases-list]");
  if (!list) return;

  const downloadBase = root.dataset.downloadHref || "/download/";
  const getBuildLabel = root.dataset.getBuildLabel || "Download";
  const commitLabel = root.dataset.commitLabel || "Commit";
  const defaultSummary = root.dataset.defaultSummary || "";

  list.replaceChildren(
    ...dynamicReleases.map((release) => {
      const row = document.createElement("article");
      row.className = "cl-row";

      const rail = document.createElement("div");
      rail.className = "cl-rail";

      const verLine = document.createElement("div");
      verLine.className = "cl-ver-line";

      const h2 = document.createElement("h2");
      h2.textContent = release.tag;

      const badge = document.createElement("span");
      badge.className = release.channel === "beta" ? "subtle-tag" : "subtle-tag stable";
      badge.textContent = release.channel === "beta" ? "Beta" : "Stable";

      verLine.append(h2, badge);

      const date = document.createElement("span");
      date.className = "cl-date";
      date.textContent = formatDate(release.publishedAt);

      const dlLink = document.createElement("a");
      dlLink.className = "cl-rail-link";
      dlLink.href = `${downloadBase}?channel=${encodeURIComponent(release.channel)}`;
      dlLink.textContent = `${getBuildLabel} →`;

      const ghLink = document.createElement("a");
      ghLink.className = "cl-rail-link";
      ghLink.href = `${GITHUB_RELEASES_BASE}${encodeURIComponent(release.tag)}`;
      ghLink.textContent = "GitHub Release ↗";

      const commitLink = document.createElement("a");
      commitLink.className = "cl-rail-link";
      commitLink.href = `${GITHUB_COMMIT_BASE}${encodeURIComponent(release.commit)}`;
      commitLink.textContent = `${commitLabel} ${release.commit.slice(0, 8)} ↗`;

      rail.append(verLine, date, dlLink, ghLink, commitLink);

      const body = document.createElement("div");
      body.className = "cl-body";

      if (release.notes) {
        const lines = release.notes
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("The release manifest identifies"));
        const introLines = lines.filter((l) => !l.startsWith("- "));
        const bulletLines = lines.filter((l) => l.startsWith("- "));

        if (introLines.length) {
          const lead = document.createElement("p");
          lead.className = "cl-lead";
          appendRichNoteText(lead, introLines[0]);
          body.append(lead);
        }
        if (bulletLines.length) {
          const ul = document.createElement("ul");
          ul.className = "cl-bullets";
          for (const item of bulletLines) {
            const li = document.createElement("li");
            appendRichNoteText(li, item.slice(2));
            ul.append(li);
          }
          body.append(ul);
        } else if (defaultSummary) {
          const ul = document.createElement("ul");
          ul.className = "cl-bullets";
          const li = document.createElement("li");
          li.textContent = defaultSummary;
          ul.append(li);
          body.append(ul);
        }
      }

      row.append(rail, body);
      return row;
    }),
  );

  list.hidden = false;
}

setupThemeToggle();
syncLocaleSwitchSearch();
hydrateHomeHeroClientOnly();
const downloadCtx = setupDownloadInteractions();

async function hydrateReleaseMetadata() {
  const needsReleases =
    document.querySelector("[data-hero-download]") ||
    document.querySelector("[data-download-root]") ||
    document.querySelector("[data-changelog-root]");
  if (!needsReleases) return;

  try {
    const response = await fetch(RELEASES_INDEX_URL, { credentials: "omit" });
    if (!response.ok) return;
    const archive = await response.json();
    hydrateHomeHeroArchive(archive);
    hydrateDownloadPage(archive, downloadCtx);
    hydrateChangelogPage(archive);
  } catch {
    // Pre-rendered static links & SHA-256 digests remain usable offline.
  }
}

void hydrateReleaseMetadata();

function enter(element, delay = 0) {
  if (!element || reducedMotion.matches) return;
  animate(
    element,
    { opacity: [0.84, 1], transform: ["translateY(6px)", "translateY(0)"] },
    { duration: 0.42, ease: [0.22, 1, 0.36, 1], delay },
  );
}

if (!reducedMotion.matches) {
  enter(
    document.querySelector(".hero-center") ||
      document.querySelector(".dl-header") ||
      document.querySelector(".cl-header"),
  );
  enter(document.querySelector(".stage-shell"), 0.05);
}

const figure = document.querySelector(".hero-art");
if (figure && !reducedMotion.matches && "WebGL2RenderingContext" in window && "ResizeObserver" in window) {
  const preload = async () => {
    try {
      await figure.querySelector("img").decode();
      if (reducedMotion.matches || document.hidden) return;
      const { playHeroLight } = await import("./hero-light.mjs");
      playHeroLight(figure, reducedMotion);
    } catch {
      // Static fallback image remains visible.
    }
  };
  if ("requestIdleCallback" in window) requestIdleCallback(preload, { timeout: 1200 });
  else setTimeout(preload, 250);
}
