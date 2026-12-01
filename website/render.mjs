import { icons } from "./icons.mjs";

const repository = "https://github.com/opencraft-app/opencraft";
const docs = repository + "/blob/main/docs/README.md";
const githubReleases = repository + "/releases";
const releasesArchive = "https://releases.opencraft.app";
const deployGuide = repository + "/blob/main/deploy/docker/README.md";
const webDeployGuide = repository + "/blob/main/docs/operations/web-deployment.md";

export const origin = "https://opencraft.app";
export const pageKinds = ["home", "download", "changelog"];

export const messages = {
  en: {
    language: "en",
    switchLabel: "中文",
    label: "English",
    routes: {
      home: "/",
      download: "/download/",
      changelog: "/changelog/",
    },
    skip: "Skip to content",
    navDownload: "Download",
    navChangelog: "Changelog",
    navDocs: "Docs",
    navRepo: "GitHub",
    themeToggleLabel: "Switch color theme",

    description:
      "An open-source workbench for the agents you run. Start at your desk, continue from your phone, use your own subscriptions with zero token markup, and share capabilities safely.",
    downloadPageTitle: "Download OpenCraft — macOS, Windows, Linux, iOS & Android",
    downloadPageDescription:
      "Official OpenCraft installers for macOS, Windows, Linux, iOS, iPadOS, Android, and Docker Server.",
    changelogPageTitle: "Changelog — OpenCraft",
    changelogPageDescription:
      "Release notes and version history across OpenCraft desktop, mobile, web, and server builds.",

    category: "Open-source agent workbench",
    whatsNew: "What’s new",
    titleLine1: "Your agents.",
    titleLine2: "Every device.",
    intro:
      "Run Codex, Cursor, and ACP agents on your own machine or server. Start at your desk, review diffs from your phone, and share access on your terms—zero token markup.",
    download: "Download OpenCraft",
    downloadForOsPrefix: "Download for",
    iosHeroCta: "iOS & iPadOS options",
    allPlatformsCta: "All builds",
    selfHost: "Self-host",
    artAlt: "OpenCraft workbench across desktop and paired phone",

    // Showcase mockup strings
    mockHostA: "macbook-pro",
    mockHostB: "devbox-eu",
    mockThread1: "Refactor update handshake",
    mockThread2: "Audit SQLite migration ledger",
    mockThread3: "Add iOS Valdi model sheet",
    mockActivePath: "packages/app-host-protocol/client-updates.ts",
    mockTurnStatus: "Codex 0.162 · Verified 14 tests",
    mockMobileTitle: "iPhone · Paired to macbook-pro",
    mockMobilePrompt: "Approve applying patch across 3 files?",
    mockMobileApprove: "Approve",
    mockMobileReply: "Voice reply",

    supportTitle: "Drives the agents & protocols you already run",
    protocols: ["Codex", "Cursor", "ACP", "MCP", "BYOK Models"],

    benefitsTitle: "Solo speed across your devices. Scoped sharing when you need a team.",
    benefits: [
      [
        "01",
        "Desktop to phone, one continuous thread",
        "Open the desktop app and the local Agent Host starts automatically. Scan once on iPhone, iPad, or Android to inspect tool runs, review diffs, and reply anywhere.",
      ],
      [
        "02",
        "Your subscriptions. Zero token markup.",
        "OpenCraft never resells tokens. Use the Codex or Cursor plan you already pay for, or configure OpenAI, Anthropic, Gemini, and custom model endpoints.",
      ],
      [
        "03",
        "Share capabilities, never your keys",
        "Grant teammates or friends explicit access to a specialist agent you run while API keys, workspace files, and credentials stay on its execution Host.",
      ],
      [
        "04",
        "MIT-0 open source & self-hostable",
        "Every build ships signed manifests and SHA-256 digests. Run locally on your laptop, or keep an always-on Hub on your own VPS with Docker.",
      ],
    ],

    start: "Ready when your agents are.",
    startBody: "Install the desktop app with the built-in local Host, or run OpenCraft on a server you own.",
    license: "MIT-0",
    archiveLinkLabel: "Archive",
    changelogFooterLabel: "Changelog",
    missingTitle: "Page not found",
    missingBody: "Return to the OpenCraft homepage or view all platform downloads.",
    backHome: "Back to home",

    // Download page
    dlTitle: "Download",
    dlSubtitle: "Choose Beta for the latest cross-device builds, or Stable for conservative updates.",
    channelGroupLabel: "Release channel",
    channelStable: "Stable",
    channelBeta: "Beta",
    betaNoticePrefix: "Newer preview:",
    betaNoticeAction: "Switch to Beta",
    detectedTag: "Detected",
    copyShaLabel: "SHA-256",
    copiedLabel: "Copied",

    tierDesktopTitle: "Desktop",
    tierDesktopSub: "Recommended · Starts the local Agent Host automatically—no separate server setup required",
    macTitle: "macOS",
    macSub: "macOS 13+ · Universal (Apple Silicon & Intel) · Signed & notarized",
    macPrimary: "Universal .dmg",
    macSecondary: ".zip",
    winTitle: "Windows",
    winSub: "Windows 10 / 11 (x64) · First launch: click More info → Run anyway",
    winPrimary: "Setup .exe",
    winSecondary: ".zip",
    linuxTitle: "Linux",
    linuxSub: "Linux x86_64 · Run chmod +x OpenCraft-*.AppImage before first launch",
    linuxPrimary: "AppImage",

    tierMobileTitle: "Mobile",
    tierMobileSub: "Pair with your desktop or server to review diffs, dictate, and approve turns anywhere",
    androidTitle: "Android",
    androidSub: "Android arm64 · Production-signed APK with built-in update checks",
    androidPrimary: "APK",
    iosTitle: "iOS & iPadOS",
    iosSub: "iOS 16+ · Signed build submitted to Apple TestFlight review · Or sideload with AltStore / SideStore",
    iosStatusBadge: "TestFlight · In Review",
    iosSecondaryIpa: "AltStore .ipa ↗",

    tierServerTitle: "Server & Source",
    tierServerSub: "Keep an always-on OpenCraft Hub on your own Linux server, or run from source with Node.js 26",
    dockerRowTitle: "Docker",
    dockerRowSub: "linux/amd64 image on GHCR",
    headlessTarLabel: "Linux .tar.gz ↗",
    dockerGuideLabel: "Compose guide ↗",
    sourceRowTitle: "Source",
    sourceRowSub: "Local Workbench + Host",
    webGuideLabel: "Web deploy ↗",

    quickstartTitle: "First 60 seconds",
    quickstartSub: "No cloud account or token subscription required to start locally",
    quickstartSteps: [
      [
        "01",
        "Open Desktop",
        "Launch OpenCraft on macOS, Windows, or Linux. Your local Agent Host starts automatically in the background.",
      ],
      [
        "02",
        "Connect an Agent or Key",
        "Reuse an active Codex or Cursor subscription on your machine, or add your own OpenAI, Anthropic, or Gemini key.",
      ],
      [
        "03",
        "Pair Your Phone",
        "Open Devices in the sidebar and scan the QR code from Android or iOS to continue the exact same thread on the go.",
      ],
    ],

    dlFooterPrefix: "Looking for older builds or full checksum tables?",
    dlFooterArchive: "Release Archive",
    dlFooterGithub: "GitHub Releases",

    // Changelog page
    clTitle: "Changelog",
    clIntro: "Notable changes across OpenCraft Desktop, Mobile, Web, and Server.",
    clDownloadLatest: "Download OpenCraft",
    clArchiveCta: "Release Archive",
    clUnreleasedBadge: "Next",
    clGetBuild: "Download",
    clCommit: "Commit",
    clDefaultReleaseSummary:
      "Published signed macOS Universal (.dmg / .zip), Windows x64, Linux AppImage, signed Android APK, TestFlight & unsigned iOS IPA, and GHCR server image.",
  },

  zh: {
    language: "zh-CN",
    switchLabel: "EN",
    label: "简体中文",
    routes: {
      home: "/zh/",
      download: "/zh/download/",
      changelog: "/zh/changelog/",
    },
    skip: "跳至正文",
    navDownload: "下载",
    navChangelog: "更新日志",
    navDocs: "文档",
    navRepo: "GitHub",
    themeToggleLabel: "切换深浅色外观",

    description:
      "面向你自有 Agent 的开源工作台。桌前开启任务，手机随时接力；复用已有订阅或 API Key（零 Token 抽成），并按权限安全分享能力。",
    downloadPageTitle: "下载 OpenCraft — macOS、Windows、Linux、iOS 与 Android",
    downloadPageDescription:
      "OpenCraft 官方安装包下载：覆盖 macOS、Windows、Linux、iOS/iPadOS、Android 与 Docker 服务端。",
    changelogPageTitle: "更新日志 — OpenCraft",
    changelogPageDescription: "OpenCraft 桌面端、移动端、Web 与服务端版本发布记录。",

    category: "开源 Agent 工作台",
    whatsNew: "更新内容",
    titleLine1: "你的 Agent，",
    titleLine2: "随处触达。",
    intro:
      "在自己的电脑或服务器上运行 Codex、Cursor 与 ACP Agent。桌前发起任务，离开工位用手机审阅 Diff 或继续对话，还能按权限把能力安全分享给协作者。",
    download: "下载 OpenCraft",
    downloadForOsPrefix: "下载",
    iosHeroCta: "查看 iOS 安装方式",
    allPlatformsCta: "全部平台",
    selfHost: "Docker 部署",
    artAlt: "OpenCraft 桌面端与配对手机端协同界面",

    mockHostA: "macbook-pro",
    mockHostB: "devbox-hk",
    mockThread1: "重构客户端更新握手",
    mockThread2: "核验 SQLite 迁移完整性",
    mockThread3: "接入 iOS Valdi 模型面板",
    mockActivePath: "packages/app-host-protocol/client-updates.ts",
    mockTurnStatus: "Codex 0.162 · 14 项测试已通过",
    mockMobileTitle: "iPhone · 已配对 macbook-pro",
    mockMobilePrompt: "确认应用跨 3 个文件的补丁变更？",
    mockMobileApprove: "批准执行",
    mockMobileReply: "语音回复",

    supportTitle: "无缝驱动你已在使用的 Agent 与协议",
    protocols: ["Codex", "Cursor", "ACP", "MCP", "自有模型 API"],

    benefitsTitle: "单人跨端丝滑接力，多人协作守住密钥边界。",
    benefits: [
      [
        "01",
        "桌面到手机，同一条连续会话",
        "打开桌面版即自动拉起本机 Agent Host；iPhone、iPad 或 Android 扫码配对后，随时查看工具调用、审阅代码 Diff 并继续对话。",
      ],
      [
        "02",
        "自带订阅与密钥，零 Token 抽成",
        "OpenCraft 不倒卖 Token。直接驱动你已付费的 Codex、Cursor 订阅，或配置 OpenAI、Anthropic、Gemini 等任意模型端点。",
      ],
      [
        "03",
        "分享能力，绝不交出密钥",
        "不止于单人远程控制：将你运行的专项 Agent 按权限授权给队友或朋友协作，API Key 与工作目录始终留在你的执行 Host 上。",
      ],
      [
        "04",
        "MIT-0 开源、可校验、可自托管",
        "每次构建均附带签名清单与 SHA-256 校验值；既可单机开箱运行，也可通过官方 Docker 镜像在自有服务器上常驻运行。",
      ],
    ],

    start: "一分钟接入你的 Agent。",
    startBody: "安装内置本机 Host 的桌面客户端，或使用 Docker 在自有服务器上部署。",
    license: "MIT-0",
    archiveLinkLabel: "历史归档",
    changelogFooterLabel: "更新日志",
    missingTitle: "页面不存在",
    missingBody: "返回 OpenCraft 首页或前往下载页选择对应平台。",
    backHome: "返回首页",

    // Download page
    dlTitle: "下载",
    dlSubtitle: "推荐选择 Beta 获取最新跨端构建，或选择 Stable 保守更新。",
    channelGroupLabel: "发布通道",
    channelStable: "Stable",
    channelBeta: "Beta",
    betaNoticePrefix: "最新预览版：",
    betaNoticeAction: "切换至 Beta",
    detectedTag: "当前设备",
    copyShaLabel: "SHA-256",
    copiedLabel: "已复制",

    tierDesktopTitle: "Desktop 桌面端",
    tierDesktopSub: "推荐首选 · 打开即自动拉起本机 Agent Host 守护进程，无需额外部署服务端",
    macTitle: "macOS",
    macSub: "macOS 13+ · Apple 芯片与 Intel 通用包 · 已公证签名",
    macPrimary: "Universal .dmg",
    macSecondary: ".zip",
    winTitle: "Windows",
    winSub: "Windows 10 / 11 (x64) · 首次启动若遇拦截，点「更多信息」→「仍要运行」",
    winPrimary: "Setup .exe",
    winSecondary: ".zip",
    linuxTitle: "Linux",
    linuxSub: "Linux x86_64 · 下载后执行 chmod +x OpenCraft-*.AppImage 即可启动",
    linuxPrimary: "AppImage",

    tierMobileTitle: "Mobile 移动端",
    tierMobileSub: "扫码配对你的桌面端或自建服务器，随身审阅进度、语音输入与批准操作",
    androidTitle: "Android",
    androidSub: "Android arm64 · 官方正式签名 APK，内置应用内更新检查",
    androidPrimary: "APK",
    iosTitle: "iOS 与 iPadOS",
    iosSub: "iOS 16+ · 签名版正在 Apple TestFlight 外测审核中 · 进阶用户可用 AltStore / SideStore 自签",
    iosStatusBadge: "TestFlight · 审核中",
    iosSecondaryIpa: "自签 .ipa ↗",

    tierServerTitle: "Server 与源码",
    tierServerSub: "在自有 Linux 服务器常驻运行 OpenCraft Hub，或基于 Node.js 26 从源码启动",
    dockerRowTitle: "Docker",
    dockerRowSub: "GHCR linux/amd64 镜像",
    headlessTarLabel: "Linux .tar.gz ↗",
    dockerGuideLabel: "Compose 指南 ↗",
    sourceRowTitle: "源码启动",
    sourceRowSub: "本地启动工作台 + Host",
    webGuideLabel: "Web 部署 ↗",

    quickstartTitle: "安装后三步上手",
    quickstartSub: "单机开箱即用，无需注册云账号或购买平台 Token",
    quickstartSteps: [
      ["01", "启动桌面端", "在 macOS、Windows 或 Linux 打开 OpenCraft，后台即自动拉起本机 Agent Host。"],
      [
        "02",
        "接入订阅或模型",
        "直接复用本机已登录的 Codex / Cursor 订阅，或填入 OpenAI、Anthropic、Gemini 等 API Key。",
      ],
      ["03", "手机扫码接力", "在侧边栏打开「设备」并用手机扫码配对，离开工位也能在同一条会话里审阅 Diff 与回复。"],
    ],

    dlFooterPrefix: "需要下载历史旧版本或核对完整校验台账？前往",
    dlFooterArchive: "版本归档门户",
    dlFooterGithub: "GitHub Releases",

    // Changelog page
    clTitle: "更新日志",
    clIntro: "OpenCraft 桌面端、移动端、Web 与服务端的版本演进记录。",
    clDownloadLatest: "下载 OpenCraft",
    clArchiveCta: "版本归档与校验",
    clUnreleasedBadge: "待发布",
    clGetBuild: "下载此构建",
    clCommit: "提交",
    clDefaultReleaseSummary:
      "同步发布 macOS 通用公证签名包、Windows x64、Linux AppImage、Android 正式签名 APK、TestFlight / iOS IPA 与 GHCR 服务端镜像。",
  },
};

