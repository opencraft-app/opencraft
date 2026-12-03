import assert from "node:assert/strict";
import test from "node:test";

import { composerDocumentToPlainText, type ComposerDocument } from "@opencraft/composer-core";
import {
  ComposerTextProjectionSession,
  composerDocumentsEqual,
  isSelectionInsideMultilineBlock,
  projectComposerDocument,
  queryComposerTrigger,
} from "@opencraft/composer-core/text-projection";

const complexDocument: ComposerDocument = {
  version: 1,
  blocks: [
    {
      type: "paragraph",
      children: [
        { type: "text", text: "Inspect ", marks: ["strong"] },
        {
          type: "mention",
          id: "file-1",
          label: "runtime.ts",
          mentionKind: "file",
          uri: "file:///opencraft/runtime.ts",
          metadata: { line: 42 },
        },
        { type: "text", text: " and " },
        {
          type: "link",
          href: "https://example.test/spec",
          children: [{ type: "text", text: "protocol spec", marks: ["emphasis"] }],
        },
        { type: "text", text: " " },
        {
          type: "command",
          name: "review",
          argument: "--deep",
          uri: "command://review",
        },
      ],
    },
    {
      type: "quote",
      children: [
        {
          type: "paragraph",
          children: [{ type: "text", text: "Keep Turn identity." }],
        },
      ],
    },
    {
      type: "code-block",
      language: "ts",
      text: "const turnKey = turn.id;",
    },
  ],
};

test("projection matches composerDocumentToPlainText and preserves untouched structured blocks across edits", () => {
  const projected = projectComposerDocument(complexDocument);
  assert.equal(projected.text, composerDocumentToPlainText(complexDocument));
  assert.equal(projected.atomicSpans.length, 2);

  const session = new ComposerTextProjectionSession("draft-1", complexDocument);
  // Insert text at the very beginning of paragraph 0 without touching mention, link, command, quote, or code-block.
  session.setSelection([0, 0]);
  const edited = session.applyUserTextEdit(`Please ${projected.text}`, [7, 7]);
  assert.equal(edited.rewroteBuffer, false);

  const nextDoc = edited.projection.document;
  assert.equal(nextDoc.blocks.length, 3);
  assert.deepEqual(nextDoc.blocks[1], complexDocument.blocks[1]);
  assert.deepEqual(nextDoc.blocks[2], complexDocument.blocks[2]);

  const firstPara = nextDoc.blocks[0];
  assert.equal(firstPara?.type, "paragraph");
  if (firstPara?.type === "paragraph") {
    assert.deepEqual(firstPara.children[0], { type: "text", text: "Please " });
    assert.deepEqual(firstPara.children[1], { type: "text", text: "Inspect ", marks: ["strong"] });
    assert.deepEqual(
      firstPara.children[2],
      complexDocument.blocks[0]!.type === "paragraph" ? complexDocument.blocks[0]!.children[1] : null,
    );
    assert.deepEqual(
      firstPara.children[4],
      complexDocument.blocks[0]!.type === "paragraph" ? complexDocument.blocks[0]!.children[3] : null,
    );
    assert.deepEqual(
      firstPara.children[6],
      complexDocument.blocks[0]!.type === "paragraph" ? complexDocument.blocks[0]!.children[5] : null,
    );
  }
});

