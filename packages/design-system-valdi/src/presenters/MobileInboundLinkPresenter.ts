/**
 * Pure ES2022 URL & QR link classifier for Valdi runtimes (QuickJS on Android,
 * JavaScriptCore on iOS, and V8/SpiderMonkey/WebKit on Web).
 * Zero React, DOM, or WHATWG URL dependencies so it compiles cleanly under `lib: ["ES2022"]`.
 */

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SHORT_PAIR_CODE_RE = /^[A-Za-z0-9_-]{16,96}$/u;
const SHARE_TOKEN_PATH_RE = /^\/s\/([A-Za-z0-9_-]{38,160})$/u;
const OFFICIAL_CLOUD_RELAY_ORIGIN = "https://relay.opencraft.app";
const OFFICIAL_WEB_APP_ORIGIN = "https://my.opencraft.app";

export type ValdiInboundLinkMatch =
  | {
      readonly kind: "cloud-relay-pair";
      readonly rawUrl: string;
      readonly relayOrigin: string;
      readonly machineId: string;
      readonly code: string;
      readonly approvalRequired: boolean;
    }
  | {
      readonly kind: "cloud-relay-share";
      readonly rawUrl: string;
      readonly relayOrigin: string;
      readonly shareToken: string;
    }
  | {
      readonly kind: "appserver-ws";
      readonly rawUrl: string;
      readonly wsUrl: string;
    }
  | {
      readonly kind: "self-hosted-source";
      readonly rawUrl: string;
      readonly sourceUrl: string;
    };

interface ParsedUriParts {
  readonly scheme: string;
  readonly host: string;
  readonly port: number | null;
  readonly pathname: string;
  readonly query: string;
  readonly fragment: string;
}

function safeDecodeComponent(value: string): string | null {
  try {
    return decodeURIComponent(value.replace(/\+/gu, " "));
  } catch {
    return null;
  }
}

function parseQueryPairs(raw: string): readonly (readonly [string, string])[] | null {
  if (!raw) return [];
  const pairs: [string, string][] = [];
  for (const segment of raw.split("&")) {
    if (!segment) continue;
    const eqIdx = segment.indexOf("=");
    const keyRaw = eqIdx >= 0 ? segment.slice(0, eqIdx) : segment;
    const valRaw = eqIdx >= 0 ? segment.slice(eqIdx + 1) : "";
    const key = safeDecodeComponent(keyRaw);
    const val = safeDecodeComponent(valRaw);
    if (key === null || val === null) return null;
    pairs.push([key, val]);
  }
  return pairs;
}

function getFirstParam(pairs: readonly (readonly [string, string])[], name: string): string | undefined {
  for (const [key, val] of pairs) {
    if (key === name) return val;
  }
  return undefined;
}

function parseStandardUri(raw: string): ParsedUriParts | null {
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/u.exec(raw);
  if (!match) return null;
  const scheme = match[1]!.toLowerCase();
  const authority = match[2]!;
  if (authority.includes("@") || authority.includes("\\") || /\s/u.test(authority)) return null;

  let host = "";
  let portStr = "";
  if (authority.startsWith("[")) {
    const closeIdx = authority.indexOf("]");
    if (closeIdx < 0) return null;
    host = authority.slice(0, closeIdx + 1).toLowerCase();
    const rest = authority.slice(closeIdx + 1);
    if (rest.startsWith(":")) portStr = rest.slice(1);
    else if (rest.length > 0) return null;
  } else {
    const colonIdx = authority.indexOf(":");
    if (colonIdx >= 0) {
      host = authority.slice(0, colonIdx).toLowerCase();
      portStr = authority.slice(colonIdx + 1);
      if (portStr.includes(":")) return null;
    } else {
      host = authority.toLowerCase();
    }
  }

  let port: number | null = null;
  if (portStr.length > 0) {
    if (!/^[0-9]{1,5}$/u.test(portStr)) return null;
    const parsedPort = Number(portStr);
    if (parsedPort < 1 || parsedPort > 65535) return null;
    port = parsedPort;
  }

  const pathname = match[3] || "";
  const query = match[4] ?? "";
  const fragment = match[5] ?? "";
  return { scheme, host, port, pathname, query, fragment };
}

function defaultPortForScheme(scheme: string): number | null {
  if (scheme === "https" || scheme === "wss") return 443;
  if (scheme === "http" || scheme === "ws") return 80;
  return null;
}

