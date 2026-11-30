// Idempotent Cloudflare R2 release channel provisioner and publisher.
//
// Responsibilities:
// 1. Ensure R2 bucket (`opencraft-releases`) + R2 Custom Domain (`releases.opencraft.app`)
//    + R2 CORS rules exist for zero-egress global CDN distribution and Range requests.
// 2. Verify staged `candidate/release-manifest.json` SHA-256 digests on disk, upload
//    immutable client artifacts (`releases/<tag>/<filename>`), and atomically advance
//    `channels/stable.json` and/or `channels/beta.json`.
//
// Credentials come strictly from environment variables (`CLOUDFLARE_API_TOKEN`,
// optional `CLOUDFLARE_ACCOUNT_ID`) and are never persisted to disk.
import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import { open as openFile, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_RELEASES_ORIGIN,
  RELEASE_ARCHIVE_SCHEMA_VERSION,
  RELEASE_CHANNEL_SCHEMA_VERSION,
  compareReleaseVersions,
  deriveAndroidVersionCode,
  parseReleaseArchiveIndex,
  parseReleaseChannelDocument,
  parseReleaseVersion,
  trimTrailingSlashes,
  type ReleaseArchiveEntry,
  type ReleaseArchiveIndex,
  type ReleaseChannelDocument,
  type ReleaseChannelName,
  type ReleaseChannelPlatforms,
  type ReleasePlatformArtifact,
} from "../../packages/app-host-protocol/src/client-updates.ts";
import { CloudflareApi } from "./cloudflare-runtime.ts";
import {
  DEFAULT_RELEASES_PORTAL_WORKER,
  buildReleasesPortalWorkerSource,
  createEmptyReleaseArchiveIndex,
  renderReleasesPortalHtml,
} from "./releases-portal-page.ts";

export const DEFAULT_RELEASES_BUCKET = "opencraft-releases";
export const DEFAULT_RELEASES_DOMAIN = "releases.opencraft.app";

const API_BASE = "https://api.cloudflare.com/client/v4";
const SINGLE_PUT_MAX_BYTES = 64 * 1024 * 1024;
const MULTIPART_CHUNK_BYTES = 48 * 1024 * 1024;

interface ZoneRecord {
  readonly id: string;
  readonly name: string;
}

interface R2CustomDomainRecord {
  readonly domain: string;
  readonly enabled: boolean;
  readonly status?: { readonly ownership?: string; readonly ssl?: string };
}

interface CandidateManifest {
  readonly tag: string;
  readonly version: string;
  readonly commit: string;
  readonly artifacts: readonly { readonly name: string; readonly sha256: string; readonly size: number }[];
}

export interface PublishReleaseChannelOptions {
  readonly mode: "provision" | "publish";
  readonly accountId: string;
  readonly token: string;
  readonly bucket: string;
  readonly customDomain: string;
  readonly publicOrigin: string;
  readonly portalWorker?: string;
  readonly tag?: string;
  readonly candidateDir?: string;
  readonly changelogPath?: string;
  readonly notesFile?: string;
  readonly publishedAt?: string;
  readonly skipExistingBinaries?: boolean;
  readonly rolloutPercent: number;
  readonly revokeVersions: readonly string[];
}

async function resolveAccountId(token: string, explicit?: string): Promise<string> {
  if (explicit && /^[a-f0-9]{32}$/u.test(explicit)) return explicit;
  const res = await fetch(`${API_BASE}/accounts?per_page=5`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as { success?: boolean; result?: { id: string }[] };
  if (!res.ok || !body.success || !body.result?.length) {
    throw new Error("Could not resolve CLOUDFLARE_ACCOUNT_ID from token; set CLOUDFLARE_ACCOUNT_ID explicitly");
  }
  if (body.result.length > 1) {
    throw new Error("Token has access to multiple accounts; set CLOUDFLARE_ACCOUNT_ID explicitly");
  }
  return body.result[0]!.id;
}

async function findZoneForHostname(token: string, accountId: string, hostname: string): Promise<ZoneRecord | null> {
  const res = await fetch(`${API_BASE}/zones?account.id=${accountId}&per_page=50`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as { success?: boolean; result?: ZoneRecord[] };
  if (!res.ok || !body.success || !body.result) return null;
  const normalized = hostname.toLowerCase();
  const candidates = body.result
    .filter((z) => normalized === z.name.toLowerCase() || normalized.endsWith(`.${z.name.toLowerCase()}`))
    .sort((a, b) => b.name.length - a.name.length);
  return candidates[0] ?? null;
}

export function artifactContentType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".apk")) return "application/vnd.android.package-archive";
  if (lower.endsWith(".dmg")) return "application/x-apple-diskimage";
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".exe")) return "application/vnd.microsoft.portable-executable";
  if (lower.endsWith(".appimage")) return "application/x-iso9660-appimage";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".txt")) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

