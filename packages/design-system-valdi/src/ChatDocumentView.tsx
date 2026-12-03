import { Component } from "valdi_core/src/Component";
import {
  systemBoldFont,
  systemBoldItalicFont,
  systemFont,
  systemItalicFont,
  systemMediumFont,
  systemSemiboldFont,
} from "valdi_core/src/SystemFont";
import { AttributedTextBuilder, type AttributedText } from "valdi_core/src/utils/AttributedTextBuilder";
import { triggerHaptic } from "./haptics";
import { Icon } from "./Icon";
import type { ValdiEmbeddedCapabilityRequest } from "./presenters/ValdiHostPorts";
import { themeColors, themeMetrics, type ColorTokens } from "./tokens";

export type ChatValdiCodeTokenRole =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "function"
  | "property"
  | "operator"
  | "diff-add"
  | "diff-del"
  | "diff-meta";

export interface ChatValdiCodeToken {
  readonly text: string;
  readonly role: ChatValdiCodeTokenRole;
}

export interface ChatValdiRichSpan {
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

export interface ChatValdiListItem {
  readonly key: string;
  readonly checked: boolean | null;
  readonly blocks: readonly ChatValdiDocBlock[];
}

export type ChatValdiDocBlock =
  | {
      readonly kind: "paragraph";
      readonly key: string;
      readonly spans: readonly ChatValdiRichSpan[];
    }
  | {
      readonly kind: "heading";
      readonly key: string;
      readonly depth: 1 | 2 | 3 | 4 | 5 | 6;
      readonly spans: readonly ChatValdiRichSpan[];
    }
  | {
      readonly kind: "code-fence";
      readonly key: string;
      readonly language: string | null;
      readonly code: string;
      readonly tokens: readonly ChatValdiCodeToken[];
    }
  | {
      readonly kind: "blockquote";
      readonly key: string;
      readonly blocks: readonly ChatValdiDocBlock[];
    }
  | {
      readonly kind: "list";
      readonly key: string;
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly ChatValdiListItem[];
    }
  | {
      readonly kind: "table";
      readonly key: string;
      readonly align: readonly ("left" | "center" | "right" | null)[];
      readonly header: readonly (readonly ChatValdiRichSpan[])[];
      readonly rows: readonly (readonly (readonly ChatValdiRichSpan[])[])[];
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

export interface ChatValdiReplyQuote {
  readonly author: string;
  readonly preview: string;
}

export interface ChatValdiMediaItem {
  readonly id: string;
  readonly src: string | null;
  readonly alt: string;
  readonly loading?: boolean;
}

export interface ChatValdiAttachmentChip {
  readonly id: string;
  readonly kind: "file" | "context" | "comment" | "mcp";
  readonly label: string;
  readonly detail?: string;
  readonly target?: string | null;
}

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

export function chatDocTypography(touch?: boolean, baseSizeOverride?: number) {
  const m = themeMetrics(touch);
  const scales = m.typographyScales;
  const base = baseSizeOverride ?? scales.chat.sizePx;
  const codeSize = baseSizeOverride ? Math.max(12, baseSizeOverride - 1.5) : scales.code.sizePx;
  const fonts = {
    body: systemFont(base),
    medium: systemMediumFont(base),
    bold: systemSemiboldFont(base),
    italic: systemItalicFont(base),
    boldItalic: systemBoldItalicFont(base),
    code: systemFont(codeSize),
    codeBold: systemMediumFont(codeSize),
    h1: systemBoldFont(baseSizeOverride ? base + 6 : scales.headingOne.sizePx),
    h2: systemSemiboldFont(baseSizeOverride ? base + 4 : scales.headingTwo.sizePx),
    h3: systemSemiboldFont(baseSizeOverride ? base + 2 : scales.headingThree.sizePx),
    h4: systemSemiboldFont(baseSizeOverride ? base + 0.5 : scales.headingSmall.sizePx),
    meta: m.fonts.caption,
    control: m.fonts.controlCompact,
  };
  return {
    bodyLinePx: baseSizeOverride ? Math.round(base * 1.55) : scales.chat.linePx,
    codeLineHeight: baseSizeOverride ? Math.round(codeSize * 1.5) : scales.code.linePx,
    fonts,
    resolveSpanFont(span: ChatValdiRichSpan, headingDepth?: 1 | 2 | 3 | 4 | 5 | 6): string {
      if (headingDepth) {
        return headingDepth === 1
          ? fonts.h1
          : headingDepth === 2
            ? fonts.h2
            : headingDepth === 3
              ? fonts.h3
              : fonts.h4;
      }
      if (span.bold && span.italic) return fonts.boldItalic;
      if (span.bold) return fonts.bold;
      if (span.italic) return fonts.italic;
      return fonts.body;
    },
  };
}

export interface RichTextActionHandlers {
  readonly onOpenLink?: (href: string) => void;
  readonly onOpenReference?: (path: string) => void;
  readonly onPressMention?: (actorId: string) => void;
}

export function buildValdiRichAttributedText(
  spans: readonly ChatValdiRichSpan[],
  c: ColorTokens,
  touch?: boolean,
  headingDepth?: 1 | 2 | 3 | 4 | 5 | 6,
  handlers?: RichTextActionHandlers,
  baseSizeOverride?: number,
): string | AttributedText {
  if (spans.length === 0) return "";
  if (
    spans.length === 1 &&
    !headingDepth &&
    !spans[0]!.bold &&
    !spans[0]!.italic &&
    !spans[0]!.strikethrough &&
    !spans[0]!.code &&
    !spans[0]!.linkHref &&
    !spans[0]!.referenceKind &&
    !spans[0]!.mentionActorId &&
    !spans[0]!.colorSwatch
  ) {
    return spans[0]!.text;
  }

  const tokens = chatDocTypography(touch, baseSizeOverride);
  const builder = new AttributedTextBuilder();

  for (const span of spans) {
    if (!span.text) continue;

    if (span.mentionActorId) {
      const actorId = span.mentionActorId;
      builder.append(span.text, {
        font: tokens.fonts.medium,
        color: span.mentionSelf ? c.accentForeground : c.accent,
        backgroundColor: span.mentionSelf ? c.accent : c.accentSoft,
        backgroundPadding: { top: 1, bottom: 1, left: 5, right: 5 },
        backgroundBorderRadius: 6,
        ...(handlers?.onPressMention
          ? {
              onTap: () => {
                triggerHaptic("selection");
                handlers.onPressMention?.(actorId);
              },
            }
          : {}),
      });
      continue;
    }

    if (span.referenceKind) {
      const isSkill = span.referenceKind === "variable" && span.text.startsWith("$");
      const refPath = span.referencePath;
      builder.append(span.text, {
        font: tokens.fonts.codeBold,
        color: isSkill ? c.skill : c.accent,
        backgroundColor: isSkill ? c.skillSurface : c.accentSoft,
        backgroundPadding: { top: 1, bottom: 1, left: 5, right: 5 },
        backgroundBorderRadius: 6,
        ...(refPath && handlers?.onOpenReference
          ? {
              onTap: () => {
                triggerHaptic("selection");
                handlers.onOpenReference?.(refPath);
              },
            }
          : {}),
      });
      continue;
    }

    if (span.code) {
      const href = span.linkHref;
      builder.append(span.text, {
        font: tokens.fonts.code,
        color: href ? c.accent : c.ink,
        backgroundColor: c.trackSubtle,
        backgroundPadding: { top: 1, bottom: 1, left: 5, right: 5 },
        backgroundBorderRadius: 5,
        ...(href && handlers?.onOpenLink
          ? {
              onTap: () => {
                triggerHaptic("selection");
                handlers.onOpenLink?.(href);
              },
            }
          : {}),
      });
      continue;
    }

    const href = span.linkHref;
    builder.append(span.text, {
      font: tokens.resolveSpanFont(span, headingDepth),
      color: href ? c.accent : span.strikethrough ? c.muted : c.ink,
      ...(href
        ? { textDecoration: "underline" as const }
        : span.strikethrough
          ? { textDecoration: "strikethrough" as const }
          : {}),
      ...(href && handlers?.onOpenLink
        ? {
            onTap: () => {
              triggerHaptic("selection");
              handlers.onOpenLink?.(href);
            },
          }
        : {}),
    });
  }

  return builder.build();
}

export function buildValdiCodeAttributedText(
  codeTokens: readonly ChatValdiCodeToken[],
  fallbackCode: string,
  c: ColorTokens,
  touch?: boolean,
): string | AttributedText {
  if (codeTokens.length === 0) return fallbackCode;
  if (codeTokens.length === 1 && codeTokens[0]!.role === "plain") {
    return codeTokens[0]!.text;
  }
  const tokens = chatDocTypography(touch);
  const builder = new AttributedTextBuilder();
  for (const tok of codeTokens) {
    if (!tok.text) continue;
    const color =
      tok.role === "keyword"
        ? c.skill
        : tok.role === "function"
          ? c.accent
          : tok.role === "property"
            ? c.info
            : tok.role === "string"
              ? c.success
              : tok.role === "comment"
                ? c.disabled
                : tok.role === "number"
                  ? c.warning
                  : tok.role === "type"
                    ? c.info
                    : tok.role === "operator"
                      ? c.muted
                      : tok.role === "diff-add"
                        ? c.success
                        : tok.role === "diff-del"
                          ? c.danger
                          : tok.role === "diff-meta"
                            ? c.accent
                            : c.ink;
    builder.append(tok.text, {
      font:
        tok.role === "keyword" || tok.role === "diff-meta" || tok.role === "property"
          ? tokens.fonts.codeBold
          : tokens.fonts.code,
      color,
    });
  }
  return builder.build();
}

export type ChatCodeBlockViewProps = {
  readonly blockKey: string;
  readonly language: string | null;
  readonly code: string;
  readonly tokens: readonly ChatValdiCodeToken[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly streaming?: boolean;
  readonly copied?: boolean;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly onCopy?: (text: string, key: string) => void;
};

export class ChatCodeBlockView extends Component<ChatCodeBlockViewProps> {
  onRender(): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);
    const langTitle = vm.language?.trim() || "code";

    <view
      class={vm.streaming ? "oc-chat-block oc-chat-code-fence oc-stream-block" : "oc-chat-block oc-chat-code-fence"}
      width="100%"
      borderRadius={12}
      backgroundColor={c.recessed}
      borderWidth={0.5}
      borderColor={c.border}
      slowClipping={true}
      accessibilityId={`oc-code-fence-${vm.blockKey}`}
    >
      <view
        class="oc-code-fence-header"
        flexDirection="row"
        alignItems="center"
        justifyContent="space-between"
        paddingLeft={12}
        paddingRight={8}
        paddingTop={5}
        paddingBottom={5}
        borderColor={c.border}
        backgroundColor={c.trackSoft}
      >
        <label class="oc-mono" value={langTitle} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} />
        {vm.onCopy && (
          <view
            class="oc-ghost-button"
            accessibilityId={`oc-copy-code-${vm.blockKey}`}
            accessibilityLabel={vm.copied ? vm.copiedLabel : vm.copyLabel}
            accessibilityCategory="button"
            onTap={() => {
              triggerHaptic("selection");
              vm.onCopy?.(vm.code, vm.blockKey);
            }}
            flexDirection="row"
            alignItems="center"
            gap={4}
            paddingLeft={8}
            paddingRight={8}
            minHeight={24}
            borderRadius={6}
          >
            <Icon name={vm.copied ? "check" : "copy"} size={13.5} color={vm.copied ? c.success : c.muted} />
            <label
              value={vm.copied ? (vm.copiedLabel ?? "Copied") : (vm.copyLabel ?? "Copy")}
              font={tokens.fonts.meta}
              color={vm.copied ? c.success : c.muted}
            />
          </view>
        )}
      </view>
      <view width="100%" height={0.5} backgroundColor={c.border} />
      <scroll horizontal={true} showsHorizontalScrollIndicator={true} width="100%">
        <view paddingLeft={12} paddingRight={12} paddingTop={10} paddingBottom={10}>
          <label
            class="oc-mono oc-code-pre oc-chat-code-body"
            value={buildValdiCodeAttributedText(vm.tokens, vm.code, c, vm.touch)}
            font={tokens.fonts.code}
            lineHeightAbsolute={tokens.codeLineHeight}
            color={c.ink}
            numberOfLines={0}
            selectable={true}
          />
        </view>
      </scroll>
    </view>;
  }
}

