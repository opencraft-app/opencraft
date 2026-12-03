/**
 * Pure ES2022 portable runtime primitives shared across `@opencraft/appserver-protocol`,
 * `@opencraft/chat-core`, `@opencraft/chat-navigation`, `@opencraft/appserver-replica`,
 * `@opencraft/appserver-client`, and `@opencraft/appserver-session`.
 *
 * Executes identically across Browser, Electron, Node, JavaScriptCore (iOS), and QuickJS (Android).
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- ambient interface merge must unify ES2022, DOM, Node, and Workers AbortSignal/AbortController */
declare global {
  interface AbortSignal {
    readonly aborted: boolean;
    readonly reason: any;
    throwIfAborted(): void;
    addEventListener(type: string, listener: any, options?: any): void;
    removeEventListener(type: string, listener: any, options?: any): void;
    dispatchEvent(event: any): boolean;
  }

  interface AbortController {
    readonly signal: AbortSignal;
    abort(reason?: any): void;
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface Utf8DecodeOptions {
  readonly fatal?: boolean;
}

export interface PortableParsedHttpUrl {
  readonly protocol: "http:" | "https:";
  readonly username: string;
  readonly password: string;
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  getSearchParam(name: string): string | null;
  withSingleQueryParam(name: string, value: string): string;
}

const host = globalThis as unknown as {
  readonly AbortController?: new () => AbortController;
  readonly DOMException?: new (message?: string, name?: string) => Error;
  readonly atob?: (data: string) => string;
  readonly crypto?: {
    randomUUID?: () => string;
    getRandomValues?: (array: Uint8Array) => Uint8Array;
  };
  readonly performance?: { now?: () => number };
  readonly structuredClone?: <T>(value: T) => T;
  readonly setTimeout?: (callback: () => void, ms?: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
  readonly console?: { debug?: (...args: unknown[]) => void };
};

export function createPortableAbortError(message = "The operation was aborted."): Error {
  if (typeof host.DOMException === "function") return new host.DOMException(message, "AbortError");
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

export function createPortableAbortController(): AbortController {
  if (typeof host.AbortController === "function") return new host.AbortController();
  const entries: Array<{ fn: (ev: unknown) => void; raw: unknown; once: boolean }> = [];
  const signal: AbortSignal & { onabort: ((ev: unknown) => unknown) | null } = {
    aborted: false,
    reason: undefined,
    onabort: null,
    throwIfAborted() {
      if (signal.aborted) throw signal.reason;
    },
    addEventListener(type: string, listener: unknown, options?: unknown) {
      if (type !== "abort" || !listener || entries.some((e) => e.raw === listener)) return;
      const fn =
        typeof listener === "function"
          ? (listener as (ev: unknown) => void)
          : typeof (listener as { handleEvent?: unknown }).handleEvent === "function"
            ? (ev: unknown) => (listener as { handleEvent: (e: unknown) => void }).handleEvent(ev)
            : null;
      if (!fn) return;
      const once = Boolean(options && typeof options === "object" && (options as { once?: boolean }).once);
      entries.push({ fn, raw: listener, once });
    },
    removeEventListener(type: string, listener: unknown) {
      if (type !== "abort") return;
      const idx = entries.findIndex((e) => e.raw === listener);
      if (idx >= 0) entries.splice(idx, 1);
    },
    dispatchEvent(event: unknown) {
      const ev = event ?? { type: "abort", target: signal };
      if (typeof signal.onabort === "function") {
        try {
          signal.onabort.call(signal, ev);
        } catch {}
      }
      for (const e of entries.slice()) {
        if (e.once) {
          const idx = entries.indexOf(e);
          if (idx >= 0) entries.splice(idx, 1);
        }
        e.fn(ev);
      }
      return true;
    },
  };
  return {
    signal,
    abort(reason?: unknown) {
      if (signal.aborted) return;
      (signal as { aborted: boolean }).aborted = true;
      (signal as { reason: unknown }).reason = reason !== undefined ? reason : createPortableAbortError();
      signal.dispatchEvent({ type: "abort", target: signal });
    },
  };
}

export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function encodeUtf8(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i += 1) {
    let cp = value.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff) {
      const low = value.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      } else cp = 0xfffd;
    } else if (cp >= 0xdc00 && cp <= 0xdfff) cp = 0xfffd;

    if (cp <= 0x7f) bytes.push(cp);
    else if (cp <= 0x7ff) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp <= 0xffff) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return Uint8Array.from(bytes);
}

export function decodeUtf8(bytes: Uint8Array, options: Utf8DecodeOptions = {}): string {
  const chunks: string[] = [];
  const units: number[] = [];
  const flush = () => {
    if (units.length) {
      chunks.push(String.fromCharCode(...units));
      units.length = 0;
    }
  };
  const emit = (cp: number) => {
    if (cp <= 0xffff) units.push(cp);
    else {
      const s = cp - 0x10000;
      units.push(0xd800 | (s >> 10), 0xdc00 | (s & 0x3ff));
    }
    if (units.length >= 0x2000) flush();
  };
  const fail = (at: number) => {
    if (options.fatal === true) throw new TypeError(`Invalid UTF-8 at ${at}`);
    emit(0xfffd);
  };
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i]!;
    if (b0 <= 0x7f) {
      emit(b0);
      i += 1;
      continue;
    }
    const len = b0 >= 0xc2 && b0 <= 0xdf ? 2 : b0 >= 0xe0 && b0 <= 0xef ? 3 : b0 >= 0xf0 && b0 <= 0xf4 ? 4 : 0;
    if (!len) {
      fail(i);
      i += 1;
      continue;
    }
    if (i + len > bytes.length) {
      fail(i);
      break;
    }
    let cp = b0 & (len === 2 ? 0x1f : len === 3 ? 0x0f : 0x07);
    let ok = true;
    for (let k = 1; k < len; k += 1) {
      const cont = bytes[i + k]!;
      if ((cont & 0xc0) !== 0x80) {
        ok = false;
        break;
      }
      cp = (cp << 6) | (cont & 0x3f);
    }
    const min = len === 2 ? 0x80 : len === 3 ? 0x800 : 0x10000;
    if (!ok || cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      fail(i);
      i += 1;
      continue;
    }
    emit(cp);
    i += len;
  }
  flush();
  return chunks.join("");
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function decodeBase64Bytes(input: string): Uint8Array {
  if (typeof host.atob === "function") {
    const bin = host.atob(input);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  const s = input.replace(/[\t\n\f\r ]+/gu, "");
  const padded = s.length % 4 === 0 ? s : s + "=".repeat((4 - (s.length % 4)) % 4);
  if (padded.length % 4 !== 0) throw new Error("Invalid Base64");
  const pad = padded.endsWith("==") ? 2 : padded.endsWith("=") ? 1 : 0;
  const out = new Uint8Array(Math.max(0, (padded.length / 4) * 3 - pad));
  let w = 0;
  for (let i = 0; i < padded.length; i += 4) {
    const v0 = B64.indexOf(padded[i]!);
    const v1 = B64.indexOf(padded[i + 1]!);
    const c2 = padded[i + 2]!;
    const c3 = padded[i + 3]!;
    const v2 = c2 === "=" ? 0 : B64.indexOf(c2);
    const v3 = c3 === "=" ? 0 : B64.indexOf(c3);
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0 || (c2 === "=" && c3 !== "=")) throw new Error("Invalid Base64");
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (w < out.length) out[w++] = (n >> 16) & 0xff;
    if (w < out.length) out[w++] = (n >> 8) & 0xff;
    if (w < out.length) out[w++] = n & 0xff;
  }
  return out;
}