export async function computeFileSha256(filePath: string): Promise<{ sha256: string; size: number }> {
  const fileStat = await stat(filePath);
  const hash = createHash("sha256");
  await new Promise<void>((resolvePromise, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolvePromise());
  });
  return { sha256: hash.digest("hex"), size: fileStat.size };
}

export function extractChangelogSection(changelogMarkdown: string, tag: string): string {
  const marker = `## ${tag}\n`;
  const start = changelogMarkdown.indexOf(marker);
  if (start < 0 || (start > 0 && changelogMarkdown[start - 1] !== "\n")) {
    return "";
  }
  const bodyStart = start + marker.length;
  const nextSection = changelogMarkdown.indexOf("\n## ", bodyStart);
  const raw = nextSection < 0 ? changelogMarkdown.slice(bodyStart) : changelogMarkdown.slice(bodyStart, nextSection);
  return raw.trim();
}

export function buildPlatformsMap(input: {
  readonly version: string;
  readonly tag: string;
  readonly publicOrigin: string;
  readonly artifacts: readonly { readonly name: string; readonly sha256: string; readonly size: number }[];
}): {
  readonly platforms: ReleaseChannelPlatforms;
  readonly clientArtifactNames: readonly string[];
} {
  const { version, tag, publicOrigin, artifacts } = input;
  const base = trimTrailingSlashes(publicOrigin);
  const byName = new Map(artifacts.map((item) => [item.name, item]));
  const expected: Record<keyof ReleaseChannelPlatforms, string> = {
    darwinUniversalDmg: `OpenCraft-${version}-universal.dmg`,
    darwinUniversalZip: `OpenCraft-${version}-mac-universal.zip`,
    win32X64Setup: `OpenCraft-Setup-${version}-x64.exe`,
    win32X64Zip: `OpenCraft-${version}-win-x64.zip`,
    linuxX64AppImage: `OpenCraft-${version}-linux-x86_64.AppImage`,
    androidArm64Apk: `OpenCraft-${version}-android-arm64.apk`,
  };
  const platforms: Partial<Record<keyof ReleaseChannelPlatforms, ReleasePlatformArtifact>> = {};
  const clientArtifactNames: string[] = [];
  for (const [platformKey, filename] of Object.entries(expected) as [keyof ReleaseChannelPlatforms, string][]) {
    const record = byName.get(filename);
    if (!record) continue;
    platforms[platformKey] = {
      name: record.name,
      url: `${base}/releases/${encodeURIComponent(tag)}/${encodeURIComponent(record.name)}`,
      sha256: record.sha256,
      size: record.size,
    };
    clientArtifactNames.push(record.name);
  }
  return { platforms, clientArtifactNames };
}

export function selectUpdatedChannels(input: {
  readonly candidate: Omit<ReleaseChannelDocument, "channel">;
  readonly existingStable: ReleaseChannelDocument | null;
  readonly existingBeta: ReleaseChannelDocument | null;
  readonly extraRevokedVersions?: readonly string[];
}): {
  readonly stable: ReleaseChannelDocument | null;
  readonly beta: ReleaseChannelDocument | null;
} {
  const { candidate, existingStable, existingBeta, extraRevokedVersions = [] } = input;
  const isBeta = candidate.version.includes("-beta.");
  const mergeRevoked = (prev: ReleaseChannelDocument | null): readonly string[] => {
    const merged = new Set<string>([
      ...(prev?.revokedVersions ?? []),
      ...candidate.revokedVersions,
      ...extraRevokedVersions,
    ]);
    merged.delete(candidate.version);
    return [...merged].sort(compareReleaseVersions);
  };

  if (isBeta) {
    const shouldAdvanceBeta =
      existingBeta === null || compareReleaseVersions(candidate.version, existingBeta.version) >= 0;
    return {
      stable: null,
      beta: shouldAdvanceBeta
        ? {
            ...candidate,
            channel: "beta",
            revokedVersions: mergeRevoked(existingBeta),
          }
        : null,
    };
  }

  const shouldAdvanceStable =
    existingStable === null || compareReleaseVersions(candidate.version, existingStable.version) >= 0;
  const shouldAdvanceBeta =
    existingBeta === null || compareReleaseVersions(candidate.version, existingBeta.version) >= 0;

  return {
    stable: shouldAdvanceStable
      ? {
          ...candidate,
          channel: "stable",
          revokedVersions: mergeRevoked(existingStable),
        }
      : null,
    beta: shouldAdvanceBeta
      ? {
          ...candidate,
          channel: "beta",
          revokedVersions: mergeRevoked(existingBeta),
        }
      : null,
  };
}