export type ChatQuoteCardViewProps = {
  readonly author?: string;
  readonly preview?: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly onPress?: () => void;
};

export class ChatQuoteCardView extends Component<ChatQuoteCardViewProps> {
  onRender(): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);

    <view
      flexDirection="row"
      alignItems="stretch"
      gap={8}
      paddingTop={5}
      paddingBottom={5}
      paddingLeft={8}
      paddingRight={10}
      borderRadius={8}
      backgroundColor={c.trackSoft}
      accessibilityCategory={vm.onPress ? "button" : undefined}
      onTap={vm.onPress}
    >
      <view width={3} borderRadius={2} backgroundColor={c.accent} />
      <view flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} gap={1}>
        {vm.author && <label value={vm.author} font={tokens.fonts.control} color={c.accent} numberOfLines={1} />}
        {vm.preview && <label value={vm.preview} font={tokens.fonts.meta} color={c.muted} numberOfLines={2} />}
      </view>
    </view>;
  }
}

export type ChatMediaGridViewProps = {
  readonly items: readonly ChatValdiMediaItem[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly onOpenMedia?: (id: string) => void;
};

export class ChatMediaGridView extends Component<ChatMediaGridViewProps> {
  onRender(): void {
    const vm = this.viewModel;
    if (vm.items.length === 0) return;
    const c = themeColors(Boolean(vm.dark));
    const single = vm.items.length === 1;
    const thumbSize = single ? (vm.touch ? 210 : 240) : vm.touch ? 104 : 116;

    <view flexDirection="row" flexWrap="wrap" gap={6}>
      {vm.items.forEach((item) => {
        <view
          key={item.id}
          width={thumbSize}
          height={single ? Math.round(thumbSize * 0.72) : thumbSize}
          borderRadius={12}
          backgroundColor={c.recessed}
          borderWidth={0.5}
          borderColor={c.border}
          alignItems="center"
          justifyContent="center"
          slowClipping={true}
          accessibilityId={`oc-chat-media-${item.id}`}
          accessibilityLabel={item.alt}
          accessibilityCategory={vm.onOpenMedia ? "button" : undefined}
          onTap={
            vm.onOpenMedia
              ? () => {
                  triggerHaptic("light");
                  vm.onOpenMedia?.(item.id);
                }
              : undefined
          }
        >
          {item.src ? (
            <image src={item.src} width="100%" height="100%" objectFit="cover" borderRadius={12} />
          ) : item.loading ? (
            <view class="oc-spin-ring">
              <Icon name="spinner" size={18} color={c.muted} />
            </view>
          ) : (
            <Icon name="image" size={22} color={c.muted} />
          )}
        </view>;
      })}
    </view>;
  }
}

export type ChatAttachmentChipsViewProps = {
  readonly items: readonly ChatValdiAttachmentChip[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly onOpenAttachment?: (id: string, target?: string | null) => void;
};

export class ChatAttachmentChipsView extends Component<ChatAttachmentChipsViewProps> {
  onRender(): void {
    const vm = this.viewModel;
    if (vm.items.length === 0) return;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch);

    <view flexDirection="row" flexWrap="wrap" gap={6}>
      {vm.items.forEach((att) => {
        const clickable = Boolean(vm.onOpenAttachment && (att.target || att.kind === "file"));
        <view
          key={att.id}
          class={clickable ? "oc-ghost-button" : undefined}
          flexDirection="row"
          alignItems="center"
          gap={5}
          paddingTop={4}
          paddingBottom={4}
          paddingLeft={8}
          paddingRight={9}
          borderRadius={8}
          backgroundColor={c.trackSoft}
          borderWidth={0.5}
          borderColor={c.border}
          accessibilityId={`oc-chat-att-${att.id}`}
          accessibilityLabel={att.label}
          accessibilityCategory={clickable ? "button" : undefined}
          onTap={
            clickable
              ? () => {
                  triggerHaptic("selection");
                  vm.onOpenAttachment?.(att.id, att.target);
                }
              : undefined
          }
        >
          <Icon
            name={att.kind === "file" ? "file" : att.kind === "mcp" ? "puzzle" : "at"}
            size={13}
            color={att.kind === "context" && att.label.startsWith("$") ? c.skill : c.muted}
          />
          <label value={att.label} font={tokens.fonts.meta} color={c.ink} numberOfLines={1} maxWidth={220} />
          {att.detail && (
            <label value={att.detail} font={tokens.fonts.meta} color={c.muted} numberOfLines={1} maxWidth={140} />
          )}
        </view>;
      })}
    </view>;
  }
}

const LATEX_SYMBOLS: Readonly<Record<string, string>> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Delta: "Δ",
  Gamma: "Γ",
  Lambda: "Λ",
  Omega: "Ω",
  Phi: "Φ",
  Pi: "Π",
  Psi: "Ψ",
  Sigma: "Σ",
  Theta: "Θ",
  times: "×",
  div: "÷",
  cdot: "·",
  pm: "±",
  mp: "∓",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  cup: "∪",
  cap: "∩",
  emptyset: "∅",
  forall: "∀",
  exists: "∃",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  sum: "∑",
  prod: "∏",
  int: "∫",
  sqrt: "√",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  leftrightarrow: "↔",
  Leftrightarrow: "⇔",
  iff: "⇔",
  dots: "…",
  ldots: "…",
  cdots: "⋯",
};

