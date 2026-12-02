import { createHash } from 'node:crypto';
import { defaultServerIcon, selectorCopy, selectorStyles } from './selection-view.js';
export const SERVERS_PATH = '/servers';
export const LEGACY_SERVERS_PATH = '/__opencraft_servers';
export const isServerPath = (path: string): boolean => [SERVERS_PATH, LEGACY_SERVERS_PATH].some(base => path === base || path.startsWith(base + '/') || path.startsWith(base + '?'));
export function serverBase(id: string): string { return SERVERS_PATH + '/' + encodeURIComponent(id); }
export interface ServerPaths { readonly aliases?: Readonly<Record<string, string>>; readonly defaultServer?: string; }
/** Operator-owned routing labels. Stable instance IDs remain the authorization/storage key. */
export function parseServerPaths(input: unknown): ServerPaths {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid server paths');
  const value = input as Record<string, unknown>;
  const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._-]{1,128}$/u.test(v) && !['.', '..'].includes(v);
  if (Object.keys(value).some(k => !['aliases', 'defaultServer'].includes(k)) || (value.defaultServer !== undefined && !id(value.defaultServer))) throw new Error('Invalid server paths');
  const aliases = value.aliases;
  if (aliases !== undefined && (!aliases || typeof aliases !== 'object' || Array.isArray(aliases))) throw new Error('Invalid server aliases');
  const entries = Object.entries(aliases ?? {});
  if (entries.length > 1000 || entries.some(([key, label]) => !id(key) || typeof label !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/u.test(label))
    || new Set(entries.map(([, label]) => label)).size !== entries.length
    || entries.some(([key, label]) => entries.some(([other]) => other === label && other !== key))) throw new Error('Invalid or duplicate server alias');
  return Object.freeze({ ...(aliases ? { aliases: Object.freeze(Object.fromEntries(entries)) as Readonly<Record<string, string>> } : {}), ...(value.defaultServer ? { defaultServer: value.defaultServer as string } : {}) });
}
function cookiePrefix(id: string): string { return 'opencraft-server-' + createHash('sha256').update(id).digest('hex').slice(0,32) + '-'; }
/** Namespace installation cookies; root login and other installations never cross the tunnel. */
export function targetCookies(header: string | undefined, id: string): string | undefined {
  const prefixes=[cookiePrefix(id),'__Host-'+cookiePrefix(id),'__Secure-'+cookiePrefix(id)], cookies: string[]=[];
  for(const part of (header ?? '').split(';')) {
    const item=part.trim(), equal=item.indexOf('='),prefix=prefixes.find(p=>item.startsWith(p)); if(equal<0 || !prefix) continue;
    const encoded=item.slice(prefix.length,equal);
    if(!/^[A-Za-z0-9_-]+$/u.test(encoded)) continue;
    const name=Buffer.from(encoded,'base64url').toString('utf8');
    if(/^[!#$%&'*+.^_`|~A-Za-z0-9-]+$/u.test(name)) cookies.push(name+item.slice(equal));
  }
  return cookies.length ? cookies.join('; ') : undefined;
}
export function scopedCookies(cookies: readonly string[] | undefined, id: string, base: string): string[] | undefined {
  return cookies?.flatMap(cookie=>{
    const [pair,...attributes]=cookie.split(';'), equal=pair!.indexOf('=');if(equal<1)return [];
    const name=pair!.slice(0,equal).trim();if(!/^[!#$%&'*+.^_`|~A-Za-z0-9-]+$/u.test(name))return [];
    let path='/';const keep=attributes.filter(attribute=>{
      if(/^\s*domain\s*=/iu.test(attribute))return false;
      if(/^\s*path\s*=/iu.test(attribute)){const value=attribute.slice(attribute.indexOf('=')+1).trim();if(value.startsWith('/')&&!value.startsWith('//'))path=value;return false;}
      return true;
    });
    const securePrefix=name.startsWith('__Host-')?'__Host-':name.startsWith('__Secure-')?'__Secure-':'';
    // __Host- requires Path=/; retain that browser guarantee and isolate by name.
    return [securePrefix+cookiePrefix(id)+Buffer.from(name).toString('base64url')+pair!.slice(equal)+'; Path='+(securePrefix==='__Host-'?'/':base+path)+keep.map(a=>';'+a).join('')];
  });
}
export function selectedPath(path: string): { id: string; path: string; base: string } | null {
  const match = /^(\/servers|\/__opencraft_servers)\/([A-Za-z0-9._-]{1,128})(\/.*|\?.*)?$/u.exec(path);
  return match ? { id: match[2]!, path: match[3]?.startsWith('/') ? match[3] : '/' + (match[3] ?? ''), base: match[1]! + '/' + encodeURIComponent(match[2]!) } : null;
}
const escape = (value: string) => value.replace(/[&<>"']/gu, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const json = (value: unknown) => JSON.stringify(value).replace(/</gu, '\\u003c');
export function selectionIdentity(principal: { provider: string; subject: string }): string {
  return createHash('sha256').update(JSON.stringify([principal.provider, principal.subject])).digest('hex');
}
const preferenceKey = (principal: { provider: string; subject: string }) => 'opencraft.last-server.v1:' + selectionIdentity(principal);
export function selectionDefault(principal: { provider: string; subject: string; aliases?: readonly string[] }, defaults?: ReadonlyMap<string, string>): string | undefined {
  const stable=defaults?.get(selectionIdentity(principal));
  if(stable) return stable;
  // Only provider-verified aliases can supply a migration hint. Preference and
  // authorization identities always remain the current stable subject.
  for(const subject of principal.aliases??[]) {
    const value=defaults?.get(selectionIdentity({provider:principal.provider,subject}));
    if(value) return value;
  }
  return undefined;
}
/** Operator-owned migration hints. They never grant membership or override a saved choice. */
export function parseSelectionDefaults(input: unknown): ReadonlyMap<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid selection defaults');
  const value=input as Record<string, unknown>;
  if (value.schemaVersion!==1 || Object.keys(value).some(k=>!['schemaVersion','defaults'].includes(k))
    || !value.defaults || typeof value.defaults!=='object' || Array.isArray(value.defaults)) throw new Error('Invalid selection defaults');
  const entries=Object.entries(value.defaults);
  if(entries.length>10_000 || entries.some(([identity,id])=>!/^[a-f0-9]{64}$/u.test(identity)
    || typeof id!=='string' || !/^[A-Za-z0-9._-]{1,128}$/u.test(id))) throw new Error('Invalid selection defaults');
  return new Map(entries as [string,string][]);
}
const selectionLogos = String.raw`function(root) {
  async function readHead(response) {
    const reader = response.body?.getReader();
    if (!reader) return '';
    const decoder = new TextDecoder();
    let html = '', remaining = 64 * 1024;
    try {
      while (remaining > 0) {
        const { done, value } = await reader.read();
        if (done) break;
        html += decoder.decode(value.subarray(0, remaining), { stream: true });
        remaining -= value.byteLength;
        const end = html.search(/<\/head\s*>/iu);
        if (end >= 0) return html.slice(0, end);
      }
      return '';
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  for (const image of root.querySelectorAll('img[data-logo-source]:not([data-logo-started])')) {
    image.dataset.logoStarted = 'true';
    const fallback = image.previousElementSibling;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const timedOut = new Promise(resolve => controller.signal.addEventListener('abort', () => {
      image.removeAttribute('src');
      resolve(false);
    }, { once: true }));
    const show = async url => {
      if (controller.signal.aborted || !image.isConnected) return false;
      image.src = url;
      const decoded = await Promise.race([image.decode().then(() => true, () => false), timedOut]);
      if (!decoded || controller.signal.aborted) return false;
      image.hidden = false;
      fallback.hidden = true;
      return true;
    };
    const source = image.dataset.logoSource;
    if (source) { void show(source).catch(() => {}).finally(() => clearTimeout(timer)); continue; }
    const base = image.closest('a[data-server]').getAttribute('href');
    fetch(base, {
      credentials: 'same-origin', headers: { accept: 'text/html' }, redirect: 'error', signal: controller.signal
    }).then(response => response.ok && response.headers.get('content-type')?.includes('text/html') ? readHead(response) : '').then(async html => {
      if (!html || !image.isConnected) return;
      // Template content is inert. Inspect the Workbench head without starting
      // its scripts, requesting embedded resources, or committing a choice.
      const head = document.createElement('template');
      head.innerHTML = html;
      const candidates = [];
      const installed = head.content.querySelector('script#opencraft-user-plugins[type="application/json"]');
      const deployment = head.content.querySelector('script#opencraft-deployment-config[type="application/json"]');
      try {
        const plugins = installed ? JSON.parse(installed.textContent) : JSON.parse(deployment?.textContent ?? '{}').userPlugins;
        const brands = Array.isArray(plugins) ? plugins.filter(plugin => plugin?.branding) : [];
        if (brands.length === 1) {
          const { branding } = brands[0];
          candidates.push(branding.markUrl, branding.faviconUrl, branding.appleTouchIconUrl);
        }
      } catch { /* A Workbench with no readable plug-in metadata can still publish an icon. */ }
      candidates.push(...Array.from(head.content.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]'),
        link => link.getAttribute('href')).slice(0, 4));
      const tried = new Set();
      for (const asset of candidates) {
        if (controller.signal.aborted || !image.isConnected) break;
        if (typeof asset !== 'string' || !asset || asset.startsWith('//')) continue;
        const ownPath = asset.startsWith('/') && !asset.startsWith(base) ? base + asset.slice(1) : asset;
        let url;
        try { url = new URL(ownPath, location.origin + base); } catch { continue; }
        if (url.origin !== location.origin || url.username || url.password || !url.pathname.startsWith(base)
          || url.pathname === base + 'opencraft-icon.svg' || tried.has(url.href)) continue;
        tried.add(url.href);
        if (await show(url.href)) break;
      }
    }).catch(() => {}).finally(() => clearTimeout(timer));
  }
}`;

/** Each recovery response is authenticated and only freshly admitted rows link through. */
const selectionRecovery = String.raw`function(automaticTarget) {
  const state = JSON.parse(document.getElementById('server-selection-state').textContent);
  if (!state.pending) return;
  const deadline = Date.now() + 30_000;
  let disposed = false;
  window.addEventListener('pagehide', () => { disposed = true; }, { once: true });
  async function refresh() {
    if (disposed || Date.now() >= deadline) return;
    const abort = new AbortController(), timer = window.setTimeout(() => abort.abort(), 5000);
    try {
      const response = await fetch(location.href, { credentials: 'same-origin', headers: { accept: 'text/html' }, cache: 'no-store', redirect: 'error', signal: abort.signal });
      if (!response.ok || disposed) return;
      const next = new DOMParser().parseFromString(await response.text(), 'text/html');
      const data = next.getElementById('server-selection-state');
      if (!data || disposed) return;
      const nextState = JSON.parse(data.textContent);
      // A login change must never insert another principal's directory here.
      if (state.key !== nextState.key) { disposed = true; return; }
      const list = document.querySelector('#server-choices ul');
      const active = document.activeElement;
      const existing = new Map(Array.from(list.children).map(item => [item.dataset.serverRow, item]));
      const rows = Array.from(next.querySelectorAll('#server-choices li[data-server-row]'));
      const retained = new Set(rows.map(item => item.dataset.serverRow));
      for (const [id, item] of existing) if (!retained.has(id)) item.remove();
      let previous = null;
      for (const row of rows) {
        const old = existing.get(row.dataset.serverRow);
        const item = old?.dataset.presentation === row.dataset.presentation ? old : document.importNode(row, true);
        const focused = old !== item && old?.contains(document.activeElement);
        const following = previous ? previous.nextElementSibling : list.firstElementChild;
        if (following !== item) list.insertBefore(item, following);
        if (old && old !== item) old.remove();
        if (focused) item.querySelector('a')?.focus({ preventScroll: true });
        previous = item;
      }
      if (active !== document.activeElement && list.contains(active)) active.focus({ preventScroll: true });
      document.getElementById('server-selection-empty').hidden = rows.length > 0;
      const links = Array.from(list.querySelectorAll('a[data-server]'));
      const destination = links.find(link => link.dataset.server === automaticTarget);
      if (destination) { disposed = true; location.replace(destination.getAttribute('href')); return; }
      hydrateLogos(list);
      if (!nextState.pending) disposed = true;
    } catch { /* A transient ingress error does not replace or reset the chooser. */ }
    finally { window.clearTimeout(timer); if (!disposed && Date.now() < deadline) window.setTimeout(refresh, 1500); }
  }
  window.setTimeout(refresh, 1500);
}`;

export interface SelectorRow {
  id: string;
  name: string;
  status: 'online' | 'offline' | 'maintenance';
  route?: string;
  logoUrl?: string;
}

export async function selectorPage(principal: { provider: string; subject: string }, servers: readonly SelectorRow[], automatic: boolean, defaultServer?: string, pending = false, acceptLanguage?: string): Promise<string> {
  const key = preferenceKey(principal);
  const copy = selectorCopy(acceptLanguage);
  const fallback = await defaultServerIcon();
  const destinations = servers.filter(server => server.status === 'online').map(server => ({ id: server.id, path: serverBase(server.route ?? server.id) + '/' }));
  const rows = servers.map(server => {
    const id = escape(server.id);
    const nameId = 'server-name-' + id;
    const statusId = 'server-status-' + id;
    const content = `<span class="server-logo" aria-hidden="true"><span class="server-default-logo"></span>${server.logoUrl || server.status === 'online' ? `<img data-logo-source="${escape(server.logoUrl ?? '')}" alt="" width="40" height="40" hidden>` : ''}</span>
      <span id="${nameId}" class="server-name${/^hub-[a-f0-9]+$/u.test(server.name) ? ' server-name-id' : ''}" dir="auto">${escape(server.name)}</span>
      <span id="${statusId}" class="server-status">${escape(copy[server.status])}</span>`;
    const row = server.status === 'online'
      ? `<a class="server-row" data-server="${id}" href="${serverBase(server.route ?? server.id)}/" aria-labelledby="${nameId}" aria-describedby="${statusId}">${content}</a>`
      : `<div class="server-row">${content}</div>`;
    return `<li data-server-row="${id}" data-status="${server.status}" data-presentation="${escape(JSON.stringify(server))}">${row}</li>`;
  }).join('');
  // Resolve before the chooser can paint. Keep the choices available without JS.
  const entry = `<script id="server-selection-state" type="application/json">${json({key,pending})}</script><script>const key=${json(key)},automatic=${automatic},initial=${json(defaultServer ?? null)};let previous=null;try{previous=localStorage.getItem(key)}catch{}let unavailable=false,destinationPath=null;if(automatic){const target=previous===null?initial:previous;if(target){const destination=${json(destinations)}.find(server=>server.id===target);if(destination){document.documentElement.dataset.serverNavigation='true';document.title='OpenCraft';destinationPath=destination.path}else unavailable=true}}</script>`;
  return `<!doctype html><html lang="${escape(copy.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(copy.heading)} · OpenCraft</title>
  ${entry}<style>:root { --default-server-logo: url("${fallback}"); }</style>${selectorStyles}</head><body><main id="server-choices">
    <header><h1>${escape(copy.heading)}</h1><p id="server-selection-description">${escape(copy.description)}</p></header>
    <ul role="list">${rows}</ul>
    <p id="server-selection-empty"${rows ? ' hidden' : ''}>${escape(copy.empty)}</p>
  </main><script>
    document.addEventListener('pointerdown',event=>{if(event.pointerType==='touch'||event.pointerType==='pen')document.documentElement.dataset.touchInteraction='true'},true);
    document.addEventListener('pointermove',event=>{if(event.pointerType==='mouse')delete document.documentElement.dataset.touchInteraction},true);
    const hydrateLogos = ${selectionLogos};
    if(destinationPath){try{location.replace(destinationPath)}catch{destinationPath=null;delete document.documentElement.dataset.serverNavigation}}
    if(unavailable)document.getElementById('server-selection-description').textContent=${json(copy.unavailable)};
    if(!destinationPath)hydrateLogos(document.getElementById('server-choices'));
    (${selectionRecovery})(automatic?(previous===null?initial:previous):null);
  </script></body></html>`;
}
export function scopedHtml(html: string, server: { id: string; name: string; base: string; targetOrigin?: string; canonicalPath?: string }, principal?: { provider: string; subject: string }): string {
  // Only an admitted top-level document commits the preference. The URL remains
  // this tab's authority; neither other tabs nor a stored choice can retarget it.
  const remember = principal ? `<script>try{if(window===window.top)localStorage.setItem(${json(preferenceKey(principal))},${json(server.id)})}catch{}</script>` : '';
  const canonical = server.canonicalPath ? `<script>if(window===window.top)history.replaceState(history.state,"",${json(server.canonicalPath)}+location.hash)</script>` : '';
  const baseMatch = /<base\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iu.exec(html);
  const upstreamBase = baseMatch?.[1] ?? baseMatch?.[2] ?? baseMatch?.[3];
  let documentBase = server.base + '/';
  if (upstreamBase?.startsWith('/') && !upstreamBase.startsWith('//')) {
    try {
      const parsed = new URL(upstreamBase, 'https://relay.invalid');
      if (parsed.origin === 'https://relay.invalid') documentBase = parsed.pathname === server.base || parsed.pathname.startsWith(server.base + '/') ? parsed.pathname : server.base + parsed.pathname;
    } catch { /* Invalid bases retain the installation root. */ }
  }
  const context = `<base href="${escape(documentBase)}"><script id="opencraft-server-context" type="application/json">${json({ id: server.id, name: server.name, targetOrigin: server.targetOrigin, basePath: server.base, selectorPath: server.base.startsWith(LEGACY_SERVERS_PATH + '/') ? LEGACY_SERVERS_PATH : SERVERS_PATH })}</script>${canonical}${remember}`;
  // Only the bounded HTML document is rewritten. Uploads, SSE and other bodies stream unchanged.
  return html.replace(/(\s(?:href|src)=)(['"])(\/(?!\/)[^'"]*)\2/gu, (match, attribute, quote, path) =>
    path === server.base || path.startsWith(server.base + '/') ? match : attribute + quote + server.base + path + quote)
    .replace(/<base\b[^>]*>/giu, '').replace(/<head(?:\s[^>]*)?>/iu, head => head + context);
}