async function putR2Object(options: {
  readonly accountId: string;
  readonly token: string;
  readonly bucket: string;
  readonly key: string;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly bodyFactory: () => BodyInit;
  readonly contentLength: number;
}): Promise<void> {
  const encodedKey = options.key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const url = `${API_BASE}/accounts/${options.accountId}/r2/buckets/${encodeURIComponent(options.bucket)}/objects/${encodedKey}`;
  for (let attempt = 0; ; attempt += 1) {
    const init: RequestInit & { duplex?: "half" } = {
      method: "PUT",
      headers: {
        authorization: `Bearer ${options.token}`,
        "content-type": options.contentType,
        "cache-control": options.cacheControl,
        "content-length": String(options.contentLength),
      },
      body: options.bodyFactory(),
      duplex: "half",
    };
    const response = await fetch(url, init);
    if (response.ok) return;
    const detail = (await response.text()).slice(0, 400);
    if ((response.status === 429 || response.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1_500 * 2 ** attempt));
      continue;
    }
    throw new Error(`R2 PUT ${options.key} failed (HTTP ${response.status}): ${detail}`);
  }
}

export interface EphemeralR2MultipartSession {
  uploadLargeFile(input: {
    readonly key: string;
    readonly localPath: string;
    readonly size: number;
    readonly contentType: string;
    readonly cacheControl: string;
    readonly log?: (line: string) => void;
  }): Promise<void>;
  close(): Promise<void>;
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/gu, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

async function resolveCloudflareTokenId(
  accountId: string,
  token: string,
): Promise<{ readonly tokenId: string; readonly clockOffsetMs: number }> {
  for (const verifyUrl of [`${API_BASE}/accounts/${accountId}/tokens/verify`, `${API_BASE}/user/tokens/verify`]) {
    const res = await fetch(verifyUrl, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) continue;
    const dateHeader = res.headers.get("date");
    const serverNow = dateHeader ? Date.parse(dateHeader) : Number.NaN;
    const clockOffsetMs = Number.isFinite(serverNow) ? serverNow - Date.now() : 0;
    const body = (await res.json()) as { success?: boolean; result?: { id?: string } };
    if (body.success && typeof body.result?.id === "string" && body.result.id.length > 0) {
      return { tokenId: body.result.id, clockOffsetMs };
    }
  }
  throw new Error("Could not verify CLOUDFLARE_API_TOKEN id for R2 temporary multipart credentials");
}

/**
 * Cloudflare REST API v4 single-object `PUT` caps payloads at 300 MiB, while
 * universal macOS DMGs/ZIPs are ~500 MiB. Mints short-lived, bucket-scoped R2
 * S3 temporary credentials (`POST /accounts/{id}/r2/temp-access-credentials`)
 * and streams 48 MiB S3 Multipart Upload chunks with per-part SHA-256 SigV4
 * verification directly to `https://{accountId}.r2.cloudflarestorage.com`.
 */
export async function openEphemeralR2MultipartSession(options: {
  readonly accountId: string;
  readonly token: string;
  readonly bucket: string;
  readonly customDomain?: string;
  readonly zoneId?: string | null;
  readonly log?: (line: string) => void;
}): Promise<EphemeralR2MultipartSession> {
  const { accountId, token, bucket, log = (line) => console.log(`[releases:r2] ${line}`) } = options;
  const { tokenId, clockOffsetMs } = await resolveCloudflareTokenId(accountId, token);

  const credRes = await fetch(`${API_BASE}/accounts/${accountId}/r2/temp-access-credentials`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      bucket,
      parentAccessKeyId: tokenId,
      permission: "object-read-write",
      ttlSeconds: 3600,
    }),
  });
  const credBody = (await credRes.json()) as {
    success?: boolean;
    result?: {
      accessKeyId?: string;
      secretAccessKey?: string;
      sessionToken?: string;
    };
  };
  if (
    !credRes.ok ||
    !credBody.success ||
    !credBody.result?.accessKeyId ||
    !credBody.result.secretAccessKey ||
    !credBody.result.sessionToken
  ) {
    throw new Error(`Failed to mint R2 temporary multipart credentials (HTTP ${credRes.status})`);
  }

  const { accessKeyId, secretAccessKey, sessionToken } = credBody.result;
  const s3Host = `${accountId}.r2.cloudflarestorage.com`;

  const signedS3Fetch = async (req: {
    readonly method: "POST" | "PUT" | "DELETE";
    readonly key: string;
    readonly query: ReadonlyArray<readonly [string, string]>;
    readonly extraHeaders?: Readonly<Record<string, string>>;
    readonly body?: Buffer;
  }): Promise<Response> => {
    const payload = req.body ?? Buffer.alloc(0);
    const payloadSha256 = createHash("sha256").update(payload).digest("hex");
    const canonicalUri = `/${encodeRfc3986(bucket)}/${req.key.split("/").map(encodeRfc3986).join("/")}`;
    const sortedQuery = [...req.query].sort((a, b) => a[0].localeCompare(b[0]));
    const canonicalQuery = sortedQuery.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`).join("&");

    const now = new Date(Date.now() + clockOffsetMs);
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/gu, "");
    const dateStamp = amzDate.slice(0, 8);

    const headersMap: Record<string, string> = {
      host: s3Host,
      "x-amz-content-sha256": payloadSha256,
      "x-amz-date": amzDate,
      "x-amz-security-token": sessionToken,
    };
    for (const [k, v] of Object.entries(req.extraHeaders ?? {})) {
      headersMap[k.toLowerCase()] = v.trim();
    }

    const signedHeaderNames = Object.keys(headersMap).sort();
    const canonicalHeaders = signedHeaderNames.map((name) => `${name}:${headersMap[name]}\n`).join("");
    const signedHeaders = signedHeaderNames.join(";");

    const canonicalRequest = [
      req.method,
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadSha256,
    ].join("\n");

    const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      createHash("sha256").update(canonicalRequest, "utf8").digest("hex"),
    ].join("\n");

    const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, "auto");
    const kService = hmacSha256(kRegion, "s3");
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

    const requestHeaders: Record<string, string> = {
      ...headersMap,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    delete requestHeaders.host;
    if (payload.byteLength > 0) {
      requestHeaders["content-length"] = String(payload.byteLength);
    }

    const url = `https://${s3Host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;
    return await fetch(url, {
      method: req.method,
      headers: requestHeaders,
      ...(payload.byteLength > 0 ? { body: payload } : {}),
    });
  };

  return {
    async uploadLargeFile({ key, localPath, size, contentType, cacheControl, log: itemLog = log }) {
      const createRes = await signedS3Fetch({
        method: "POST",
        key,
        query: [["uploads", ""]],
        extraHeaders: {
          "content-type": contentType,
          "cache-control": cacheControl,
        },
      });
      const createXml = await createRes.text();
      if (!createRes.ok) {
        throw new Error(`R2 S3 CreateMultipartUpload failed (${createRes.status}): ${createXml.slice(0, 300)}`);
      }
      const uploadIdMatch = /<UploadId>([^<]+)<\/UploadId>/u.exec(createXml);
      if (!uploadIdMatch?.[1]) {
        throw new Error(`R2 S3 CreateMultipartUpload missing UploadId: ${createXml.slice(0, 300)}`);
      }
      const uploadId = uploadIdMatch[1];

      const uploadedParts: { partNumber: number; etag: string }[] = [];
      const totalParts = Math.ceil(size / MULTIPART_CHUNK_BYTES);
      const handle = await openFile(localPath, "r");

      try {
        for (let partNumber = 1; partNumber <= totalParts; partNumber += 1) {
          const offset = (partNumber - 1) * MULTIPART_CHUNK_BYTES;
          const partLength = Math.min(MULTIPART_CHUNK_BYTES, size - offset);
          const buffer = Buffer.allocUnsafe(partLength);
          let readOffset = 0;
          while (readOffset < partLength) {
            const { bytesRead } = await handle.read(buffer, readOffset, partLength - readOffset, offset + readOffset);
            if (bytesRead === 0) throw new Error(`Unexpected EOF reading ${localPath} at ${offset + readOffset}`);
            readOffset += bytesRead;
          }

          let etag: string | null = null;
          for (let attempt = 0; ; attempt += 1) {
            const partRes = await signedS3Fetch({
              method: "PUT",
              key,
              query: [
                ["partNumber", String(partNumber)],
                ["uploadId", uploadId],
              ],
              body: buffer,
            });
            if (partRes.ok) {
              etag = partRes.headers.get("etag");
              if (!etag) {
                throw new Error(`R2 S3 UploadPart ${partNumber}/${totalParts} succeeded without ETag header`);
              }
              break;
            }
            const errText = (await partRes.text()).slice(0, 240);
            if ((partRes.status === 429 || partRes.status >= 500) && attempt < 3) {
              await new Promise((r) => setTimeout(r, 1_500 * 2 ** attempt));
              continue;
            }
            throw new Error(`R2 S3 UploadPart ${partNumber}/${totalParts} failed (${partRes.status}): ${errText}`);
          }
          uploadedParts.push({ partNumber, etag: etag! });
          itemLog(`  uploaded part ${partNumber}/${totalParts} of ${key}`);
        }

        const completeXmlBody = Buffer.from(
          `<CompleteMultipartUpload>${uploadedParts
            .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`)
            .join("")}</CompleteMultipartUpload>`,
          "utf8",
        );
        const completeRes = await signedS3Fetch({
          method: "POST",
          key,
          query: [["uploadId", uploadId]],
          extraHeaders: { "content-type": "application/xml" },
          body: completeXmlBody,
        });
        const completeXml = await completeRes.text();
        if (!completeRes.ok || completeXml.includes("<Error>")) {
          throw new Error(`R2 S3 CompleteMultipartUpload failed (${completeRes.status}): ${completeXml.slice(0, 300)}`);
        }
      } catch (err) {
        await signedS3Fetch({
          method: "DELETE",
          key,
          query: [["uploadId", uploadId]],
        }).catch(() => undefined);
        throw err;
      } finally {
        await handle.close();
      }
    },
    async close() {
      // Short-lived S3 temporary credentials expire automatically; no Worker or DNS cleanup needed.
    },
  };
}

async function getExistingChannelDocument(options: {
  readonly accountId: string;
  readonly token: string;
  readonly bucket: string;
  readonly channel: ReleaseChannelName;
}): Promise<ReleaseChannelDocument | null> {
  const key = `channels/${options.channel}.json`;
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  const url = `${API_BASE}/accounts/${options.accountId}/r2/buckets/${encodeURIComponent(options.bucket)}/objects/${encodedKey}`;
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${options.token}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`R2 GET ${key} failed (HTTP ${response.status}): ${detail}`);
  }
  const raw = (await response.json()) as unknown;
  return parseReleaseChannelDocument(raw);
}

async function getExistingArchiveIndex(options: {
  readonly accountId: string;
  readonly token: string;
  readonly bucket: string;
}): Promise<ReleaseArchiveIndex> {
  const key = "releases/index.json";
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  const url = `${API_BASE}/accounts/${options.accountId}/r2/buckets/${encodeURIComponent(options.bucket)}/objects/${encodedKey}`;
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${options.token}` },
  });
  if (response.status === 404) return createEmptyReleaseArchiveIndex();
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`R2 GET ${key} failed (HTTP ${response.status}): ${detail}`);
  }
  const raw = (await response.json()) as unknown;
  return parseReleaseArchiveIndex(raw);
}