function formatOrigin(scheme: string, host: string, port: number | null): string {
  const def = defaultPortForScheme(scheme);
  const portSuffix = port !== null && port !== def ? `:${port}` : "";
  return `${scheme}://${host}${portSuffix}`;
}

function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
}

function validateRelayOrigin(raw: string, allowInsecureLoopback: boolean): string | null {
  const parsed = parseStandardUri(raw.trim());
  if (!parsed || !parsed.host || parsed.host === "opencraft.invalid") return null;
  if ((parsed.pathname && parsed.pathname !== "") || parsed.query || parsed.fragment) return null;
  const normalized = formatOrigin(parsed.scheme, parsed.host, parsed.port);
  if (normalized !== raw.trim().toLowerCase() && `${normalized}` !== raw.trim()) {
    // Require canonical origin string without path/trailing slash.
    if (raw.trim().endsWith("/")) return null;
  }
  if (parsed.scheme === "https") return normalized;
  if (
    parsed.scheme === "http" &&
    allowInsecureLoopback &&
    (isLoopbackHost(parsed.host) || parsed.host.endsWith(".test"))
  ) {
    return normalized;
  }
  return null;
}

function resolveRelayOriginFromWeb(
  webOrigin: string,
  explicitRelay: string | undefined,
  allowInsecureLoopback: boolean,
): string | null {
  if (explicitRelay && explicitRelay.trim()) {
    return validateRelayOrigin(explicitRelay.trim(), allowInsecureLoopback);
  }
  const validWeb = validateRelayOrigin(webOrigin, allowInsecureLoopback);
  if (!validWeb) return null;
  return validWeb === OFFICIAL_WEB_APP_ORIGIN ? OFFICIAL_CLOUD_RELAY_ORIGIN : validWeb;
}

export function validateValdiSelfHostedSourceUrl(
  raw: string,
  options?: { readonly allowInsecureLoopback?: boolean },
): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  const parsed = parseStandardUri(trimmed);
  if (!parsed || !parsed.host || parsed.host === "opencraft.invalid" || parsed.query || parsed.fragment) {
    return null;
  }
  const allowLoopback = Boolean(options?.allowInsecureLoopback);
  const validScheme =
    parsed.scheme === "https" || (parsed.scheme === "http" && allowLoopback && isLoopbackHost(parsed.host));
  if (!validScheme) return null;
  const path = parsed.pathname || "/";
  return `${formatOrigin(parsed.scheme, parsed.host, parsed.port)}${path}`;
}

export function resolveValdiServerWebSocketUrl(
  raw: string,
  options?: { readonly allowInsecureLoopback?: boolean },
): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let candidate = trimmed;

  if (candidate.toLowerCase().startsWith("opencraft:")) {
    const deep = parseStandardUri(candidate);
    if (!deep || deep.scheme !== "opencraft" || deep.fragment) return null;
    const hostAction = deep.host;
    const pathAction = deep.pathname.replace(/^\/+/u, "").toLowerCase();
    if (hostAction && pathAction) return null;
    const action = hostAction || pathAction;
    if (action !== "pair" && action !== "connect") return null;
    const pairs = parseQueryPairs(deep.query);
    if (!pairs || pairs.length !== 1 || pairs[0]![0] !== "url") return null;
    const nested = pairs[0]![1].trim();
    if (!nested || nested.toLowerCase().startsWith("opencraft:")) return null;
    candidate = nested;
  }

  const endpoint = parseStandardUri(candidate);
  if (!endpoint || !endpoint.host || endpoint.host === "opencraft.invalid" || endpoint.query || endpoint.fragment) {
    return null;
  }
  const allowLoopback = Boolean(options?.allowInsecureLoopback) && isLoopbackHost(endpoint.host);
  if (endpoint.scheme === "wss") {
    const path = endpoint.pathname || "/";
    return `${formatOrigin("wss", endpoint.host, endpoint.port)}${path}`;
  }
  if (endpoint.scheme === "ws") {
    if (!allowLoopback) return null;
    const path = endpoint.pathname || "/";
    return `${formatOrigin("ws", endpoint.host, endpoint.port)}${path}`;
  }
  if (endpoint.scheme === "https") {
    const path = !endpoint.pathname || endpoint.pathname === "/" ? "/appserver" : endpoint.pathname;
    return `${formatOrigin("wss", endpoint.host, endpoint.port)}${path}`;
  }
  if (endpoint.scheme === "http" && allowLoopback) {
    const path = !endpoint.pathname || endpoint.pathname === "/" ? "/appserver" : endpoint.pathname;
    return `${formatOrigin("ws", endpoint.host, endpoint.port)}${path}`;
  }
  return null;
}