test("Backspace at the end of @mention deletes the entire atomic token, while interior edits degrade only that token to plain text", () => {
  const session = new ComposerTextProjectionSession("draft-atomic");
  session.insertText("Check ");
  const inserted = session.insertAtomicInline({
    type: "mention",
    id: "file-app",
    label: "src/app.tsx",
    mentionKind: "file",
    uri: "file:///repo/src/app.tsx",
  });
  assert.equal(inserted.projection.text, "Check @src/app.tsx ");
  assert.deepEqual(inserted.selection, [19, 19]);

  // Move caret to right after `@src/app.tsx` (offset 18, before trailing space) and simulate 1-char Backspace:
  session.setSelection([18, 18]);
  const afterBackspace = session.applyUserTextEdit("Check @src/app.ts ", [17, 17]);
  assert.equal(afterBackspace.rewroteBuffer, true);
  assert.equal(afterBackspace.projection.text, "Check  ");
  assert.deepEqual(afterBackspace.selection, [6, 6]);
  assert.equal(afterBackspace.projection.atomicSpans.length, 0);

  // Undo restores `@src/app.tsx` with its full URI and metadata!
  const undone = session.undo();
  assert.ok(undone);
  assert.equal(undone.projection.text, "Check @src/app.tsx ");
  assert.equal(undone.projection.atomicSpans.length, 1);
  assert.equal(undone.projection.atomicSpans[0]?.inline.type, "mention");

  // Interior edit: place caret inside `@src/app.tsx` (at offset 11, right after `@src/`) and delete `/`:
  session.setSelection([11, 11]);
  const interiorEdit = session.applyUserTextEdit("Check @srcapp.tsx ", [10, 10]);
  assert.equal(interiorEdit.rewroteBuffer, false);
  assert.equal(interiorEdit.projection.text, "Check @srcapp.tsx ");
  assert.equal(interiorEdit.projection.atomicSpans.length, 0);
  const block = interiorEdit.projection.document.blocks[0];
  assert.equal(block?.type, "paragraph");
  if (block?.type === "paragraph") {
    assert.deepEqual(block.children, [{ type: "text", text: "Check @srcapp.tsx " }]);
  }
});

test("Forward Delete at the start of @mention removes the entire atomic token", () => {
  const session = new ComposerTextProjectionSession("draft-forward-del");
  session.insertAtomicInline(
    {
      type: "command",
      name: "compact",
      uri: "command://compact",
    },
    [0, 0],
    { trailingSpace: true },
  );
  assert.equal(session.projection.text, "/compact ");
  session.setSelection([0, 0]);
  const res = session.applyUserTextEdit("compact ", [0, 0]);
  assert.equal(res.rewroteBuffer, true);
  assert.equal(res.projection.text, " ");
  assert.deepEqual(res.selection, [0, 0]);
  assert.equal(res.projection.atomicSpans.length, 0);
});

test("disambiguates edits inside repeated character runs using caret position", () => {
  const doc: ComposerDocument = {
    version: 1,
    blocks: [
      {
        type: "paragraph",
        children: [
          { type: "text", text: "aa", marks: ["strong"] },
          { type: "text", text: "aa" },
        ],
      },
    ],
  };
  const session = new ComposerTextProjectionSession("draft-repeat", doc);
  // Delete the second 'a' inside the bold prefix (caret moves from 2 to 1):
  session.setSelection([2, 2]);
  const res = session.applyUserTextEdit("aaa", [1, 1]);
  const para = res.projection.document.blocks[0];
  assert.equal(para?.type, "paragraph");
  if (para?.type === "paragraph") {
    assert.deepEqual(para.children, [
      { type: "text", text: "a", marks: ["strong"] },
      { type: "text", text: "aa" },
    ]);
  }
});

test("queryComposerTrigger detects /, @, and $ triggers while masking committed atomic tokens", () => {
  const session = new ComposerTextProjectionSession("draft-triggers");
  session.applyUserTextEdit("/rev", [4, 4]);
  assert.deepEqual(queryComposerTrigger(session.projection, session.selection), {
    kind: "command",
    query: "rev",
    from: 0,
    to: 4,
  });

  // Replace `/rev` with an atomic command token: should NOT re-trigger even without trailing space.
  session.insertAtomicInline({ type: "command", name: "review" }, [0, 4], { trailingSpace: false });
  assert.equal(queryComposerTrigger(session.projection, session.selection), null);

  // Add space + `@src/ind` -> triggers mention
  session.insertText(" @src/ind");
  assert.deepEqual(queryComposerTrigger(session.projection, session.selection), {
    kind: "mention",
    query: "src/ind",
    from: 8,
    to: 16,
  });

  // Commit mention, then type `$lint` -> triggers skill
  session.insertAtomicInline({ type: "mention", id: "1", label: "src/index.ts", mentionKind: "file" }, [8, 16], {
    trailingSpace: true,
  });
  session.insertText("$lint");
  const skillTrigger = queryComposerTrigger(session.projection, session.selection);
  assert.equal(skillTrigger?.kind, "skill");
  assert.equal(skillTrigger?.query, "lint");
});

