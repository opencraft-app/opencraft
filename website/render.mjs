const repository = "https://github.com/opencraft-app/opencraft";
const docs = repository + "/blob/main/docs/README.md";
const githubReleases = repository + "/releases";
const releasesArchive = "https://releases.opencraft.app";
const deployGuide = repository + "/blob/main/deploy/docker/README.md";

export const origin = "https://opencraft.app";
export const pageKinds = ["home", "download", "changelog"];

export const messages = {
  en: {
    language: "en",
    localeCode: "en",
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
    themeLight: "Light",
    themeDark: "Dark",

    description:
      "An open-source workbench for the agents you run. Start on your desktop, continue from your phone, use your own subscriptions with zero token markup, and share capabilities on your terms.",
    downloadPageTitle: "Download OpenCraft — macOS, Windows, Linux, iOS & Android",
    downloadPageDescription:
      "Download OpenCraft for macOS, Windows, Linux, iOS, iPadOS, Android, and Docker Server. Direct Cloudflare R2 installers with SHA-256 verification.",
    changelogPageTitle: "Changelog — OpenCraft",
    changelogPageDescription: "Release notes and version history across OpenCraft desktop, mobile, and server builds.",

    category: "Open-source agent workbench",
    latestReleasePrefix: "Latest",
    whatsNew: "What’s new",
    titleLine1: "Your agents.",
    titleLine2: "Every device.",
    intro:
      "Run Codex, Cursor, and ACP agents on your own machine or server. Start a thread at your desk, review diffs or reply from your phone, and share access on your terms—with zero token markup.",
    download: "Download OpenCraft",
    downloadForOsPrefix: "Download for",
    allPlatformsCta: "All platforms & Server",
    selfHost: "Self-host with Docker",
    platformStripLabel: "Available on",
    platformStrip: [
      ["macOS", "desktop"],
      ["Windows", "desktop"],
      ["Linux", "desktop"],
      ["iOS & iPadOS", "mobile"],
      ["Android", "mobile"],
      ["Docker Server", "server"],
    ],
    artAlt: "Three computing modules connected by glowing copper cables",
    hudDesktopHost: "macbook-pro · Local Host",
    hudDesktopTask: "Codex · Reviewing 4 files (+142 −18)",
    hudMobileHost: "iPhone · Paired",
    hudMobileTask: "Ready to approve & continue",
    hudTrustPill: "Keys & repo stay on your Host",

    supportTitle: "Connect the agents & protocols you already run",
    protocols: ["Codex", "Cursor", "ACP", "MCP", "BYOK APIs"],

    benefitsTitle: "Built for solo speed. Ready for shared work.",
    benefitsLead:
      "Use OpenCraft as a fast cross-device cockpit for your own machines, or open scoped access so teammates can work with your agents safely.",
    benefits: [
      [
        "Desktop to phone, one thread",
        "Install the desktop app and the local Agent Host starts automatically. Pair your iPhone, iPad, or Android phone by QR code to inspect tool runs, diffs, and replies anywhere.",
      ],
      [
        "Your subscriptions. Zero markup.",
        "OpenCraft never resells tokens. Drive the Codex or Cursor plan you already pay for, or configure your own OpenAI, Anthropic, Gemini, and custom endpoints.",
      ],
      [
        "Share capabilities, never keys",
        "Go beyond single-player remote control. Grant teammates or friends explicit access to an agent you run while credentials and environment stay on its execution Host.",
      ],
      [
        "Open, verifiable, self-hostable",
        "MIT-0 licensed with reproducible manifests and SHA-256 checksums on every release. Run on your laptop, or host a shared Hub on your own VPS with Docker.",
      ],
    ],

    workflowTitle: "Three ways to run OpenCraft",
    workflows: [
      [
        "01 · Personal Desktop + Phone",
        "Open the desktop app on macOS, Windows, or Linux. Scan the pairing code from mobile when you step away from your desk.",
      ],
      [
        "02 · Always-On Server / VPS",
        "Deploy the official Docker container on a devbox or home server so your agents and conversation history stay reachable 24/7.",
      ],
      [
        "03 · Team & Friend Grants",
        "Authorize specific people to collaborate with a specialist agent you operate—without handing over SSH access or API keys.",
      ],
    ],

    start: "Get started in a minute",
    startBody: "Download the desktop app with the built-in local Host, or deploy OpenCraft on your own server.",
    license: "MIT-0 license",
    archiveLinkLabel: "Release archive",
    changelogFooterLabel: "Changelog",
    missingTitle: "Page not found",
    missingBody: "Return to the OpenCraft homepage or browse all platform downloads.",
    backHome: "Back to home",

    // Download page
    dlEyebrow: "Official builds · Direct CDN & SHA-256 verified",
    dlTitle: "Download OpenCraft",
    dlIntro:
      "Desktop bundles the local Agent Host out of the box. Mobile pairs with your desktop or self-hosted server.",
    channelGroupLabel: "Release channel",
    channelStable: "Stable",
    channelBeta: "Beta",
    betaCalloutPrefix: "Newer preview available:",
    betaCalloutAction: "Switch to Beta",
    recommendedBadge: "Recommended for this device",
    recommendedFallbackSub: "Select your platform below or switch between Stable and Beta channels.",
    copyShaLabel: "Copy SHA-256",
    copiedLabel: "Copied",
    verifyOnGithub: "Release notes & manifest",
    tierDesktopTitle: "Desktop",
    tierDesktopBadge: "Recommended",
    tierDesktopDesc:
      "Includes the local Agent Host daemon. Open the app and connect Codex, Cursor, or your own API keys—nothing else to install.",
    macTitle: "macOS",
    macMeta: "macOS 13+ · Universal (Apple Silicon & Intel) · Signed & Notarized",
    macPrimary: "Download Universal .dmg",
    macSecondary: "Archive (.zip)",
    winTitle: "Windows",
    winMeta: "Windows 10 / 11 · x64",
    winPrimary: "Download Setup .exe",
    winSecondary: "Portable (.zip)",
    winHint: "Unsigned build: choose “More info → Run anyway” if Windows SmartScreen prompts on first launch.",
    linuxTitle: "Linux",
    linuxMeta: "Linux x86_64 · Repository-owned Electron build",
    linuxPrimary: "Download .AppImage",
    linuxHint: "Make executable with chmod +x OpenCraft-*.AppImage before launching.",

    tierMobileTitle: "Mobile",
    tierMobileBadge: "Companion",
    tierMobileDesc:
      "Start work on your computer or server, then scan a pairing QR code to monitor turns, dictate by voice, and approve steps from your phone or tablet.",
    iosTitle: "iOS & iPadOS",
    iosMeta: "iPhone & iPad · Native Swift + Valdi shell",
    iosPrimary: "Unsigned .ipa (AltStore / SideStore)",
    iosTestflightNote:
      "Each release also uploads a signed build to Apple TestFlight; public link activates once external beta review completes.",
    androidTitle: "Android",
    androidMeta: "Android arm64 · Production-signed APK with in-app update checks",
    androidPrimary: "Download Android .apk",

    tierWebTitle: "Web & Source",
    tierWebBadge: "Zero install",
    tierWebDesc:
      "Connect any modern browser to a running OpenCraft server, or run the full local workbench + Host directly from source with Node.js 26.",
    webGuideCta: "Web deployment guide",
    sourceCmdLabel: "Run locally from source",
    copyCmdLabel: "Copy",

    tierServerTitle: "Server & Docker",
    tierServerBadge: "Self-hosted",
    tierServerDesc: "Run an always-on OpenCraft Hub and execution Host on a Linux VPS, devbox, or home server.",
    dockerCmdLabel: "Docker container (linux/amd64)",
    serverTarPrimary: "Linux x64 headless archive (.tar.gz)",
    dockerGuideCta: "Docker Compose setup",

    archiveBoxTitle: "Need an older version or full SHA-256 ledger?",
    archiveBoxBody:
      "Every Stable and Beta build is retained on our Cloudflare R2 archive portal alongside signed GitHub Release manifests.",
    archivePortalCta: "Open Releases Archive",
    githubReleasesCta: "GitHub Releases",

    // Changelog page
    clEyebrow: "Release radar & history",
    clTitle: "Changelog",
    clIntro: "Every notable change across OpenCraft Desktop, Mobile, Web, and Server.",
    clDownloadLatest: "Download latest build",
    clArchiveCta: "Binary archive & checksums",
    clUnreleasedBadge: "Next",
    clLiveSectionTitle: "Recent channel builds",
    clDownloadThisBuild: "Get this build",
    clViewCommit: "Commit",
  },

  zh: {
    language: "zh-CN",
    localeCode: "zh",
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
    themeToggleLabel: "切换深浅色主题",
    themeLight: "浅色",
    themeDark: "深色",

    description:
      "面向你自有 Agent 的开源工作台。桌前发起任务，手机随时接力；直接使用已有订阅或 API Key（零 Token 抽成），并按你的权限边界安全分享 Agent 能力。",
    downloadPageTitle: "下载 OpenCraft — macOS、Windows、Linux、iOS 与 Android",
    downloadPageDescription:
      "下载 OpenCraft 桌面端、iOS/iPadOS、Android 与 Docker 服务端安装包。Cloudflare R2 高速直链分发并提供完整 SHA-256 校验。",
    changelogPageTitle: "更新日志 — OpenCraft",
    changelogPageDescription: "OpenCraft 桌面端、移动端、Web 与服务端的版本演进与发布记录。",

    category: "开源 Agent 工作台",
    latestReleasePrefix: "最新",
    whatsNew: "更新内容",
    titleLine1: "你的 Agent，",
    titleLine2: "随处触达。",
    intro:
      "在自己的电脑或服务器上运行 Codex、Cursor 与 ACP Agent。桌前开启任务，离开工位用手机审阅 Diff 或继续对话，还能按权限把能力分享给伙伴——零 Token 差价抽成。",
    download: "下载 OpenCraft",
    downloadForOsPrefix: "下载",
    allPlatformsCta: "全部平台与服务端",
    selfHost: "Docker 私有部署",
    platformStripLabel: "全平台覆盖",
    platformStrip: [
      ["macOS", "desktop"],
      ["Windows", "desktop"],
      ["Linux", "desktop"],
      ["iOS 与 iPadOS", "mobile"],
      ["Android", "mobile"],
      ["Docker 服务端", "server"],
    ],
    artAlt: "由发光铜缆连接的三组计算模块",
    hudDesktopHost: "macbook-pro · 本机 Host",
    hudDesktopTask: "Codex · 正在审阅 4 个文件 (+142 −18)",
    hudMobileHost: "iPhone · 已配对",
    hudMobileTask: "随时审批操作与语音接力",
    hudTrustPill: "API 密钥与代码始终留在你的 Host",

    supportTitle: "无缝连接你已在使用的 Agent 与协议",
    protocols: ["Codex", "Cursor", "ACP", "MCP", "自有模型 API"],

    benefitsTitle: "单人跨端够快，多人协作够稳。",
    benefitsLead: "既能作为你个人电脑与手机之间的零配置 Agent 驾驶舱，也能按最小权限把 Agent 能力安全开放给团队伙伴。",
    benefits: [
      [
        "桌面到手机，同一条会话",
        "安装桌面版即自动启动本机 Agent Host；用 iPhone、iPad 或 Android 扫码配对，随时查看工具调用、代码变更并继续对话。",
      ],
      [
        "自带订阅与密钥，零抽成",
        "OpenCraft 不倒卖 Token。直接复用你已订阅的 Codex、Cursor 账号，或接入 OpenAI、Anthropic、Gemini 等任意兼容端点。",
      ],
      [
        "分享能力，绝不交出密钥",
        "不止于单人远程控制：你可以授权协作者使用你运行的专项 Agent，而底层凭据与运行环境始终留在你的执行 Host 上。",
      ],
      [
        "MIT-0 开源、可校验、可自托管",
        "每次发版均附带签名清单与 SHA-256 摘要；既可单机运行，也可通过官方 Docker 镜像在自有服务器上部署常驻工作台。",
      ],
    ],

    workflowTitle: "三种即开即用的运行方式",
    workflows: [
      [
        "01 · 个人电脑 + 手机随身接力",
        "在 macOS、Windows 或 Linux 打开桌面端即可开箱工作；离开电脑时用手机端扫码配对，无缝接管当前会话。",
      ],
      [
        "02 · 7×24 常驻开发机 / 云服务器",
        "通过一行 Docker 命令部署在开发机、NAS 或 VPS 上，让 Agent 与历史会话全天候在线、多端同步可达。",
      ],
      [
        "03 · 团队与好友受控协作",
        "把你调教好的 Agent 显式授权给指定成员协同使用，无需共享服务器 SSH 权限或暴露底层 API Key。",
      ],
    ],

    start: "一分钟开启你的工作台",
    startBody: "下载内置本机 Host 的桌面客户端，或使用 Docker 在自有服务器上部署。",
    license: "MIT-0 开源许可",
    archiveLinkLabel: "历史版本归档",
    changelogFooterLabel: "更新日志",
    missingTitle: "页面不存在",
    missingBody: "返回 OpenCraft 首页或前往下载页面选择对应平台。",
    backHome: "返回首页",

    // Download page
    dlEyebrow: "官方构建 · R2 高速直链与 SHA-256 完整校验",
    dlTitle: "下载 OpenCraft",
    dlIntro: "桌面端开箱内置本机 Agent Host 守护进程；手机与平板端扫码即可连接你的电脑或自建服务器。",
    channelGroupLabel: "发布通道",
    channelStable: "Stable 正式版",
    channelBeta: "Beta 预览版",
    betaCalloutPrefix: "发现更新的预览版本：",
    betaCalloutAction: "切到 Beta 通道",
    recommendedBadge: "当前设备推荐安装",
    recommendedFallbackSub: "可在下方选择任意操作系统安装包，或在 Stable 与 Beta 通道间切换。",
    copyShaLabel: "复制 SHA-256",
    copiedLabel: "已复制",
    verifyOnGithub: "发布说明与构建清单",
    tierDesktopTitle: "桌面端 Desktop",
    tierDesktopBadge: "推荐首选",
    tierDesktopDesc:
      "内置本机 Agent Host 守护进程。安装打开即可直连本机 Codex、Cursor 或自定义模型服务，无需额外部署服务端。",
    macTitle: "macOS",
    macMeta: "macOS 13+ · Universal 通用包（Apple 芯片与 Intel）· 已签名并通过 Apple 公证",
    macPrimary: "下载 Universal .dmg",
    macSecondary: "压缩包 (.zip)",
    winTitle: "Windows",
    winMeta: "Windows 10 / 11 · 64 位 (x64)",
    winPrimary: "下载安装程序 .exe",
    winSecondary: "免安装压缩包 (.zip)",
    winHint: "当前安装包暂未签名：首次启动若弹出 Windows SmartScreen 提示，点「更多信息 → 仍要运行」即可。",
    linuxTitle: "Linux",
    linuxMeta: "Linux x86_64 · 仓库自维护 Electron 构建",
    linuxPrimary: "下载 .AppImage",
    linuxHint: "首次运行前请先执行 chmod +x OpenCraft-*.AppImage 赋予可执行权限。",

    tierMobileTitle: "移动端 Mobile",
    tierMobileBadge: "随身接力",
    tierMobileDesc: "在电脑或服务器上运行任务，手机或平板扫码配对后即可随时查看进度、语音输入指令与审批操作。",
    iosTitle: "iOS 与 iPadOS",
    iosMeta: "iPhone 与 iPad · 原生 Swift + Valdi 壳层",
    iosPrimary: "下载未签名 .ipa（AltStore / SideStore 自签）",
    iosTestflightNote: "每次发版均同步上传签名包至 Apple TestFlight；外测审核通过后即可通过公开链接直接安装。",
    androidTitle: "Android",
    androidMeta: "Android arm64 · 官方正式签名 APK（内置应用内更新检测）",
    androidPrimary: "下载 Android .apk",

    tierWebTitle: "Web 与源码运行",
    tierWebBadge: "免安装",
    tierWebDesc:
      "使用任意现代浏览器直接访问你的自托管服务地址，或在安装 Node.js 26 后从源码一键启动本地工作台与 Host。",
    webGuideCta: "Web 部署与更新指南",
    sourceCmdLabel: "从源码本地启动",
    copyCmdLabel: "复制",

    tierServerTitle: "服务端与 Docker",
    tierServerBadge: "自主托管",
    tierServerDesc: "在 Linux 云服务器、远程开发机或家庭服务器上部署常驻 OpenCraft Hub 与执行服务。",
    dockerCmdLabel: "Docker 官方镜像 (linux/amd64)",
    serverTarPrimary: "下载 Linux x64 独立服务端包 (.tar.gz)",
    dockerGuideCta: "Docker Compose 部署指南",

    archiveBoxTitle: "需要下载旧版本或核对完整 SHA-256 台账？",
    archiveBoxBody:
      "所有历史 Stable 与 Beta 安装包均长期保存在 Cloudflare R2 归档门户，并与 GitHub Releases 签名清单双向对应。",
    archivePortalCta: "打开版本归档门户",
    githubReleasesCta: "GitHub Releases",

    // Changelog page
    clEyebrow: "版本雷达与演进记录",
    clTitle: "更新日志",
    clIntro: "记录 OpenCraft 桌面端、移动端、Web 与服务端每一次版本迭代。",
    clDownloadLatest: "前往下载最新版",
    clArchiveCta: "历史安装包与校验码",
    clUnreleasedBadge: "待发布",
    clLiveSectionTitle: "最新通道构建（实时同步）",
    clDownloadThisBuild: "下载此版本",
    clViewCommit: "提交记录",
  },
};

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
    .map(([key, targetCopy]) => {
      const targetHref = targetCopy.routes[page] ?? targetCopy.routes.home;
      return `<a class="locale" href="${targetHref}" hreflang="${targetCopy.language}" lang="${targetCopy.language}">${escapeHtml(targetCopy.label)}</a>`;
    })
    .join("");

  return `<header class="site-header">
    <div class="frame header-inner">
      <a class="brand" href="${copy.routes.home}"><img src="/opencraft.svg" width="32" height="32" alt=""><span>OpenCraft</span></a>
      <nav class="navigation" aria-label="Primary">
        <a href="${copy.routes.download}"${page === "download" ? ' aria-current="page"' : ""}>${escapeHtml(copy.navDownload)}</a>
        <a href="${copy.routes.changelog}"${page === "changelog" ? ' aria-current="page"' : ""}>${escapeHtml(copy.navChangelog)}</a>
        <a href="${docs}">${escapeHtml(copy.navDocs)}</a>
        <a href="${repository}">${escapeHtml(copy.navRepo)} <span aria-hidden="true">↗</span></a>
        <button type="button" class="theme-toggle" data-theme-toggle aria-label="${escapeHtml(copy.themeToggleLabel)}" data-label-light="${escapeHtml(copy.themeLight)}" data-label-dark="${escapeHtml(copy.themeDark)}">
          <span class="theme-dot" aria-hidden="true"></span>
          <span data-theme-label>${escapeHtml(copy.themeLight)}</span>
        </button>
        ${localeLinks}
      </nav>
    </div>
  </header>`;
}

