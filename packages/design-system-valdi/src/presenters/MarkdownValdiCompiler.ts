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
  const pattern = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;
  let cursor = 0;
  let match = pattern.exec(line);
  while (match !== null) {
    if (match.index > cursor) {
      tokens.push({ text: line.slice(cursor, match.index), role: "plain" });
    }
    const word = match[0];
    const first = word[0] ?? "";
    const afterChar = line[match.index + word.length] ?? "";
    if (first === '"' || first === "'" || first === "`") {
      tokens.push({ text: word, role: "string" });
    } else if (first >= "0" && first <= "9") {
      tokens.push({ text: word, role: "number" });
    } else if (CODE_KEYWORDS.has(word)) {
      tokens.push({ text: word, role: "keyword" });
    } else if (first >= "A" && first <= "Z") {
      tokens.push({ text: word, role: "type" });
    } else if (afterChar === "(") {
      tokens.push({ text: word, role: "function" });
    } else {
      tokens.push({ text: word, role: "plain" });
    }
    cursor = match.index + word.length;
    match = pattern.exec(line);
  }
  if (cursor < line.length) {
    tokens.push({ text: line.slice(cursor), role: "plain" });
  }
  return tokens;
}

export function tokenizeValdiCodeBlock(
  code: string,
  language: string | null,
): readonly ValdiCompiledCodeToken[] {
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
  out = out.replace(/\^\{([0-9+-ni]+)\}|\^([0-9ni])/g, (_m, g1?: string, g2?: string) => {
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

export function parseValdiInlineRichSpans(text: string): readonly ValdiCompiledRichSpan[] {
  if (!text) return [{ text: "" }];
  const spans: ValdiCompiledRichSpan[] = [];
  const pattern =
    /(\\\((?:[^\\]|\\[^)])+\\\)|\$(?!\s)(?:[^$\\]|\\.)+(?<!\s)\$|\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|\*[^*\s][^*]*\*|@[A-Za-z0-9_.-]+)/g;
  let cursor = 0;
  let match = pattern.exec(text);
  while (match !== null) {
    if (match.index > cursor) {
      spans.push({ text: text.slice(cursor, match.index) });
    }
    const token = match[0];
    if (token.startsWith("\\(") && token.endsWith("\\)") && token.length > 4) {
      spans.push({ text: formatValdiInlineMath(token.slice(2, -2)), italic: true });
    } else if (
      token.startsWith("$") &&
      token.endsWith("$") &&
      token.length > 2 &&
      !/^\$\d+(?:[.,]\d+)?\$$/.test(token)
    ) {
      spans.push({ text: formatValdiInlineMath(token.slice(1, -1)), italic: true });
    } else if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      spans.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith("~~") && token.endsWith("~~") && token.length > 4) {
      spans.push({ text: token.slice(2, -2), strikethrough: true });
    } else if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      spans.push({ text: token.slice(1, -1), code: true });
    } else if (token.startsWith("[") && match[2]) {
      const closeBracket = token.indexOf("](");
      const label = closeBracket > 1 ? token.slice(1, closeBracket) : match[2];
      spans.push({ text: label, linkHref: match[2] });
    } else if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      spans.push({ text: token.slice(1, -1), italic: true });
    } else if (token.startsWith("@") && token.length > 1) {
      spans.push({ text: token, mentionActorId: token.slice(1) });
    } else {
      spans.push({ text: token });
    }
    cursor = match.index + token.length;
    match = pattern.exec(text);
  }
  if (cursor < text.length) {
    spans.push({ text: text.slice(cursor) });
  }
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

export function compileMarkdownToValdiDocBlocks(
  markdown: string,
  keyPrefix: string,
): readonly ValdiCompiledDocBlock[] {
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