test("supports appendQuote and transient dictation input without polluting undo stack until commit", () => {
  const session = new ComposerTextProjectionSession("draft-quote-dictation");
  const quoted = session.appendQuote("quoted line");
  assert.equal(quoted.projection.document.blocks.length, 2);
  assert.equal(quoted.projection.document.blocks[0]?.type, "quote");
  assert.equal(quoted.projection.document.blocks[1]?.type, "paragraph");

  const dictation = session.beginTransientInput();
  dictation.update("hello ");
  assert.equal(session.displayText, "quoted line\nhello ");
  // Underlying durable projection is untouched before commit:
  assert.equal(session.projection.text, "quoted line\n");

  const committed = dictation.commit("hello world", "append");
  assert.equal(committed.projection.text, "quoted line\nhello world");

  // Single undo steps back cleanly to right before dictation commit!
  const afterUndo = session.undo();
  assert.equal(afterUndo?.projection.text, "quoted line\n");
});

test("atomic Backspace still deletes whole @mention when prevSelection lagged behind a pointer click", () => {
  const session = new ComposerTextProjectionSession("draft-stale-sel");
  session.insertText("Inspect ");
  session.insertAtomicInline({
    type: "mention",
    id: "file-main",
    label: "src/main.ts",
    mentionKind: "file",
    uri: "file:///repo/src/main.ts",
  });
  session.insertText("carefully");
  assert.equal(session.projection.text, "Inspect @src/main.ts carefully");

  // Leave `session` selection stale at [0, 0], then simulate user clicking at offset 20
  // (immediately after `@src/main.ts`) and pressing Backspace -> new text missing `s` at [19, 19]:
  session.setSelection([0, 0]);
  const res = session.applyUserTextEdit("Inspect @src/main.t carefully", [19, 19]);
  assert.equal(res.rewroteBuffer, true);
  assert.equal(res.projection.text, "Inspect  carefully");
  assert.deepEqual(res.selection, [8, 8]);
  assert.equal(res.projection.atomicSpans.length, 0);
});

