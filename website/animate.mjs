import { animate } from "motion/mini";

const RELEASES_INDEX_URL = "https://releases.opencraft.app/releases/index.json";
const GITHUB_RELEASES_BASE = "https://github.com/opencraft-app/opencraft/releases/tag/";
const GITHUB_COMMIT_BASE = "https://github.com/opencraft-app/opencraft/commit/";
const THEME_STORAGE_KEY = "opencraft.website.theme";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const prefersLight = window.matchMedia("(prefers-color-scheme: light)");

function readStoredTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore restricted storage contexts.
  }
  return null;
}

function resolveInitialTheme() {
  return readStoredTheme() ?? (prefersLight.matches ? "light" : "dark");
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === "light") {
    root.dataset.theme = "light";
  } else {
    delete root.dataset.theme;
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", theme === "light" ? "#f6f5f0" : "#141513");
  }
  for (const button of document.querySelectorAll("[data-theme-toggle]")) {
    const label = button.querySelector("[data-theme-label]");
    if (!label) continue;
    label.textContent = theme === "light" ? button.dataset.labelDark : button.dataset.labelLight;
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

function detectClientPlatform() {
  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";
  const isIPad = /iPad/i.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (/iPhone|iPod/i.test(ua) || isIPad) {
    return { id: "ios", osName: isIPad ? "iPadOS" : "iOS", assetKey: null };
  }
  if (/Android/i.test(ua)) {
    return { id: "android", osName: "Android", assetKey: "androidArm64Apk" };
  }
  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
    return { id: "mac", osName: "macOS", assetKey: "darwinUniversalDmg" };
  }
  if (/Win/i.test(platform) || /Windows/i.test(ua)) {
    return { id: "win", osName: "Windows", assetKey: "win32X64Setup" };
  }
  if (/Linux/i.test(platform) || /Linux/i.test(ua)) {
    return { id: "linux", osName: "Linux", assetKey: "linuxX64AppImage" };
  }
  return { id: "unknown", osName: "", assetKey: null };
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
  return new Intl.DateTimeFormat(lang, { year: "numeric", month: "short", day: "numeric" }).format(date);
}