export function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(String(version || "").replace(/^v/, ""));
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    beta: match[4] !== undefined ? Number(match[4]) : null,
  };
}

export function compareVersions(left, right) {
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

export function pickBestRelease(archive, preferredChannel) {
  const active = Array.isArray(archive?.releases) ? archive.releases.filter((r) => !r.revoked) : [];
  if (!active.length) return null;
  const byChannel = active.filter((r) => r.channel === preferredChannel);
  if (byChannel.length) {
    return byChannel.slice().sort((a, b) => compareVersions(b.version, a.version))[0];
  }
  return active.slice().sort((a, b) => compareVersions(b.version, a.version))[0];
}

export function pickRecommendedChannel(archive) {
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

export function pickServerRelease(archive, currentRelease) {
  if (currentRelease && compareVersions(currentRelease.version, "0.3.0-beta.1") >= 0) {
    return currentRelease;
  }
  const active = Array.isArray(archive?.releases) ? archive.releases.filter((r) => !r.revoked) : [];
  const serverCapable = active
    .filter((r) => compareVersions(r.version, "0.3.0-beta.1") >= 0)
    .sort((a, b) => compareVersions(b.version, a.version));
  return serverCapable[0] ?? currentRelease ?? null;
}

function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

function formatReleaseDate(iso, lang) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(lang, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

function renderInlineMarkdown(text) {
  const parts = String(text).split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return parts
    .map((part) => {
      if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return `<strong>${escapeHtml(part.slice(2, -2))}</strong>`;
      }
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
      if (linkMatch) {
        const [, label, rawHref] = linkMatch;
        const href =
          rawHref.startsWith("http://") || rawHref.startsWith("https://")
            ? rawHref
            : `${repository}/blob/main/${rawHref.replace(/^\.\//, "")}`;
        return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
      }
      return escapeHtml(part);
    })
    .join("");
}

export function parseChangelogMarkdown(markdown) {
  const sections = [];
  let current = null;
  for (const rawLine of String(markdown).split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(rawLine);
    if (heading) {
      if (current) sections.push(current);
      const title = heading[1];
      current = {
        id: title.toLowerCase().replace(/[^a-z0-9._-]+/g, "-"),
        title,
        unreleased: title.toLowerCase() === "unreleased",
        items: [],
      };
      continue;
    }
    if (!current) continue;
    const bullet = /^-\s+(.+?)\s*$/.exec(rawLine);
    if (bullet) {
      current.items.push(bullet[1]);
    } else if (rawLine.trim() && current.items.length > 0) {
      current.items[current.items.length - 1] += " " + rawLine.trim();
    }
  }
  if (current) sections.push(current);
  return sections.filter((section) => section.items.length > 0);
}

function renderHeader(locale, copy, page) {
  const alternates = Object.entries(messages);
  const localeLinks = alternates
    .filter(([key]) => key !== locale)
    .map(([, targetCopy]) => {
      const targetHref = targetCopy.routes[page] ?? targetCopy.routes.home;
      return `<a class="nav-pill" href="${targetHref}" data-locale-switch hreflang="${targetCopy.language}" lang="${targetCopy.language}" aria-label="${escapeHtml(targetCopy.label)}">${icons.globe}<span>${escapeHtml(copy.switchLabel)}</span></a>`;
    })
    .join("");

  return `<header class="site-header">
    <div class="frame header-inner">
      <a class="brand" href="${copy.routes.home}"><img src="/opencraft.svg" width="28" height="28" alt=""><span>OpenCraft</span></a>
      <nav class="navigation" aria-label="Primary">
        <a class="nav-link" href="${copy.routes.download}"${page === "download" ? ' aria-current="page"' : ""}>${escapeHtml(copy.navDownload)}</a>
        <a class="nav-link" href="${copy.routes.changelog}"${page === "changelog" ? ' aria-current="page"' : ""}>${escapeHtml(copy.navChangelog)}</a>
        <a class="nav-link" href="${docs}">${escapeHtml(copy.navDocs)}</a>
        <span class="nav-divider" aria-hidden="true"></span>
        <a class="nav-icon-link" href="${repository}" aria-label="${escapeHtml(copy.navRepo)}">${icons.github}<span>${escapeHtml(copy.navRepo)}</span></a>
        ${localeLinks}
        <button type="button" class="icon-btn" data-theme-toggle aria-label="${escapeHtml(copy.themeToggleLabel)}">${icons.sun}${icons.moon}</button>
      </nav>
    </div>
  </header>`;
}

function renderFooter(copy) {
  return `<footer class="frame footer">
    <a class="brand brand--small" href="${copy.routes.home}"><img src="/opencraft.svg" width="22" height="22" alt=""><span>OpenCraft</span></a>
    <div class="footer-links">
      <a href="${copy.routes.download}">${escapeHtml(copy.navDownload)}</a>
      <a href="${copy.routes.changelog}">${escapeHtml(copy.changelogFooterLabel)}</a>
      <a href="${releasesArchive}">${escapeHtml(copy.archiveLinkLabel)} ↗</a>
      <a href="${repository}/blob/main/LICENSE">${escapeHtml(copy.license)}</a>
      <a href="${repository}">${escapeHtml(copy.navRepo)} ↗</a>
    </div>
  </footer>`;
}

function renderWorkbenchStage(copy) {
  const t = (key) => escapeHtml(copy[key]);
  return `<div class="stage-shell">
    <figure class="hero-art" aria-hidden="true">
      <img src="/agents.webp" width="1536" height="1024" alt="${t("artAlt")}" fetchpriority="high">
    </figure>
    <div class="workbench-window" role="img" aria-label="${t("artAlt")}">
      <div class="wb-chrome">
        <div class="wb-dots" aria-hidden="true"><span></span><span></span><span></span></div>
        <div class="wb-title">${t("mockActivePath")}</div>
        <div class="wb-status"><span class="live-dot" aria-hidden="true"></span>${t("mockTurnStatus")}</div>
      </div>
      <div class="wb-body">
        <aside class="wb-sidebar" aria-hidden="true">
          <div class="wb-group-label">${t("mockHostA")}</div>
          <div class="wb-thread is-active"><span class="live-dot"></span><span>${t("mockThread1")}</span></div>
          <div class="wb-thread"><span class="idle-dot"></span><span>${t("mockThread2")}</span></div>
          <div class="wb-group-label">${t("mockHostB")}</div>
          <div class="wb-thread"><span class="idle-dot"></span><span>${t("mockThread3")}</span></div>
        </aside>
        <div class="wb-main" aria-hidden="true">
          <div class="wb-diff">
            <div class="wb-diff-head">
              <span>client-updates.ts</span>
              <span class="wb-diff-stat"><ins>+42</ins> <del>−6</del></span>
            </div>
            <pre class="wb-code"><code><span class="ln">74</span>  const current = parseReleaseVersion(installedVersion);
<span class="ln">75</span>  const target = parseReleaseVersion(manifest.version);
<span class="ln del">76</span>- if (manifest.version !== installedVersion) return target;
<span class="ln add">76</span>+ if (compareVersions(target, current) &lt;= 0) {
<span class="ln add">77</span>+   return { status: "up-to-date", monotonic: true };
<span class="ln add">78</span>+ }</code></pre>
          </div>
          <div class="wb-composer">
            <span class="wb-pill">Codex 0.162</span>
            <span class="wb-pill muted">High</span>
            <span class="wb-pill muted">${t("mockHostA")}</span>
          </div>
        </div>
      </div>
    </div>

    <div class="phone-card" aria-hidden="true">
      <div class="phone-notch"></div>
      <div class="phone-head">
        <span class="live-dot"></span>
        <span>${t("mockMobileTitle")}</span>
      </div>
      <p class="phone-prompt">${t("mockMobilePrompt")}</p>
      <div class="phone-diff-mini">
        <span>3 files</span>
        <span><ins>+142</ins> <del>−18</del></span>
      </div>
      <div class="phone-actions">
        <span class="phone-btn primary">${t("mockMobileApprove")}</span>
        <span class="phone-btn">${t("mockMobileReply")}</span>
      </div>
    </div>
  </div>`;
}

function renderHomeMain(copy, releaseArchive) {
  const t = (key) => escapeHtml(copy[key]);
  const recommendedChannel = pickRecommendedChannel(releaseArchive);
  const recommended = pickBestRelease(releaseArchive, recommendedChannel);
  const pillLabel = recommended ? `OpenCraft ${escapeHtml(recommended.tag)}` : t("category");

  return `<main id="main">
    <section class="hero-ambient">
      <div class="frame hero-center">
        <div class="hero-badges">
          <a class="announcement-pill" href="${copy.routes.changelog}" data-latest-pill>
            <span class="signal" aria-hidden="true"></span>
            <span data-latest-version>${pillLabel}</span>
            <span class="pill-sep" aria-hidden="true">·</span>
            <span class="pill-cta">${t("whatsNew")} →</span>
          </a>
        </div>
        <h1 class="display-title">${t("titleLine1")}<br>${t("titleLine2")}</h1>
        <p class="hero-lead">${t("intro")}</p>
        <div class="hero-cta-bar">
          <a class="btn-hero" href="${copy.routes.download}" data-hero-download data-prefix="${t("downloadForOsPrefix")}" data-ios-cta="${t("iosHeroCta")}" data-default-label="${t("download")}">
            <span class="btn-os-icon" data-hero-os-icon>${icons.desktop}</span>
            <span data-hero-download-label>${t("download")}</span>
          </a>
          <div class="quick-os-dock" aria-label="${t("allPlatformsCta")}">
            <a class="dock-btn" href="${copy.routes.download}#desktop" title="macOS / Windows / Linux" aria-label="Desktop">${icons.desktop}</a>
            <a class="dock-btn" href="${copy.routes.download}#mobile" title="iOS & Android" aria-label="Mobile">${icons.mobile}</a>
            <a class="dock-btn" href="${copy.routes.download}#server" title="Docker & CLI" aria-label="Server & CLI">${icons.terminal}</a>
            <a class="dock-more" href="${copy.routes.download}">${t("allPlatformsCta")} →</a>
          </div>
        </div>
        ${renderWorkbenchStage(copy)}
      </div>
    </section>

    <section class="protocols" aria-labelledby="protocol-heading">
      <div class="frame protocol-inner">
        <h2 id="protocol-heading">${t("supportTitle")}</h2>
        <ul>${copy.protocols.map((name) => `<li>${escapeHtml(name)}</li>`).join("")}</ul>
      </div>
    </section>

    <section class="frame benefits" aria-labelledby="benefits-heading">
      <div class="section-intro">
        <h2 id="benefits-heading">${t("benefitsTitle")}</h2>
      </div>
      <div class="editorial-grid">
        ${copy.benefits
          .map(
            ([num, heading, body]) => `<article class="editorial-cell">
          <span class="cell-index">${escapeHtml(num)}</span>
          <h3>${escapeHtml(heading)}</h3>
          <p>${escapeHtml(body)}</p>
        </article>`,
          )
          .join("")}
      </div>
    </section>

    <section class="frame closing-cta" aria-labelledby="start-heading">
      <div>
        <h2 id="start-heading">${t("start")}</h2>
        <p>${t("startBody")}</p>
      </div>
      <div class="actions">
        <a class="btn-hero" href="${copy.routes.download}">
          <span>${t("download")}</span>
          <span>→</span>
        </a>
        <a class="btn-quiet" href="${deployGuide}">${t("selfHost")} ↗</a>
      </div>
    </section>
  </main>`;
}

function renderDownloadMain(copy, releaseArchive) {
  const t = (key) => escapeHtml(copy[key]);
  const initialChannel = pickRecommendedChannel(releaseArchive);
  const initialRelease = pickBestRelease(releaseArchive, initialChannel);
  const serverRelease = pickServerRelease(releaseArchive, initialRelease);

  const activeTag = initialRelease?.tag ?? "v0.3.0-beta.4";
  const activeDate = initialRelease?.publishedAt
    ? formatReleaseDate(initialRelease.publishedAt, copy.language)
    : "2026";
  const isStableInit = (initialRelease?.channel ?? initialChannel) === "stable";

  const assetUrl = (key) => initialRelease?.platforms?.[key]?.url ?? releasesArchive;
  const assetSize = (key) => formatBytes(initialRelease?.platforms?.[key]?.size);
  const assetSha = (key) => initialRelease?.platforms?.[key]?.sha256 ?? "";

  const shaButton = (key) => {
    const sha = assetSha(key);
    return `<button type="button" class="sha-chip" data-asset-sha="${key}"${sha ? ` data-sha-value="${escapeHtml(sha)}"` : " hidden"}>${icons.copy}${icons.check}<span data-copy-text>${t("copyShaLabel")}</span></button>`;
  };

  const iosIpaUrl = initialRelease
    ? `${repository}/releases/download/${encodeURIComponent(initialRelease.tag)}/OpenCraft-${encodeURIComponent(initialRelease.version)}-ios-unsigned.ipa`
    : githubReleases;

  const serverVersion = serverRelease?.version ?? "0.3.0-beta.4";
  const serverTag = serverRelease?.tag ?? `v${serverVersion}`;
  const serverTarUrl = `${repository}/releases/download/${encodeURIComponent(serverTag)}/OpenCraft-server-${encodeURIComponent(serverVersion)}-linux-amd64.tar.gz`;
  const dockerSnippet = `docker pull ghcr.io/opencraft-app/opencraft-server:${serverVersion}`;
  const sourceSnippet =
    "git clone https://github.com/opencraft-app/opencraft.git && cd opencraft && npm ci && npm run dev";
  const ghTagUrl = initialRelease ? `${githubReleases}/tag/${encodeURIComponent(initialRelease.tag)}` : githubReleases;

  return `<main id="main" class="ledger-page" data-download-root data-copy-label="${t("copyShaLabel")}" data-copied-label="${t("copiedLabel")}">
    <section class="ledger-container dl-header">
      <div class="dl-top-bar">
        <div>
          <h1 class="ledger-title">${t("dlTitle")}</h1>
          <p class="ledger-meta">
            <strong data-active-version>${escapeHtml(activeTag)}</strong>
            <span aria-hidden="true">·</span>
            <span data-active-date>${escapeHtml(activeDate)}</span>
            <span aria-hidden="true">·</span>
            <a href="${copy.routes.changelog}">${t("whatsNew")} →</a>
          </p>
        </div>
        <div class="channel-pill" role="group" aria-label="${t("channelGroupLabel")}">
          <button type="button" class="ch-btn${isStableInit ? " is-active" : ""}" data-channel-select="stable" aria-pressed="${isStableInit ? "true" : "false"}">${t("channelStable")}</button>
          <button type="button" class="ch-btn${!isStableInit ? " is-active" : ""}" data-channel-select="beta" aria-pressed="${!isStableInit ? "true" : "false"}">${t("channelBeta")}</button>
        </div>
      </div>

      <p class="ledger-subtitle">${t("dlSubtitle")}</p>

      <div class="preview-strip" data-beta-callout hidden>
        <span>${t("betaNoticePrefix")} <strong data-newer-beta-version></strong></span>
        <button type="button" class="strip-action" data-switch-to-beta>${t("betaNoticeAction")} →</button>
      </div>
    </section>

    <section class="ledger-container ledger-stack" id="all-platforms">
      <article class="ledger-panel" id="desktop" aria-labelledby="tier-desktop-heading">
        <header class="panel-head">
          <div>
            <h2 id="tier-desktop-heading">${t("tierDesktopTitle")}</h2>
            <p>${t("tierDesktopSub")}</p>
          </div>
          <span class="panel-glyph">${icons.desktop}</span>
        </header>

        <div class="ledger-rows">
          <div class="ledger-row" data-platform-card="mac">
            <div class="row-lead">
              <span class="os-glyph">${icons.apple}</span>
              <div>
                <div class="row-title">
                  <h3>${t("macTitle")}</h3>
                  <span class="subtle-tag detected-only">${t("detectedTag")}</span>
                </div>
                <p class="row-sub">${t("macSub")}</p>
              </div>
            </div>
            <div class="row-actions">
              ${shaButton("darwinUniversalDmg")}
              <a class="pill-action quiet" href="${escapeHtml(assetUrl("darwinUniversalZip"))}" data-asset-link="darwinUniversalZip">${t("macSecondary")}</a>
              <a class="pill-action solid" href="${escapeHtml(assetUrl("darwinUniversalDmg"))}" data-asset-link="darwinUniversalDmg">
                <span>${t("macPrimary")}</span>
                <span class="pill-size" data-asset-size="darwinUniversalDmg">${escapeHtml(assetSize("darwinUniversalDmg"))}</span>
              </a>
            </div>
          </div>

          <div class="ledger-row" data-platform-card="win">
            <div class="row-lead">
              <span class="os-glyph">${icons.windows}</span>
              <div>
                <div class="row-title">
                  <h3>${t("winTitle")}</h3>
                  <span class="subtle-tag detected-only">${t("detectedTag")}</span>
                </div>
                <p class="row-sub">${t("winSub")}</p>
              </div>
            </div>
            <div class="row-actions">
              ${shaButton("win32X64Setup")}
              <a class="pill-action quiet" href="${escapeHtml(assetUrl("win32X64Zip"))}" data-asset-link="win32X64Zip">${t("winSecondary")}</a>
              <a class="pill-action solid" href="${escapeHtml(assetUrl("win32X64Setup"))}" data-asset-link="win32X64Setup">
                <span>${t("winPrimary")}</span>
                <span class="pill-size" data-asset-size="win32X64Setup">${escapeHtml(assetSize("win32X64Setup"))}</span>
              </a>
            </div>
          </div>

          <div class="ledger-row" data-platform-card="linux">
            <div class="row-lead">
              <span class="os-glyph">${icons.linux}</span>
              <div>
                <div class="row-title">
                  <h3>${t("linuxTitle")}</h3>
                  <span class="subtle-tag detected-only">${t("detectedTag")}</span>
                </div>
                <p class="row-sub">${t("linuxSub")}</p>
              </div>
            </div>
            <div class="row-actions">
              ${shaButton("linuxX64AppImage")}
              <a class="pill-action solid" href="${escapeHtml(assetUrl("linuxX64AppImage"))}" data-asset-link="linuxX64AppImage">
                <span>${t("linuxPrimary")}</span>
                <span class="pill-size" data-asset-size="linuxX64AppImage">${escapeHtml(assetSize("linuxX64AppImage"))}</span>
              </a>
            </div>
          </div>
        </div>
      </article>

      <article class="ledger-panel" id="mobile" aria-labelledby="tier-mobile-heading">
        <header class="panel-head">
          <div>
            <h2 id="tier-mobile-heading">${t("tierMobileTitle")}</h2>
            <p>${t("tierMobileSub")}</p>
          </div>
          <span class="panel-glyph">${icons.mobile}</span>
        </header>

        <div class="ledger-rows">
          <div class="ledger-row" data-platform-card="android">
            <div class="row-lead">
              <span class="os-glyph">${icons.android}</span>
              <div>
                <div class="row-title">
                  <h3>${t("androidTitle")}</h3>
                  <span class="subtle-tag detected-only">${t("detectedTag")}</span>
                </div>
                <p class="row-sub">${t("androidSub")}</p>
              </div>
            </div>
            <div class="row-actions">
              ${shaButton("androidArm64Apk")}
              <a class="pill-action solid" href="${escapeHtml(assetUrl("androidArm64Apk"))}" data-asset-link="androidArm64Apk">
                <span>${t("androidPrimary")}</span>
                <span class="pill-size" data-asset-size="androidArm64Apk">${escapeHtml(assetSize("androidArm64Apk"))}</span>
              </a>
            </div>
          </div>

          <div class="ledger-row" data-platform-card="ios">
            <div class="row-lead">
              <span class="os-glyph">${icons.apple}</span>
              <div>
                <div class="row-title">
                  <h3>${t("iosTitle")}</h3>
                  <span class="subtle-tag detected-only">${t("detectedTag")}</span>
                </div>
                <p class="row-sub">${t("iosSub")}</p>
              </div>
            </div>
            <div class="row-actions">
              <a class="pill-action quiet" href="${escapeHtml(iosIpaUrl)}" data-ios-ipa-link>${t("iosSecondaryIpa")}</a>
              <span class="status-pill"><span class="status-dot" aria-hidden="true"></span><span>${t("iosStatusBadge")}</span></span>
            </div>
          </div>
        </div>
      </article>

      <article class="ledger-panel" id="server" aria-labelledby="tier-server-heading">
        <header class="panel-head">
          <div>
            <h2 id="tier-server-heading">${t("tierServerTitle")}</h2>
            <p>${t("tierServerSub")}</p>
          </div>
          <span class="panel-glyph">${icons.server}</span>
        </header>

        <div class="ledger-rows">
          <div class="ledger-row ledger-row--cmd">
            <div class="row-lead">
              <span class="os-glyph">${icons.terminal}</span>
              <div>
                <h3>${t("dockerRowTitle")}</h3>
                <p class="row-sub">${t("dockerRowSub")} · <a class="inline-link" href="${deployGuide}">${t("dockerGuideLabel")}</a> · <a class="inline-link" href="${escapeHtml(serverTarUrl)}" data-server-tar-link>${t("headlessTarLabel")}</a></p>
              </div>
            </div>
            <button type="button" class="cmd-pill" data-copy-snippet data-snippet="${escapeHtml(dockerSnippet)}">
              <span class="cmd-dollar" aria-hidden="true">$</span>
              <code data-docker-cmd>${escapeHtml(dockerSnippet)}</code>
              <span class="cmd-copy-icon">${icons.copy}${icons.check}</span>
            </button>
          </div>

          <div class="ledger-row ledger-row--cmd" id="web">
            <div class="row-lead">
              <span class="os-glyph">${icons.terminal}</span>
              <div>
                <h3>${t("sourceRowTitle")}</h3>
                <p class="row-sub">${t("sourceRowSub")} · <a class="inline-link" href="${webDeployGuide}">${t("webGuideLabel")}</a></p>
              </div>
            </div>
            <button type="button" class="cmd-pill" data-copy-snippet data-snippet="${escapeHtml(sourceSnippet)}">
              <span class="cmd-dollar" aria-hidden="true">$</span>
              <code>git clone …/opencraft &amp;&amp; npm ci &amp;&amp; npm run dev</code>
              <span class="cmd-copy-icon">${icons.copy}${icons.check}</span>
            </button>
          </div>
        </div>
      </article>

      <article class="ledger-panel" id="quickstart" aria-labelledby="quickstart-heading">
        <header class="panel-head">
          <div>
            <h2 id="quickstart-heading">${t("quickstartTitle")}</h2>
            <p>${t("quickstartSub")}</p>
          </div>
        </header>
        <div class="quickstart-grid">
          ${copy.quickstartSteps
            .map(
              ([step, title, desc]) => `<div class="qs-step">
            <span class="cell-index">${escapeHtml(step)}</span>
            <h3>${escapeHtml(title)}</h3>
            <p>${escapeHtml(desc)}</p>
          </div>`,
            )
            .join("")}
        </div>
      </article>

      <p class="ledger-footnote">
        ${t("dlFooterPrefix")}
        <a href="${releasesArchive}">${t("dlFooterArchive")} ↗</a>
        ·
        <a href="${escapeHtml(ghTagUrl)}" data-gh-release-link>${t("dlFooterGithub")} ↗</a>
      </p>
    </section>
  </main>`;
}

function renderDynamicReleaseRow(release, copy) {
  const t = (key) => escapeHtml(copy[key]);
  const badgeClass = release.channel === "beta" ? "subtle-tag" : "subtle-tag stable";
  const badgeLabel = release.channel === "beta" ? "Beta" : "Stable";
  const dateStr = formatReleaseDate(release.publishedAt, copy.language);
  const dlHref = `${copy.routes.download}?channel=${encodeURIComponent(release.channel)}`;
  const ghHref = `${githubReleases}/tag/${encodeURIComponent(release.tag)}`;
  const commitHref = `${repository}/commit/${encodeURIComponent(release.commit)}`;

  const lines = String(release.notes || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("The release manifest identifies"));
  const introLines = lines.filter((l) => !l.startsWith("- "));
  const bulletLines = lines.filter((l) => l.startsWith("- "));

  const bulletsHtml = bulletLines.length
    ? bulletLines.map((item) => `<li>${renderInlineMarkdown(item.slice(2))}</li>`).join("\n            ")
    : `<li>${t("clDefaultReleaseSummary")}</li>`;

  return `<article class="cl-row" id="${escapeHtml(release.tag.toLowerCase())}" data-seeded-version="${escapeHtml(release.version)}">
        <div class="cl-rail">
          <div class="cl-ver-line">
            <h2>${escapeHtml(release.tag)}</h2>
            <span class="${badgeClass}">${badgeLabel}</span>
          </div>
          ${dateStr ? `<span class="cl-date">${escapeHtml(dateStr)}</span>` : ""}
          <a class="cl-rail-link" href="${escapeHtml(dlHref)}">${t("clGetBuild")} →</a>
          <a class="cl-rail-link" href="${escapeHtml(ghHref)}">GitHub Release ↗</a>
          <a class="cl-rail-link" href="${escapeHtml(commitHref)}">${t("clCommit")} ${escapeHtml(release.commit.slice(0, 8))} ↗</a>
        </div>
        <div class="cl-body">
          ${introLines.length ? `<p class="cl-lead">${renderInlineMarkdown(introLines[0])}</p>` : ""}
          <ul class="cl-bullets">
            ${bulletsHtml}
          </ul>
        </div>
      </article>`;
}

function renderChangelogMain(copy, changelogEntries = [], releaseArchive = null) {
  const t = (key) => escapeHtml(copy[key]);
  const staticVersions = new Set(changelogEntries.map((e) => e.title.replace(/^v/i, "")));
  const seededDynamic = Array.isArray(releaseArchive?.releases)
    ? releaseArchive.releases
        .filter((r) => !r.revoked && !staticVersions.has(r.version))
        .sort((a, b) => compareVersions(b.version, a.version))
    : [];

  return `<main id="main" class="ledger-page" data-changelog-root data-download-href="${copy.routes.download}" data-get-build-label="${t("clGetBuild")}" data-commit-label="${t("clCommit")}" data-default-summary="${t("clDefaultReleaseSummary")}">
    <section class="ledger-container cl-header">
      <div class="dl-top-bar">
        <div>
          <h1 class="ledger-title">${t("clTitle")}</h1>
          <p class="ledger-subtitle">${t("clIntro")}</p>
        </div>
        <div class="actions">
          <a class="pill-action solid" href="${copy.routes.download}">${t("clDownloadLatest")} →</a>
          <a class="pill-action quiet" href="${releasesArchive}">${t("clArchiveCta")} ↗</a>
        </div>
      </div>
    </section>

    <section class="ledger-container cl-stream">
      <div class="cl-live-stream" data-live-releases data-live-releases-list${seededDynamic.length ? "" : " hidden"}>
        ${seededDynamic.map((r) => renderDynamicReleaseRow(r, copy)).join("\n      ")}
      </div>
      ${changelogEntries
        .map(
          (
            entry,
          ) => `<article class="cl-row" id="${escapeHtml(entry.id)}" data-static-version="${escapeHtml(entry.title.replace(/^v/i, ""))}">
        <div class="cl-rail">
          <div class="cl-ver-line">
            <h2>${escapeHtml(entry.title)}</h2>
            ${entry.unreleased ? `<span class="subtle-tag">${t("clUnreleasedBadge")}</span>` : `<span class="subtle-tag stable">Stable</span>`}
          </div>
          ${entry.unreleased ? "" : `<a class="cl-rail-link" href="${githubReleases}/tag/${escapeHtml(entry.title)}">GitHub Release ↗</a>`}
        </div>
        <div class="cl-body">
          <ul class="cl-bullets">
            ${entry.items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join("\n            ")}
          </ul>
        </div>
      </article>`,
        )
        .join("\n      ")}
    </section>
  </main>`;
}

export function render(locale, { page = "home", notFound = false, changelogEntries = [], releaseArchive = null } = {}) {
  const copy = messages[locale] ?? messages.en;
  const t = (key) => escapeHtml(copy[key]);
  const currentPath = copy.routes[page] ?? copy.routes.home;
  const alternates = Object.values(messages);

  const pageTitle = notFound
    ? `${t("missingTitle")} · OpenCraft`
    : page === "download"
      ? t("downloadPageTitle")
      : page === "changelog"
        ? t("changelogPageTitle")
        : `OpenCraft — ${t("category")}`;

  const pageDesc =
    page === "download"
      ? t("downloadPageDescription")
      : page === "changelog"
        ? t("changelogPageDescription")
        : t("description");

  const alternateLinks = [
    ...alternates.map(
      (item) =>
        `<link rel="alternate" hreflang="${item.language}" href="${origin + (item.routes[page] ?? item.routes.home)}">`,
    ),
    `<link rel="alternate" hreflang="x-default" href="${origin + (messages.en.routes[page] ?? "/")}">`,
  ].join("\n  ");

  const bodyMain = notFound
    ? `<main class="ledger-container missing" id="main">
    <h1 class="ledger-title">${t("missingTitle")}</h1>
    <p class="ledger-subtitle">${t("missingBody")}</p>
    <div class="actions">
      <a class="pill-action solid" href="${copy.routes.home}">${t("backHome")} →</a>
      <a class="pill-action quiet" href="${copy.routes.download}">${t("navDownload")} →</a>
    </div>
  </main>`
    : page === "download"
      ? renderDownloadMain(copy, releaseArchive)
      : page === "changelog"
        ? renderChangelogMain(copy, changelogEntries, releaseArchive)
        : renderHomeMain(copy, releaseArchive);

  return `<!doctype html>
<html lang="${copy.language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0b0c0b" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#fafafa" media="(prefers-color-scheme: light)">
  <title>${pageTitle}</title>
  <meta name="description" content="${pageDesc}">
  ${
    notFound
      ? '<meta name="robots" content="noindex">'
      : `<link rel="canonical" href="${origin + currentPath}">
  ${alternateLinks}
  <meta property="og:type" content="website">
  <meta property="og:title" content="${pageTitle}">
  <meta property="og:description" content="${pageDesc}">
  <meta property="og:url" content="${origin + currentPath}">
  <meta property="og:image" content="${origin}/agents.webp">`
  }
  <link rel="icon" href="/opencraft.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/site.css">
  <script type="module" src="/site.js"></script>
</head>
<body>
  <a class="skip" href="#main">${t("skip")}</a>
  ${renderHeader(locale, copy, page)}
  ${bodyMain}
  ${renderFooter(copy)}
</body>
</html>
`;
}
