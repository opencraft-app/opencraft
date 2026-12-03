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
import { themeColors, themeMetrics, type ColorTokens } from "./tokens";

export type ChatValdiCodeTokenRole =
  "plain" | "keyword" | "string" | "comment" | "number" | "type" | "diff-add" | "diff-del" | "diff-meta";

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
  const base = baseSizeOverride ?? (m.touch ? 15.5 : 14.5);
  const codeSize = Math.max(12, base - 1.5);
  const fonts = {
    body: systemFont(base),
    medium: systemMediumFont(base),
    bold: systemSemiboldFont(base),
    italic: systemItalicFont(base),
    boldItalic: systemBoldItalicFont(base),
    code: systemFont(codeSize),
    codeBold: systemMediumFont(codeSize),
    h1: systemBoldFont(base + 6),
    h2: systemSemiboldFont(base + 4),
    h3: systemSemiboldFont(base + 2),
    h4: systemSemiboldFont(base + 0.5),
    meta: m.fonts.caption,
    control: m.fonts.controlCompact,
  };
  return {
    bodyLinePx: Math.round(base * 1.55),
    codeLineHeight: Math.round(codeSize * 1.5),
    fonts,
    resolveSpanFont(span: ChatValdiRichSpan, headingDepth?: 1 | 2 | 3 | 4 | 5 | 6): string {
      if (headingDepth) {
        return headingDepth === 1 ? fonts.h1 : headingDepth === 2 ? fonts.h2 : headingDepth === 3 ? fonts.h3 : fonts.h4;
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
        : tok.role === "string"
          ? c.success
          : tok.role === "comment"
            ? c.disabled
            : tok.role === "number"
              ? c.warning
              : tok.role === "type"
                ? c.info
                : tok.role === "diff-add"
                  ? c.success
                  : tok.role === "diff-del"
                    ? c.danger
                    : tok.role === "diff-meta"
                      ? c.accent
                      : c.ink;
    builder.append(tok.text, {
      font: tok.role === "keyword" || tok.role === "diff-meta" ? tokens.fonts.codeBold : tokens.fonts.code,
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
      width="100%"
      borderRadius={12}
      backgroundColor={c.recessed}
      borderWidth={0.5}
      borderColor={c.border}
      slowClipping={true}
      accessibilityId={`oc-code-fence-${vm.blockKey}`}
    >
      <view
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
      <scroll horizontal={true} showsHorizontalScrollIndicator={true} width="100%">
        <view paddingLeft={12} paddingRight={12} paddingTop={10} paddingBottom={10}>
          <label
            class="oc-mono"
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

export type ChatDocumentViewProps = {
  readonly blocks: readonly ChatValdiDocBlock[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly baseFontSize?: number;
  readonly copiedKey?: string | null;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly hasWebEmbedSlots?: boolean;
  readonly onOpenLink?: (href: string) => void;
  readonly onOpenReference?: (path: string) => void;
  readonly onPressMention?: (actorId: string) => void;
  readonly onCopyText?: (text: string, key: string) => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
};

export class ChatDocumentView extends Component<ChatDocumentViewProps> {
  private renderBlockList(blocks: readonly ChatValdiDocBlock[], depth = 0): void {
    const vm = this.viewModel;
    const c = themeColors(Boolean(vm.dark));
    const tokens = chatDocTypography(vm.touch, vm.baseFontSize);
    const handlers: RichTextActionHandlers = {
      onOpenLink: vm.onOpenLink,
      onOpenReference: vm.onOpenReference,
      onPressMention: vm.onPressMention,
    };

    {
      blocks.forEach((block) => {
        if (block.kind === "paragraph") {
          <label
            key={block.key}
            value={buildValdiRichAttributedText(block.spans, c, vm.touch, undefined, handlers, vm.baseFontSize)}
            font={tokens.fonts.body}
            lineHeightAbsolute={tokens.bodyLinePx}
            color={c.ink}
            numberOfLines={0}
            selectable={true}
          />;
        } else if (block.kind === "heading") {
          const topPad = depth === 0 ? (block.depth <= 2 ? 6 : 3) : 0;
          <view key={block.key} paddingTop={topPad}>
            <label
              value={buildValdiRichAttributedText(block.spans, c, vm.touch, block.depth, handlers, vm.baseFontSize)}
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
            copied={vm.copiedKey === block.key}
            copyLabel={vm.copyLabel}
            copiedLabel={vm.copiedLabel}
            onCopy={vm.onCopyText}
          />;
        } else if (block.kind === "blockquote") {
          <view
            key={block.key}
            flexDirection="row"
            alignItems="stretch"
            gap={10}
            paddingLeft={4}
            paddingTop={2}
            paddingBottom={2}
          >
            <view width={3} borderRadius={2} backgroundColor={c.border} />
            <view flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} gap={6}>
              {this.renderBlockList(block.blocks, depth + 1)}
            </view>
          </view>;
        } else if (block.kind === "list") {
          <view key={block.key} gap={5} paddingLeft={depth > 0 ? 6 : 2}>
            {block.items.forEach((item, index) => {
              <view key={item.key} flexDirection="row" alignItems="flex-start" gap={8}>
                <view minWidth={block.ordered ? 20 : 16} paddingTop={item.checked !== null ? 4 : 1}>
                  {item.checked !== null ? (
                    <view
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
                      value={block.ordered ? `${block.start + index}.` : "•"}
                      font={tokens.fonts.medium}
                      lineHeightAbsolute={tokens.bodyLinePx}
                      color={c.muted}
                    />
                  )}
                </view>
                <view flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} gap={5}>
                  {this.renderBlockList(item.blocks, depth + 1)}
                </view>
              </view>;
            })}
          </view>;
        } else if (block.kind === "table") {
          <view
            key={block.key}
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
                  minWidth="100%"
                  flexDirection="row"
                  backgroundColor={c.recessed}
                  borderColor={c.border}
                  paddingTop={8}
                  paddingBottom={8}
                >
                  {block.header.forEach((cell, colIdx) => {
                    const colAlign = block.align[colIdx] ?? "left";
                    <view
                      key={`th-${colIdx}`}
                      minWidth={136}
                      flexGrow={1}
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
                {block.rows.forEach((row, rowIdx) => {
                  <view
                    key={`tr-${rowIdx}`}
                    minWidth="100%"
                    flexDirection="row"
                    paddingTop={8}
                    paddingBottom={8}
                    backgroundColor={rowIdx % 2 === 1 ? c.trackSoft : undefined}
                  >
                    {row.forEach((cell, colIdx) => {
                      const colAlign = block.align[colIdx] ?? "left";
                      <view
                        key={`td-${rowIdx}-${colIdx}`}
                        minWidth={136}
                        flexGrow={1}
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
          <view key={block.key} width="100%" height={1} backgroundColor={c.border} marginTop={4} marginBottom={4} />;
        } else if (block.kind === "embed") {
          if (isWeb && vm.hasWebEmbedSlots) {
            <view key={block.key} width="100%">
              <custom-view webClass="OpenCraftNamedSlot" name={block.slotName} />
            </view>;
          } else {
            <ChatCodeBlockView
              key={block.key}
              blockKey={block.key}
              language={block.label ?? block.embedKind}
              code={block.rawSource}
              tokens={[{ text: block.rawSource, role: "plain" }]}
              dark={vm.dark}
              touch={vm.touch}
              copied={vm.copiedKey === block.key}
              copyLabel={vm.copyLabel}
              copiedLabel={vm.copiedLabel}
              onCopy={vm.onCopyText}
            />;
          }
        }
      });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    if (vm.blocks.length === 0) return;

    <view width="100%" gap={10}>
      {this.renderBlockList(vm.blocks, 0)}
    </view>;
  }
}