async function copyTextWithFeedback(button, text, idleLabel, copiedLabel) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    const labelTarget = button.querySelector("[data-copy-text]") || button;
    labelTarget.textContent = copiedLabel;
    button.dataset.copied = "true";
    window.setTimeout(() => {
      labelTarget.textContent = idleLabel;
      delete button.dataset.copied;
    }, 1800);
  } catch {
    // Clipboard unavailable; leave idle state intact.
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

function pickNewestOverall(archive) {
  const active = Array.isArray(archive?.releases) ? archive.releases.filter((r) => !r.revoked) : [];
  if (!active.length) return null;
  return active.slice().sort((a, b) => compareVersions(b.version, a.version))[0];
}

function hydrateHomeHero(archive) {
  const heroBtn = document.querySelector("[data-hero-download]");
  const newest = pickNewestOverall(archive);
  if (!newest) return;

  const pill = document.querySelector("[data-latest-pill]");
  const pillVersion = document.querySelector("[data-latest-version]");
  if (pill && pillVersion) {
    pillVersion.textContent = newest.tag;
    pill.hidden = false;
  }

  if (!heroBtn) return;
  const client = detectClientPlatform();
  if (!client.osName) return;

  const isZh = (document.documentElement.lang || "").toLowerCase().startsWith("zh");
  const labelEl = heroBtn.querySelector("[data-hero-download-label]");
  const versionEl = heroBtn.querySelector("[data-hero-download-version]");

  const stableRelease = pickBestRelease(archive, "stable");
  const targetRelease = stableRelease || newest;
  const asset = client.assetKey ? targetRelease?.platforms?.[client.assetKey] : null;

  if (labelEl) {
    labelEl.textContent = isZh
      ? `${heroBtn.dataset.prefix || "下载"} ${client.osName} 版`
      : `${heroBtn.dataset.prefix || "Download for"} ${client.osName}`;
  }
  if (asset?.url) {
    heroBtn.href = asset.url;
    if (versionEl) {
      versionEl.textContent = targetRelease.tag;
      versionEl.hidden = false;
    }
  } else if (client.id === "ios") {
    heroBtn.href = `${heroBtn.getAttribute("href")}#mobile`;
  }
}

function hydrateDownloadPage(archive) {
  const root = document.querySelector("[data-download-root]");
  if (!root || !archive) return;

  const copyLabel = root.dataset.copyLabel || "Copy SHA-256";
  const copiedLabel = root.dataset.copiedLabel || "Copied";
  const isZh = (document.documentElement.lang || "").toLowerCase().startsWith("zh");
  const client = detectClientPlatform();

  const stableLatest = pickBestRelease(archive, "stable");
  const betaLatest = pickBestRelease(archive, "beta");

  const params = new URLSearchParams(window.location.search);
  const requestedChannel = params.get("channel");
  let activeChannel =
    requestedChannel === "beta" || requestedChannel === "stable" ? requestedChannel : stableLatest ? "stable" : "beta";

  const shaRegistry = new Map();

  for (const card of root.querySelectorAll("[data-platform-card]")) {
    if (card.dataset.platformCard === client.id) {
      card.classList.add("is-detected");
    }
  }

  function renderChannel(channel) {
    activeChannel = channel;
    const release = pickBestRelease(archive, channel) || stableLatest || betaLatest;
    if (!release) return;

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
      iosIpaLink.href = `${ghReleaseUrl}/OpenCraft-${release.version}-ios-unsigned.ipa`;
      // GitHub release asset download paths use /releases/download/<tag>/<name>
      iosIpaLink.href = `https://github.com/opencraft-app/opencraft/releases/download/${encodeURIComponent(release.tag)}/OpenCraft-${encodeURIComponent(release.version)}-ios-unsigned.ipa`;
    }

    const serverTarLink = root.querySelector("[data-server-tar-link]");
    if (serverTarLink) {
      serverTarLink.href = `https://github.com/opencraft-app/opencraft/releases/download/${encodeURIComponent(release.tag)}/OpenCraft-server-${encodeURIComponent(release.version)}-linux-amd64.tar.gz`;
    }

    const dockerCode = root.querySelector("[data-docker-cmd]");
    const dockerCopyBtn = dockerCode?.closest(".code-box")?.querySelector("[data-copy-snippet]");
    const dockerCmd = `docker pull ghcr.io/opencraft-app/opencraft-server:${release.version}`;
    if (dockerCode) dockerCode.textContent = dockerCmd;
    if (dockerCopyBtn) dockerCopyBtn.dataset.snippet = dockerCmd;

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
          shaRegistry.set(shaBtn, artifact.sha256);
          shaBtn.hidden = false;
        } else {
          shaBtn.hidden = true;
        }
      }
    }

    const spotlightTitle = root.querySelector("[data-spotlight-title]");
    const spotlightDesc = root.querySelector("[data-spotlight-desc]");
    const spotlightBtn = root.querySelector("[data-spotlight-btn]");
    const spotlightBtnLabel = root.querySelector("[data-spotlight-btn-label]");
    const spotlightSize = root.querySelector("[data-spotlight-size]");
    const spotlightSha = root.querySelector("[data-spotlight-sha]");

    const asset = client.assetKey ? release.platforms?.[client.assetKey] : null;
    if (asset && spotlightBtn && spotlightTitle && spotlightDesc && spotlightBtnLabel) {
      spotlightTitle.textContent = `${client.osName} · ${release.tag}`;
      spotlightDesc.textContent = `${asset.name} · SHA-256 ${asset.sha256.slice(0, 12)}…`;
      spotlightBtn.href = asset.url;
      spotlightBtnLabel.textContent = isZh ? `下载 ${client.osName} 安装包` : `Download for ${client.osName}`;
      if (spotlightSize) {
        spotlightSize.textContent = formatBytes(asset.size);
        spotlightSize.hidden = false;
      }
      if (spotlightSha) {
        shaRegistry.set(spotlightSha, asset.sha256);
        spotlightSha.hidden = false;
      }
    } else if (client.id === "ios" && spotlightBtn && spotlightTitle && spotlightBtnLabel) {
      spotlightTitle.textContent = `${client.osName} · ${release.tag}`;
      spotlightBtn.href = "#mobile";
      spotlightBtnLabel.textContent = isZh ? "查看 iOS / TestFlight 安装方式" : "View iOS & TestFlight options";
      if (spotlightSize) spotlightSize.hidden = true;
      if (spotlightSha) spotlightSha.hidden = true;
    }
  }

  for (const btn of root.querySelectorAll("[data-channel-select]")) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.channelSelect;
      if (next !== "stable" && next !== "beta") return;
      const url = new URL(window.location.href);
      url.searchParams.set("channel", next);
      window.history.replaceState(null, "", url);
      renderChannel(next);
    });
  }

  const switchToBetaBtn = root.querySelector("[data-switch-to-beta]");
  switchToBetaBtn?.addEventListener("click", () => {
    const url = new URL(window.location.href);
    url.searchParams.set("channel", "beta");
    window.history.replaceState(null, "", url);
    renderChannel("beta");
  });

  root.addEventListener("click", (event) => {
    const shaTarget = event.target.closest("[data-asset-sha], [data-spotlight-sha]");
    if (shaTarget && shaRegistry.has(shaTarget)) {
      void copyTextWithFeedback(shaTarget, shaRegistry.get(shaTarget), copyLabel, copiedLabel);
      return;
    }
    const snippetBtn = event.target.closest("[data-copy-snippet]");
    if (snippetBtn && snippetBtn.dataset.snippet) {
      const idle = snippetBtn.textContent.trim() || "Copy";
      void copyTextWithFeedback(snippetBtn, snippetBtn.dataset.snippet, idle, copiedLabel);
    }
  });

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

  if (!dynamicReleases.length) return;

  const container = root.querySelector("[data-live-releases]");
  const list = root.querySelector("[data-live-releases-list]");
  if (!container || !list) return;

  const downloadBase = root.dataset.downloadHref || "/download/";
  const getBuildLabel = root.dataset.getBuildLabel || "Get this build";
  const commitLabel = root.dataset.commitLabel || "Commit";

  list.replaceChildren(
    ...dynamicReleases.map((release) => {
      const card = document.createElement("article");
      card.className = "cl-live-card";

      const head = document.createElement("div");
      head.className = "cl-live-head";

      const titleGroup = document.createElement("div");
      titleGroup.className = "cl-live-title";

      const h3 = document.createElement("h3");
      h3.textContent = release.tag;

      const badge = document.createElement("span");
      badge.className = release.channel === "beta" ? "tier-badge accent" : "tier-badge";
      badge.textContent = release.channel === "beta" ? "Beta" : "Stable";

      const date = document.createElement("span");
      date.className = "cl-date";
      date.textContent = formatDate(release.publishedAt);

      titleGroup.append(h3, badge, date);

      const links = document.createElement("div");
      links.className = "cl-live-links";

      const dlLink = document.createElement("a");
      dlLink.href = `${downloadBase}?channel=${encodeURIComponent(release.channel)}`;
      dlLink.textContent = `${getBuildLabel} →`;

      const commitLink = document.createElement("a");
      commitLink.href = `${GITHUB_COMMIT_BASE}${encodeURIComponent(release.commit)}`;
      commitLink.textContent = `${commitLabel} ${release.commit.slice(0, 8)} ↗`;

      const ghLink = document.createElement("a");
      ghLink.href = `${GITHUB_RELEASES_BASE}${encodeURIComponent(release.tag)}`;
      ghLink.textContent = "GitHub Release ↗";

      links.append(dlLink, commitLink, ghLink);
      head.append(titleGroup, links);
      card.append(head);

      if (release.notes) {
        const lines = release.notes
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("The release manifest identifies"));
        const introLines = lines.filter((l) => !l.startsWith("- "));
        const bulletLines = lines.filter((l) => l.startsWith("- ")).slice(0, 5);
        if (introLines.length) {
          const notes = document.createElement("p");
          notes.className = "cl-live-notes";
          appendRichNoteText(notes, introLines[0]);
          card.append(notes);
        }
        if (bulletLines.length) {
          const ul = document.createElement("ul");
          ul.className = "cl-live-bullets";
          for (const item of bulletLines) {
            const li = document.createElement("li");
            appendRichNoteText(li, item.slice(2));
            ul.append(li);
          }
          card.append(ul);
        }
      }

      return card;
    }),
  );

  container.hidden = false;
}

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
    hydrateHomeHero(archive);
    hydrateDownloadPage(archive);
    hydrateChangelogPage(archive);
  } catch {
    // Static HTML links remain fully functional when offline or blocked.
  }
}

function enter(element, delay = 0) {
  if (!element || reducedMotion.matches) return;
  animate(
    element,
    { opacity: [0.72, 1], transform: ["translateY(9px)", "translateY(0)"] },
    { duration: 0.56, ease: [0.22, 1, 0.36, 1], delay },
  );
}

setupThemeToggle();
void hydrateReleaseMetadata();

if (!reducedMotion.matches) {
  enter(
    document.querySelector(".hero-copy") || document.querySelector(".dl-hero") || document.querySelector(".cl-hero"),
  );
  enter(document.querySelector(".hero-stage"), 0.07);

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          enter(entry.target);
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.12 },
    );
    document
      .querySelectorAll(".benefit-grid article, .mode-card, .tier-section, .cl-entry, .start, .archive-banner")
      .forEach((element) => {
        observer.observe(element);
      });
  }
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
      // The static image is the fallback for unsupported graphics.
    }
  };
  if ("requestIdleCallback" in window) requestIdleCallback(preload, { timeout: 1200 });
  else setTimeout(preload, 250);
}