export function upsertReleaseArchiveIndex(input: {
  readonly existing: ReleaseArchiveIndex;
  readonly entry: ReleaseArchiveEntry;
  readonly latestStableVersion: string | null;
  readonly latestBetaVersion: string | null;
  readonly revokedVersions: ReadonlySet<string>;
  readonly updatedAt?: string;
}): ReleaseArchiveIndex {
  const byTag = new Map<string, ReleaseArchiveEntry>();
  for (const prev of input.existing.releases) {
    byTag.set(prev.tag, {
      ...prev,
      revoked: prev.revoked || input.revokedVersions.has(prev.version),
    });
  }
  byTag.set(input.entry.tag, {
    ...input.entry,
    revoked: input.entry.revoked || input.revokedVersions.has(input.entry.version),
  });
  const sorted = [...byTag.values()].sort((a, b) => compareReleaseVersions(b.version, a.version));
  return {
    schemaVersion: RELEASE_ARCHIVE_SCHEMA_VERSION,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
    latestStableVersion: input.latestStableVersion,
    latestBetaVersion: input.latestBetaVersion,
    releases: sorted,
  };
}

interface WorkerCustomDomainRecord {
  readonly id: string;
  readonly hostname: string;
  readonly service: string;
}

export async function provisionReleaseBucket(options: {
  readonly accountId: string;
  readonly token: string;
  readonly bucket: string;
  readonly customDomain: string;
  readonly portalWorker?: string;
  readonly log?: (line: string) => void;
}): Promise<{ readonly zoneId: string | null }> {
  const {
    accountId,
    token,
    bucket,
    customDomain,
    portalWorker = DEFAULT_RELEASES_PORTAL_WORKER,
    log = (line) => console.log(`[releases:r2] ${line}`),
  } = options;
  const api = new CloudflareApi(accountId, token);

  const existingBuckets = await api.listBuckets();
  if (!existingBuckets.includes(bucket)) {
    await api.call("POST", "/r2/buckets", { name: bucket });
    log(`created R2 bucket: ${bucket}`);
  } else {
    log(`reusing R2 bucket: ${bucket}`);
  }

  // Configure CORS so bundled mobile WebViews (`https://opencraft.invalid`),
  // Electron renderers, and `https://opencraft.app` can read channel JSON & Range headers.
  await api.call("PUT", `/r2/buckets/${encodeURIComponent(bucket)}/cors`, {
    rules: [
      {
        id: "opencraft-public-release-reads",
        allowed: {
          origins: ["*"],
          methods: ["GET", "HEAD"],
          headers: ["Range", "If-None-Match", "If-Modified-Since", "Content-Type"],
        },
        exposeHeaders: ["Accept-Ranges", "Content-Length", "Content-Range", "ETag"],
        maxAgeSeconds: 86400,
      },
    ],
  });
  log(`configured public GET/HEAD/Range CORS on R2 bucket ${bucket}`);

  // Deploy / update the lightweight Edge Portal Worker (`opencraft-releases-portal`)
  // serving `/` (`index.html`), `/releases/index.json`, `/channels/*.json`, and `/releases/*` with RFC 9110 Range.
  const workerMetadata = {
    main_module: "worker.mjs",
    compatibility_date: "2025-02-01",
    bindings: [{ type: "r2_bucket", name: "RELEASES_BUCKET", bucket_name: bucket }],
  };
  const workerForm = new FormData();
  workerForm.set("metadata", new Blob([JSON.stringify(workerMetadata)], { type: "application/json" }));
  workerForm.set(
    "worker.mjs",
    new Blob([buildReleasesPortalWorkerSource()], { type: "application/javascript+module" }),
    "worker.mjs",
  );
  await api.call("PUT", `/workers/scripts/${portalWorker}`, workerForm);
  log(`deployed portal Worker: ${portalWorker}`);

  const zone = customDomain ? await findZoneForHostname(token, accountId, customDomain) : null;
  if (!zone) {
    log(`zone for ${customDomain} not found on account; skipping custom domain attachment`);
    return { zoneId: null };
  }

  // If `customDomain` was previously attached directly as an R2 Custom Domain, detach it
  // before binding the Workers Custom Domain so `/` serves the archive portal cleanly.
  const r2DomainList = await api.call<{ domains: R2CustomDomainRecord[] }>(
    "GET",
    `/r2/buckets/${encodeURIComponent(bucket)}/domains/custom`,
  );
  const legacyR2Domain = r2DomainList.domains.find((d) => d.domain.toLowerCase() === customDomain.toLowerCase());
  if (legacyR2Domain) {
    await fetch(
      `${API_BASE}/accounts/${accountId}/r2/buckets/${encodeURIComponent(bucket)}/domains/custom/${encodeURIComponent(customDomain)}`,
      {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      },
    );
    log(`migrated ${customDomain} off direct R2 custom domain to Worker custom domain`);
  }

  const workerDomains = await api.call<WorkerCustomDomainRecord[]>("GET", "/workers/domains");
  const boundWorkerDomain = workerDomains.find((d) => d.hostname.toLowerCase() === customDomain.toLowerCase());
  if (boundWorkerDomain && boundWorkerDomain.service !== portalWorker) {
    throw new Error(`Custom domain ${customDomain} is already bound to another Worker (${boundWorkerDomain.service})`);
  }
  if (!boundWorkerDomain) {
    await api.call("PUT", "/workers/domains", {
      zone_id: zone.id,
      hostname: customDomain,
      service: portalWorker,
      environment: "production",
    });
    log(`bound Worker custom domain https://${customDomain} -> ${portalWorker}`);
  } else {
    log(`verified Worker custom domain https://${customDomain} -> ${portalWorker}`);
  }

  return { zoneId: zone.id };
}