function renderFooter(copy) {
  return `<footer class="frame footer">
    <a class="brand" href="${copy.routes.home}"><img src="/opencraft.svg" width="26" height="26" alt=""><span>OpenCraft</span></a>
    <div class="footer-links">
      <a href="${copy.routes.download}">${escapeHtml(copy.navDownload)}</a>
      <a href="${copy.routes.changelog}">${escapeHtml(copy.changelogFooterLabel)}</a>
      <a href="${releasesArchive}">${escapeHtml(copy.archiveLinkLabel)} <span aria-hidden="true">↗</span></a>
      <a href="${repository}/blob/main/LICENSE">${escapeHtml(copy.license)}</a>
      <a href="${repository}">${escapeHtml(copy.navRepo)} <span aria-hidden="true">↗</span></a>
    </div>
  </footer>`;
}

function renderHomeMain(copy) {
  const t = (key) => escapeHtml(copy[key]);
  return `<main id="main">
    <section class="frame hero">
      <div class="hero-copy">
        <div class="eyebrow-row">
          <p class="eyebrow"><span class="signal" aria-hidden="true"></span>${t("category")}</p>
          <a class="release-pill" href="${copy.routes.changelog}" data-latest-pill hidden>
            <span data-latest-version></span>
            <span class="pill-sep" aria-hidden="true">·</span>
            <span>${t("whatsNew")} →</span>
          </a>
        </div>
        <h1>${t("titleLine1")}<br><em>${t("titleLine2")}</em></h1>
        <p class="intro">${t("intro")}</p>
        <div class="actions">
          <a class="button primary" href="${copy.routes.download}" data-hero-download data-prefix="${t("downloadForOsPrefix")}" data-default-label="${t("download")}">
            <span data-hero-download-label>${t("download")}</span>
            <span class="btn-meta" data-hero-download-version hidden></span>
            <span aria-hidden="true">↓</span>
          </a>
          <a class="button secondary" href="${copy.routes.download}#all-platforms">${t("allPlatformsCta")} <span aria-hidden="true">→</span></a>
        </div>
        <p class="platform-strip" aria-label="${t("platformStripLabel")}">
          <span>${t("platformStripLabel")}:</span>
          ${copy.platformStrip
            .map(([name, anchor]) => `<a href="${copy.routes.download}#${escapeHtml(anchor)}">${escapeHtml(name)}</a>`)
            .join('<span class="dot" aria-hidden="true">·</span>')}
        </p>
      </div>
      <div class="hero-stage">
        <figure class="hero-art">
          <img src="/agents.webp" width="1536" height="1024" alt="${t("artAlt")}" fetchpriority="high">
        </figure>
        <div class="continuity-hud" aria-label="Cross-device session handoff">
          <div class="hud-card">
            <div class="hud-head"><span class="hud-dot live" aria-hidden="true"></span><span>${t("hudDesktopHost")}</span></div>
            <p class="hud-body">${t("hudDesktopTask")}</p>
          </div>
          <div class="hud-bridge" aria-hidden="true">⇄</div>
          <div class="hud-card">
            <div class="hud-head"><span class="hud-dot accent" aria-hidden="true"></span><span>${t("hudMobileHost")}</span></div>
            <p class="hud-body">${t("hudMobileTask")}</p>
          </div>
          <p class="hud-trust">${t("hudTrustPill")}</p>
        </div>
      </div>
    </section>

    <section class="protocols" aria-labelledby="protocol-heading">
      <div class="frame protocol-inner">
        <h2 id="protocol-heading">${t("supportTitle")}</h2>
        <ul>${copy.protocols.map((name) => `<li>${escapeHtml(name)}</li>`).join("")}</ul>
      </div>
    </section>

    <section class="frame benefits" aria-labelledby="benefits-heading">
      <div class="section-header">
        <h2 id="benefits-heading">${t("benefitsTitle")}</h2>
        <p class="section-lead">${t("benefitsLead")}</p>
      </div>
      <div class="benefit-grid benefit-grid--four">
        ${copy.benefits
          .map(([heading, body]) => `<article><h3>${escapeHtml(heading)}</h3><p>${escapeHtml(body)}</p></article>`)
          .join("")}
      </div>
    </section>

    <section class="frame modes" aria-labelledby="modes-heading">
      <h2 id="modes-heading" class="modes-heading">${t("workflowTitle")}</h2>
      <div class="mode-grid">
        ${copy.workflows
          .map(
            ([heading, body]) =>
              `<article class="mode-card"><h3>${escapeHtml(heading)}</h3><p>${escapeHtml(body)}</p></article>`,
          )
          .join("")}
      </div>
    </section>

    <section class="frame start" aria-labelledby="start-heading">
      <div>
        <h2 id="start-heading">${t("start")}</h2>
        <p>${t("startBody")}</p>
      </div>
      <div class="actions">
        <a class="button primary" href="${copy.routes.download}">${t("download")} <span aria-hidden="true">→</span></a>
        <a class="button secondary" href="${deployGuide}">${t("selfHost")} <span aria-hidden="true">↗</span></a>
      </div>
    </section>
  </main>`;
}