const SUPERSCRIPT_CHARS: Readonly<Record<string, string>> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
};

const SUBSCRIPT_CHARS: Readonly<Record<string, string>> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  n: "ₙ",
  m: "ₘ",
};

function formatLatexForNativeFallback(raw: string): string {
  let s = raw
    .trim()
    .replace(/^\$\$|\$\$$/g, "")
    .replace(/^\\\[|\\\]$/g, "")
    .replace(/^\\\(|\\\)$/g, "")
    .trim();
  s = s.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}/g, "$1");
  s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, num: string, den: string) => {
    const n = num.trim();
    const d = den.trim();
    const wrapN = n.length > 1 && /[+\-\s]/.test(n) ? `(${n})` : n;
    const wrapD = d.length > 1 && /[+\-\s*/]/.test(d) ? `(${d})` : d;
    return `${wrapN}/${wrapD}`;
  });
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, (_m, inner: string) =>
    inner.trim().length === 1 ? `√${inner.trim()}` : `√(${inner.trim()})`,
  );
  s = s.replace(/\\(?:left|right)([()[\]|.])/g, (_m, delim: string) => (delim === "." ? "" : delim));
  s = s.replace(/\\([A-Za-z]+)/g, (full, cmd: string) => LATEX_SYMBOLS[cmd] ?? full);
  s = s.replace(/\^\{([^{}]+)\}|\^([0-9n+-])/g, (full, braced?: string, single?: string) => {
    const content = braced ?? single ?? "";
    let mapped = "";
    for (const ch of content) {
      const sup = SUPERSCRIPT_CHARS[ch];
      if (!sup) return `^(${content})`;
      mapped += sup;
    }
    return mapped || full;
  });
  s = s.replace(/_\{([^{}]+)\}|_([0-9ijknm+-])/g, (full, braced?: string, single?: string) => {
    const content = braced ?? single ?? "";
    let mapped = "";
    for (const ch of content) {
      const sub = SUBSCRIPT_CHARS[ch];
      if (!sub) return `_${content}`;
      mapped += sub;
    }
    return mapped || full;
  });
  return s.replace(/\\[,;:!]/g, " ").replace(/[{}]/g, "");
}

