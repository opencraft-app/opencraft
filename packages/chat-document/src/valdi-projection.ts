import { ChatDocumentCompiler, type ChatDocumentCompilerOptions } from "./compiler";
import type { ChatDocumentNode } from "./model";
import type { ChatDocumentStreamingSession } from "./streaming/session";

export type ValdiCodeTokenRole =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "diff-add"
  | "diff-del"
  | "diff-meta";

export interface ValdiCodeToken {
  readonly text: string;
  readonly role: ValdiCodeTokenRole;
}

export interface ValdiRichSpan {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly strikethrough?: boolean;
  readonly code?: boolean;
  readonly linkHref?: string;
  readonly referencePath?: string;
  readonly referenceKind?: "variable" | "workspace-file";
  readonly mentionActorId?: string;
  readonly mentionSelf?: boolean;
  readonly colorSwatch?: string;
}

export interface ValdiListItemModel {
  readonly key: string;
  readonly checked: boolean | null;
  readonly blocks: readonly ValdiDocBlock[];
}

export type ValdiDocBlock =
  | {
      readonly kind: "paragraph";
      readonly key: string;
      readonly spans: readonly ValdiRichSpan[];
    }
  | {
      readonly kind: "heading";
      readonly key: string;
      readonly depth: 1 | 2 | 3 | 4 | 5 | 6;
      readonly spans: readonly ValdiRichSpan[];
    }
  | {
      readonly kind: "code-fence";
      readonly key: string;
      readonly language: string | null;
      readonly code: string;
      readonly tokens: readonly ValdiCodeToken[];
    }
  | {
      readonly kind: "blockquote";
      readonly key: string;
      readonly blocks: readonly ValdiDocBlock[];
    }
  | {
      readonly kind: "list";
      readonly key: string;
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly ValdiListItemModel[];
    }
  | {
      readonly kind: "table";
      readonly key: string;
      readonly align: readonly ("left" | "center" | "right" | null)[];
      readonly header: readonly (readonly ValdiRichSpan[])[];
      readonly rows: readonly (readonly (readonly ValdiRichSpan[])[])[];
      readonly markdownSource: string;
    }
  | {
      readonly kind: "image";
      readonly key: string;
      readonly src: string;
      readonly alt: string;
      readonly title: string | null;
    }
  | {
      readonly kind: "divider";
      readonly key: string;
    }
  | {
      readonly kind: "embed";
      readonly key: string;
      readonly embedKind: "math" | "mermaid" | "directive";
      readonly slotName: string;
      readonly rawSource: string;
      readonly label?: string;
    };

export interface ValdiMentionDecoration {
  readonly start: number;
  readonly end: number;
  readonly actorId?: string;
  readonly isSelf?: boolean;
}

export interface ValdiDocumentProjectionOptions {
  readonly slotPrefix?: string;
  readonly mentionDecorations?: readonly ValdiMentionDecoration[];
  readonly session?: ChatDocumentStreamingSession;
}

const MAX_SYNTAX_HIGHLIGHT_CHARS = 32_000;

const HASH_COMMENT_LANGS = new Set([
  "py",
  "python",
  "sh",
  "bash",
  "zsh",
  "shell",
  "yaml",
  "yml",
  "toml",
  "rb",
  "ruby",
  "dockerfile",
  "makefile",
  "r",
]);

const CODE_TOKEN_RE =
  /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(const|let|var|function|return|async|await|import|export|from|default|class|extends|implements|interface|type|enum|namespace|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|new|typeof|instanceof|in|of|void|readonly|private|protected|public|static|def|elif|except|lambda|pass|raise|with|yield|fn|pub|mut|struct|impl|trait|match|use|crate|mod|where|package|func|go|defer|chan|select|true|false|null|undefined|None|True|False)\b|\b(0x[\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b|\b([A-Z][A-Za-z0-9_]*)\b/gu;

const HASH_CODE_TOKEN_RE =
  /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\b(def|class|return|async|await|import|from|as|if|elif|else|for|while|break|continue|try|except|finally|raise|with|yield|lambda|pass|in|is|not|and|or|True|False|None|export|local|readonly|fi|then|do|done|esac|case)\b|\b(0x[\da-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Z][A-Za-z0-9_]*)\b/gu;

function pushMergedCodeToken(out: ValdiCodeToken[], text: string, role: ValdiCodeTokenRole): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.role === role) {
    out[out.length - 1] = { text: last.text + text, role };
  } else {
    out.push({ text, role });
  }
}

