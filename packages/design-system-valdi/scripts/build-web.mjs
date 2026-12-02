import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(packageDir, "../..");
const defaultOutFile = path.join(repoRoot, "packages/design-system-web/vendor/valdi-web/valdi-web-bundle.mjs");

const valdiWorkspace = process.env.VALDI_WORKSPACE ? path.resolve(process.env.VALDI_WORKSPACE) : "";
if (!valdiWorkspace || !existsSync(valdiWorkspace)) {
  throw new Error("Set VALDI_WORKSPACE to a Snapchat/Valdi checkout.");
}

const bazelBin =
  process.env.VALDI_BAZEL ||
  (existsSync("/private/tmp/valdi-toolchain/bin/bazel") ? "/private/tmp/valdi-toolchain/bin/bazel" : "bazel");

const [destination = defaultOutFile, ...extraBazelArgs] = process.argv.slice(2);
const outFile = path.resolve(destination);

const stageRel = "apps/opencraft_design_valdi";
const stageDir = path.join(valdiWorkspace, stageRel);
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });
for (const name of ["BUILD.bazel", "tsconfig.json", "src"]) {
  cpSync(path.join(packageDir, name), path.join(stageDir, name), { recursive: true });
}

if (process.env.VALDI_SKIP_BAZEL !== "1") {
  const diskCacheDir = path.join(process.env.HOME || tmpdir(), ".cache/opencraft/valdi-bazel-disk");
  mkdirSync(diskCacheDir, { recursive: true });
  execFileSync(
    bazelBin,
    [
      "build",
      `//${stageRel}:opencraft_valdi_web_npm`,
      "--snap_flavor=platform_development",
      "--define=enable_web=true",
      "--@valdi//bzl/valdi:assets_mode=inline",
      `--disk_cache=${diskCacheDir}`,
      ...extraBazelArgs,
    ],
    { cwd: valdiWorkspace, stdio: "inherit" },
  );
}

const bazelOutBin = path.join(valdiWorkspace, "bazel-bin");
const webPkgDir = path.join(bazelOutBin, stageRel, "opencraft_valdi_web_npm");
const apiVersionPath = path.join(bazelOutBin, stageRel, "opencraft_valdi_web_npm.valdi_api_version.json");
const valdiApiVersion = JSON.parse(readFileSync(apiVersionPath, "utf8").trim());
if (!Number.isSafeInteger(valdiApiVersion) || valdiApiVersion < 0) {
  throw new Error(`Invalid Valdi API version: ${String(valdiApiVersion)}`);
}