function measureSpansVisualChars(spans: readonly ChatValdiRichSpan[]): number {
  let maxLine = 0;
  let current = 0;
  for (const span of spans) {
    for (const ch of span.text) {
      if (ch === "\n") {
        if (current > maxLine) maxLine = current;
        current = 0;
      } else {
        const code = ch.codePointAt(0) ?? 0;
        current += code > 0x2e7f ? 1.8 : 1;
      }
    }
  }
  return Math.max(maxLine, current);
}

function computeTableColumnMetrics(
  header: readonly (readonly ChatValdiRichSpan[])[],
  rows: readonly (readonly (readonly ChatValdiRichSpan[])[])[],
): readonly { readonly minWidth: number; readonly flexGrow: number }[] {
  const colCount = Math.max(
    header.length,
    ...rows.slice(0, 24).map((r) => r.length),
  );
  if (colCount === 0) return [];
  const sampleRows = rows.slice(0, 24);
  const metrics: { readonly minWidth: number; readonly flexGrow: number }[] = [];

  for (let col = 0; col < colCount; col += 1) {
    const headerLen = header[col] ? measureSpansVisualChars(header[col]!) : 0;
    let maxCellLen = headerLen;
    let sumCellLen = headerLen;
    let count = 1;
    for (const row of sampleRows) {
      const cell = row[col];
      if (!cell) continue;
      const len = measureSpansVisualChars(cell);
      if (len > maxCellLen) maxCellLen = len;
      sumCellLen += len;
      count += 1;
    }
    const avgLen = sumCellLen / count;
    const effectiveChars = Math.min(48, Math.max(headerLen + 1, avgLen * 0.65 + Math.min(maxCellLen, 42) * 0.35));
    const minWidth = Math.round(Math.max(64, Math.min(220, effectiveChars * 6.8 + 26)));
    const flexGrow = Number(Math.max(0.75, Math.min(5, effectiveChars / 8)).toFixed(2));
    metrics.push({ minWidth, flexGrow });
  }
  return metrics;
}

