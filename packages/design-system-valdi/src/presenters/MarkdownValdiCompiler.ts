/**
 * Pure-TypeScript Markdown, Code, Inline/Block Math, GFM Table & Embed AST Compiler.
 *
 * Zero DOM, React, or `valdi_core` UI dependencies so it compiles identically inside:
 * - Web / Electron (`@opencraft/design-system-valdi/presenters` & `valdi-web-bundle.mjs`)
 * - iOS JSCore (`OpenCraftValdi_ios.xcframework`)
 * - Android QuickJS (`OpenCraftValdi_android.aar`)
 */

export type ValdiCompiledCodeTokenRole =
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

export interface ValdiCompiledCodeToken {
  readonly text: string;
  readonly role: ValdiCompiledCodeTokenRole;
}

export interface ValdiCompiledRichSpan {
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

export interface ValdiCompiledListItem {
  readonly key: string;
  readonly checked: boolean | null;
  readonly blocks: readonly ValdiCompiledDocBlock[];
}

export type ValdiCompiledDocBlock =
  | {
      readonly kind: "paragraph";
      readonly key: string;
      readonly spans: readonly ValdiCompiledRichSpan[];
    }
  | {
      readonly kind: "heading";
      readonly key: string;
      readonly depth: 1 | 2 | 3 | 4 | 5 | 6;
      readonly spans: readonly ValdiCompiledRichSpan[];
    }
  | {
      readonly kind: "code-fence";
      readonly key: string;
      readonly language: string | null;
      readonly code: string;
      readonly tokens: readonly ValdiCompiledCodeToken[];
    }
  | {
      readonly kind: "blockquote";
      readonly key: string;
      readonly blocks: readonly ValdiCompiledDocBlock[];
    }
  | {
      readonly kind: "list";
      readonly key: string;
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly ValdiCompiledListItem[];
    }
  | {
      readonly kind: "table";
      readonly key: string;
      readonly align: readonly ("left" | "center" | "right" | null)[];
      readonly header: readonly (readonly ValdiCompiledRichSpan[])[];
      readonly rows: readonly (readonly (readonly ValdiCompiledRichSpan[])[])[];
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

const CODE_KEYWORDS = new Set([
  "import",
  "export",
  "from",
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "class",
  "interface",
  "type",
  "extends",
  "implements",
  "new",
  "async",
  "await",
  "try",
  "catch",
  "finally",
  "throw",
  "true",
  "false",
  "null",
  "undefined",
  "struct",
  "enum",
  "func",
  "guard",
  "private",
  "public",
  "readonly",
  "void",
  "val",
  "fun",
  "when",
  "object",
  "sealed",
  "override",
]);

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export function tokenizeValdiCodeLine(line: string, isDiff: boolean): ValdiCompiledCodeToken[] {
  if (isDiff) {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")) {
      return [{ text: line, role: "diff-meta" }];
    }
    if (line.startsWith("+")) {
      return [{ text: line, role: "diff-add" }];
    }
    if (line.startsWith("-")) {
      return [{ text: line, role: "diff-del" }];
    }
  }
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("# ")) {
    return [{ text: line, role: "comment" }];
  }

  const tokens: ValdiCompiledCodeToken[] = [];
  const len = line.length;
  let plainStart = 0;
  let i = 0;