const scratch = mkdtempSync(path.join(tmpdir(), "opencraft-valdi-web-entry-"));
try {
  const pathShimFile = path.join(scratch, "path-browserify-shim.cjs");
  writeFileSync(
    pathShimFile,
    readFileSync(path.join(valdiWorkspace, "bzl/valdi/app_templates/web_path_browserify_shim.js.tpl"), "utf8"),
  );

  const indexSource = readFileSync(path.join(packageDir, "src/index.ts"), "utf8");
  const runtimeExportNames = [];
  for (const blockMatch of indexSource.matchAll(/export\s*\{([^}]+)\}\s*from\s*['"][^'"]+['"]/g)) {
    const specifiers = blockMatch[1].split(",");
    for (const rawSpec of specifiers) {
      const spec = rawSpec.trim();
      if (!spec || spec.startsWith("type ")) continue;
      const asParts = spec.split(/\s+as\s+/);
      const exportedName = (asParts[1] ?? asParts[0]).trim();
      if (exportedName && !runtimeExportNames.includes(exportedName)) {
        runtimeExportNames.push(exportedName);
      }
    }
  }

  const stagedPkgDir = path.join(scratch, "valdi-stage/opencraft_valdi_web_npm");
  cpSync(webPkgDir, stagedPkgDir, { recursive: true, dereference: true });

  // Patch Web TextView runtime bugs:
  // 1) Defer `focused` focus/blur to a microtask so focus listeners never render re-entrantly inside an update pass.
  // 2) Guard `onReturn` against IME composition (`isComposing` / `keyCode === 229`) and `Shift+Enter` line breaks.
  // 3) Resolve caret/selection inside ShadowRoot via `shadowRoot.getSelection()` / `getComposedRanges(shadowRoot)`
  //    (in Shadow DOM, `document.getSelection().anchorNode` retargets to the shadow host, breaking `element.contains`).
  const stagedTextViewPath = path.join(stagedPkgDir, "src/web_renderer/src/elements/TextViewElementClass.js");
  if (existsSync(stagedTextViewPath)) {
    let tvSource = readFileSync(stagedTextViewPath, "utf8");
    const returnFixed = tvSource.replace(
      /if\s*\(\s*event\.key\s*===\s*['"]Enter['"]\s*\)/g,
      'if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && !event.shiftKey)',
    );
    if (returnFixed === tvSource) {
      throw new Error("Expected to patch onReturn Enter guard in TextViewElementClass.js");
    }
    tvSource = returnFixed.replace(
      /if\s*\(\s*focused\s*\)\s*\{\s*element\.focus\(\);\s*\}\s*else\s*\{\s*element\.blur\(\);\s*\}/,
      "queueMicrotask(() => { if (focused) { element.focus(); } else { element.blur(); } });",
    );
    const shadowSelectionPatch = `function syncTextViewSelectionFromDom(element, context) {
    const doc = element.ownerDocument || document;
    const root = typeof element.getRootNode === "function" ? element.getRootNode() : doc;
    let anchorNode = null, anchorOffset = 0, focusNode = null, focusOffset = 0;
    const shadowSel = root && root !== doc && typeof root.getSelection === "function" ? root.getSelection() : null;
    if (shadowSel && shadowSel.anchorNode && shadowSel.focusNode && element.contains(shadowSel.anchorNode) && element.contains(shadowSel.focusNode)) {
      anchorNode = shadowSel.anchorNode; anchorOffset = shadowSel.anchorOffset;
      focusNode = shadowSel.focusNode; focusOffset = shadowSel.focusOffset;
    } else if (typeof doc.getSelection === "function") {
      const sel = doc.getSelection();
      if (sel && sel.anchorNode && sel.focusNode && element.contains(sel.anchorNode) && element.contains(sel.focusNode)) {
        anchorNode = sel.anchorNode; anchorOffset = sel.anchorOffset;
        focusNode = sel.focusNode; focusOffset = sel.focusOffset;
      } else if (sel && root && root !== doc && typeof sel.getComposedRanges === "function") {
        try {
          const ranges = sel.getComposedRanges(root);
          const r = ranges && ranges[0];
          if (r && element.contains(r.startContainer) && element.contains(r.endContainer)) {
            anchorNode = r.startContainer; anchorOffset = r.startOffset;
            focusNode = r.endContainer; focusOffset = r.endOffset;
          }
        } catch {}
      }
    }
    if (!anchorNode || !focusNode) {
      if (typeof element.selectionStart === "number" && typeof element.selectionEnd === "number") {
        const textLen = (element.textContent || "").length;
        const state = getTextViewState(element, context);
        state.selectionStart = Math.max(0, Math.min(element.selectionStart, textLen));
        state.selectionEnd = Math.max(state.selectionStart, Math.min(element.selectionEnd, textLen));
      }
      return;
    }
    const startOff = textOffsetForNode(element, anchorNode, anchorOffset);
    const endOff = textOffsetForNode(element, focusNode, focusOffset);
    const state = getTextViewState(element, context);
    state.selectionStart = Math.min(startOff, endOff);
    state.selectionEnd = Math.max(startOff, endOff);
    element.selectionStart = state.selectionStart;
    element.selectionEnd = state.selectionEnd;
}`;
    const selectionRe = /function\s+syncTextViewSelectionFromDom\s*\(\s*element\s*,\s*context\s*\)\s*\{[\s\S]*?\n\}/;
    if (!selectionRe.test(tvSource)) {
      throw new Error("Expected to patch syncTextViewSelectionFromDom in TextViewElementClass.js");
    }
    tvSource = tvSource.replace(selectionRe, shadowSelectionPatch);
    // 4) Pill-boundary-aware `findTextPosition` + Shadow DOM `setBaseAndExtent()` selection placement.
    const findPosPatch = `function findTextPosition(root, targetOffset) {
    let remaining = Math.max(0, targetOffset);
    let lastTextNode;
    const allTextNodes = [];
    const collect = (node) => {
      if (node.nodeType === 3) { allTextNodes.push(node); return; }
      for (let i = 0; i < node.childNodes.length; i++) collect(node.childNodes.item(i));
    };
    collect(root);
    for (let idx = 0; idx < allTextNodes.length; idx++) {
      const node = allTextNodes[idx];
      lastTextNode = node;
      const length = (node.textContent || "").length;
      if (remaining < length) {
        return { node, offset: remaining };
      }
      if (remaining === length) {
        const parentStyled = Boolean(node.parentElement && node.parentElement !== root && node.parentElement.style && node.parentElement.style.backgroundColor);
        if (parentStyled && idx + 1 < allTextNodes.length) {
          return { node: allTextNodes[idx + 1], offset: 0 };
        }
        return { node, offset: remaining };
      }
      remaining -= length;
    }
    return { node: lastTextNode !== undefined ? lastTextNode : root, offset: lastTextNode ? textNodeLength(lastTextNode) : 0 };
}`;
    const findPosRe = /function\s+findTextPosition\s*\(\s*root\s*,\s*targetOffset\s*\)\s*\{[\s\S]*?\n\}/;
    if (!findPosRe.test(tvSource)) {
      throw new Error("Expected to patch findTextPosition in TextViewElementClass.js");
    }
    tvSource = tvSource.replace(findPosRe, findPosPatch);

    const applySelPatch = `function applyTextViewSelection(element, selectionStart, selectionEnd) {
    element.selectionStart = selectionStart;
    element.selectionEnd = selectionEnd;
    if (typeof document.createRange !== "function" || typeof document.getSelection !== "function") {
      return;
    }
    if (!element.firstChild && typeof document.createTextNode === "function") {
      element.appendChild(document.createTextNode(""));
    }
    const start = findTextPosition(element, selectionStart);
    const end = findTextPosition(element, selectionEnd);
    const selection = document.getSelection();
    if (selection && typeof selection.setBaseAndExtent === "function") {
      try { selection.setBaseAndExtent(start.node, start.offset, end.node, end.offset); return; } catch {}
    }
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    if (selection) { selection.removeAllRanges(); selection.addRange(range); }
}`;
    const applySelRe = /function\s+applyTextViewSelection\s*\(\s*element\s*,\s*selectionStart\s*,\s*selectionEnd\s*\)\s*\{[\s\S]*?\n\}/;
    if (!applySelRe.test(tvSource)) {
      throw new Error("Expected to patch applyTextViewSelection in TextViewElementClass.js");
    }
    tvSource = tvSource.replace(applySelRe, applySelPatch);

    // 5) Invalidate rendered signature when native DOM `input` mutates child nodes directly.
    const syncValueRe = /function\s+syncTextViewValueFromDom\s*\(\s*element\s*,\s*context\s*\)\s*\{[\s\S]*?\n\}/;
    if (!syncValueRe.test(tvSource)) {
      throw new Error("Expected to patch syncTextViewValueFromDom in TextViewElementClass.js");
    }
    tvSource = tvSource.replace(
      syncValueRe,
      `function syncTextViewValueFromDom(element, context) {
    const text = element.textContent != null ? element.textContent : "";
    const state = getTextViewState(element, context);
    state.value = text;
    state.__renderedSig = undefined;
    element.value = text;
    updateTextViewPlaceholderVisibility(element, text);
    syncTextViewSelectionFromDom(element, context);
    return text;
}`,
    );

    // 6) Preserve live caret across AttributedText re-renders, skip no-op DOM churn, and never abort active IME composition.
    const renderContentPatch = `function attributedValueSignature(val) {
    if (!Array.isArray(val)) return "plain:" + (val === undefined || val === null ? "" : String(val));
    let out = "attr:";
    for (let i = 0; i < val.length; i++) {
      const v = val[i];
      out += (typeof v === "function" ? "#fn" : typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)) + "|";
    }
    return out;
}
function renderTextViewContent(element, context, attributeName) {
    const state = getTextViewState(element, context);
    if (element.__valdiComposing) {
      return;
    }
    const parsedAttributedText = (0, parseAttributedText_1.isAttributedText)(state.value) ? parseAttributedText_1.ParsedAttributedText.parse(state.value) : undefined;
    const text = parsedAttributedText ? parsedAttributedText.toString() : plainTextValue(state.value);
    element.value = text;
    updateTextViewPlaceholderVisibility(element, text);
    const nextSig = attributedValueSignature(state.value);
    if (!state.backgroundEffectColor && state.__renderedSig === nextSig && element.textContent === text && (text.length > 0 || element.childNodes.length <= 1)) {
      return;
    }
    const wasActive = (0, ElementClassSupport_1.getActiveElement)(element) === element;
    if (wasActive) {
      syncTextViewSelectionFromDom(element, context);
    }
    element.replaceChildren();
    if (parsedAttributedText) {
      const container = (0, parseAttributedText_1.renderAttributedText)(parsedAttributedText, context);
      if (container.lastChild && container.lastChild.nodeType === 1 && container.lastChild.style && container.lastChild.style.backgroundColor) {
        container.appendChild(document.createTextNode(""));
      }
      applyBackgroundEffect(container, state);
      const renderedContent = state.backgroundEffectColor ? wrapBackgroundEffectContent(container, state) : container;
      element.appendChild(renderedContent);
      (0, TextAnimationRegistry_1.registerTextAnimationParticipant)(element, container, context);
      (0, parseAttributedText_1.registerAttributedTextLayouts)(context, attributeName, parsedAttributedText, container, renderedContent);
      state.__renderedSig = nextSig;
      if (wasActive) {
        applyTextViewSelection(element, Math.min(state.selectionStart, text.length), Math.min(state.selectionEnd, text.length));
      }
      return;
    }
    (0, TextAnimationRegistry_1.unregisterTextAnimationParticipant)(context);
    (0, parseAttributedText_1.unregisterAttributedTextLayouts)(context, attributeName);
    if (state.backgroundEffectColor) {
      const span = document.createElement("span");
      span.textContent = text;
      applyBackgroundEffect(span, state);
      element.appendChild(wrapBackgroundEffectContent(span, state));
      state.__renderedSig = nextSig;
      if (wasActive) {
        applyTextViewSelection(element, Math.min(state.selectionStart, text.length), Math.min(state.selectionEnd, text.length));
      }
      return;
    }
    element.textContent = text;
    state.__renderedSig = nextSig;
    if (wasActive) {
      applyTextViewSelection(element, Math.min(state.selectionStart, text.length), Math.min(state.selectionEnd, text.length));
    }
}`;
    const renderContentRe = /function\s+renderTextViewContent\s*\(\s*element\s*,\s*context\s*,\s*attributeName\s*\)\s*\{[\s\S]*?\n\}/;
    if (!renderContentRe.test(tvSource)) {
      throw new Error("Expected to patch renderTextViewContent in TextViewElementClass.js");
    }
    tvSource = tvSource.replace(renderContentRe, renderContentPatch);

    // 7) Enable vertical scrolling past maxHeight, track IME composition, and expose data-composer-input on `<textview>`.
    const numberOfLinesRe = /function\s+numberOfLinesAttributeApplier\s*\(\s*\)\s*\{[\s\S]*?\n\}/;
    if (!numberOfLinesRe.test(tvSource)) {
      throw new Error("Expected to patch numberOfLinesAttributeApplier in TextViewElementClass.js");
    }
    tvSource = tvSource.replace(
      numberOfLinesRe,
      `function numberOfLinesAttributeApplier() {
    const binder = new AttributesBinder_1.AttributesBinder();
    binder.bindNumberAttribute("numberOfLines", (element, value) => {
        if (value <= 0) {
            element.style.removeProperty("-webkit-line-clamp");
            element.style.removeProperty("-webkit-box-orient");
            element.style.display = "";
            element.style.overflowX = "hidden";
            element.style.overflowY = "auto";
            return;
        }
        element.style.display = "-webkit-box";
        element.style.overflow = "hidden";
        element.style.setProperty("-webkit-line-clamp", String(value));
        element.style.setProperty("-webkit-box-orient", "vertical");
    }, element => {
        element.style.removeProperty("-webkit-line-clamp");
        element.style.removeProperty("-webkit-box-orient");
        element.style.display = "";
        element.style.overflowX = "hidden";
        element.style.overflowY = "auto";
    }, LAYOUT_DEPENDENT);
    return binder.attributeAppliers.numberOfLines;
}`,
    );

    const overflowHiddenRe = /overflow:\s*['"]hidden['"]\s*,/;
    if (!overflowHiddenRe.test(tvSource)) {
      throw new Error("Expected to patch initial overflow in TextViewElementClass.js");
    }
    tvSource = tvSource.replace(overflowHiddenRe, 'overflowX: "hidden",\n            overflowY: "auto",');

    const createElRe = /element\.contentEditable\s*=\s*['"]plaintext-only['"]\s*;/;
    if (!createElRe.test(tvSource)) {
      throw new Error("Expected to patch onCreateElement in TextViewElementClass.js");
    }
    tvSource = tvSource.replace(
      createElRe,
      `element.contentEditable = "plaintext-only";
        element.setAttribute("data-composer-input", "true");
        element.__valdiComposing = false;
        element.addEventListener("compositionstart", () => { element.__valdiComposing = true; });
        element.addEventListener("compositionend", () => { element.__valdiComposing = false; });`,
    );
    chmodSync(stagedTextViewPath, 0o644);
    writeFileSync(stagedTextViewPath, tvSource, "utf8");
  }

  // Enable mouse/touch text selection on `<label selectable={true}>` in Web Shadow DOM
  // (`createBaseLayoutItemElement` defaults to `pointerEvents: "none"`).
  const stagedLabelPath = path.join(stagedPkgDir, "src/web_renderer/src/elements/LabelElementClass.js");
  if (existsSync(stagedLabelPath)) {
    const labelSource = readFileSync(stagedLabelPath, "utf8");
    const selectableRe =
      /binder\.bindBooleanAttribute\(['"]selectable['"],\s*\(element,\s*selectable\)\s*=>\s*\{\s*element\.style\.userSelect\s*=\s*selectable\s*\?\s*['"]text['"]\s*:\s*['"]none['"];\s*\},\s*element\s*=>\s*\{\s*element\.style\.userSelect\s*=\s*['"]none['"];\s*\}\);/;
    if (!selectableRe.test(labelSource)) {
      throw new Error("Expected to patch selectable attribute in LabelElementClass.js");
    }
    const patchedLabel = labelSource.replace(
      selectableRe,
      `binder.bindBooleanAttribute("selectable", (element, selectable) => {
        element.style.userSelect = selectable ? "text" : "none";
        element.style.pointerEvents = selectable ? "auto" : "none";
    }, element => {
        element.style.userSelect = "none";
        element.style.pointerEvents = "none";
    });`,
    );
    chmodSync(stagedLabelPath, 0o644);
    writeFileSync(stagedLabelPath, patchedLabel, "utf8");
  }

  // Keep native browser/Node `console` and `setTimeout` intact when Valdi Web bundle is imported in Node SSR/tests.
  const stagedPostInitPath = path.join(stagedPkgDir, "src/valdi_core/src/PostInit.js");
  if (existsSync(stagedPostInitPath)) {
    const postInitSource = readFileSync(stagedPostInitPath, "utf8");
    const isWebRe = /const\s+isWeb\s*=\s*typeof\s+globalThis\.location\s*!==\s*['"]undefined['"]\s*;/;
    if (!isWebRe.test(postInitSource)) {
      throw new Error("Expected to patch isWeb check in PostInit.js");
    }
    chmodSync(stagedPostInitPath, 0o644);
    writeFileSync(stagedPostInitPath, postInitSource.replace(isWebRe, "const isWeb = true;"), "utf8");
  }

  const entryFile = path.join(scratch, "valdi-stage/entry.mjs");
  writeFileSync(
    entryFile,
    [
      `import "./opencraft_valdi_web_npm/src/web_renderer/src/ValdiWebRuntime.js";`,
      `import webRendererModule from "./opencraft_valdi_web_npm/src/web_renderer/src/ValdiWebRenderer.js";`,
      `import designModule from "./opencraft_valdi_web_npm/src/opencraft_design_valdi/src/index.js";`,
      `import webViewRegistryModule from "./opencraft_valdi_web_npm/src/web_renderer/src/WebViewClassRegistry.js";`,
      `export const ValdiWebRenderer = webRendererModule.ValdiWebRenderer;`,
      `export const registerWebViewClass = webViewRegistryModule.registerWebViewClass;`,
      ...runtimeExportNames.map((name) => `export const ${name} = designModule.${name};`),
    ].join("\n") + "\n",
  );

  const nodeModuleDirs = [
    path.join(bazelOutBin, "bzl/valdi/npm/node_modules"),
    path.join(bazelOutBin, "external/valdi/bzl/valdi/npm/node_modules"),
    path.join(bazelOutBin, "external/valdi+/bzl/valdi/npm/node_modules"),
  ].filter(existsSync);

  mkdirSync(path.dirname(outFile), { recursive: true });
  await build({
    absWorkingDir: scratch,
    entryPoints: [entryFile],
    outfile: outFile,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["safari16.6", "ios16.6", "chrome116", "firefox115"],
    minifySyntax: true,
    minifyWhitespace: false,
    legalComments: "inline",
    define: {
      __VALDI_API_VERSION__: JSON.stringify(valdiApiVersion),
    },
    alias: {
      opencraft_valdi_web_npm: stagedPkgDir,
      "path-browserify": pathShimFile,
    },
    nodePaths: nodeModuleDirs,
    loader: {
      ".bin": "binary",
      ".protodecl": "binary",
      ".png": "dataurl",
      ".jpg": "dataurl",
      ".jpeg": "dataurl",
      ".svg": "dataurl",
      ".webp": "dataurl",
    },
    banner: {
      js: "// Generated by packages/design-system-valdi/scripts/build-web.mjs (Snap Valdi MIT — see NOTICE)\n",
    },
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const bundleSource = readFileSync(outFile, "utf8");
const emittedExports = new Set();
for (const block of bundleSource.matchAll(/\bexport\s*\{([^}]+)\}/g)) {
  for (const part of block[1].split(",")) {
    const tokens = part.trim().split(/\s+as\s+/);
    const exported = (tokens[1] ?? tokens[0]).trim();
    if (exported) emittedExports.add(exported);
  }
}

const dtsPath = outFile.replace(/\.mjs$/, ".d.mts");
if (existsSync(dtsPath)) {
  const dtsSource = readFileSync(dtsPath, "utf8");
  const missingExports = [];
  for (const m of dtsSource.matchAll(/^export\s+declare\s+(?:const|function|class)\s+([A-Za-z0-9_]+)/gm)) {
    const name = m[1];
    if (!emittedExports.has(name)) {
      missingExports.push(name);
    }
  }
  if (missingExports.length > 0) {
    throw new Error(
      `Valdi Web bundle missing runtime exports declared in ${path.basename(dtsPath)}: ${missingExports.join(", ")}`,
    );
  }
}

console.log(`Built & verified Valdi Web ESM bundle (${emittedExports.size} exports) -> ${outFile}`);