export type ChatDocumentViewProps = {
  readonly blocks: readonly ChatValdiDocBlock[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly streaming?: boolean;
  readonly baseFontSize?: number;
  readonly copiedKey?: string | null;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly hasWebEmbedSlots?: boolean;
  readonly openEmbedPreviewLabel?: string;
  readonly onOpenLink?: (href: string) => void;
  readonly onOpenReference?: (path: string) => void;
  readonly onPressMention?: (actorId: string) => void;
  readonly onCopyText?: (text: string, key: string) => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
  readonly onOpenEmbeddedCapability?: (request: ValdiEmbeddedCapabilityRequest) => void;
};

export class ChatDocumentView extends Component<ChatDocumentViewProps> {
  private renderBlockList(blocks: readonly ChatValdiDocBlock[], depth = 0, parentStreaming = false): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch, vm.baseFontSize);
    const handlers: RichTextActionHandlers = {
      onOpenLink: vm.onOpenLink,
      onOpenReference: vm.onOpenReference,
      onPressMention: vm.onPressMention,
    };
    const tailStart = depth === 0 ? Math.max(0, blocks.length - 3) : 0;

    {blocks.forEach((block, blockIdx) => {
      const animateBlock = Boolean(vm.streaming) && (parentStreaming || blockIdx >= tailStart);
      if (block.kind === "paragraph") {
        <label
          key={block.key}
          class={animateBlock ? "oc-chat-block oc-chat-p oc-stream-block" : "oc-chat-block oc-chat-p"}
          value={buildValdiRichAttributedText(block.spans, c, vm.touch, undefined, handlers, vm.baseFontSize)}
          font={tokens.fonts.body}
          lineHeightAbsolute={tokens.bodyLinePx}
          color={c.ink}
          numberOfLines={0}
          selectable={true}
        />;
      } else if (block.kind === "heading") {
        const topPad = depth === 0 ? (block.depth <= 2 ? 6 : 3) : 0;
        <view
          key={block.key}
          class={animateBlock ? "oc-chat-block oc-chat-heading oc-stream-block" : "oc-chat-block oc-chat-heading"}
          paddingTop={topPad}
        >
          <label
            value={buildValdiRichAttributedText(
              block.spans,
              c,
              vm.touch,
              block.depth,
              handlers,
              vm.baseFontSize,
            )}
            font={
              block.depth === 1
                ? tokens.fonts.h1
                : block.depth === 2
                  ? tokens.fonts.h2
                  : block.depth === 3
                    ? tokens.fonts.h3
                    : tokens.fonts.h4
            }
            color={c.ink}
            numberOfLines={0}
            selectable={true}
          />
        </view>;
      } else if (block.kind === "code-fence") {
        <ChatCodeBlockView
          key={block.key}
          blockKey={block.key}
          language={block.language}
          code={block.code}
          tokens={block.tokens}
          dark={vm.dark}
          touch={vm.touch}
          streaming={animateBlock}
          copied={vm.copiedKey === block.key}
          copyLabel={vm.copyLabel}
          copiedLabel={vm.copiedLabel}
          onCopy={vm.onCopyText}
        />;
      } else if (block.kind === "blockquote") {
        <view
          key={block.key}
          class={animateBlock ? "oc-chat-block oc-chat-blockquote oc-stream-block" : "oc-chat-block oc-chat-blockquote"}
          flexDirection="row"
          alignItems="stretch"
          gap={10}
          paddingLeft={4}
          paddingTop={2}
          paddingBottom={2}
        >
          <view width={3} borderRadius={2} backgroundColor={c.border} />
          <view flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} gap={6}>
            {this.renderBlockList(block.blocks, depth + 1, animateBlock)}
          </view>
        </view>;
      } else if (block.kind === "list") {
        const itemTailStart = Math.max(0, block.items.length - 3);
        <view key={block.key} class="oc-chat-block oc-chat-list" gap={5} paddingLeft={depth > 0 ? 6 : 2}>
          {block.items.forEach((item, index) => {
            const animateItem = animateBlock && index >= itemTailStart;
            <view
              key={item.key}
              class={animateItem ? "oc-chat-list-item oc-stream-block" : "oc-chat-list-item"}
              flexDirection="row"
              alignItems="flex-start"
              gap={8}
            >
              <view minWidth={block.ordered ? 20 : 16} paddingTop={item.checked !== null ? 4 : 1}>
                {item.checked !== null ? (
                  <view
                    class={item.checked ? "oc-chat-task-check-on" : "oc-chat-task-check-off"}
                    width={14}
                    height={14}
                    borderRadius={4}
                    backgroundColor={item.checked ? c.accent : "transparent"}
                    borderWidth={1}
                    borderColor={item.checked ? c.accent : c.border}
                    alignItems="center"
                    justifyContent="center"
                  >
                    {item.checked && <Icon name="check" size={10} color={c.accentForeground} />}
                  </view>
                ) : (
                  <label
                    class="oc-chat-list-marker"
                    value={block.ordered ? `${block.start + index}.` : "•"}
                    font={tokens.fonts.medium}
                    lineHeightAbsolute={tokens.bodyLinePx}
                    color={c.muted}
                  />
                )}
              </view>
              <view flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} gap={5}>
                {this.renderBlockList(item.blocks, depth + 1, animateItem)}
              </view>
            </view>;
          })}
        </view>;
      } else if (block.kind === "table") {
        const colMetrics = computeTableColumnMetrics(block.header, block.rows);
        <view
          key={block.key}
          class={animateBlock ? "oc-chat-block oc-chat-table oc-stream-block" : "oc-chat-block oc-chat-table"}
          width="100%"
          borderRadius={10}
          borderWidth={0.5}
          borderColor={c.border}
          backgroundColor={c.surface}
          slowClipping={true}
        >
          <scroll horizontal={true} showsHorizontalScrollIndicator={true} width="100%">
            <view minWidth="100%">
              <view
                class="oc-chat-tr"
                minWidth="100%"
                flexDirection="row"
                backgroundColor={c.recessed}
                borderColor={c.border}
                paddingTop={8}
                paddingBottom={8}
              >
                {block.header.forEach((cell, colIdx) => {
                  const colAlign = block.align[colIdx] ?? "left";
                  const metric = colMetrics[colIdx] ?? { minWidth: 96, flexGrow: 1 };
                  <view
                    key={`th-${colIdx}`}
                    class="oc-chat-td"
                    minWidth={metric.minWidth}
                    flexGrow={metric.flexGrow}
                    flexBasis={0}
                    paddingLeft={12}
                    paddingRight={12}
                  >
                    <label
                      value={buildValdiRichAttributedText(cell, c, vm.touch, undefined, handlers, vm.baseFontSize)}
                      font={tokens.fonts.control}
                      color={c.ink}
                      textAlign={colAlign}
                      numberOfLines={0}
                      selectable={true}
                    />
                  </view>;
                })}
              </view>
              <view width="100%" height={0.5} backgroundColor={c.border} />
              {block.rows.forEach((row, rowIdx) => {
                <view key={`tr-wrap-${rowIdx}`} minWidth="100%">
                  {rowIdx > 0 && <view width="100%" height={0.5} backgroundColor={c.trackSubtle} />}
                  <view
                    class="oc-chat-tr"
                    minWidth="100%"
                    flexDirection="row"
                    paddingTop={8}
                    paddingBottom={8}
                    backgroundColor={rowIdx % 2 === 1 ? c.trackSoft : undefined}
                  >
                    {row.forEach((cell, colIdx) => {
                      const colAlign = block.align[colIdx] ?? "left";
                      const metric = colMetrics[colIdx] ?? { minWidth: 96, flexGrow: 1 };
                      <view
                        key={`td-${rowIdx}-${colIdx}`}
                        class="oc-chat-td"
                        minWidth={metric.minWidth}
                        flexGrow={metric.flexGrow}
                        flexBasis={0}
                        paddingLeft={12}
                        paddingRight={12}
                      >
                        <label
                          value={buildValdiRichAttributedText(cell, c, vm.touch, undefined, handlers, vm.baseFontSize)}
                          font={tokens.fonts.meta}
                          color={c.ink}
                          textAlign={colAlign}
                          numberOfLines={0}
                          selectable={true}
                        />
                      </view>;
                    })}
                  </view>
                </view>;
              })}
            </view>
          </scroll>
        </view>;
      } else if (block.kind === "image") {
        <view
          key={block.key}
          maxWidth={360}
          height={200}
          borderRadius={12}
          backgroundColor={c.recessed}
          borderWidth={0.5}
          borderColor={c.border}
          slowClipping={true}
          accessibilityLabel={block.alt}
          accessibilityCategory={vm.onOpenImage ? "button" : undefined}
          onTap={vm.onOpenImage ? () => vm.onOpenImage?.(block.src, block.alt) : undefined}
        >
          <image src={block.src} width="100%" height="100%" objectFit="contain" borderRadius={12} />
        </view>;
      } else if (block.kind === "divider") {
        <view
          key={block.key}
          class={animateBlock ? "oc-chat-block oc-stream-block" : "oc-chat-block"}
          width="100%"
          height={1}
          backgroundColor={c.border}
          marginTop={4}
          marginBottom={4}
        />;
      } else if (block.kind === "embed") {
        if (isWeb && vm.hasWebEmbedSlots) {
          <view key={block.key} width="100%">
            <custom-view webClass="OpenCraftNamedSlot" name={block.slotName} />
          </view>;
        } else if (block.embedKind === "math") {
          const formattedMath = formatLatexForNativeFallback(block.rawSource);
          <view
            key={block.key}
            class={animateBlock ? "oc-chat-block oc-stream-block" : "oc-chat-block"}
            width="100%"
            borderRadius={10}
            backgroundColor={c.recessed}
            borderWidth={0.5}
            borderColor={c.border}
            paddingLeft={14}
            paddingRight={14}
            paddingTop={10}
            paddingBottom={10}
            alignItems="center"
          >
            <label
              value={formattedMath}
              font={tokens.fonts.medium}
              lineHeightAbsolute={tokens.bodyLinePx}
              color={c.ink}
              textAlign="center"
              numberOfLines={0}
              selectable={true}
            />
          </view>;
        } else {
          <view key={block.key} width="100%" gap={6}>
            <ChatCodeBlockView
              blockKey={block.key}
              language={block.label ?? block.embedKind}
              code={block.rawSource}
              tokens={[{ text: block.rawSource, role: "plain" }]}
              dark={vm.dark}
              touch={vm.touch}
              streaming={animateBlock}
              copied={vm.copiedKey === block.key}
              copyLabel={vm.copyLabel}
              copiedLabel={vm.copiedLabel}
              onCopy={vm.onCopyText}
            />
            {vm.onOpenEmbeddedCapability && vm.openEmbedPreviewLabel && (
              <view
                class="oc-ghost-button"
                accessibilityId={`oc-embed-preview-${block.key}`}
                accessibilityLabel={vm.openEmbedPreviewLabel}
                accessibilityCategory="button"
                alignSelf="flex-start"
                flexDirection="row"
                alignItems="center"
                gap={6}
                paddingLeft={10}
                paddingRight={10}
                paddingTop={5}
                paddingBottom={5}
                borderRadius={8}
                backgroundColor={c.recessed}
                borderWidth={0.5}
                borderColor={c.border}
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onOpenEmbeddedCapability?.({
                    slotId: block.slotName,
                    kind: block.embedKind === "mermaid" ? "mermaid-diagram" : "web-widget",
                    title: block.label ?? block.embedKind,
                    rawSource: block.rawSource,
                    language: block.embedKind,
                  });
                }}
              >
                <Icon name="external" size={12} color={c.accent} />
                <label
                  value={vm.openEmbedPreviewLabel}
                  font={tokens.fonts.control}
                  color={c.accent}
                  numberOfLines={1}
                />
              </view>
            )}
          </view>;
        }
      }
    })}
  }

  onRender(): void {
    const vm = this.viewModel;
    if (vm.blocks.length === 0) return;

    <view class="oc-chat-doc" width="100%" gap={10}>
      {this.renderBlockList(vm.blocks, 0, false)}
    </view>;
  }
}