  while (i < len) {
    const ch = line.charCodeAt(i);
    if (ch === 34 || ch === 39 || ch === 96) {
      let end = i + 1;
      let closed = false;
      while (end < len) {
        const c = line.charCodeAt(end);
        if (c === 92) {
          end += 2;
          continue;
        }
        if (c === ch) {
          end += 1;
          closed = true;
          break;
        }
        end += 1;
      }
      if (closed) {
        if (i > plainStart) {
          tokens.push({ text: line.slice(plainStart, i), role: "plain" });
        }
        tokens.push({ text: line.slice(i, end), role: "string" });
        i = end;
        plainStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    const prevIdent = i > 0 && isIdentPart(line.charCodeAt(i - 1));
    if (!prevIdent && isAsciiDigit(ch)) {
      let end = i + 1;
      while (end < len && isAsciiDigit(line.charCodeAt(end))) end += 1;
      if (end + 1 < len && line.charCodeAt(end) === 46 && isAsciiDigit(line.charCodeAt(end + 1))) {
        end += 2;
        while (end < len && isAsciiDigit(line.charCodeAt(end))) end += 1;
      }
      if (end === len || !isIdentPart(line.charCodeAt(end))) {
        if (i > plainStart) {
          tokens.push({ text: line.slice(plainStart, i), role: "plain" });
        }
        tokens.push({ text: line.slice(i, end), role: "number" });
        i = end;
        plainStart = i;
        continue;
      }
    }

    if (!prevIdent && isIdentStart(ch)) {
      let end = i + 1;
      while (end < len && isIdentPart(line.charCodeAt(end))) end += 1;
      if (i > plainStart) {
        tokens.push({ text: line.slice(plainStart, i), role: "plain" });
      }
      const word = line.slice(i, end);
      const afterChar = end < len ? line[end] : "";
      if (CODE_KEYWORDS.has(word)) {
        tokens.push({ text: word, role: "keyword" });
      } else if (ch >= 65 && ch <= 90) {
        tokens.push({ text: word, role: "type" });
      } else if (afterChar === "(") {
        tokens.push({ text: word, role: "function" });
      } else {
        tokens.push({ text: word, role: "plain" });
      }
      i = end;
      plainStart = i;
      continue;
    }

    i += 1;
  }

  if (plainStart < len || tokens.length === 0) {
    tokens.push({ text: line.slice(plainStart), role: "plain" });
  }
  return tokens;
}

export function tokenizeValdiCodeBlock(code: string, language: string | null): readonly ValdiCompiledCodeToken[] {
  const isDiff = language === "diff" || language === "patch";
  const lines = code.split("\n");
  const out: ValdiCompiledCodeToken[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rowTokens = tokenizeValdiCodeLine(lines[i] ?? "", isDiff);
    for (const t of rowTokens) {
      out.push(t);
    }
    if (i < lines.length - 1) {
      out.push({ text: "\n", role: "plain" });
    }
  }
  return out;
}

const INLINE_MATH_SYMBOLS: Readonly<Record<string, string>> = {
  "\\alpha": "α",
  "\\beta": "β",
  "\\gamma": "γ",
  "\\delta": "δ",
  "\\epsilon": "ε",
  "\\theta": "θ",
  "\\lambda": "λ",
  "\\mu": "μ",
  "\\pi": "π",
  "\\sigma": "σ",
  "\\omega": "ω",
  "\\Delta": "Δ",
  "\\Omega": "Ω",
  "\\le": "≤",
  "\\leq": "≤",
  "\\ge": "≥",
  "\\geq": "≥",
  "\\ne": "≠",
  "\\neq": "≠",
  "\\approx": "≈",
  "\\times": "×",
  "\\cdot": "·",
  "\\pm": "±",
  "\\infty": "∞",
  "\\to": "→",
  "\\Rightarrow": "⇒",
  "\\sum": "∑",
};

const SUPERSCRIPTS: Readonly<Record<string, string>> = {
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
  n: "ⁿ",
  i: "ⁱ",
};

const SUBSCRIPTS: Readonly<Record<string, string>> = {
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
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  n: "ₙ",
};

export function formatValdiInlineMath(raw: string): string {
  let out = raw.trim();
  for (const [cmd, sym] of Object.entries(INLINE_MATH_SYMBOLS)) {
    out = out.split(cmd).join(sym);
  }
  out = out.replace(/\^\{([0-9ni+-]+)\}|\^([0-9ni])/g, (_m, g1?: string, g2?: string) => {
    const src = g1 ?? g2 ?? "";
    return Array.from(src)
      .map((ch) => SUPERSCRIPTS[ch] ?? ch)
      .join("");
  });
  out = out.replace(/_\{([0-9ijkn]+)\}|_([0-9ijkn])/g, (_m, g1?: string, g2?: string) => {
    const src = g1 ?? g2 ?? "";
    return Array.from(src)
      .map((ch) => SUBSCRIPTS[ch] ?? ch)
      .join("");
  });
  return out;
}

function isPriceLikeDollarContent(inner: string): boolean {
  if (inner.length === 0) return true;
  let seenDigit = false;
  let seenSep = false;
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner.charCodeAt(i);
    if (c >= 48 && c <= 57) {
      seenDigit = true;
    } else if ((c === 46 || c === 44) && seenDigit && !seenSep && i + 1 < inner.length) {
      seenSep = true;
    } else {
      return false;
    }
  }
  return seenDigit;
}

function isMentionChar(code: number): boolean {
  return isIdentPart(code) || code === 46 || code === 45;
}

export function parseValdiInlineRichSpans(text: string): readonly ValdiCompiledRichSpan[] {
  if (!text) return [{ text: "" }];
  const spans: ValdiCompiledRichSpan[] = [];
  const len = text.length;
  let plainStart = 0;
  let i = 0;

  const flushPlain = (upTo: number): void => {
    if (upTo > plainStart) {
      spans.push({ text: text.slice(plainStart, upTo) });
    }
  };

  while (i < len) {
    // 1. `\(...\)` inline math
    if (text[i] === "\\" && text[i + 1] === "(") {
      const close = text.indexOf("\\)", i + 2);
      if (close > i + 2) {
        flushPlain(i);
        spans.push({ text: formatValdiInlineMath(text.slice(i + 2, close)), italic: true });
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // 2. `$...$` inline math (ignoring currency literals like `$100` followed by prose)
    if (text[i] === "$" && i + 1 < len && !/\s/.test(text[i + 1]!)) {
      let scan = i + 1;
      let close = -1;
      while (scan < len) {
        if (text[scan] === "\\") {
          scan += 2;
          continue;
        }
        if (text[scan] === "$") {
          close = scan;
          break;
        }
        scan += 1;
      }
      if (close > i + 1 && !/\s/.test(text[close - 1]!)) {
        const inner = text.slice(i + 1, close);
        if (!isPriceLikeDollarContent(inner)) {
          flushPlain(i);
          spans.push({ text: formatValdiInlineMath(inner), italic: true });
          i = close + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // 3. `**...**` bold
    if (text[i] === "*" && text[i + 1] === "*") {
      const close = text.indexOf("**", i + 2);
      if (close > i + 2 && !text.slice(i + 2, close).includes("*")) {
        flushPlain(i);
        spans.push({ text: text.slice(i + 2, close), bold: true });
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // 4. `~~...~~` strikethrough
    if (text[i] === "~" && text[i + 1] === "~") {
      const close = text.indexOf("~~", i + 2);
      if (close > i + 2 && !text.slice(i + 2, close).includes("~")) {
        flushPlain(i);
        spans.push({ text: text.slice(i + 2, close), strikethrough: true });
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // 5. `` `...` `` inline code
    if (text[i] === "`") {
      const close = text.indexOf("`", i + 1);
      if (close > i + 1) {
        flushPlain(i);
        spans.push({ text: text.slice(i + 1, close), code: true });
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    // 6. `[label](https://...)` link
    if (text[i] === "[") {
      const closeBracket = text.indexOf("](", i + 1);
      if (closeBracket > i + 1 && !text.slice(i + 1, closeBracket).includes("]")) {
        const urlStart = closeBracket + 2;
        if (text.startsWith("http://", urlStart) || text.startsWith("https://", urlStart)) {
          let urlEnd = urlStart;
          while (urlEnd < len && text[urlEnd] !== ")" && !/\s/.test(text[urlEnd]!)) {
            urlEnd += 1;
          }
          if (urlEnd < len && text[urlEnd] === ")") {
            const label = text.slice(i + 1, closeBracket);
            const href = text.slice(urlStart, urlEnd);
            flushPlain(i);
            spans.push({ text: label, linkHref: href });
            i = urlEnd + 1;
            plainStart = i;
            continue;
          }
        }
      }
    }

    // 7. `*...*` italic
    if (text[i] === "*" && i + 1 < len && text[i + 1] !== "*" && !/\s/.test(text[i + 1]!)) {
      const close = text.indexOf("*", i + 1);
      if (close > i + 1) {
        flushPlain(i);
        spans.push({ text: text.slice(i + 1, close), italic: true });
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    // 8. `@mention`
    if (text[i] === "@" && i + 1 < len && isMentionChar(text.charCodeAt(i + 1))) {
      let end = i + 1;
      while (end < len && isMentionChar(text.charCodeAt(end))) {
        end += 1;
      }
      flushPlain(i);
      spans.push({ text: text.slice(i, end), mentionActorId: text.slice(i + 1, end) });
      i = end;
      plainStart = i;
      continue;
    }

    i += 1;
  }

  flushPlain(len);
  return spans.length > 0 ? spans : [{ text }];
}

function splitGfmTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function parseGfmTableAlignRow(line: string): Array<"left" | "center" | "right" | null> | null {
  if (!line.includes("|") || !line.includes("-")) return null;
  const cells = splitGfmTableRow(line);
  if (cells.length === 0) return null;
  const aligns: Array<"left" | "center" | "right" | null> = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    aligns.push(left && right ? "center" : right ? "right" : left ? "left" : null);
  }
  return aligns;
}

const markdownBlockCache = new Map<string, readonly ValdiCompiledDocBlock[]>();
const MAX_MARKDOWN_CACHE = 256;

export function compileMarkdownToValdiDocBlocks(markdown: string, keyPrefix: string): readonly ValdiCompiledDocBlock[] {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }
  const cacheKey = `${keyPrefix}\0${normalized}`;
  const cached = markdownBlockCache.get(cacheKey);
  if (cached) return cached;

  const lines = normalized.split("\n");
  const blocks: ValdiCompiledDocBlock[] = [];
  let idx = 0;
  let blockSeq = 0;

  while (idx < lines.length) {
    const rawLine = lines[idx] ?? "";
    const trimmed = rawLine.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    // Display math block `$$ ... $$` -> structured `embed` (`embedKind: "math"`)
    if (trimmed.startsWith("$$")) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        const expr = trimmed.slice(2, -2).trim();
        const key = `${keyPrefix}-math-${blockSeq++}`;
        blocks.push({
          kind: "embed",
          key,
          embedKind: "math",
          slotName: `embed-slot-${key}`,
          rawSource: expr,
          label: "math",
        });
        idx += 1;
        continue;
      }
      idx += 1;
      const mathLines: string[] = [];
      while (idx < lines.length && !(lines[idx] ?? "").trim().startsWith("$$")) {
        mathLines.push(lines[idx] ?? "");
        idx += 1;
      }
      if (idx < lines.length) idx += 1;
      const key = `${keyPrefix}-math-${blockSeq++}`;
      blocks.push({
        kind: "embed",
        key,
        embedKind: "math",
        slotName: `embed-slot-${key}`,
        rawSource: mathLines.join("\n").trim(),
        label: "math",
      });
      continue;
    }

    if (trimmed.startsWith("```")) {
      const langRaw = trimmed.slice(3).trim();
      const language = langRaw.length > 0 ? langRaw : null;
      idx += 1;
      const codeLines: string[] = [];
      while (idx < lines.length && !(lines[idx] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[idx] ?? "");
        idx += 1;
      }
      if (idx < lines.length) idx += 1;
      const code = codeLines.join("\n");
      if (language?.toLowerCase() === "mermaid") {
        const key = `${keyPrefix}-mermaid-${blockSeq++}`;
        blocks.push({
          kind: "embed",
          key,
          embedKind: "mermaid",
          slotName: `embed-slot-${key}`,
          rawSource: code,
          label: "mermaid",
        });
      } else {
        blocks.push({
          kind: "code-fence",
          key: `${keyPrefix}-code-${blockSeq++}`,
          language,
          code,
          tokens: tokenizeValdiCodeBlock(code, language),
        });
      }
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: "divider", key: `${keyPrefix}-div-${blockSeq++}` });
      idx += 1;
      continue;
    }

    const standaloneImg = /^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/.exec(trimmed);
    if (standaloneImg) {
      blocks.push({
        kind: "image",
        key: `${keyPrefix}-img-${blockSeq++}`,
        alt: standaloneImg[1] ?? "",
        src: standaloneImg[2]!,
        title: null,
      });
      idx += 1;
      continue;
    }

    if (trimmed.includes("|") && idx + 1 < lines.length) {
      const align = parseGfmTableAlignRow((lines[idx + 1] ?? "").trim());
      if (align) {
        const tableStartIdx = idx;
        const headerCells = splitGfmTableRow(trimmed).map((c) => parseValdiInlineRichSpans(c));
        idx += 2;
        const bodyRows: Array<readonly (readonly ValdiCompiledRichSpan[])[]> = [];
        while (idx < lines.length) {
          const rowCandidate = (lines[idx] ?? "").trim();
          if (!rowCandidate || !rowCandidate.includes("|")) break;
          const cells = splitGfmTableRow(rowCandidate).map((c) => parseValdiInlineRichSpans(c));
          bodyRows.push(cells);
          idx += 1;
        }
        blocks.push({
          kind: "table",
          key: `${keyPrefix}-tbl-${blockSeq++}`,
          align,
          header: headerCells,
          rows: bodyRows,
          markdownSource: lines.slice(tableStartIdx, idx).join("\n"),
        });
        continue;
      }
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const depth = Math.min(6, Math.max(1, headingMatch[1]!.length)) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({
        kind: "heading",
        key: `${keyPrefix}-h-${blockSeq++}`,
        depth,
        spans: parseValdiInlineRichSpans(headingMatch[2]!),
      });
      idx += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (idx < lines.length && (lines[idx] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[idx] ?? "").trim().replace(/^>\s?/, ""));
        idx += 1;
      }
      blocks.push({
        kind: "blockquote",
        key: `${keyPrefix}-quote-${blockSeq++}`,
        blocks: compileMarkdownToValdiDocBlocks(quoteLines.join("\n"), `${keyPrefix}-q${blockSeq}`),
      });
      continue;
    }

    const unorderedMatch = /^[-*+]\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(trimmed);
    const orderedMatch = /^(\d+)\.\s+(.+)$/.exec(trimmed);
    if (unorderedMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const start = orderedMatch ? Number(orderedMatch[1]) || 1 : 1;
      const listItems: ValdiCompiledListItem[] = [];
      while (idx < lines.length) {
        const candidate = (lines[idx] ?? "").trim();
        const uMatch = !ordered ? /^[-*+]\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(candidate) : null;
        const oMatch = ordered ? /^(\d+)\.\s+(.+)$/.exec(candidate) : null;
        if (!uMatch && !oMatch) break;
        const checked = uMatch && uMatch[1] !== undefined ? uMatch[1].toLowerCase() === "x" : null;
        const itemText = uMatch ? uMatch[2]! : oMatch![2]!;
        const itemKey = `${keyPrefix}-li-${blockSeq}-${listItems.length}`;
        listItems.push({
          key: itemKey,
          checked,
          blocks: [
            {
              kind: "paragraph",
              key: `${itemKey}-p`,
              spans: parseValdiInlineRichSpans(itemText),
            },
          ],
        });
        idx += 1;
      }
      blocks.push({
        kind: "list",
        key: `${keyPrefix}-list-${blockSeq++}`,
        ordered,
        start,
        items: listItems,
      });
      continue;
    }

    const paragraphLines: string[] = [];
    while (idx < lines.length) {
      const candidate = lines[idx] ?? "";
      const cTrim = candidate.trim();
      if (
        !cTrim ||
        cTrim.startsWith("```") ||
        cTrim.startsWith("$$") ||
        cTrim.startsWith(">") ||
        /^(#{1,6})\s+/.test(cTrim) ||
        /^[-*+]\s+/.test(cTrim) ||
        /^\d+\.\s+/.test(cTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cTrim)
      ) {
        break;
      }
      paragraphLines.push(cTrim);
      idx += 1;
    }
    blocks.push({
      kind: "paragraph",
      key: `${keyPrefix}-p-${blockSeq++}`,
      spans: parseValdiInlineRichSpans(paragraphLines.join("\n")),
    });
  }

  if (markdownBlockCache.size >= MAX_MARKDOWN_CACHE) {
    const oldest = markdownBlockCache.keys().next().value;
    if (oldest !== undefined) markdownBlockCache.delete(oldest);
  }
  markdownBlockCache.set(cacheKey, blocks);
  return blocks;
}