async function purgeZoneUrls(token: string, zoneId: string, urls: readonly string[]): Promise<void> {
  if (urls.length === 0) return;
  const response = await fetch(`${API_BASE}/zones/${zoneId}/purge_cache`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ files: urls }),
  });
  if (!response.ok) {
    // Non-fatal if API token lacks Zone.Cache Purge permission; short 60s TTL still expires quickly.
    const text = (await response.text()).slice(0, 240);
    console.warn(`[releases:r2] cache purge skipped (HTTP ${response.status}): ${text}`);
  }
}

export async function publishReleaseChannel(options: PublishReleaseChannelOptions): Promise<void> {
  const log = (line: string) => console.log(`[releases:r2] ${line}`);
  const { zoneId } = await provisionReleaseBucket({
    accountId: options.accountId,
    token: options.token,
    bucket: options.bucket,
    customDomain: options.customDomain,
    ...(options.portalWorker ? { portalWorker: options.portalWorker } : {}),
    log,
  });

  if (options.mode === "provision") {
    const archive = await getExistingArchiveIndex({
      accountId: options.accountId,
      token: options.token,
      bucket: options.bucket,
    });
    const htmlBytes = Buffer.from(renderReleasesPortalHtml(archive), "utf8");
    await putR2Object({
      accountId: options.accountId,
      token: options.token,
      bucket: options.bucket,
      key: "index.html",
      contentType: "text/html; charset=utf-8",
      cacheControl: "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
      contentLength: htmlBytes.byteLength,
      bodyFactory: () => htmlBytes,
    });
    log(`refreshed portal index.html (${archive.releases.length} archived release(s))`);
    return;
  }

  if (!options.tag || !options.candidateDir) {
    throw new Error("--tag and --candidate-dir are required in publish mode");
  }
  const version = options.tag.startsWith("v") ? options.tag.slice(1) : options.tag;
  if (!parseReleaseVersion(version) || options.tag !== `v${version}`) {
    throw new Error(`Invalid release tag: ${options.tag}`);
  }

  const manifestPath = join(options.candidateDir, "release-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as CandidateManifest;
  if (manifest.tag !== options.tag || manifest.version !== version) {
    throw new Error(`release-manifest.json tag/version mismatch (${manifest.tag} vs ${options.tag})`);
  }

  const { platforms, clientArtifactNames } = buildPlatformsMap({
    version,
    tag: options.tag,
    publicOrigin: options.publicOrigin,
    artifacts: manifest.artifacts,
  });
  if (clientArtifactNames.length === 0) {
    throw new Error(`No recognized client artifacts found in ${manifestPath}`);
  }

  // Re-verify on-disk digests before uploading any binary to R2.
  let multipartSession: EphemeralR2MultipartSession | null = null;
  try {
    for (const artifactName of clientArtifactNames) {
      const expected = manifest.artifacts.find((item) => item.name === artifactName)!;
      const localPath = join(options.candidateDir, artifactName);
      const actual = await computeFileSha256(localPath);
      if (actual.sha256 !== expected.sha256 || actual.size !== expected.size) {
        throw new Error(`Local artifact digest mismatch for ${artifactName}`);
      }
      const key = `releases/${options.tag}/${artifactName}`;
      if (options.skipExistingBinaries) {
        const headCheck = await fetch(
          `${trimTrailingSlashes(options.publicOrigin)}/${key.split("/").map(encodeURIComponent).join("/")}`,
          {
            method: "HEAD",
          },
        ).catch(() => null);
        if (headCheck?.ok && Number(headCheck.headers.get("content-length")) === actual.size) {
          log(`reusing existing ${key} (${(actual.size / (1024 * 1024)).toFixed(1)} MiB)`);
          continue;
        }
      }
      log(`uploading ${key} (${(actual.size / (1024 * 1024)).toFixed(1)} MiB)...`);
      if (actual.size > SINGLE_PUT_MAX_BYTES) {
        multipartSession ??= await openEphemeralR2MultipartSession({
          accountId: options.accountId,
          token: options.token,
          bucket: options.bucket,
          customDomain: options.customDomain,
          zoneId,
          log,
        });
        await multipartSession.uploadLargeFile({
          key,
          localPath,
          size: actual.size,
          contentType: artifactContentType(artifactName),
          cacheControl: "public, max-age=31536000, immutable",
          log,
        });
      } else {
        await putR2Object({
          accountId: options.accountId,
          token: options.token,
          bucket: options.bucket,
          key,
          contentType: artifactContentType(artifactName),
          cacheControl: "public, max-age=31536000, immutable",
          contentLength: actual.size,
          bodyFactory: () => Readable.toWeb(createReadStream(localPath)) as unknown as BodyInit,
        });
      }
    }
  } finally {
    await multipartSession?.close();
  }

  const manifestBytes = await readFile(manifestPath);
  await putR2Object({
    accountId: options.accountId,
    token: options.token,
    bucket: options.bucket,
    key: `releases/${options.tag}/release-manifest.json`,
    contentType: "application/json; charset=utf-8",
    cacheControl: "public, max-age=31536000, immutable",
    contentLength: manifestBytes.byteLength,
    bodyFactory: () => manifestBytes,
  });

  let notes = "";
  if (options.notesFile) {
    try {
      notes = (await readFile(options.notesFile, "utf8")).trim();
    } catch {
      notes = "";
    }
  }
  if (!notes && options.changelogPath) {
    try {
      const changelogRaw = await readFile(options.changelogPath, "utf8");
      notes = extractChangelogSection(changelogRaw, options.tag);
    } catch {
      notes = "";
    }
  }
  if (!notes) {
    notes = `OpenCraft ${options.tag} (${manifest.commit.slice(0, 12)})`;
  }

  const [existingStable, existingBeta, existingArchive] = await Promise.all([
    getExistingChannelDocument({
      accountId: options.accountId,
      token: options.token,
      bucket: options.bucket,
      channel: "stable",
    }),
    getExistingChannelDocument({
      accountId: options.accountId,
      token: options.token,
      bucket: options.bucket,
      channel: "beta",
    }),
    getExistingArchiveIndex({
      accountId: options.accountId,
      token: options.token,
      bucket: options.bucket,
    }),
  ]);

  const publishedAt =
    options.publishedAt && !Number.isNaN(Date.parse(options.publishedAt))
      ? new Date(options.publishedAt).toISOString()
      : new Date().toISOString();

  const candidateDoc: Omit<ReleaseChannelDocument, "channel"> = {
    schemaVersion: RELEASE_CHANNEL_SCHEMA_VERSION,
    tag: options.tag,
    version,
    commit: manifest.commit,
    publishedAt,
    androidVersionCode: deriveAndroidVersionCode(version),
    rolloutPercent: options.rolloutPercent,
    revokedVersions: [],
    notes,
    platforms,
  };

  const next = selectUpdatedChannels({
    candidate: candidateDoc,
    existingStable,
    existingBeta,
    extraRevokedVersions: options.revokeVersions,
  });

  const baseOrigin = trimTrailingSlashes(options.publicOrigin);
  const purgedUrls: string[] = [];
  for (const [channelName, doc] of [
    ["stable", next.stable],
    ["beta", next.beta],
  ] as const) {
    if (!doc) continue;
    parseReleaseChannelDocument(doc);
    const serialized = Buffer.from(JSON.stringify(doc, null, 2) + "\n", "utf8");
    const key = `channels/${channelName}.json`;
    await putR2Object({
      accountId: options.accountId,
      token: options.token,
      bucket: options.bucket,
      key,
      contentType: "application/json; charset=utf-8",
      cacheControl: "public, max-age=60, s-maxage=120, stale-while-revalidate=600",
      contentLength: serialized.byteLength,
      bodyFactory: () => serialized,
    });
    purgedUrls.push(`${baseOrigin}/${key}`);
    log(`advanced ${key} -> ${doc.tag} (androidVersionCode=${doc.androidVersionCode})`);
  }

  const effectiveStable = next.stable ?? existingStable;
  const effectiveBeta = next.beta ?? existingBeta;
  const allRevoked = new Set<string>([
    ...(effectiveStable?.revokedVersions ?? []),
    ...(effectiveBeta?.revokedVersions ?? []),
    ...options.revokeVersions,
  ]);

  const archiveEntry: ReleaseArchiveEntry = {
    tag: options.tag,
    version,
    channel: version.includes("-beta.") ? "beta" : "stable",
    commit: manifest.commit,
    publishedAt,
    androidVersionCode: candidateDoc.androidVersionCode,
    revoked: allRevoked.has(version),
    notes,
    manifestUrl: `${baseOrigin}/releases/${encodeURIComponent(options.tag)}/release-manifest.json`,
    platforms,
  };

  const nextArchive = upsertReleaseArchiveIndex({
    existing: existingArchive,
    entry: archiveEntry,
    latestStableVersion: effectiveStable?.version ?? null,
    latestBetaVersion: effectiveBeta?.version ?? null,
    revokedVersions: allRevoked,
  });
  parseReleaseArchiveIndex(nextArchive);

  const archiveBytes = Buffer.from(JSON.stringify(nextArchive, null, 2) + "\n", "utf8");
  await putR2Object({
    accountId: options.accountId,
    token: options.token,
    bucket: options.bucket,
    key: "releases/index.json",
    contentType: "application/json; charset=utf-8",
    cacheControl: "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
    contentLength: archiveBytes.byteLength,
    bodyFactory: () => archiveBytes,
  });

  const portalHtmlBytes = Buffer.from(renderReleasesPortalHtml(nextArchive), "utf8");
  await putR2Object({
    accountId: options.accountId,
    token: options.token,
    bucket: options.bucket,
    key: "index.html",
    contentType: "text/html; charset=utf-8",
    cacheControl: "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
    contentLength: portalHtmlBytes.byteLength,
    bodyFactory: () => portalHtmlBytes,
  });
  purgedUrls.push(`${baseOrigin}/`, `${baseOrigin}/index.html`, `${baseOrigin}/releases/index.json`);
  log(`updated archive releases/index.json & portal index.html (${nextArchive.releases.length} total release(s))`);

  if (zoneId && purgedUrls.length > 0) {
    await purgeZoneUrls(options.token, zoneId, purgedUrls);
  }
}

export async function parsePublishArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<PublishReleaseChannelOptions> {
  let mode: "provision" | "publish" = "publish";
  let bucket = env.OPENCRAFT_RELEASES_BUCKET?.trim() || DEFAULT_RELEASES_BUCKET;
  let customDomain = env.OPENCRAFT_RELEASES_DOMAIN?.trim() || DEFAULT_RELEASES_DOMAIN;
  let publicOrigin = env.OPENCRAFT_RELEASES_ORIGIN?.trim() || "";
  let tag: string | undefined;
  let candidateDir: string | undefined;
  let changelogPath: string | undefined = resolve("CHANGELOG.md");
  let notesFile: string | undefined;
  let publishedAt: string | undefined;
  let skipExistingBinaries = false;
  let rolloutPercent = 100;
  const revokeVersions: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--provision") {
      mode = "provision";
      continue;
    }
    if (flag === "--skip-existing-binaries") {
      skipExistingBinaries = true;
      continue;
    }
    const val = argv[i + 1];
    if (!val) throw new Error(`Missing value for ${flag}`);
    if (flag === "--bucket") bucket = val;
    else if (flag === "--domain") customDomain = val;
    else if (flag === "--origin") publicOrigin = val;
    else if (flag === "--tag") tag = val;
    else if (flag === "--candidate-dir") candidateDir = resolve(val);
    else if (flag === "--changelog") changelogPath = resolve(val);
    else if (flag === "--notes-file") notesFile = resolve(val);
    else if (flag === "--published-at") publishedAt = val;
    else if (flag === "--rollout-percent") rolloutPercent = Number(val);
    else if (flag === "--revoke-version") revokeVersions.push(val);
    else throw new Error(`Unknown flag: ${flag}`);
    i += 1;
  }

  if (!publicOrigin) {
    publicOrigin = customDomain ? `https://${customDomain}` : DEFAULT_RELEASES_ORIGIN;
  }
  const token = env.CLOUDFLARE_API_TOKEN?.trim() || "";
  if (!token) throw new Error("Expected CLOUDFLARE_API_TOKEN environment variable");
  const accountId = await resolveAccountId(token, env.CLOUDFLARE_ACCOUNT_ID?.trim());

  return {
    mode,
    accountId,
    token,
    bucket,
    customDomain,
    publicOrigin,
    ...(tag ? { tag } : {}),
    ...(candidateDir ? { candidateDir } : {}),
    ...(changelogPath ? { changelogPath } : {}),
    ...(notesFile ? { notesFile } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(skipExistingBinaries ? { skipExistingBinaries: true } : {}),
    rolloutPercent,
    revokeVersions,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const parsed = await parsePublishArgs(process.argv.slice(2));
  await publishReleaseChannel(parsed);
}
