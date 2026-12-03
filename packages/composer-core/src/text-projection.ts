import { createClientId } from "./create-client-id";
import {
  composerDocumentToPlainText,
  createEmptyComposerDocument,
  isComposerDocumentEmpty,
  type ComposerBlockNode,
  type ComposerCommandInline,
  type ComposerDocument,
  type ComposerInline,
  type ComposerMentionInline,
  type ComposerParagraphNode,
  type ComposerResourceInline,
  type ComposerTextInline,
} from "./document";

export type ComposerAtomicInline =
  | ComposerMentionInline
  | ComposerCommandInline
  | ComposerResourceInline;

export type ComposerSelectionRange = readonly [start: number, end: number];

export interface ComposerProjectedAtomicSpan {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly inline: ComposerAtomicInline;
}

type ProjectedInlineSegment =
  | {
      readonly kind: "text";
      readonly start: number;
      readonly end: number;
      readonly text: string;
      readonly marks?: ComposerTextInline["marks"];
      readonly linkHref?: string;
    }
  | {
      readonly kind: "hard-break";
      readonly start: number;
      readonly end: number;
    }
  | {
      readonly kind: "atomic";
      readonly start: number;
      readonly end: number;
      readonly text: string;
      readonly inline: ComposerAtomicInline;
    };

type ProjectedBlock =
  | {
      readonly kind: "paragraph";
      readonly start: number;
      readonly end: number;
      readonly node: ComposerParagraphNode;
      readonly segments: readonly ProjectedInlineSegment[];
    }
  | {
      readonly kind: "structured";
      readonly start: number;
      readonly end: number;
      readonly text: string;
      readonly node: Exclude<ComposerBlockNode, ComposerParagraphNode>;
    };

export interface ComposerTextProjection {
  readonly document: ComposerDocument;
  readonly text: string;
  readonly blocks: readonly ProjectedBlock[];
  readonly atomicSpans: readonly ComposerProjectedAtomicSpan[];
}

export interface ComposerTriggerMatch {
  readonly kind: "command" | "mention" | "skill";
  readonly query: string;
  readonly from: number;
  readonly to: number;
}

export interface ComposerTextEditResult {
  readonly projection: ComposerTextProjection;
  readonly selection: ComposerSelectionRange;
  /** True when atomic token deletion or normalization rewrote the input buffer. */
  readonly rewroteBuffer: boolean;
}

export function formatAtomicInlineText(inline: ComposerAtomicInline): string {
  switch (inline.type) {
    case "mention":
      return `@${inline.label}`;
    case "command":
      return `/${inline.name}${inline.argument === undefined ? "" : ` ${inline.argument}`}`;
    case "resource":
      return inline.title;
  }
}

function projectParagraphSegments(
  paragraph: ComposerParagraphNode,
  blockStart: number,
  atomicSpans: ComposerProjectedAtomicSpan[],
): { readonly text: string; readonly segments: readonly ProjectedInlineSegment[] } {
  const segments: ProjectedInlineSegment[] = [];
  let cursor = blockStart;
  let text = "";

  for (const inline of paragraph.children) {
    switch (inline.type) {
      case "text": {
        if (inline.text.length === 0) break;
        const start = cursor;
        cursor += inline.text.length;
        text += inline.text;
        segments.push({
          kind: "text",
          start,
          end: cursor,
          text: inline.text,
          ...(inline.marks && inline.marks.length > 0 ? { marks: inline.marks } : {}),
        });
        break;
      }
      case "link": {
        for (const child of inline.children) {
          if (child.text.length === 0) continue;
          const start = cursor;
          cursor += child.text.length;
          text += child.text;
          segments.push({
            kind: "text",
            start,
            end: cursor,
            text: child.text,
            ...(child.marks && child.marks.length > 0 ? { marks: child.marks } : {}),
            linkHref: inline.href,
          });
        }
        break;
      }
      case "hard-break": {
        const start = cursor;
        cursor += 1;
        text += "\n";
        segments.push({ kind: "hard-break", start, end: cursor });
        break;
      }
      case "mention":
      case "command":
      case "resource": {
        const tokenText = formatAtomicInlineText(inline);
        const start = cursor;
        cursor += tokenText.length;
        text += tokenText;
        const span: ComposerProjectedAtomicSpan = {
          start,
          end: cursor,
          text: tokenText,
          inline,
        };
        atomicSpans.push(span);
        segments.push({
          kind: "atomic",
          start,
          end: cursor,
          text: tokenText,
          inline,
        });
        break;
      }
    }
  }

  return { text, segments };
}

export function projectComposerDocument(doc: ComposerDocument): ComposerTextProjection {
  const blocks: ProjectedBlock[] = [];
  const atomicSpans: ComposerProjectedAtomicSpan[] = [];
  let cursor = 0;
  const parts: string[] = [];

  const sourceBlocks =
    doc.blocks.length === 0 ? [{ type: "paragraph" as const, children: [] }] : doc.blocks;

  sourceBlocks.forEach((block, index) => {
    if (index > 0) {
      cursor += 1; // "\n" block separator
    }
    const start = cursor;
    if (block.type === "paragraph") {
      const projected = projectParagraphSegments(block, start, atomicSpans);
      cursor += projected.text.length;
      parts.push(projected.text);
      blocks.push({
        kind: "paragraph",
        start,
        end: cursor,
        node: block,
        segments: projected.segments,
      });
      return;
    }

    if (block.type === "quote") {
      const inner = projectComposerDocument({ version: 1, blocks: block.children });
      for (const span of inner.atomicSpans) {
        atomicSpans.push({
          start: start + span.start,
          end: start + span.end,
          text: span.text,
          inline: span.inline,
        });
      }
      cursor += inner.text.length;
      parts.push(inner.text);
      blocks.push({
        kind: "structured",
        start,
        end: cursor,
        text: inner.text,
        node: block,
      });
      return;
    }

    if (block.type === "list") {
      let listCursor = start;
      const itemTexts: string[] = [];
      block.items.forEach((item, itemIndex) => {
        if (itemIndex > 0) {
          listCursor += 1; // "\n" between list items
        }
        const marker = block.ordered ? `${(block.start ?? 1) + itemIndex}.` : "-";
        const prefix = `${marker} `;
        listCursor += prefix.length;
        const inner = projectComposerDocument({ version: 1, blocks: item.children });
        for (const span of inner.atomicSpans) {
          atomicSpans.push({
            start: listCursor + span.start,
            end: listCursor + span.end,
            text: span.text,
            inline: span.inline,
          });
        }
        listCursor += inner.text.length;
        itemTexts.push(`${prefix}${inner.text}`);
      });
      const listText = itemTexts.join("\n");
      cursor += listText.length;
      parts.push(listText);
      blocks.push({
        kind: "structured",
        start,
        end: cursor,
        text: listText,
        node: block,
      });
      return;
    }

    const singleBlockText = composerDocumentToPlainText({ version: 1, blocks: [block] });
    cursor += singleBlockText.length;
    parts.push(singleBlockText);
    blocks.push({
      kind: "structured",
      start,
      end: cursor,
      text: singleBlockText,
      node: block,
    });
  });

  return {
    document: doc,
    text: parts.join("\n"),
    blocks,
    atomicSpans,
  };
}