export function tokenizeCodeForValdi(code: string, language: string | null): readonly ValdiCodeToken[] {
  if (!code) return [];
  const lang = language?.trim().toLowerCase() ?? "";
  if (lang === "diff" || lang === "patch") {
    const out: ValdiCodeToken[] = [];
    const lines = code.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const suffix = i < lines.length - 1 ? "\n" : "";
      const role: ValdiCodeTokenRole =
        line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@") || line.startsWith("diff ")
          ? "diff-meta"
          : line.startsWith("+")
            ? "diff-add"
            : line.startsWith("-")
              ? "diff-del"
              : "plain";
      pushMergedCodeToken(out, line + suffix, role);
    }
    return out;
  }

  if (code.length > MAX_SYNTAX_HIGHLIGHT_CHARS || lang === "text" || lang === "plaintext" || lang === "txt") {
    return [{ text: code, role: "plain" }];
  }

  const re = HASH_COMMENT_LANGS.has(lang) ? HASH_CODE_TOKEN_RE : CODE_TOKEN_RE;
  re.lastIndex = 0;
  const out: ValdiCodeToken[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(code)) !== null) {
    if (match.index > cursor) {
      pushMergedCodeToken(out, code.slice(cursor, match.index), "plain");
    }
    const tokenText = match[0];
    const role: ValdiCodeTokenRole = match[1]
      ? "comment"
      : match[2]
        ? "string"
        : match[3]
          ? "keyword"
          : match[4]
            ? "number"
            : match[5]
              ? "type"
              : "plain";
    pushMergedCodeToken(out, tokenText, role);
    cursor = match.index + tokenText.length;
  }
  if (cursor < code.length) {
    pushMergedCodeToken(out, code.slice(cursor), "plain");
  }
  return out;
}

interface InlineStyleContext {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly strikethrough?: boolean;
  readonly linkHref?: string;
}

function pushRichSpan(out: ValdiRichSpan[], span: ValdiRichSpan): void {
  if (!span.text) return;
  const prev = out[out.length - 1];
  if (
    prev &&
    Boolean(prev.bold) === Boolean(span.bold) &&
    Boolean(prev.italic) === Boolean(span.italic) &&
    Boolean(prev.strikethrough) === Boolean(span.strikethrough) &&
    Boolean(prev.code) === Boolean(span.code) &&
    prev.linkHref === span.linkHref &&
    prev.referencePath === span.referencePath &&
    prev.referenceKind === span.referenceKind &&
    prev.mentionActorId === span.mentionActorId &&
    Boolean(prev.mentionSelf) === Boolean(span.mentionSelf) &&
    prev.colorSwatch === span.colorSwatch
  ) {
    out[out.length - 1] = { ...prev, text: prev.text + span.text };
    return;
  }
  out.push(span);
}

