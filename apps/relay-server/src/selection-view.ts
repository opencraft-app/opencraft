import { defineMessages, LocaleRuntime, resolveBestLocale } from "@opencraft/i18n";
import { readFile } from "node:fs/promises";

const messages = defineMessages({
  heading: { id: "relay.selection.heading", defaultMessage: "Select a server" },
  description: {
    id: "relay.selection.description",
    defaultMessage: "Each server manages its own access. We’ll remember your choice for next time.",
  },
  unavailable: {
    id: "relay.selection.unavailable",
    defaultMessage: "Your last server is unavailable. Choose another server.",
  },
  empty: {
    id: "relay.selection.empty",
    defaultMessage: "No servers are available to you right now. Contact your server administrator.",
  },
  online: { id: "relay.selection.online", defaultMessage: "Online" },
  offline: { id: "relay.selection.offline", defaultMessage: "Offline" },
  maintenance: { id: "relay.selection.maintenance", defaultMessage: "Under maintenance" },
});

const chinese = {
  "relay.selection.heading": "选择服务器",
  "relay.selection.description": "各服务器独立管理访问权限。选过的服务器，下次可以直接进入。",
  "relay.selection.unavailable": "上次使用的服务器当前不可用，请重新选择。",
  "relay.selection.empty": "暂时没有可访问的服务器，请联系服务器管理员。",
  "relay.selection.online": "在线",
  "relay.selection.offline": "离线中",
  "relay.selection.maintenance": "停机维护中",
};
const locales = new LocaleRuntime([{ locale: "zh-CN", label: "简体中文", load: async () => chinese }]);
const englishIntl = locales.getSnapshot().intl;
await locales.update({ localeSource: "SYSTEM", systemLocale: "zh-CN" });
const chineseIntl = locales.getSnapshot().intl;
locales.dispose();

export function selectorCopy(acceptLanguage: string | undefined) {
  const requested = acceptLanguage
    ?.split(",")
    .map((part) => {
      const [language, quality] = part.trim().split(";");
      return { language, weight: quality ? Number(quality.trim().replace(/^q=/iu, "")) : 1 };
    })
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .map((entry) => entry.language && resolveBestLocale(entry.language, ["zh-CN", "en-US"]))
    .find(Boolean);
  const intl = requested === "en-US" ? englishIntl : chineseIntl;
  return {
    lang: intl.locale,
    heading: intl.formatMessage(messages.heading),
    description: intl.formatMessage(messages.description),
    unavailable: intl.formatMessage(messages.unavailable),
    empty: intl.formatMessage(messages.empty),
    online: intl.formatMessage(messages.online),
    offline: intl.formatMessage(messages.offline),
    maintenance: intl.formatMessage(messages.maintenance),
  };
}

let artwork: Promise<string> | undefined;
export function defaultServerIcon(): Promise<string> {
  return (artwork ??= readFile(new URL("./default-server.webp", import.meta.url)).then(
    (bytes) => "data:image/webp;base64," + bytes.toString("base64"),
  ));
}

export const selectorStyles = `<style>
:root {
  color-scheme: light dark;
  --page: #f6f7f9;
  --surface: #fff;
  --hover: #f0f4fa;
  --ink: #19212d;
  --muted: #505c6e;
  --line: #dce2eb;
  --online-bg: #e7f4eb;
  --online-text: #206140;
  --offline-bg: #edf0f4;
  --offline-text: #505c6e;
  --maintenance-bg: #fff0d8;
  --maintenance-text: #754806;
  background: var(--page);
  color: var(--ink);
  font: 16px/1.5 system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --page: #15191f;
    --surface: #1e242d;
    --hover: #2a3341;
    --ink: #edf1f7;
    --muted: #b0bdcf;
    --line: #333c4a;
    --online-bg: #203c31;
    --online-text: #a5e2bc;
    --offline-bg: #313b49;
    --offline-text: #c1ccdc;
    --maintenance-bg: #48351e;
    --maintenance-text: #ffce81;
  }
}
* { box-sizing: border-box; }
body { margin: 0; }
main {
  max-inline-size: 41rem;
  margin-inline: auto;
  padding: clamp(2rem, 9vh, 5.25rem) clamp(1rem, 4vw, 2rem) 2rem;
}
header { display: grid; gap: .5rem; margin-block-end: 1.5rem; }
h1 { font-size: clamp(1.75rem, 5vw, 2.25rem); line-height: 1.2; letter-spacing: -.025em; }
h1, p, ul { margin: 0; }
p { color: var(--muted); font-size: .9375rem; line-height: 1.65; }
ul {
  --list-radius: .875rem;
  padding: 0;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--list-radius);
  list-style: none;
}
ul:empty { display: none; }
li:first-child > .server-row { border-start-start-radius: var(--list-radius); border-start-end-radius: var(--list-radius); }
li:last-child > .server-row { border-end-start-radius: var(--list-radius); border-end-end-radius: var(--list-radius); }
li + li { border-block-start: 1px solid var(--line); }
.server-row {
  display: grid;
  grid-template-columns: 2.5rem minmax(0, 1fr) auto;
  align-items: center;
  gap: clamp(.5rem, 2.5vw, .875rem);
  min-block-size: 4.375rem;
  padding: .75rem clamp(.75rem, 3vw, 1rem);
  color: var(--ink);
  text-decoration: none;
}
.server-logo {
  position: relative;
  display: grid;
  place-items: center;
  inline-size: 2.5rem;
  block-size: 2.5rem;
}
.server-logo img, .server-default-logo {
  grid-area: 1 / 1;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
  border-radius: .6rem;
}
.server-default-logo { background: var(--default-server-logo) center / contain no-repeat; }
.server-name { overflow-wrap: anywhere; font-weight: 600; }
.server-name-id { word-break: break-all; }
.server-row:not(a) .server-name { color: var(--muted); }
.server-status {
  padding: .1875rem .5rem;
  border-radius: .375rem;
  background: var(--offline-bg);
  color: var(--offline-text);
  font-size: .8125rem;
  font-weight: 600;
  text-align: center;
  max-inline-size: 9em;
}
[data-status="online"] .server-status { background: var(--online-bg); color: var(--online-text); }
[data-status="maintenance"] .server-status { background: var(--maintenance-bg); color: var(--maintenance-text); }
@media (any-hover: hover) and (any-pointer: fine) {
  :root:not([data-touch-interaction]) a.server-row:hover { background: var(--hover); }
  :root:not([data-touch-interaction]) a.server-row:hover .server-name { text-decoration: underline; }
}
a.server-row:active { background: var(--hover); }
a.server-row:focus-visible { outline: 2px solid currentColor; outline-offset: -3px; }
main [hidden] { display: none; }
:root[data-server-navigation] #server-choices { display: none; }
</style>`;