export interface TextEditWindow {
  readonly deleteFrom: number;
  readonly deleteTo: number;
  readonly insertedText: string;
}

/**
 * Resolves the exact replaced span `[deleteFrom, deleteTo)` in `prevText` and
 * `insertedText` from `nextText`, using selection hints to disambiguate edits
 * inside repeated characters (e.g. `"aaaa"` -> `"aaa"`).
 */
export function resolveTextEditWindow(
  prevText: string,
  nextText: string,
  prevSelection?: ComposerSelectionRange,
  nextSelection?: ComposerSelectionRange,
): TextEditWindow {
  if (prevText === nextText) {
    const pos = clampOffset(nextSelection?.[0] ?? prevSelection?.[0] ?? prevText.length, prevText.length);
    return { deleteFrom: pos, deleteTo: pos, insertedText: "" };
  }

  // If the previous selection was non-empty and replacing it produces nextText
  // around the new caret, prefer that exact selection window directly.
  if (prevSelection && prevSelection[1] > prevSelection[0]) {
    const [selStart, selEnd] = normalizeSelection(prevSelection, prevText.length);
    const prefixOk = nextText.startsWith(prevText.slice(0, selStart));
    const suffix = prevText.slice(selEnd);
    const insertedLen = nextText.length - selStart - suffix.length;
    if (prefixOk && insertedLen >= 0 && nextText.endsWith(suffix)) {
      return {
        deleteFrom: selStart,
        deleteTo: selEnd,
        insertedText: nextText.slice(selStart, selStart + insertedLen),
      };
    }
  }

  const minLen = Math.min(prevText.length, nextText.length);
  let maxPrefix = 0;
  while (maxPrefix < minLen && prevText.charCodeAt(maxPrefix) === nextText.charCodeAt(maxPrefix)) {
    maxPrefix++;
  }

  let maxSuffix = 0;
  while (
    maxSuffix < minLen - maxPrefix &&
    prevText.charCodeAt(prevText.length - 1 - maxSuffix) ===
      nextText.charCodeAt(nextText.length - 1 - maxSuffix)
  ) {
    maxSuffix++;
  }

  // Check if repeated characters created an overlap ambiguity where the edit
  // could be shifted left to align with nextSelection / prevSelection.
  let prefix = maxPrefix;
  const delta = nextText.length - prevText.length;
  if (nextSelection && nextSelection[0] === nextSelection[1]) {
    const caretAfter = clampOffset(nextSelection[0], nextText.length);
    if (delta >= 0) {
      // Pure insertion or replacement growing text: caret typically lands at deleteFrom + inserted.length.
      const candidateFrom = caretAfter - Math.max(0, delta);
      if (
        candidateFrom >= 0 &&
        candidateFrom < prefix &&
        prevText.slice(candidateFrom, prevText.length - (nextText.length - caretAfter)) === ""
      ) {
        prefix = candidateFrom;
      } else if (candidateFrom >= 0 && candidateFrom <= prefix) {
        const suffixLen = nextText.length - caretAfter;
        if (
          suffixLen <= prevText.length - candidateFrom &&
          prevText.slice(prevText.length - suffixLen) === nextText.slice(caretAfter)
        ) {
          prefix = candidateFrom;
        }
      }
    } else {
      // Net deletion: caret after Backspace/Delete sits right at deleteFrom.
      if (caretAfter >= 0 && caretAfter <= prefix) {
        const suffixLen = nextText.length - caretAfter;
        if (
          suffixLen <= prevText.length - caretAfter &&
          prevText.slice(prevText.length - suffixLen) === nextText.slice(caretAfter)
        ) {
          prefix = caretAfter;
        }
      }
    }
  }

  // Avoid splitting surrogate pairs.
  if (
    prefix > 0 &&
    prefix < prevText.length &&
    isHighSurrogate(prevText.charCodeAt(prefix - 1)) &&
    isLowSurrogate(prevText.charCodeAt(prefix))
  ) {
    prefix--;
  }

  const suffix = Math.min(
    prevText.length - prefix,
    nextText.length - prefix,
    prevText.length - maxPrefix === 0 && delta < 0
      ? prevText.length + delta - prefix
      : nextText.length - prefix - Math.max(0, maxPrefix + delta - prefix < 0 ? 0 : 0),
  );
  void suffix;

  // Recompute exact suffix length anchored at `prefix`.
  let anchoredSuffix = 0;
  const maxRemaining = Math.min(prevText.length - prefix, nextText.length - prefix);
  while (
    anchoredSuffix < maxRemaining &&
    prevText.charCodeAt(prevText.length - 1 - anchoredSuffix) ===
      nextText.charCodeAt(nextText.length - 1 - anchoredSuffix)
  ) {
    anchoredSuffix++;
  }
  if (
    anchoredSuffix > 0 &&
    isLowSurrogate(prevText.charCodeAt(prevText.length - anchoredSuffix)) &&
    prevText.length - anchoredSuffix > prefix &&
    isHighSurrogate(prevText.charCodeAt(prevText.length - anchoredSuffix - 1))
  ) {
    anchoredSuffix--;
  }

  return {
    deleteFrom: prefix,
    deleteTo: prevText.length - anchoredSuffix,
    insertedText: nextText.slice(prefix, nextText.length - anchoredSuffix),
  };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function clampOffset(offset: number, length: number): number {
  if (!Number.isFinite(offset)) return length;
  return Math.max(0, Math.min(length, Math.trunc(offset)));
}

export function normalizeSelection(
  selection: ComposerSelectionRange | undefined,
  length: number,
): ComposerSelectionRange {
  if (!selection) return [length, length];
  const a = clampOffset(selection[0], length);
  const b = clampOffset(selection[1], length);
  return a <= b ? [a, b] : [b, a];
}

function sameMarks(
  left: ComposerTextInline["marks"],
  right: ComposerTextInline["marks"],
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((mark, index) => mark === b[index]);
}

function appendTextSegmentToInlines(
  out: ComposerInline[],
  text: string,
  marks?: ComposerTextInline["marks"],
  linkHref?: string,
): void {
  if (text.length === 0) return;
  const textNode: ComposerTextInline = {
    type: "text",
    text,
    ...(marks && marks.length > 0 ? { marks } : {}),
  };
  if (linkHref !== undefined) {
    const prev = out.at(-1);
    if (prev?.type === "link" && prev.href === linkHref) {
      const lastChild = prev.children.at(-1);
      if (lastChild && sameMarks(lastChild.marks, marks)) {
        out[out.length - 1] = {
          ...prev,
          children: [
            ...prev.children.slice(0, -1),
            {
              ...lastChild,
              text: lastChild.text + text,
            },
          ],
        };
      } else {
        out[out.length - 1] = {
          ...prev,
          children: [...prev.children, textNode],
        };
      }
      return;
    }
    out.push({ type: "link", href: linkHref, children: [textNode] });
    return;
  }

  const prev = out.at(-1);
  if (prev?.type === "text" && sameMarks(prev.marks, marks)) {
    out[out.length - 1] = {
      ...prev,
      text: prev.text + text,
    };
    return;
  }
  out.push(textNode);
}

type IntermediateItem =
  | {
      readonly kind: "text";
      readonly text: string;
      readonly marks?: ComposerTextInline["marks"];
      readonly linkHref?: string;
    }
  | { readonly kind: "hard-break" }
  | { readonly kind: "atomic"; readonly inline: ComposerAtomicInline }
  | { readonly kind: "paragraph-break" };

function buildParagraphFromItems(items: readonly Exclude<IntermediateItem, { kind: "paragraph-break" }>[]): ComposerParagraphNode {
  const children: ComposerInline[] = [];
  for (const item of items) {
    if (item.kind === "text") {
      appendTextSegmentToInlines(children, item.text, item.marks, item.linkHref);
    } else if (item.kind === "hard-break") {
      children.push({ type: "hard-break" });
    } else {
      children.push(item.inline);
    }
  }
  return { type: "paragraph", children };
}

function isAtomicLeftBoundary(text: string, index: number): boolean {
  if (index <= 0) return true;
  return !/[A-Za-z0-9_/@$#.-]/u.test(text[index - 1]!);
}

function isAtomicRightBoundary(text: string, index: number): boolean {
  if (index >= text.length) return true;
  const next = text[index]!;
  if (/[A-Za-z0-9_/-]/u.test(next)) return false;
  if (next === "." && index + 1 < text.length && /[A-Za-z0-9_]/u.test(text[index + 1]!)) {
    return false;
  }
  return true;
}

function paragraphsFromPlainText(
  text: string,
  marks?: ComposerTextInline["marks"],
  linkHref?: string,
  preservedAtomics?: readonly ComposerProjectedAtomicSpan[],
): IntermediateItem[] {
  if (preservedAtomics && preservedAtomics.length > 0 && text.length > 0) {
    const out: IntermediateItem[] = [];
    let cursor = 0;
    for (const span of preservedAtomics) {
      if (!span.text) continue;
      let searchFrom = cursor;
      let foundAt = -1;
      while (searchFrom <= text.length - span.text.length) {
        const idx = text.indexOf(span.text, searchFrom);
        if (idx < 0) break;
        if (isAtomicLeftBoundary(text, idx) && isAtomicRightBoundary(text, idx + span.text.length)) {
          foundAt = idx;
          break;
        }
        searchFrom = idx + 1;
      }
      if (foundAt >= 0) {
        if (foundAt > cursor) {
          out.push(...paragraphsFromPlainText(text.slice(cursor, foundAt), marks, linkHref));
        }
        out.push({ kind: "atomic", inline: span.inline });
        cursor = foundAt + span.text.length;
      }
    }
    if (cursor < text.length) {
      out.push(...paragraphsFromPlainText(text.slice(cursor), marks, linkHref));
    }
    return out;
  }

  const lines = text.split("\n");
  const out: IntermediateItem[] = [];
  lines.forEach((line, index) => {
    if (index > 0) out.push({ kind: "paragraph-break" });
    if (line.length > 0) {
      out.push({ kind: "text", text: line, marks, linkHref });
    }
  });
  return out;
}

function tryParsePastedCodeBlock(
  insertedText: string,
): Extract<ComposerBlockNode, { readonly type: "code-block" }> | null {
  if (!insertedText.includes("\n") || insertedText.length <= 1) return null;

  const fenceMatch = /^```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)\n?```[ \t]*$/u.exec(insertedText);
  if (fenceMatch) {
    const language = fenceMatch[1]?.trim();
    return {
      type: "code-block",
      ...(language ? { language } : {}),
      text: fenceMatch[2] ?? "",
    };
  }

  const trimmed = insertedText.trim();
  if (
    trimmed.includes("\n") &&
    ((trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]")))
  ) {
    try {
      JSON.parse(trimmed);
      return {
        type: "code-block",
        language: "json",
        text: insertedText,
      };
    } catch {
      return null;
    }
  }

  return null;
}

function collectParagraphSliceItems(
  block: Extract<ProjectedBlock, { kind: "paragraph" }>,
  sliceFrom: number,
  sliceTo: number,
): IntermediateItem[] {
  const items: IntermediateItem[] = [];
  for (const seg of block.segments) {
    if (seg.end <= sliceFrom || seg.start >= sliceTo) continue;
    if (seg.kind === "hard-break") {
      if (sliceFrom <= seg.start && sliceTo >= seg.end) {
        items.push({ kind: "hard-break" });
      }
      continue;
    }
    if (seg.kind === "atomic") {
      if (sliceFrom <= seg.start && sliceTo >= seg.end) {
        items.push({ kind: "atomic", inline: seg.inline });
      } else {
        // Partial edit inside an atomic token degrades the surviving characters to plain text.
        const localStart = Math.max(0, sliceFrom - seg.start);
        const localEnd = Math.min(seg.text.length, sliceTo - seg.start);
        const remaining = seg.text.slice(localStart, localEnd);
        if (remaining.length > 0) {
          items.push({ kind: "text", text: remaining });
        }
      }
      continue;
    }
    const localStart = Math.max(0, sliceFrom - seg.start);
    const localEnd = Math.min(seg.text.length, sliceTo - seg.start);
    const sub = seg.text.slice(localStart, localEnd);
    if (sub.length > 0) {
      items.push({
        kind: "text",
        text: sub,
        marks: seg.marks,
        linkHref: seg.linkHref,
      });
    }
  }
  return items;
}

function formattingStrictlyAt(
  projection: ComposerTextProjection,
  offset: number,
): { marks?: ComposerTextInline["marks"]; linkHref?: string } {
  for (const block of projection.blocks) {
    if (block.kind !== "paragraph" || offset <= block.start || offset >= block.end) continue;
    for (const seg of block.segments) {
      if (seg.kind === "text" && offset > seg.start && offset < seg.end) {
        return { marks: seg.marks, linkHref: seg.linkHref };
      }
    }
  }
  return {};
}

export function applyTextReplacementToProjection(
  projection: ComposerTextProjection,
  rawDeleteFrom: number,
  rawDeleteTo: number,
  rawInsertedText: string,
  preservedAtomics?: readonly ComposerProjectedAtomicSpan[],
): ComposerTextProjection {
  const insertedText = rawInsertedText.replace(/\r\n?/gu, "\n");
  const deleteFrom = clampOffset(Math.min(rawDeleteFrom, rawDeleteTo), projection.text.length);
  const deleteTo = clampOffset(Math.max(rawDeleteFrom, rawDeleteTo), projection.text.length);

  if (deleteFrom === deleteTo && insertedText.length === 0) {
    return projection;
  }

  // Fast path: edit strictly within a single `code-block` preserves its code-block node.
  for (let i = 0; i < projection.blocks.length; i++) {
    const block = projection.blocks[i]!;
    if (
      block.kind === "structured" &&
      block.node.type === "code-block" &&
      deleteFrom >= block.start &&
      deleteTo <= block.end
    ) {
      const localFrom = deleteFrom - block.start;
      const localTo = deleteTo - block.start;
      const nextCode =
        block.text.slice(0, localFrom) + insertedText + block.text.slice(localTo);
      const nextBlocks = [...projection.document.blocks];
      nextBlocks[i] = { ...block.node, text: nextCode };
      return projectComposerDocument({ version: 1, blocks: nextBlocks });
    }
  }

  // Fast path: edit strictly within a `quote` block (single- or multi-paragraph) preserves the `quote` wrapper.
  for (let i = 0; i < projection.blocks.length; i++) {
    const block = projection.blocks[i]!;
    if (
      block.kind === "structured" &&
      block.node.type === "quote" &&
      deleteFrom >= block.start &&
      deleteTo <= block.end
    ) {
      const innerProjection = projectComposerDocument({
        version: 1,
        blocks: block.node.children,
      });
      const innerPreserved = preservedAtomics
        ?.filter((s) => s.start >= block.start && s.end <= block.end)
        .map((s) => ({
          ...s,
          start: s.start - block.start,
          end: s.end - block.start,
        }));
      const updatedInner = applyTextReplacementToProjection(
        innerProjection,
        deleteFrom - block.start,
        deleteTo - block.start,
        insertedText,
        innerPreserved,
      );
      const nextBlocks = [...projection.document.blocks];
      nextBlocks[i] = {
        type: "quote",
        children: updatedInner.document.blocks,
      };
      return projectComposerDocument({ version: 1, blocks: nextBlocks });
    }
  }

  // Fast path: edit strictly within the body of a `list` item preserves the `list` and sibling items.
  for (let i = 0; i < projection.blocks.length; i++) {
    const block = projection.blocks[i]!;
    if (
      block.kind === "structured" &&
      block.node.type === "list" &&
      deleteFrom >= block.start &&
      deleteTo <= block.end
    ) {
      let itemCursor = block.start;
      let matchedItemIndex = -1;
      let matchedBodyStart = 0;
      let matchedBodyEnd = 0;
      for (let itemIdx = 0; itemIdx < block.node.items.length; itemIdx++) {
        if (itemIdx > 0) itemCursor += 1;
        const item = block.node.items[itemIdx]!;
        const marker = block.node.ordered ? `${(block.node.start ?? 1) + itemIdx}.` : "-";
        const bodyStart = itemCursor + marker.length + 1;
        const itemBodyText = composerDocumentToPlainText({ version: 1, blocks: item.children });
        const bodyEnd = bodyStart + itemBodyText.length;
        if (deleteFrom >= bodyStart && deleteTo <= bodyEnd) {
          matchedItemIndex = itemIdx;
          matchedBodyStart = bodyStart;
          matchedBodyEnd = bodyEnd;
          break;
        }
        itemCursor = bodyEnd;
      }
      if (matchedItemIndex >= 0 && (!insertedText.includes("\n") || insertedText === "\n")) {
        const targetItem = block.node.items[matchedItemIndex]!;
        const innerProjection = projectComposerDocument({
          version: 1,
          blocks: targetItem.children,
        });
        const updatedInner = applyTextReplacementToProjection(
          innerProjection,
          deleteFrom - matchedBodyStart,
          Math.min(deleteTo - matchedBodyStart, matchedBodyEnd - matchedBodyStart),
          insertedText,
        );
        const nextItems = [...block.node.items];
        if (insertedText === "\n") {
          const firstChildren: ComposerBlockNode[] = [
            updatedInner.document.blocks[0] ?? { type: "paragraph", children: [] },
          ];
          const restChildren: ComposerBlockNode[] =
            updatedInner.document.blocks.length > 1
              ? updatedInner.document.blocks.slice(1)
              : [{ type: "paragraph", children: [] }];
          nextItems.splice(
            matchedItemIndex,
            1,
            { ...targetItem, children: firstChildren },
            { id: createClientId(), children: restChildren },
          );
        } else {
          nextItems[matchedItemIndex] = {
            ...targetItem,
            children: updatedInner.document.blocks,
          };
        }
        const nextBlocks = [...projection.document.blocks];
        nextBlocks[i] = {
          ...block.node,
          items: nextItems,
        };
        return projectComposerDocument({ version: 1, blocks: nextBlocks });
      }
    }
  }

  // General block splice:
  // 1) Keep blocks completely before `deleteFrom` untouched (`block.end < deleteFrom`).
  // 2) Keep blocks completely after `deleteTo` untouched (`block.start > deleteTo`).
  // 3) Reconstruct affected middle region preserving untouched inline runs and atomic tokens.
  const leadingBlocks: ComposerBlockNode[] = [];
  const trailingBlocks: ComposerBlockNode[] = [];
  const affectedBlocks: ProjectedBlock[] = [];

  for (const block of projection.blocks) {
    if (block.end < deleteFrom) {
      leadingBlocks.push(block.node);
    } else if (block.start > deleteTo) {
      trailingBlocks.push(block.node);
    } else {
      affectedBlocks.push(block);
    }
  }

  const firstAffected = affectedBlocks[0];
  const lastAffected = affectedBlocks.at(-1);

  // Preserve an intact `quote` block when deleting empty trailing paragraph(s) immediately after it.
  if (
    firstAffected?.kind === "structured" &&
    firstAffected.node.type === "quote" &&
    deleteFrom === firstAffected.end &&
    insertedText.length === 0 &&
    affectedBlocks.length > 1 &&
    affectedBlocks.slice(1).every((b) => b.end === b.start && deleteTo >= b.end)
  ) {
    const combined = [...leadingBlocks, firstAffected.node, ...trailingBlocks];
    return projectComposerDocument({
      version: 1,
      blocks: combined,
    });
  }

  // Structured multiline paste: fenced code block or complete multiline JSON object/array.
  const pastedCodeBlock =
    (!preservedAtomics || preservedAtomics.length === 0)
      ? tryParsePastedCodeBlock(insertedText)
      : null;
  if (pastedCodeBlock) {
    const prefixItems: IntermediateItem[] = [];
    if (firstAffected && deleteFrom > firstAffected.start) {
      if (firstAffected.kind === "paragraph") {
        prefixItems.push(...collectParagraphSliceItems(firstAffected, firstAffected.start, deleteFrom));
      } else {
        prefixItems.push(...paragraphsFromPlainText(firstAffected.text.slice(0, deleteFrom - firstAffected.start)));
      }
    }
    const suffixItems: IntermediateItem[] = [];
    if (lastAffected && deleteTo < lastAffected.end) {
      if (lastAffected.kind === "paragraph") {
        suffixItems.push(...collectParagraphSliceItems(lastAffected, deleteTo, lastAffected.end));
      } else {
        suffixItems.push(...paragraphsFromPlainText(lastAffected.text.slice(deleteTo - lastAffected.start)));
      }
    }
    const emitBlocksFromItems = (seq: readonly IntermediateItem[]): ComposerBlockNode[] => {
      if (seq.length === 0) return [];
      const out: ComposerBlockNode[] = [];
      let cur: Exclude<IntermediateItem, { kind: "paragraph-break" }>[] = [];
      for (const it of seq) {
        if (it.kind === "paragraph-break") {
          out.push(buildParagraphFromItems(cur));
          cur = [];
        } else {
          cur.push(it);
        }
      }
      out.push(buildParagraphFromItems(cur));
      return out;
    };
    const combined: ComposerBlockNode[] = [
      ...leadingBlocks,
      ...emitBlocksFromItems(prefixItems),
      pastedCodeBlock,
      ...emitBlocksFromItems(suffixItems),
      ...trailingBlocks,
    ];
    return projectComposerDocument({
      version: 1,
      blocks: combined,
    });
  }

  const items: IntermediateItem[] = [];

  if (firstAffected && deleteFrom > firstAffected.start) {
    if (firstAffected.kind === "paragraph") {
      items.push(...collectParagraphSliceItems(firstAffected, firstAffected.start, deleteFrom));
    } else {
      const survivingPrefix = firstAffected.text.slice(0, deleteFrom - firstAffected.start);
      items.push(...paragraphsFromPlainText(survivingPrefix));
    }
  }

  if (insertedText.length > 0) {
    const inherited =
      deleteFrom === deleteTo ? formattingStrictlyAt(projection, deleteFrom) : {};
    items.push(
      ...paragraphsFromPlainText(
        insertedText,
        inherited.marks,
        inherited.linkHref,
        preservedAtomics,
      ),
    );
  }

  if (lastAffected && deleteTo < lastAffected.end) {
    if (lastAffected.kind === "paragraph") {
      items.push(...collectParagraphSliceItems(lastAffected, deleteTo, lastAffected.end));
    } else {
      const survivingSuffix = lastAffected.text.slice(deleteTo - lastAffected.start);
      items.push(...paragraphsFromPlainText(survivingSuffix));
    }
  }

  const middleBlocks: ComposerBlockNode[] = [];
  let currentParagraphItems: Exclude<IntermediateItem, { kind: "paragraph-break" }>[] = [];
  for (const item of items) {
    if (item.kind === "paragraph-break") {
      middleBlocks.push(buildParagraphFromItems(currentParagraphItems));
      currentParagraphItems = [];
    } else {
      currentParagraphItems.push(item);
    }
  }
  // Emit at least one paragraph if the affected region replaced existing blocks,
  // unless deletion removed a boundary newline right before/after untouched blocks.
  const deletedOnlyBlockSeparator =
    affectedBlocks.length === 0 && insertedText.length === 0 && deleteTo > deleteFrom;
  if (!deletedOnlyBlockSeparator) {
    middleBlocks.push(buildParagraphFromItems(currentParagraphItems));
  } else if (insertedText.length > 0) {
    middleBlocks.push(buildParagraphFromItems(currentParagraphItems));
  }

  const wrappedMiddleBlocks: ComposerBlockNode[] =
    middleBlocks.length > 0 &&
    affectedBlocks.length > 0 &&
    affectedBlocks.every((b) => b.kind === "structured" && b.node.type === "quote")
      ? [{ type: "quote", children: middleBlocks }]
      : middleBlocks;

  const combined = [...leadingBlocks, ...wrappedMiddleBlocks, ...trailingBlocks];
  const normalizedBlocks: ComposerBlockNode[] =
    combined.length === 0 ? [{ type: "paragraph", children: [] }] : combined;

  return projectComposerDocument({
    version: 1,
    blocks: normalizedBlocks,
  });
}

/**
 * Reconciles a raw `<textview>` edit against the previous `ComposerTextProjection`,
 * enforcing ProseMirror-compatible whole-token atomic deletion on Backspace/Delete
 * at token boundaries while degrading partial interior edits to plain text.
 */
export function reconcileComposerTextEdit(
  previous: ComposerTextProjection,
  rawNextText: string,
  prevSelection?: ComposerSelectionRange,
  rawNextSelection?: ComposerSelectionRange,
): ComposerTextEditResult {
  const nextText = rawNextText.replace(/\r\n?/gu, "\n");
  if (nextText === previous.text) {
    return {
      projection: previous,
      selection: normalizeSelection(rawNextSelection ?? prevSelection, previous.text.length),
      rewroteBuffer: false,
    };
  }

  const normalizedPrevSel = prevSelection
    ? normalizeSelection(prevSelection, previous.text.length)
    : undefined;
  const normalizedNextSel = rawNextSelection
    ? normalizeSelection(rawNextSelection, nextText.length)
    : undefined;

  let { deleteFrom, deleteTo, insertedText } = resolveTextEditWindow(
    previous.text,
    nextText,
    normalizedPrevSel,
    normalizedNextSel,
  );
  let rewroteBuffer = rawNextText !== nextText;
  const deletedUnits = deleteTo - deleteFrom;
  const collapsedPrevCaret =
    normalizedPrevSel && normalizedPrevSel[0] === normalizedPrevSel[1]
      ? normalizedPrevSel[0]
      : undefined;

  if (insertedText.length === 0 && deletedUnits > 0 && deletedUnits <= 2) {
    // 1. Atomic Backspace at the trailing edge of `@mention` / `/command` / `resource`.
    // Also matches when `prevSelection` lagged behind a pointer click right after the token
    // (`collapsedPrevCaret` was NOT strictly inside `(span.start, span.end)` and `nextSelection`
    // collapsed right onto `deleteFrom`).
    const trailingAtomic = previous.atomicSpans.find((span) => {
      if (span.end !== deleteTo || deleteFrom <= span.start) return false;
      const prevCaretInsideSpan =
        collapsedPrevCaret !== undefined &&
        collapsedPrevCaret > span.start &&
        collapsedPrevCaret < span.end;
      if (prevCaretInsideSpan) return false;
      return (
        collapsedPrevCaret === undefined ||
        collapsedPrevCaret === span.end ||
        (normalizedNextSel !== undefined &&
          normalizedNextSel[0] === deleteFrom &&
          normalizedNextSel[1] === deleteFrom)
      );
    });
    if (trailingAtomic) {
      deleteFrom = trailingAtomic.start;
      deleteTo = trailingAtomic.end;
      rewroteBuffer = true;
    } else {
      // 2. Atomic forward Delete at the leading edge of `@mention` / `/command` / `resource`.
      const leadingAtomic = previous.atomicSpans.find(
        (span) =>
          span.start === deleteFrom &&
          deleteTo < span.end &&
          (collapsedPrevCaret === span.start ||
            (collapsedPrevCaret !== undefined &&
              (collapsedPrevCaret < span.start || collapsedPrevCaret > span.end) &&
              normalizedNextSel !== undefined &&
              normalizedNextSel[0] === span.start &&
              normalizedNextSel[1] === span.start)),
      );
      if (leadingAtomic) {
        deleteFrom = leadingAtomic.start;
        deleteTo = leadingAtomic.end;
        rewroteBuffer = true;
      }
    }
  }

  let preservedAtomics: ComposerProjectedAtomicSpan[] | undefined;
  if (insertedText.length > 0 && previous.atomicSpans.length > 0) {
    let expandedFrom = deleteFrom;
    let expandedTo = deleteTo;
    for (const span of previous.atomicSpans) {
      const caretInsideSpan =
        collapsedPrevCaret !== undefined &&
        collapsedPrevCaret > span.start &&
        collapsedPrevCaret < span.end;
      if (caretInsideSpan) continue;
      if (expandedFrom > span.start && expandedFrom < span.end) {
        expandedFrom = span.start;
      }
      if (expandedTo > span.start && expandedTo < span.end) {
        expandedTo = span.end;
      }
    }
    if (expandedFrom < deleteFrom || expandedTo > deleteTo) {
      insertedText =
        previous.text.slice(expandedFrom, deleteFrom) +
        insertedText +
        previous.text.slice(deleteTo, expandedTo);
      deleteFrom = expandedFrom;
      deleteTo = expandedTo;
    }
    const candidates = previous.atomicSpans.filter((span) => {
      if (span.start < deleteFrom || span.end > deleteTo) return false;
      const caretInsideSpan =
        collapsedPrevCaret !== undefined &&
        collapsedPrevCaret > span.start &&
        collapsedPrevCaret < span.end;
      return !caretInsideSpan;
    });
    if (candidates.length > 0) {
      preservedAtomics = candidates;
    }
  }

  const nextProjection = applyTextReplacementToProjection(
    previous,
    deleteFrom,
    deleteTo,
    insertedText,
    preservedAtomics,
  );

  const effectiveInsertedLength = Math.max(
    0,
    nextProjection.text.length - (previous.text.length - (deleteTo - deleteFrom)),
  );
  const expectedCaret = clampOffset(deleteFrom + effectiveInsertedLength, nextProjection.text.length);
  const finalSelection: ComposerSelectionRange = rewroteBuffer || nextProjection.text !== rawNextText
    ? [expectedCaret, expectedCaret]
    : normalizedNextSel
      ? normalizeSelection(normalizedNextSel, nextProjection.text.length)
      : [expectedCaret, expectedCaret];

  if (nextProjection.text !== rawNextText) {
    rewroteBuffer = true;
  }

  return {
    projection: nextProjection,
    selection: finalSelection,
    rewroteBuffer,
  };
}

/**
 * Returns true when a collapsed selection sits inside a structured multiline block
 * (`code-block` or `list`) where plain `Enter` on desktop should insert a newline
 * or split the list item rather than immediately submitting the message.
 */
export function isSelectionInsideMultilineBlock(
  projection: ComposerTextProjection,
  selection: ComposerSelectionRange,
): boolean {
  const [from, to] = normalizeSelection(selection, projection.text.length);
  if (from !== to) return false;
  return projection.blocks.some(
    (block) =>
      block.kind === "structured" &&
      (block.node.type === "code-block" || block.node.type === "list") &&
      from >= block.start &&
      from <= block.end,
  );
}

/**
 * Matches ProseMirror `querySuggestion` (`$skill`, `@mention`, `/command`)
 * while masking committed atomic tokens and line breaks with `\0` so an
 * already-inserted `@file` or `/command` never re-triggers the suggestion menu.
 */
export function queryComposerTrigger(
  projection: ComposerTextProjection,
  selection: ComposerSelectionRange,
): ComposerTriggerMatch | null {
  const [from, to] = normalizeSelection(selection, projection.text.length);
  if (from !== to) return null;

  const block = projection.blocks.find((candidate) => from >= candidate.start && from <= candidate.end);
  if (!block || block.kind !== "paragraph") return null;

  // Never trigger while the caret is strictly inside an existing atomic token.
  if (projection.atomicSpans.some((span) => from > span.start && from <= span.end)) {
    return null;
  }

  // Build paragraph text up to `from`, masking atomic tokens and hard-breaks with `\0`.
  const chars = projection.text.slice(block.start, from).split("");
  for (const seg of block.segments) {
    if (seg.start >= from) break;
    if (seg.kind === "atomic" || seg.kind === "hard-break") {
      const maskStart = Math.max(0, seg.start - block.start);
      const maskEnd = Math.min(chars.length, seg.end - block.start);
      for (let idx = maskStart; idx < maskEnd; idx++) {
        chars[idx] = "\0";
      }
    }
  }
  const beforeCursor = chars.join("");

  const matches: ComposerTriggerMatch[] = [];
  const append = (match: RegExpExecArray | null, kind: ComposerTriggerMatch["kind"]) => {
    if (match === null) return;
    const query = match[1] ?? "";
    matches.push({
      kind,
      query,
      from: from - query.length - 1,
      to: from,
    });
  };

  append(/(?:^|[\s([{])\$([^$\0]*)$/u.exec(beforeCursor), "skill");
  append(/(?:^|[\s([{])@([^@\0]*)$/u.exec(beforeCursor), "mention");
  append(/(?:^|\s)\/([\p{L}\p{N}\p{M}.:_/\\-]*)$/u.exec(beforeCursor), "command");

  return matches.sort((left, right) => right.from - left.from)[0] ?? null;
}

export function insertInlineIntoProjection(
  projection: ComposerTextProjection,
  inline: ComposerAtomicInline,
  range: ComposerSelectionRange,
  options: { readonly trailingSpace?: boolean } = {},
): ComposerTextEditResult {
  const [replaceFrom, replaceTo] = normalizeSelection(range, projection.text.length);
  const trailingSpace = options.trailingSpace !== false;

  // First replace `[replaceFrom, replaceTo]` with empty text to preserve surrounding structure.
  const cleared = applyTextReplacementToProjection(projection, replaceFrom, replaceTo, "");

  // Locate target paragraph in `cleared` containing `replaceFrom` (or fallback).
  const targetIndex = cleared.blocks.findIndex(
    (block) => block.kind === "paragraph" && replaceFrom >= block.start && replaceFrom <= block.end,
  );
  if (targetIndex < 0) {
    const tokenText = formatAtomicInlineText(inline) + (trailingSpace ? " " : "");
    const fallback = applyTextReplacementToProjection(cleared, replaceFrom, replaceFrom, tokenText);
    const nextPos = clampOffset(replaceFrom + tokenText.length, fallback.text.length);
    return { projection: fallback, selection: [nextPos, nextPos], rewroteBuffer: true };
  }

  const targetBlock = cleared.blocks[targetIndex] as Extract<ProjectedBlock, { kind: "paragraph" }>;
  const beforeItems = collectParagraphSliceItems(targetBlock, targetBlock.start, replaceFrom);
  const afterItems = collectParagraphSliceItems(targetBlock, replaceFrom, targetBlock.end);
  const insertedItems: Exclude<IntermediateItem, { kind: "paragraph-break" }>[] = [
    ...(beforeItems.filter((item): item is Exclude<IntermediateItem, { kind: "paragraph-break" }> => item.kind !== "paragraph-break")),
    { kind: "atomic", inline },
    ...(trailingSpace ? [{ kind: "text" as const, text: " " }] : []),
    ...(afterItems.filter((item): item is Exclude<IntermediateItem, { kind: "paragraph-break" }> => item.kind !== "paragraph-break")),
  ];

  const nextBlocks = [...cleared.document.blocks];
  nextBlocks[targetIndex] = buildParagraphFromItems(insertedItems);
  const nextProjection = projectComposerDocument({ version: 1, blocks: nextBlocks });
  const caret = clampOffset(
    replaceFrom + formatAtomicInlineText(inline).length + (trailingSpace ? 1 : 0),
    nextProjection.text.length,
  );
  return {
    projection: nextProjection,
    selection: [caret, caret],
    rewroteBuffer: true,
  };
}

export function appendQuoteToDocument(
  doc: ComposerDocument,
  rawQuoteText: string,
): { readonly projection: ComposerTextProjection; readonly selection: ComposerSelectionRange } {
  const trimmed = rawQuoteText.replace(/\r\n?/gu, "\n").trim();
  const quoteParagraphs: ComposerParagraphNode[] = trimmed.split("\n").map((line) => ({
    type: "paragraph",
    children: line.length > 0 ? [{ type: "text", text: line }] : [],
  }));
  const quoteNode: ComposerBlockNode = {
    type: "quote",
    children: quoteParagraphs.length > 0 ? quoteParagraphs : [{ type: "paragraph", children: [] }],
  };
  const trailingParagraph: ComposerParagraphNode = { type: "paragraph", children: [] };
  const existingBlocks = isComposerDocumentEmpty(doc) ? [] : [...doc.blocks];
  const nextDocument: ComposerDocument = {
    version: 1,
    blocks: [...existingBlocks, quoteNode, trailingParagraph],
  };
  const projection = projectComposerDocument(nextDocument);
  return {
    projection,
    selection: [projection.text.length, projection.text.length],
  };
}

function shallowRecordsEqual(
  left: Readonly<Record<string, unknown>> | undefined,
  right: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

function composerInlinesEqual(left: ComposerInline, right: ComposerInline): boolean {
  if (left === right) return true;
  if (left.type !== right.type) return false;
  switch (left.type) {
    case "hard-break":
      return true;
    case "text": {
      const r = right as ComposerTextInline;
      if (left.text !== r.text) return false;
      const lm = left.marks ?? [];
      const rm = r.marks ?? [];
      if (lm.length !== rm.length) return false;
      for (let i = 0; i < lm.length; i++) {
        if (lm[i] !== rm[i]) return false;
      }
      return true;
    }
    case "mention": {
      const r = right as ComposerMentionInline;
      return (
        left.id === r.id &&
        left.label === r.label &&
        left.mentionKind === r.mentionKind &&
        left.uri === r.uri &&
        shallowRecordsEqual(left.metadata, r.metadata)
      );
    }
    case "command": {
      const r = right as ComposerCommandInline;
      return (
        left.name === r.name &&
        left.argument === r.argument &&
        left.uri === r.uri &&
        shallowRecordsEqual(left.metadata, r.metadata)
      );
    }
    case "resource": {
      const r = right as ComposerResourceInline;
      return (
        left.id === r.id &&
        left.title === r.title &&
        left.uri === r.uri &&
        left.resourceKind === r.resourceKind &&
        shallowRecordsEqual(left.metadata, r.metadata)
      );
    }
    case "link": {
      const r = right as Extract<ComposerInline, { type: "link" }>;
      if (left.href !== r.href || left.children.length !== r.children.length) return false;
      for (let i = 0; i < left.children.length; i++) {
        if (!composerInlinesEqual(left.children[i]!, r.children[i]!)) return false;
      }
      return true;
    }
  }
}

function composerBlocksEqual(left: ComposerBlockNode, right: ComposerBlockNode): boolean {
  if (left === right) return true;
  if (left.type !== right.type) return false;
  switch (left.type) {
    case "divider":
      return true;
    case "code-block": {
      const r = right as Extract<ComposerBlockNode, { type: "code-block" }>;
      return left.text === r.text && left.language === r.language;
    }
    case "paragraph": {
      const r = right as ComposerParagraphNode;
      if (left.children.length !== r.children.length) return false;
      for (let i = 0; i < left.children.length; i++) {
        if (!composerInlinesEqual(left.children[i]!, r.children[i]!)) return false;
      }
      return true;
    }
    case "quote": {
      const r = right as Extract<ComposerBlockNode, { type: "quote" }>;
      if (left.children.length !== r.children.length) return false;
      for (let i = 0; i < left.children.length; i++) {
        if (!composerBlocksEqual(left.children[i]!, r.children[i]!)) return false;
      }
      return true;
    }
    case "list": {
      const r = right as Extract<ComposerBlockNode, { type: "list" }>;
      if (left.ordered !== r.ordered || left.start !== r.start || left.items.length !== r.items.length) {
        return false;
      }
      for (let i = 0; i < left.items.length; i++) {
        const li = left.items[i]!;
        const ri = r.items[i]!;
        if (li === ri) continue;
        if (li.id !== ri.id || li.children.length !== ri.children.length) return false;
        for (let k = 0; k < li.children.length; k++) {
          if (!composerBlocksEqual(li.children[k]!, ri.children[k]!)) return false;
        }
      }
      return true;
    }
  }
}

/**
 * Fast reference-short-circuiting structural equality for `ComposerDocument`
 * (eliminates `JSON.stringify` allocations on the keystroke hot path).
 */
export function composerDocumentsEqual(left: ComposerDocument, right: ComposerDocument): boolean {
  if (left === right) return true;
  if (left.version !== right.version || left.blocks.length !== right.blocks.length) return false;
  for (let i = 0; i < left.blocks.length; i++) {
    if (!composerBlocksEqual(left.blocks[i]!, right.blocks[i]!)) return false;
  }
  return true;
}

interface HistoryEntry {
  readonly document: ComposerDocument;
  readonly selection: ComposerSelectionRange;
}

const MAX_UNDO_HISTORY = 100;

/**
 * Stateful per-Controller text-projection session implementing undo/redo,
 * external Draft synchronization, atomic token insertion, quote appending,
 * and provisional dictation (`TransientTextInput`) without DOM dependencies.
 */
export class ComposerTextProjectionSession {
  #draftId: string;
  #projection: ComposerTextProjection;
  #selection: ComposerSelectionRange;
  #undoByDraft = new Map<string, HistoryEntry[]>();
  #redoByDraft = new Map<string, HistoryEntry[]>();
  #transient: {
    readonly baseProjection: ComposerTextProjection;
    readonly baseSelection: ComposerSelectionRange;
    text: string;
  } | null = null;

  constructor(draftId: string, initialDocument: ComposerDocument = createEmptyComposerDocument()) {
    this.#draftId = draftId;
    this.#projection = projectComposerDocument(initialDocument);
    this.#selection = [this.#projection.text.length, this.#projection.text.length];
  }

  get draftId(): string {
    return this.#draftId;
  }

  get projection(): ComposerTextProjection {
    return this.#projection;
  }

  get displayText(): string {
    if (!this.#transient || this.#transient.text.length === 0) {
      return this.#projection.text;
    }
    const [from, to] = normalizeSelection(
      this.#transient.baseSelection,
      this.#transient.baseProjection.text.length,
    );
    const baseText = this.#transient.baseProjection.text;
    return baseText.slice(0, from) + this.#transient.text + baseText.slice(to);
  }

  get selection(): ComposerSelectionRange {
    if (this.#transient && this.#transient.text.length > 0) {
      const [from] = normalizeSelection(
        this.#transient.baseSelection,
        this.#transient.baseProjection.text.length,
      );
      const pos = from + this.#transient.text.length;
      return [pos, pos];
    }
    return this.#selection;
  }

  syncExternalDraft(draftId: string, doc: ComposerDocument): boolean {
    const draftChanged = draftId !== this.#draftId;
    if (draftChanged) {
      this.#draftId = draftId;
      this.#transient = null;
      this.#projection = projectComposerDocument(doc);
      this.#selection = [this.#projection.text.length, this.#projection.text.length];
      return true;
    }
    if (composerDocumentsEqual(doc, this.#projection.document)) {
      return false;
    }
    this.#transient = null;
    this.#projection = projectComposerDocument(doc);
    this.#selection = normalizeSelection(this.#selection, this.#projection.text.length);
    return true;
  }

  setSelection(selection: ComposerSelectionRange): void {
    this.#selection = normalizeSelection(selection, this.#projection.text.length);
  }

  /**
   * Steps caret or selection focus across an adjacent `@mention`, `$skill`, or `/command`
   * atomic token in a single keystroke (`ArrowLeft` / `ArrowRight`), matching ProseMirror
   * atomic inline node cursor semantics. Returns `null` when normal character movement applies.
   */
  stepAtomicCursor(direction: -1 | 1, expandSelection = false): ComposerSelectionRange | null {
    const spans = this.#projection.atomicSpans;
    if (spans.length === 0) return null;
    const [from, to] = normalizeSelection(this.#selection, this.#projection.text.length);
    if (!expandSelection && from !== to) {
      return null;
    }
    if (direction === -1) {
      const caret = from;
      const hit = spans.find((span) => caret > span.start && caret <= span.end);
      if (!hit) return null;
      const nextRange: ComposerSelectionRange = expandSelection
        ? [hit.start, to]
        : [hit.start, hit.start];
      this.#selection = nextRange;
      return nextRange;
    }
    const caret = to;
    const hit = spans.find((span) => caret >= span.start && caret < span.end);
    if (!hit) return null;
    const nextRange: ComposerSelectionRange = expandSelection
      ? [from, hit.end]
      : [hit.end, hit.end];
    this.#selection = nextRange;
    return nextRange;
  }

  applyUserTextEdit(
    rawNextText: string,
    nextSelection?: ComposerSelectionRange,
  ): ComposerTextEditResult {
    this.#transient = null;
    const beforeDoc = this.#projection.document;
    const beforeSel = this.#selection;
    const result = reconcileComposerTextEdit(
      this.#projection,
      rawNextText,
      this.#selection,
      nextSelection,
    );
    if (!composerDocumentsEqual(result.projection.document, beforeDoc)) {
      this.#pushUndo(beforeDoc, beforeSel);
    }
    this.#projection = result.projection;
    this.#selection = result.selection;
    return result;
  }

  insertText(text: string): ComposerTextEditResult {
    this.#transient = null;
    const prevLength = this.#projection.text.length;
    const [from, to] = normalizeSelection(this.#selection, prevLength);
    this.#pushUndo(this.#projection.document, this.#selection);
    const normalized = text.replace(/\r\n?/gu, "\n");
    const nextProjection = applyTextReplacementToProjection(this.#projection, from, to, normalized);
    const effectiveInsertedLength = Math.max(
      normalized.length,
      nextProjection.text.length - (prevLength - (to - from)),
    );
    const caret = clampOffset(from + effectiveInsertedLength, nextProjection.text.length);
    this.#projection = nextProjection;
    this.#selection = [caret, caret];
    return { projection: nextProjection, selection: this.#selection, rewroteBuffer: true };
  }

  insertAtomicInline(
    inline: ComposerAtomicInline,
    range?: ComposerSelectionRange,
    options?: { readonly trailingSpace?: boolean },
  ): ComposerTextEditResult {
    this.#transient = null;
    const targetRange = range ?? this.#selection;
    this.#pushUndo(this.#projection.document, this.#selection);
    const result = insertInlineIntoProjection(this.#projection, inline, targetRange, options);
    this.#projection = result.projection;
    this.#selection = result.selection;
    return result;
  }

  appendQuote(text: string): ComposerTextEditResult {
    this.#transient = null;
    this.#pushUndo(this.#projection.document, this.#selection);
    const result = appendQuoteToDocument(this.#projection.document, text);
    this.#projection = result.projection;
    this.#selection = result.selection;
    return { projection: result.projection, selection: result.selection, rewroteBuffer: true };
  }

  beginTransientInput(): {
    update(text: string): void;
    commit(text: string, policy?: "selection" | "append"): ComposerTextEditResult;
    cancel(): void;
  } {
    const baseProjection = this.#projection;
    const baseSelection = this.#selection;
    const state = { baseProjection, baseSelection, text: "" };
    this.#transient = state;

    return {
      update: (text: string) => {
        if (this.#transient !== state) return;
        state.text = text.replace(/\r\n?/gu, "\n");
      },
      commit: (text: string, policy: "selection" | "append" = "selection") => {
        const normalized = text.replace(/\r\n?/gu, "\n");
        this.#transient = null;
        if (normalized.length === 0) {
          return { projection: this.#projection, selection: this.#selection, rewroteBuffer: false };
        }
        this.#pushUndo(baseProjection.document, baseSelection);
        let insertAt: ComposerSelectionRange = baseSelection;
        let payload = normalized;
        if (policy === "append") {
          const end = baseProjection.text.length;
          insertAt = [end, end];
          if (end > 0 && !/\s$/u.test(baseProjection.text) && !/^\s/u.test(payload)) {
            payload = ` ${payload}`;
          }
        }
        const [from, to] = normalizeSelection(insertAt, baseProjection.text.length);
        const nextProjection = applyTextReplacementToProjection(baseProjection, from, to, payload);
        const caret = clampOffset(from + payload.length, nextProjection.text.length);
        this.#projection = nextProjection;
        this.#selection = [caret, caret];
        return { projection: nextProjection, selection: this.#selection, rewroteBuffer: true };
      },
      cancel: () => {
        if (this.#transient !== state) return;
        this.#transient = null;
      },
    };
  }

  undo(): ComposerTextEditResult | null {
    const stack = this.#undoByDraft.get(this.#draftId);
    const entry = stack?.pop();
    if (!entry) return null;
    this.#transient = null;
    const redo = this.#redoByDraft.get(this.#draftId) ?? [];
    redo.push({ document: this.#projection.document, selection: this.#selection });
    this.#redoByDraft.set(this.#draftId, redo);
    this.#projection = projectComposerDocument(entry.document);
    this.#selection = normalizeSelection(entry.selection, this.#projection.text.length);
    return { projection: this.#projection, selection: this.#selection, rewroteBuffer: true };
  }

  redo(): ComposerTextEditResult | null {
    const stack = this.#redoByDraft.get(this.#draftId);
    const entry = stack?.pop();
    if (!entry) return null;
    this.#transient = null;
    const undo = this.#undoByDraft.get(this.#draftId) ?? [];
    undo.push({ document: this.#projection.document, selection: this.#selection });
    this.#undoByDraft.set(this.#draftId, undo);
    this.#projection = projectComposerDocument(entry.document);
    this.#selection = normalizeSelection(entry.selection, this.#projection.text.length);
    return { projection: this.#projection, selection: this.#selection, rewroteBuffer: true };
  }

  #pushUndo(doc: ComposerDocument, selection: ComposerSelectionRange): void {
    const stack = this.#undoByDraft.get(this.#draftId) ?? [];
    stack.push({ document: doc, selection });
    if (stack.length > MAX_UNDO_HISTORY) {
      stack.shift();
    }
    this.#undoByDraft.set(this.#draftId, stack);
    this.#redoByDraft.delete(this.#draftId);
  }
}