function renderDownloadMain(copy) {
  const t = (key) => escapeHtml(copy[key]);
  const sourceSnippet =
    "git clone https://github.com/opencraft-app/opencraft.git && cd opencraft && npm ci && npm run dev";
  const defaultDockerSnippet = "docker pull ghcr.io/opencraft-app/opencraft-server:latest";

  return `<main id="main" class="page-download" data-download-root data-copy-label="${t("copyShaLabel")}" data-copied-label="${t("copiedLabel")}">
    <section class="frame dl-hero">
      <div class="dl-header-row">
        <div>
          <p class="eyebrow"><span class="signal" aria-hidden="true"></span>${t("dlEyebrow")}</p>
          <h1 class="page-title">${t("dlTitle")}</h1>
          <p class="page-intro">${t("dlIntro")}</p>
        </div>
        <div class="channel-box">
          <div class="segmented" role="group" aria-label="${t("channelGroupLabel")}">
            <button type="button" class="seg-btn is-active" data-channel-select="stable" aria-pressed="true">${t("channelStable")}</button>
            <button type="button" class="seg-btn" data-channel-select="beta" aria-pressed="false">${t("channelBeta")}</button>
          </div>
          <p class="channel-meta">
            <strong data-active-version>v0.2.0</strong>
            <span aria-hidden="true">·</span>
            <span data-active-date>2026</span>
            <span aria-hidden="true">·</span>
            <a href="${copy.routes.changelog}">${t("whatsNew")} →</a>
          </p>
        </div>
      </div>

      <div class="beta-callout" data-beta-callout hidden>
        <p>
          <span>${t("betaCalloutPrefix")}</span>
          <strong data-newer-beta-version></strong>
        </p>
        <button type="button" class="inline-action" data-switch-to-beta>${t("betaCalloutAction")} →</button>
      </div>

      <div class="spotlight-card" data-device-spotlight>
        <div class="spotlight-copy">
          <span class="tier-badge accent">${t("recommendedBadge")}</span>
          <h2 data-spotlight-title>${t("macTitle")} / ${t("winTitle")} / ${t("linuxTitle")}</h2>
          <p data-spotlight-desc>${t("recommendedFallbackSub")}</p>
        </div>
        <div class="spotlight-actions">
          <a class="button primary" href="${releasesArchive}" data-spotlight-btn>
            <span data-spotlight-btn-label>${t("download")}</span>
            <span class="btn-meta" data-spotlight-size hidden></span>
            <span aria-hidden="true">↓</span>
          </a>
          <button type="button" class="button secondary copy-btn" data-spotlight-sha hidden>
            <span data-copy-text>${t("copyShaLabel")}</span>
          </button>
        </div>
      </div>
    </section>

    <section class="frame dl-tiers" id="all-platforms">
      <article class="tier-section" id="desktop" aria-labelledby="tier-desktop-heading">
        <div class="tier-header">
          <div class="tier-title-row">
            <h2 id="tier-desktop-heading">${t("tierDesktopTitle")}</h2>
            <span class="tier-badge accent">${t("tierDesktopBadge")}</span>
          </div>
          <p>${t("tierDesktopDesc")}</p>
        </div>
        <div class="platform-cards platform-cards--three">
          <div class="platform-card" data-platform-card="mac">
            <h3>${t("macTitle")}</h3>
            <p class="platform-meta">${t("macMeta")}</p>
            <div class="card-actions">
              <a class="button primary full" href="${releasesArchive}" data-asset-link="darwinUniversalDmg">
                <span>${t("macPrimary")}</span>
                <span class="btn-meta" data-asset-size="darwinUniversalDmg"></span>
              </a>
              <div class="sub-links">
                <a href="${releasesArchive}" data-asset-link="darwinUniversalZip">${t("macSecondary")}</a>
                <button type="button" class="text-btn" data-asset-sha="darwinUniversalDmg" hidden>${t("copyShaLabel")}</button>
              </div>
            </div>
          </div>

          <div class="platform-card" data-platform-card="win">
            <h3>${t("winTitle")}</h3>
            <p class="platform-meta">${t("winMeta")}</p>
            <div class="card-actions">
              <a class="button primary full" href="${releasesArchive}" data-asset-link="win32X64Setup">
                <span>${t("winPrimary")}</span>
                <span class="btn-meta" data-asset-size="win32X64Setup"></span>
              </a>
              <div class="sub-links">
                <a href="${releasesArchive}" data-asset-link="win32X64Zip">${t("winSecondary")}</a>
                <button type="button" class="text-btn" data-asset-sha="win32X64Setup" hidden>${t("copyShaLabel")}</button>
              </div>
            </div>
            <p class="platform-hint">${t("winHint")}</p>
          </div>

          <div class="platform-card" data-platform-card="linux">
            <h3>${t("linuxTitle")}</h3>
            <p class="platform-meta">${t("linuxMeta")}</p>
            <div class="card-actions">
              <a class="button primary full" href="${releasesArchive}" data-asset-link="linuxX64AppImage">
                <span>${t("linuxPrimary")}</span>
                <span class="btn-meta" data-asset-size="linuxX64AppImage"></span>
              </a>
              <div class="sub-links">
                <button type="button" class="text-btn" data-asset-sha="linuxX64AppImage" hidden>${t("copyShaLabel")}</button>
                <a href="${githubReleases}" data-gh-release-link>${t("verifyOnGithub")} ↗</a>
              </div>
            </div>
            <p class="platform-hint">${t("linuxHint")}</p>
          </div>
        </div>
      </article>

      <article class="tier-section" id="mobile" aria-labelledby="tier-mobile-heading">
        <div class="tier-header">
          <div class="tier-title-row">
            <h2 id="tier-mobile-heading">${t("tierMobileTitle")}</h2>
            <span class="tier-badge">${t("tierMobileBadge")}</span>
          </div>
          <p>${t("tierMobileDesc")}</p>
        </div>
        <div class="platform-cards platform-cards--two">
          <div class="platform-card" data-platform-card="ios">
            <h3>${t("iosTitle")}</h3>
            <p class="platform-meta">${t("iosMeta")}</p>
            <div class="card-actions">
              <a class="button secondary full" href="${githubReleases}" data-ios-ipa-link>
                <span>${t("iosPrimary")}</span>
                <span aria-hidden="true">↗</span>
              </a>
            </div>
            <p class="platform-hint">${t("iosTestflightNote")}</p>
          </div>

          <div class="platform-card" data-platform-card="android">
            <h3>${t("androidTitle")}</h3>
            <p class="platform-meta">${t("androidMeta")}</p>
            <div class="card-actions">
              <a class="button primary full" href="${releasesArchive}" data-asset-link="androidArm64Apk">
                <span>${t("androidPrimary")}</span>
                <span class="btn-meta" data-asset-size="androidArm64Apk"></span>
              </a>
              <div class="sub-links">
                <button type="button" class="text-btn" data-asset-sha="androidArm64Apk" hidden>${t("copyShaLabel")}</button>
                <a href="${githubReleases}" data-gh-release-link>${t("verifyOnGithub")} ↗</a>
              </div>
            </div>
          </div>
        </div>
      </article>

      <div class="tier-split">
        <article class="tier-section compact" id="server" aria-labelledby="tier-server-heading">
          <div class="tier-header">
            <div class="tier-title-row">
              <h2 id="tier-server-heading">${t("tierServerTitle")}</h2>
              <span class="tier-badge">${t("tierServerBadge")}</span>
            </div>
            <p>${t("tierServerDesc")}</p>
          </div>
          <div class="code-box">
            <div class="code-box-head">
              <span>${t("dockerCmdLabel")}</span>
              <button type="button" class="text-btn" data-copy-snippet data-snippet="${escapeHtml(defaultDockerSnippet)}">${t("copyCmdLabel")}</button>
            </div>
            <pre><code data-docker-cmd>${escapeHtml(defaultDockerSnippet)}</code></pre>
          </div>
          <div class="sub-links">
            <a href="${deployGuide}">${t("dockerGuideCta")} ↗</a>
            <a href="${githubReleases}" data-server-tar-link>${t("serverTarPrimary")} ↗</a>
          </div>
        </article>

        <article class="tier-section compact" id="web" aria-labelledby="tier-web-heading">
          <div class="tier-header">
            <div class="tier-title-row">
              <h2 id="tier-web-heading">${t("tierWebTitle")}</h2>
              <span class="tier-badge">${t("tierWebBadge")}</span>
            </div>
            <p>${t("tierWebDesc")}</p>
          </div>
          <div class="code-box">
            <div class="code-box-head">
              <span>${t("sourceCmdLabel")}</span>
              <button type="button" class="text-btn" data-copy-snippet data-snippet="${escapeHtml(sourceSnippet)}">${t("copyCmdLabel")}</button>
            </div>
            <pre><code>${escapeHtml(sourceSnippet)}</code></pre>
          </div>
          <div class="sub-links">
            <a href="${repository}/blob/main/docs/operations/web-deployment.md">${t("webGuideCta")} ↗</a>
            <a href="${docs}">${t("navDocs")} ↗</a>
          </div>
        </article>
      </div>

      <aside class="archive-banner" aria-labelledby="archive-box-heading">
        <div>
          <h2 id="archive-box-heading">${t("archiveBoxTitle")}</h2>
          <p>${t("archiveBoxBody")}</p>
        </div>
        <div class="actions">
          <a class="button secondary" href="${releasesArchive}">${t("archivePortalCta")} <span aria-hidden="true">↗</span></a>
          <a class="button secondary" href="${githubReleases}">${t("githubReleasesCta")} <span aria-hidden="true">↗</span></a>
        </div>
      </aside>
    </section>
  </main>`;
}