export function classifyValdiMobileInboundLink(
  raw: string,
  options?: { readonly allowInsecureLoopback?: boolean },
): ValdiInboundLinkMatch | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096 || /[\u0000-\u001f\u007f]/u.test(trimmed)) return null;
  const allowLoopback = Boolean(options?.allowInsecureLoopback);

  const parsed = parseStandardUri(trimmed);
  if (!parsed) return null;

  if (parsed.scheme === "opencraft") {
    const hostAction = parsed.host;
    const pathAction = parsed.pathname.replace(/^\/+/u, "").toLowerCase();
    if (hostAction && pathAction) return null;
    const action = hostAction || pathAction;
    const queryPairs = parseQueryPairs(parsed.query);
    if (!queryPairs) return null;

    if (action === "source" && !parsed.fragment) {
      if (queryPairs.length === 1 && queryPairs[0]![0] === "url") {
        const nested = queryPairs[0]![1].trim();
        if (!nested.toLowerCase().startsWith("opencraft:")) {
          const sourceUrl = validateValdiSelfHostedSourceUrl(nested, { allowInsecureLoopback: allowLoopback });
          if (sourceUrl) return { kind: "self-hosted-source", rawUrl: trimmed, sourceUrl };
        }
      }
      return null;
    }

    if (action === "pair" && parsed.fragment) {
      const hashPairs = parseQueryPairs(parsed.fragment);
      if (!hashPairs) return null;
      const code = getFirstParam(hashPairs, "code") ?? "";
      const machineId = getFirstParam(queryPairs, "m") ?? "";
      const relayRaw = getFirstParam(queryPairs, "relay") ?? "";
      if (SHORT_PAIR_CODE_RE.test(code) && UUID_V4_RE.test(machineId)) {
        const relayOrigin = validateRelayOrigin(relayRaw, allowLoopback);
        if (relayOrigin) {
          return {
            kind: "cloud-relay-pair",
            rawUrl: trimmed,
            relayOrigin,
            machineId,
            code,
            approvalRequired: getFirstParam(queryPairs, "approval") === "1",
          };
        }
      }
      return null;
    }
  }

  if (parsed.scheme === "https" || (parsed.scheme === "http" && allowLoopback)) {
    if (!parsed.host || parsed.host === "opencraft.invalid") return null;
    const queryPairs = parseQueryPairs(parsed.query);
    if (!queryPairs) return null;
    const webOrigin = formatOrigin(parsed.scheme, parsed.host, parsed.port);
    const normalizedPath = parsed.pathname.replace(/\/+$/u, "") || "/";

    if (normalizedPath === "/pair" && parsed.fragment) {
      const hashPairs = parseQueryPairs(parsed.fragment);
      if (!hashPairs) return null;
      const code = getFirstParam(hashPairs, "code") ?? "";
      const machineId = getFirstParam(queryPairs, "m") ?? "";
      if (SHORT_PAIR_CODE_RE.test(code) && UUID_V4_RE.test(machineId)) {
        const relayOrigin = resolveRelayOriginFromWeb(webOrigin, getFirstParam(queryPairs, "relay"), allowLoopback);
        if (relayOrigin) {
          return {
            kind: "cloud-relay-pair",
            rawUrl: trimmed,
            relayOrigin,
            machineId,
            code,
            approvalRequired: getFirstParam(queryPairs, "approval") === "1",
          };
        }
      }
      return null;
    }

    const shareMatch = SHARE_TOKEN_PATH_RE.exec(normalizedPath);
    if (shareMatch && !parsed.fragment) {
      const shareToken = safeDecodeComponent(shareMatch[1]!);
      const relayOrigin = resolveRelayOriginFromWeb(webOrigin, getFirstParam(queryPairs, "relay"), allowLoopback);
      if (shareToken && relayOrigin) {
        return {
          kind: "cloud-relay-share",
          rawUrl: trimmed,
          relayOrigin,
          shareToken,
        };
      }
      return null;
    }
  }

  const wsUrl = resolveValdiServerWebSocketUrl(trimmed, { allowInsecureLoopback: allowLoopback });
  if (wsUrl) {
    return { kind: "appserver-ws", rawUrl: trimmed, wsUrl };
  }

  return null;
}