let uuidSeq = 0;

export function portableRandomUuid(): string {
  if (typeof host.crypto?.randomUUID === "function") return host.crypto.randomUUID();
  const b = new Uint8Array(16);
  if (typeof host.crypto?.getRandomValues === "function") host.crypto.getRandomValues(b);
  else {
    uuidSeq = (uuidSeq + 1) >>> 0;
    const now = Date.now();
    for (let i = 0; i < 16; i += 1) {
      b[i] = (Math.floor(Math.random() * 256) ^ (now >>> ((i % 6) * 4)) ^ (uuidSeq + i * 31)) & 0xff;
    }
  }
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function portableNowMs(): number {
  return typeof host.performance?.now === "function" ? host.performance.now() : Date.now();
}

export function portableSetTimeout(callback: () => void, delayMs: number): unknown {
  if (typeof host.setTimeout === "function") return host.setTimeout(callback, delayMs);
  const t = { c: false };
  void Promise.resolve().then(() => {
    if (!t.c) callback();
  });
  return t;
}

export function portableClearTimeout(handle: unknown): void {
  if (typeof host.clearTimeout === "function") {
    host.clearTimeout(handle);
    return;
  }
  if (handle && typeof handle === "object" && "c" in handle) (handle as { c: boolean }).c = true;
}

export function portableStructuredClone<T>(value: T): T {
  if (typeof host.structuredClone === "function") return host.structuredClone(value);
  const seen = new Map<object, unknown>();
  const clone = <V>(v: V): V => {
    if (v === null || typeof v !== "object") return v;
    const hit = seen.get(v);
    if (hit !== undefined) return hit as V;
    if (v instanceof Date) return new Date(v.getTime()) as unknown as V;
    if (v instanceof RegExp) return new RegExp(v.source, v.flags) as unknown as V;
    if (v instanceof Uint8Array) return v.slice() as unknown as V;
    if (Array.isArray(v)) {
      const a: unknown[] = new Array(v.length);
      seen.set(v, a);
      for (let i = 0; i < v.length; i += 1) a[i] = clone(v[i]);
      return a as unknown as V;
    }
    if (v instanceof Map) {
      const m = new Map();
      seen.set(v, m);
      for (const [k, val] of v) m.set(clone(k), clone(val));
      return m as unknown as V;
    }
    if (v instanceof Set) {
      const s = new Set();
      seen.set(v, s);
      for (const item of v) s.add(clone(item));
      return s as unknown as V;
    }
    const o: Record<string, unknown> = {};
    seen.set(v, o);
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) o[k] = clone(val);
    return o as V;
  };
  return clone(value);
}