test("preserves multi-paragraph quote and list block structures (including nested @mentions) during in-place edits", () => {
  const richDoc: ComposerDocument = {
    version: 1,
    blocks: [
      {
        type: "quote",
        children: [
          { type: "paragraph", children: [{ type: "text", text: "First quoted line" }] },
          {
            type: "paragraph",
            children: [
              { type: "text", text: "Second line with " },
              { type: "mention", id: "m1", label: "spec.md", mentionKind: "file", uri: "file:///spec.md" },
            ],
          },
        ],
      },
      {
        type: "list",
        ordered: false,
        items: [
          {
            id: "item-a",
            children: [{ type: "paragraph", children: [{ type: "text", text: "Keep owner boundary" }] }],
          },
          {
            id: "item-b",
            children: [
              {
                type: "paragraph",
                children: [
                  { type: "text", text: "Verify " },
                  { type: "mention", id: "m2", label: "tests.ts", mentionKind: "file" },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const session = new ComposerTextProjectionSession("draft-structured", richDoc);
  // Both nested @mentions (inside quote and inside list) are projected into atomicSpans!
  assert.equal(session.projection.atomicSpans.length, 2);
  assert.equal(session.projection.atomicSpans[0]?.text, "@spec.md");
  assert.equal(session.projection.atomicSpans[1]?.text, "@tests.ts");

  // 1) Edit inside the second paragraph of the multi-paragraph quote:
  const beforeText = session.projection.text;
  const updatedQuoteText = beforeText.replace("First quoted line", "Updated quoted line");
  const newCaret = "Updated quoted line".length;
  const res1 = session.applyUserTextEdit(updatedQuoteText, [newCaret, newCaret]);
  assert.equal(res1.projection.document.blocks[0]?.type, "quote");
  if (res1.projection.document.blocks[0]?.type === "quote") {
    assert.equal(res1.projection.document.blocks[0].children.length, 2);
  }

  // 2) Edit inside item-a body of the bullet list without flattening the list or losing item-b's @mention!
  const listEditText = session.projection.text.replace("- Keep owner boundary", "- Keep strict owner boundary");
  const res2 = session.applyUserTextEdit(listEditText);
  const listBlock = res2.projection.document.blocks[1];
  assert.equal(listBlock?.type, "list");
  if (listBlock?.type === "list") {
    assert.equal(listBlock.items.length, 2);
    assert.equal(listBlock.items[0]?.id, "item-a");
    assert.equal(listBlock.items[1]?.id, "item-b");
  }
  assert.equal(res2.projection.atomicSpans.length, 2);

  // 3) Fast structural equality matches deep clone without JSON.stringify churn:
  const cloned: ComposerDocument = JSON.parse(JSON.stringify(res2.projection.document));
  assert.equal(composerDocumentsEqual(res2.projection.document, cloned), true);
  assert.equal(session.syncExternalDraft("draft-structured", cloned), false);
});

test("isSelectionInsideMultilineBlock detects code-block/list and newline splits list items cleanly", () => {
  const doc: ComposerDocument = {
    version: 1,
    blocks: [
      { type: "paragraph", children: [{ type: "text", text: "Intro line" }] },
      { type: "code-block", language: "ts", text: "const x = 1;" },
      {
        type: "list",
        ordered: false,
        items: [
          {
            id: "li-1",
            children: [{ type: "paragraph", children: [{ type: "text", text: "AlphaBeta" }] }],
          },
        ],
      },
    ],
  };

  const session = new ComposerTextProjectionSession("draft-multiline-enter", doc);
  // Caret in paragraph -> false
  assert.equal(isSelectionInsideMultilineBlock(session.projection, [3, 3]), false);

  // Caret inside code-block -> true, and inserting "\n" keeps code-block multiline
  const codeIdx = session.projection.text.indexOf("const x = 1;") + 6;
  session.setSelection([codeIdx, codeIdx]);
  assert.equal(isSelectionInsideMultilineBlock(session.projection, session.selection), true);
  const afterCodeEnter = session.insertText("\n");
  const codeBlock = afterCodeEnter.projection.document.blocks[1];
  assert.equal(codeBlock?.type, "code-block");
  if (codeBlock?.type === "code-block") {
    assert.equal(codeBlock.text, "const \nx = 1;");
  }

  // Caret inside list item after "Alpha" -> true, and inserting "\n" splits into 2 list items!
  const splitPos = session.projection.text.indexOf("AlphaBeta") + "Alpha".length;
  session.setSelection([splitPos, splitPos]);
  assert.equal(isSelectionInsideMultilineBlock(session.projection, session.selection), true);
  const afterListSplit = session.insertText("\n");
  const splitList = afterListSplit.projection.document.blocks[2];
  assert.equal(splitList?.type, "list");
  if (splitList?.type === "list") {
    assert.equal(splitList.items.length, 2);
    assert.equal(composerDocumentToPlainText({ version: 1, blocks: [splitList] }), "- Alpha\n- Beta");
  }
  // Caret lands right at the start of "Beta" (after synthesized `\n- `)!
  assert.equal(afterListSplit.projection.text.slice(afterListSplit.selection[0]), "Beta");
});

test("preserves duplicate and prefix-colliding @mentions in order across autocorrect and sentence rewrites", () => {
  const session = new ComposerTextProjectionSession("draft-multi-anchor");
  session.insertText("plz compare ");
  session.insertAtomicInline({
    type: "mention",
    id: "pkg-a-index",
    label: "index.ts",
    mentionKind: "file",
    uri: "file:///packages/a/index.ts",
  });
  session.insertText("with ");
  session.insertAtomicInline({
    type: "mention",
    id: "pkg-b-index",
    label: "index.ts",
    mentionKind: "file",
    uri: "file:///packages/b/index.ts",
  });
  session.insertText("teh!");
  assert.equal(session.projection.text, "plz compare @index.ts with @index.ts teh!");
  assert.equal(session.projection.atomicSpans.length, 2);

  // Simulate full-sentence autocorrect/grammar rewrite touching both ends and middle prose:
  const rewritten = session.applyUserTextEdit(
    "Please compare @index.ts and @index.ts right now.",
  );
  assert.equal(rewritten.projection.atomicSpans.length, 2);
  assert.equal(
    rewritten.projection.atomicSpans[0]?.inline.type === "mention"
      ? rewritten.projection.atomicSpans[0].inline.uri
      : null,
    "file:///packages/a/index.ts",
  );
  assert.equal(
    rewritten.projection.atomicSpans[1]?.inline.type === "mention"
      ? rewritten.projection.atomicSpans[1].inline.uri
      : null,
    "file:///packages/b/index.ts",
  );

  // Prefix collision: prepending `@src/b.ts and ` before `@src/a.ts` without selection hints
  // (where naive common-prefix `@src/` would slice `@src/a.ts` in half):
  const collisionSession = new ComposerTextProjectionSession("draft-prefix-collision");
  collisionSession.insertAtomicInline({
    type: "mention",
    id: "file-a",
    label: "src/a.ts",
    mentionKind: "file",
    uri: "file:///repo/src/a.ts",
  });
  collisionSession.insertText("is broken");
  assert.equal(collisionSession.projection.text, "@src/a.ts is broken");
  const afterCollision = collisionSession.applyUserTextEdit("@src/b.ts and @src/a.ts are broken");
  assert.equal(afterCollision.projection.atomicSpans.length, 1);
  assert.equal(afterCollision.projection.atomicSpans[0]?.text, "@src/a.ts");
  assert.equal(
    afterCollision.projection.atomicSpans[0]?.inline.type === "mention"
      ? afterCollision.projection.atomicSpans[0].inline.uri
      : null,
    "file:///repo/src/a.ts",
  );
});

test("preserves quote wrapper when deleting trailing empty paragraph after appendQuote", () => {
  const session = new ComposerTextProjectionSession("draft-quote-backspace");
  session.appendQuote("Keep Turn identity.");
  assert.equal(session.projection.text, "Keep Turn identity.\n");
  assert.equal(session.projection.document.blocks[0]?.type, "quote");

  // Backspace deleting the trailing newline at [19, 20]:
  session.setSelection([20, 20]);
  const res = session.applyUserTextEdit("Keep Turn identity.", [19, 19]);
  assert.equal(res.projection.document.blocks.length, 1);
  assert.equal(res.projection.document.blocks[0]?.type, "quote");
});

test("recognizes pasted multiline JSON and explicit fenced code blocks as structured code-blocks", () => {
  const jsonSession = new ComposerTextProjectionSession("draft-json-paste");
  const rawJson = '{\n  "engine": "valdi",\n  "strict": true\n}';
  const jsonRes = jsonSession.applyUserTextEdit(rawJson, [rawJson.length, rawJson.length]);
  assert.equal(jsonRes.rewroteBuffer, false);
  assert.equal(jsonRes.projection.document.blocks.length, 1);
  assert.deepEqual(jsonRes.projection.document.blocks[0], {
    type: "code-block",
    language: "json",
    text: rawJson,
  });

  const fenceSession = new ComposerTextProjectionSession("draft-fence-paste");
  const rawFence = "```rust\nfn main() {\n    println!(\"ok\");\n}\n```";
  const fenceRes = fenceSession.insertText(rawFence);
  assert.equal(fenceRes.projection.document.blocks.length, 1);
  assert.deepEqual(fenceRes.projection.document.blocks[0], {
    type: "code-block",
    language: "rust",
    text: 'fn main() {\n    println!("ok");\n}',
  });
});

test("stepAtomicCursor leaps across @mention and $skill pills in a single ArrowLeft / ArrowRight keystroke", () => {
  const session = new ComposerTextProjectionSession("draft-atomic-leap");
  session.insertText("Check ");
  session.insertAtomicInline({
    type: "mention",
    id: "file-app",
    label: "src/app.tsx",
    mentionKind: "file",
    uri: "file:///repo/src/app.tsx",
  });
  session.insertText("now");
  // Projected text: "Check @src/app.tsx now" -> "@src/app.tsx" spans [6, 18]
  assert.equal(session.projection.text, "Check @src/app.tsx now");
  assert.deepEqual(session.projection.atomicSpans[0], {
    start: 6,
    end: 18,
    text: "@src/app.tsx",
    inline: {
      type: "mention",
      id: "file-app",
      label: "src/app.tsx",
      mentionKind: "file",
      uri: "file:///repo/src/app.tsx",
    },
  });

  // Normal plain-text position returns null
  session.setSelection([20, 20]);
  assert.equal(session.stepAtomicCursor(-1), null);

  // At trailing edge [18, 18], ArrowLeft leaps to [6, 6]
  session.setSelection([18, 18]);
  assert.deepEqual(session.stepAtomicCursor(-1), [6, 6]);

  // At leading edge [6, 6], ArrowRight leaps to [18, 18]
  assert.deepEqual(session.stepAtomicCursor(1), [18, 18]);

  // Shift+ArrowLeft from [18, 18] expands selection across the entire pill [6, 18]
  assert.deepEqual(session.stepAtomicCursor(-1, true), [6, 18]);
});