function renderChangelogMain(copy, changelogEntries = []) {
  const t = (key) => escapeHtml(copy[key]);
  return `<main id="main" class="page-changelog" data-changelog-root data-download-href="${copy.routes.download}" data-get-build-label="${t("clDownloadThisBuild")}" data-commit-label="${t("clViewCommit")}">
    <section class="frame cl-hero">
      <div class="dl-header-row">
        <div>
          <p class="eyebrow"><span class="signal" aria-hidden="true"></span>${t("clEyebrow")}</p>
          <h1 class="page-title">${t("clTitle")}</h1>
          <p class="page-intro">${t("clIntro")}</p>
        </div>
        <div class="actions">
          <a class="button primary" href="${copy.routes.download}">${t("clDownloadLatest")} <span aria-hidden="true">→</span></a>
          <a class="button secondary" href="${releasesArchive}">${t("clArchiveCta")} <span aria-hidden="true">↗</span></a>
        </div>
      </div>
    </section>

    <section class="frame cl-live" data-live-releases hidden aria-labelledby="live-releases-heading">
      <h2 id="live-releases-heading" class="cl-group-heading">${t("clLiveSectionTitle")}</h2>
      <div class="cl-live-list" data-live-releases-list></div>
    </section>

    <section class="frame cl-timeline" aria-label="${t("clTitle")}">
      ${changelogEntries
        .map(
          (
            entry,
          ) => `<article class="cl-entry" id="${escapeHtml(entry.id)}" data-static-version="${escapeHtml(entry.title.replace(/^v/i, ""))}">
        <div class="cl-entry-meta">
          <h2>${escapeHtml(entry.title)}</h2>
          ${
            entry.unreleased
              ? `<span class="tier-badge">${t("clUnreleasedBadge")}</span>`
              : `<a class="cl-gh-link" href="${githubReleases}/tag/${escapeHtml(entry.title)}">GitHub Release ↗</a>`
          }
        </div>
        <ul class="cl-list">
          ${entry.items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join("\n          ")}
        </ul>
      </article>`,
        )
        .join("\n      ")}
    </section>
  </main>`;
}

export function render(locale, { page = "home", notFound = false, changelogEntries = [] } = {}) {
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
    ? `<main class="frame missing" id="main">
    <h1>${t("missingTitle")}</h1>
    <p>${t("missingBody")}</p>
    <div class="actions">
      <a class="button primary" href="${copy.routes.home}">${t("backHome")} <span aria-hidden="true">→</span></a>
      <a class="button secondary" href="${copy.routes.download}">${t("navDownload")} <span aria-hidden="true">→</span></a>
    </div>
  </main>`
    : page === "download"
      ? renderDownloadMain(copy)
      : page === "changelog"
        ? renderChangelogMain(copy, changelogEntries)
        : renderHomeMain(copy);

  return `<!doctype html>
<html lang="${copy.language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#141513">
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
