const MACHINE_ID_RE = /^[A-Za-z0-9_-]{8,128}$/u;
const SHORT_PAIR_CODE_RE = /^[A-Za-z0-9_-]{4,96}$/u;
const SHARE_TOKEN_PATH_RE = /^\/s\/([A-Za-z0-9_-]{38,160})$/u;

export type ClassifiedMobileInboundLink =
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

function isLoopback(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host.endsWith(".test");
}

function validateOrigin(raw: string, allowLoopback: boolean): string | null {
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    if (u.origin !== raw || u.username || u.password || !h || h === "opencraft.invalid") return null;
    return u.protocol === "https:" || (u.protocol === "http:" && allowLoopback && isLoopback(h)) ? u.origin : null;
  } catch {
    return null;
  }
}

function resolveRelayOrigin(webOrigin: string, explicit: string | null, allowLoopback: boolean): string | null {
  if (explicit?.trim()) return validateOrigin(explicit.trim(), allowLoopback);
  const origin = validateOrigin(webOrigin, allowLoopback);
  return origin === "https://my.opencraft.app" ? "https://relay.opencraft.app" : origin;
}

export function resolveDirectMobileServerWebSocketUrl(
  raw: string,
  options?: { readonly allowInsecureLoopback?: boolean },
): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    let candidate = trimmed;
    if (candidate.toLowerCase().startsWith("opencraft:")) {
      const deep = new URL(candidate);
      const hostAct = deep.hostname.toLowerCase();
      const pathAct = deep.pathname.replace(/^\/+/u, "").toLowerCase();
      const act = hostAct && pathAct ? "" : hostAct || pathAct;
      const keys = [...deep.searchParams.keys()];
      const urls = deep.searchParams.getAll("url");
      if (
        deep.protocol !== "opencraft:" ||
        deep.username ||
        deep.password ||
        deep.hash ||
        (act !== "pair" && act !== "connect") ||
        keys.length !== 1 ||
        keys[0] !== "url" ||
        urls.length !== 1 ||
        !urls[0]?.trim()
      ) {
        return null;
      }
      candidate = urls[0].trim();
      if (candidate.toLowerCase().startsWith("opencraft:")) return null;
    }
    if (candidate.split("/", 3).join("/").includes("@")) return null;
    const ep = new URL(candidate);
    const host = ep.hostname.toLowerCase();
    if (!host || host === "opencraft.invalid" || ep.username || ep.password || ep.search || ep.hash) return null;
    const loop =
      Boolean(options?.allowInsecureLoopback) && (host === "127.0.0.1" || host === "localhost" || host === "[::1]");
    if (ep.protocol === "wss:" || (ep.protocol === "ws:" && loop)) return ep.href;
    if (ep.protocol === "https:" || (ep.protocol === "http:" && loop)) {
      ep.protocol = ep.protocol === "https:" ? "wss:" : "ws:";
      if (!ep.pathname || ep.pathname === "/") ep.pathname = "/appserver";
      return ep.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function classifyMobileInboundLink(
  raw: string,
  options?: { readonly allowInsecureLoopback?: boolean },
): ClassifiedMobileInboundLink | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096 || /[\u0000-\u001f\u007f]/u.test(trimmed)) return null;
  const allowLoopback = Boolean(options?.allowInsecureLoopback);
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (!trimmed.toLowerCase().startsWith("opencraft:") && trimmed.split("/", 3).join("/").includes("@")) return null;

  const hashParams = () => new URLSearchParams(parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash);

  if (parsed.protocol === "opencraft:") {
    const hostAct = parsed.hostname.toLowerCase();
    const pathAct = parsed.pathname.replace(/^\/+/u, "").toLowerCase();
    const act = hostAct && pathAct ? "" : hostAct || pathAct;
    if (act === "source" && !parsed.hash) {
      const keys = [...parsed.searchParams.keys()];
      const nested = parsed.searchParams.get("url")?.trim() ?? "";
      if (
        keys.length !== 1 ||
        keys[0] !== "url" ||
        !nested ||
        nested.length > 2048 ||
        nested.toLowerCase().startsWith("opencraft:") ||
        nested.split("/", 3).join("/").includes("@")
      ) {
        return null;
      }
      try {
        const u = new URL(nested);
        const h = u.hostname.toLowerCase();
        if (!h || h === "opencraft.invalid" || u.username || u.password || u.search || u.hash) return null;
        if (u.protocol !== "https:" && !(allowLoopback && u.protocol === "http:" && isLoopback(h))) return null;
        return { kind: "self-hosted-source", rawUrl: trimmed, sourceUrl: u.href };
      } catch {
        return null;
      }
    }
    if (act === "pair") {
      const code = hashParams().get("code") ?? "";
      const machineId = parsed.searchParams.get("m") ?? "";
      if (SHORT_PAIR_CODE_RE.test(code) && MACHINE_ID_RE.test(machineId)) {
        const relayOrigin = validateOrigin(parsed.searchParams.get("relay") ?? "", allowLoopback);
        return relayOrigin
          ? {
              kind: "cloud-relay-pair",
              rawUrl: trimmed,
              relayOrigin,
              machineId,
              code,
              approvalRequired: parsed.searchParams.get("approval") === "1",
            }
          : null;
      }
    }
  }

  if (parsed.protocol === "https:" || (parsed.protocol === "http:" && allowLoopback)) {
    const pathname = parsed.pathname.replace(/\/+$/u, "") || "/";
    if (pathname === "/pair") {
      const code = hashParams().get("code") ?? "";
      const machineId = parsed.searchParams.get("m") ?? "";
      if (SHORT_PAIR_CODE_RE.test(code) && MACHINE_ID_RE.test(machineId)) {
        const relayOrigin = resolveRelayOrigin(parsed.origin, parsed.searchParams.get("relay"), allowLoopback);
        return relayOrigin
          ? {
              kind: "cloud-relay-pair",
              rawUrl: trimmed,
              relayOrigin,
              machineId,
              code,
              approvalRequired: parsed.searchParams.get("approval") === "1",
            }
          : null;
      }
      return null;
    }
    const shareMatch = SHARE_TOKEN_PATH_RE.exec(pathname);
    if (shareMatch && !parsed.hash) {
      const relayOrigin = resolveRelayOrigin(parsed.origin, parsed.searchParams.get("relay"), allowLoopback);
      return relayOrigin
        ? { kind: "cloud-relay-share", rawUrl: trimmed, relayOrigin, shareToken: decodeURIComponent(shareMatch[1]!) }
        : null;
    }
  }

  const wsUrl = resolveDirectMobileServerWebSocketUrl(trimmed, { allowInsecureLoopback: allowLoopback });
  return wsUrl ? { kind: "appserver-ws", rawUrl: trimmed, wsUrl } : null;
}