function collectInlineSpans(
  nodes: readonly ChatDocumentNode[],
  ctx: InlineStyleContext,
  mentions: readonly ValdiMentionDecoration[] | undefined,
  out: ValdiRichSpan[],
): void {
  for (const node of nodes) {
    switch (node.kind) {
      case "text": {
        const range = node.literalSourceRange;
        const matchedMention =
          range && mentions
            ? mentions.find((m) => m.start === range.start && m.end === range.end)
            : undefined;
        pushRichSpan(out, {
          text: node.text,
          ...(ctx.bold ? { bold: true } : {}),
          ...(ctx.italic ? { italic: true } : {}),
          ...(ctx.strikethrough ? { strikethrough: true } : {}),
          ...(ctx.linkHref ? { linkHref: ctx.linkHref } : {}),
          ...(matchedMention
            ? {
                mentionActorId: matchedMention.actorId ?? node.text,
                ...(matchedMention.isSelf ? { mentionSelf: true } : {}),
              }
            : {}),
        });
        break;
      }
      case "strong":
        collectInlineSpans(node.children, { ...ctx, bold: true }, mentions, out);
        break;
      case "emphasis":
        collectInlineSpans(node.children, { ...ctx, italic: true }, mentions, out);
        break;
      case "delete":
        collectInlineSpans(node.children, { ...ctx, strikethrough: true }, mentions, out);
        break;
      case "link":
        collectInlineSpans(node.children, { ...ctx, linkHref: node.href }, mentions, out);
        break;
      case "inline-code":
        pushRichSpan(out, {
          text: node.code,
          code: true,
          ...(ctx.bold ? { bold: true } : {}),
          ...(ctx.linkHref ? { linkHref: ctx.linkHref } : {}),
        });
        break;
      case "reference":
        pushRichSpan(out, {
          text: node.text,
          referenceKind: node.referenceKind,
          referencePath: node.referenceKind === "workspace-file" ? node.text.replace(/^@/, "") : undefined,
          ...(ctx.bold ? { bold: true } : {}),
        });
        break;
      case "color-swatch":
        pushRichSpan(out, {
          text: node.text,
          code: true,
          colorSwatch: node.color,
        });
        break;
      case "line-break":
        pushRichSpan(out, { text: "\n" });
        break;
      case "math":
        pushRichSpan(out, { text: node.source, code: true });
        break;
      case "image":
        pushRichSpan(out, {
          text: node.alt ? `[${node.alt}]` : node.src,
          linkHref: node.src,
        });
        break;
      case "root-fragment":
      case "paragraph":
      case "heading":
      case "blockquote":
        collectInlineSpans(node.children, ctx, mentions, out);
        break;
      case "unknown":
      case "directive":
        pushRichSpan(out, { text: node.raw });
        break;
      default:
        break;
    }
  }
}

interface CachedValdiNodeProjection {
  readonly slotPrefix: string;
  readonly blocks: readonly ValdiDocBlock[];
}

interface CachedSessionNodeProjection {
  readonly slotPrefix: string;
  readonly signature: string;
  readonly blocks: readonly ValdiDocBlock[];
}

/**
 * Two-tier incremental projection cache:
 * 1) `valdiNodeProjectionCache` (`WeakMap<ChatDocumentNode, ...>`) gives O(1) lookup
 *    when `ChatDocumentCompiler.prefixCache` preserves exact AST node references.
 * 2) `valdiSessionProjectionCache` (`WeakMap<ChatDocumentStreamingSession, Map<stableKey, ...>>`)
 *    preserves exact `ValdiDocBlock` references (`===`) and skips `tokenizeCodeForValdi`
 *    even when `{` or `[` in code fences / links bypasses `ChatDocumentCompiler.prefixCache`.
 */
const valdiNodeProjectionCache = new WeakMap<ChatDocumentNode, CachedValdiNodeProjection>();
const valdiSessionProjectionCache = new WeakMap<
  ChatDocumentStreamingSession,
  Map<string, CachedSessionNodeProjection>
>();

function computeValdiNodeSignature(node: ChatDocumentNode): string {
  switch (node.kind) {
    case "code-fence":
      return `cf:${node.language ?? ""}\0${node.code}`;
    case "text":
      return `t:${node.text}`;
    case "inline-code":
      return `ic:${node.code}`;
    case "strong":
    case "emphasis":
    case "delete":
    case "paragraph":
    case "blockquote":
    case "root-fragment":
      return `${node.kind}(${node.children.map(computeValdiNodeSignature).join("\x01")})`;
    case "heading":
      return `h${node.depth}(${node.children.map(computeValdiNodeSignature).join("\x01")})`;
    case "link":
      return `l:${node.href}\0(${node.children.map(computeValdiNodeSignature).join("\x01")})`;
    case "reference":
      return `r:${node.referenceKind}:${node.text}`;
    case "color-swatch":
      return `sw:${node.color}:${node.text}`;
    case "line-break":
      return "br";
    case "image":
      return `img:${node.src}\0${node.alt}\0${node.title ?? ""}`;
    case "horizontal-rule":
      return "hr";
    case "math":
      return `m:${node.display ? 1 : 0}:${node.source}`;
    case "directive":
      return `d:${node.name}\0${node.raw}`;
    case "list":
      return `lst:${node.ordered ? 1 : 0}:${node.start ?? 1}(${node.children.map(computeValdiNodeSignature).join("\x01")})`;
    case "list-item":
      return `li:${String(node.checked)}(${node.children.map(computeValdiNodeSignature).join("\x01")})`;
    case "table":
      return `tbl:${node.markdownSource}`;
    case "unknown":
      return `u:${node.raw}`;
  }
}