export function parsePortableHttpUrl(raw: string): PortableParsedHttpUrl | null {
  const input = raw.trim();
  const schemeSep = input.indexOf("://");
  if (schemeSep < 4 || schemeSep > 5) return null;
  const schemeLower = input.slice(0, schemeSep).toLowerCase();
  if (schemeLower !== "http" && schemeLower !== "https") return null;
  const protocol = `${schemeLower}:` as "http:" | "https:";
  const remainder = input.slice(schemeSep + 3);
  const hashIdx = remainder.indexOf("#");
  const beforeHash = hashIdx >= 0 ? remainder.slice(0, hashIdx) : remainder;
  const h = hashIdx >= 0 ? remainder.slice(hashIdx + 1) : "";
  const queryIdx = beforeHash.indexOf("?");
  const authorityAndPath = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash;
  const q = queryIdx >= 0 ? beforeHash.slice(queryIdx + 1) : "";
  const slashIdx = authorityAndPath.indexOf("/");
  const auth = slashIdx >= 0 ? authorityAndPath.slice(0, slashIdx) : authorityAndPath;
  const rawPath = slashIdx >= 0 ? authorityAndPath.slice(slashIdx) : "";
  if (!auth || auth.includes("\\") || /\s/u.test(auth)) return null;
  const at = auth.lastIndexOf("@");
  const userinfo = at >= 0 ? auth.slice(0, at) : "";
  const hostPort = at >= 0 ? auth.slice(at + 1) : auth;
  const uc = userinfo.indexOf(":");
  const username = uc >= 0 ? userinfo.slice(0, uc) : userinfo;
  const password = uc >= 0 ? userinfo.slice(uc + 1) : "";
  let hostname = "";
  let port = "";
  if (hostPort.startsWith("[")) {
    const close = hostPort.indexOf("]");
    if (close < 0) return null;
    hostname = hostPort.slice(0, close + 1).toLowerCase();
    const rest = hostPort.slice(close + 1);
    if (rest.startsWith(":")) port = rest.slice(1);
    else if (rest) return null;
  } else {
    const colon = hostPort.indexOf(":");
    hostname = (colon >= 0 ? hostPort.slice(0, colon) : hostPort).toLowerCase();
    port = colon >= 0 ? hostPort.slice(colon + 1) : "";
    if (port.includes(":")) return null;
  }
  if (!hostname) return null;
  if (port) {
    const n = /^[0-9]{1,5}$/u.test(port) ? Number(port) : 0;
    if (n < 1 || n > 65535) return null;
    if ((protocol === "http:" && n === 80) || (protocol === "https:" && n === 443)) port = "";
  }
  const pathname = rawPath ? (rawPath.startsWith("/") ? rawPath : `/${rawPath}`) : "/";
  return {
    protocol,
    username,
    password,
    hostname,
    port,
    pathname,
    search: q ? `?${q}` : "",
    hash: h ? `#${h}` : "",
    getSearchParam(name: string) {
      if (!q) return null;
      for (const p of q.split("&")) {
        if (!p) continue;
        const eq = p.indexOf("=");
        try {
          if (decodeURIComponent((eq >= 0 ? p.slice(0, eq) : p).replace(/\+/gu, " ")) === name) {
            return decodeURIComponent((eq >= 0 ? p.slice(eq + 1) : "").replace(/\+/gu, " "));
          }
        } catch {
          return null;
        }
      }
      return null;
    },
    withSingleQueryParam(name: string, value: string) {
      const up = username || password ? `${username}${password ? `:${password}` : ""}@` : "";
      return `${protocol}//${up}${hostname}${port ? `:${port}` : ""}${pathname}?${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
    },
  };
}

export function portableDebugLog(tag: string, payload: unknown): void {
  host.console?.debug?.(tag, payload);
}