export function projectChatDocumentToValdiBlocks(
  nodes: readonly ChatDocumentNode[],
  options: ValdiDocumentProjectionOptions = {},
): readonly ValdiDocBlock[] {
  const slotPrefix = options.slotPrefix ?? "doc";
  const mentions = options.mentionDecorations;
  const session = options.session;
  const canCacheByNode = !mentions || mentions.length === 0;
  let sessionMap = session && canCacheByNode ? valdiSessionProjectionCache.get(session) : undefined;
  if (session && canCacheByNode && !sessionMap) {
    sessionMap = new Map();
    valdiSessionProjectionCache.set(session, sessionMap);
  }
  const blocks: ValdiDocBlock[] = [];
  let fallbackCounter = 0;

  const projectNodeList = (
    list: readonly ChatDocumentNode[],
    target: ValdiDocBlock[],
    fallbackScopePrefix: string,
  ): void => {
    let localFallbackIndex = 0;
    const keyFor = (node: ChatDocumentNode): string =>
      node.stableKey && node.stableKey.length > 0
        ? node.stableKey
        : `${fallbackScopePrefix}${node.kind}-${++localFallbackIndex}`;

    const visitBlockNodes = (innerList: readonly ChatDocumentNode[], innerTarget: ValdiDocBlock[]): void => {
      for (const node of innerList) {
        const key = keyFor(node);
        switch (node.kind) {
          case "root-fragment":
            visitBlockNodes(node.children, innerTarget);
            break;
          case "paragraph": {
            // Single standalone image inside a paragraph renders as a dedicated Valdi image block.
            if (node.children.length === 1 && node.children[0]?.kind === "image") {
              const img = node.children[0];
              innerTarget.push({
                kind: "image",
                key: keyFor(img),
                src: img.src,
                alt: img.alt,
                title: img.title,
              });
              break;
            }
            const spans: ValdiRichSpan[] = [];
            collectInlineSpans(node.children, {}, mentions, spans);
            if (spans.length > 0) {
              innerTarget.push({ kind: "paragraph", key, spans });
            }
            break;
          }
          case "heading": {
            const spans: ValdiRichSpan[] = [];
            collectInlineSpans(node.children, { bold: true }, mentions, spans);
            innerTarget.push({ kind: "heading", key, depth: node.depth, spans });
            break;
          }
          case "code-fence": {
            const lang = node.language?.trim().toLowerCase() ?? null;
            if (lang === "mermaid") {
              innerTarget.push({
                kind: "embed",
                key,
                embedKind: "mermaid",
                slotName: `${slotPrefix}-embed-${key}`,
                rawSource: node.code,
                label: "Mermaid",
              });
            } else {
              innerTarget.push({
                kind: "code-fence",
                key,
                language: node.language,
                code: node.code,
                tokens: tokenizeCodeForValdi(node.code, node.language),
              });
            }
            break;
          }
          case "blockquote": {
            const inner: ValdiDocBlock[] = [];
            visitBlockNodes(node.children, inner);
            if (inner.length > 0) {
              innerTarget.push({ kind: "blockquote", key, blocks: inner });
            }
            break;
          }
          case "list": {
            const items: ValdiListItemModel[] = node.children
              .filter((child): child is Extract<ChatDocumentNode, { kind: "list-item" }> => child.kind === "list-item")
              .map((item) => {
                const itemBlocks: ValdiDocBlock[] = [];
                visitBlockNodes(item.children, itemBlocks);
                return {
                  key: keyFor(item),
                  checked: item.checked,
                  blocks: itemBlocks,
                };
              });
            if (items.length > 0) {
              innerTarget.push({
                kind: "list",
                key,
                ordered: node.ordered,
                start: node.start ?? 1,
                items,
              });
            }
            break;
          }
          case "table": {
            const header = node.header.map((cell) => {
              const spans: ValdiRichSpan[] = [];
              collectInlineSpans(cell, { bold: true }, mentions, spans);
              return spans;
            });
            const rows = node.rows.map((row) =>
              row.map((cell) => {
                const spans: ValdiRichSpan[] = [];
                collectInlineSpans(cell, {}, mentions, spans);
                return spans;
              }),
            );
            innerTarget.push({
              kind: "table",
              key,
              align: node.align,
              header,
              rows,
              markdownSource: node.markdownSource,
            });
            break;
          }
          case "image":
            innerTarget.push({
              kind: "image",
              key,
              src: node.src,
              alt: node.alt,
              title: node.title,
            });
            break;
          case "horizontal-rule":
            innerTarget.push({ kind: "divider", key });
            break;
          case "math":
            if (node.display) {
              innerTarget.push({
                kind: "embed",
                key,
                embedKind: "math",
                slotName: `${slotPrefix}-embed-${key}`,
                rawSource: node.source,
                label: "Math",
              });
            } else {
              innerTarget.push({
                kind: "paragraph",
                key,
                spans: [{ text: node.source, code: true }],
              });
            }
            break;
          case "directive":
            innerTarget.push({
              kind: "embed",
              key,
              embedKind: "directive",
              slotName: `${slotPrefix}-embed-${key}`,
              rawSource: node.raw,
              label: node.name,
            });
            break;
          default: {
            const spans: ValdiRichSpan[] = [];
            collectInlineSpans([node], {}, mentions, spans);
            if (spans.length > 0) {
              innerTarget.push({ kind: "paragraph", key, spans });
            }
            break;
          }
        }
      }
    };

    visitBlockNodes(list, target);
  };

  if (!canCacheByNode) {
    projectNodeList(nodes, blocks, "");
    return blocks;
  }

  for (const node of nodes) {
    if (node.kind !== "root-fragment" && node.stableKey && node.stableKey.length > 0) {
      const cachedByRef = valdiNodeProjectionCache.get(node);
      if (cachedByRef && cachedByRef.slotPrefix === slotPrefix) {
        blocks.push(...cachedByRef.blocks);
        continue;
      }
      const signature = sessionMap ? computeValdiNodeSignature(node) : null;
      if (sessionMap && signature !== null) {
        const cachedByKey = sessionMap.get(node.stableKey);
        if (cachedByKey && cachedByKey.slotPrefix === slotPrefix && cachedByKey.signature === signature) {
          valdiNodeProjectionCache.set(node, { slotPrefix, blocks: cachedByKey.blocks });
          blocks.push(...cachedByKey.blocks);
          continue;
        }
      }
      const nodeBlocks: ValdiDocBlock[] = [];
      projectNodeList([node], nodeBlocks, `${node.stableKey}:`);
      valdiNodeProjectionCache.set(node, { slotPrefix, blocks: nodeBlocks });
      if (sessionMap && signature !== null) {
        sessionMap.set(node.stableKey, { slotPrefix, signature, blocks: nodeBlocks });
      }
      blocks.push(...nodeBlocks);
    } else {
      projectNodeList([node], blocks, `top-${++fallbackCounter}:`);
    }
  }
  return blocks;
}

const sharedValdiDocCompiler = new ChatDocumentCompiler();

export function compileMarkdownToValdiBlocks(
  source: string,
  options: ChatDocumentCompilerOptions & ValdiDocumentProjectionOptions = {},
): readonly ValdiDocBlock[] {
  if (!source) return [];
  const { slotPrefix, mentionDecorations, session, ...compilerOptions } = options;
  if (session) {
    const candidate = session.compile(source, compilerOptions);
    candidate.commit();
    return projectChatDocumentToValdiBlocks(candidate.snapshot.nodes, {
      slotPrefix,
      mentionDecorations,
      session,
    });
  }
  const parsed = sharedValdiDocCompiler.compile(source, compilerOptions);
  return projectChatDocumentToValdiBlocks(parsed.nodes, {
    slotPrefix,
    mentionDecorations,
  });
}
