import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleRuntime } from "@opencraft/i18n";
import { IntlRuntimeProvider } from "@opencraft/i18n/react";
import { createConversationKey } from "@opencraft/chat-core";
import { composerDocumentToPlainText, createComposerController, type ComposerDocument } from "@opencraft/composer-core";
// This Node suite renders markup; browser styles are exercised by smoke tests.
const styles = registerHooks({
  load(url, context, nextLoad) {
    return /\.(?:css|scss)$/u.test(new URL(url).pathname)
      ? { format: "module", source: "export default {};", shortCircuit: true }
      : nextLoad(url, context);
  },
});
const { OpenCraftComposer } = await import("@opencraft/composer-editor");
styles.deregister();
import { embeddedLocaleCatalogs } from "../../apps/workbench-web/src/i18n/catalogs";

// tsx compiles package sources with the classic JSX runtime.
(globalThis as { React?: typeof React }).React = React;

const selectionCatalog = {
  agents: [],
  permissionProfiles: [],
  models: [
    {
      id: "m",
      value: "m",
      label: "M",
      isDefault: true,
      description: null,
      efforts: [],
      defaultEffort: null,
      inputModalities: ["text"],
    },
  ],
} as const;

const draftDocument: ComposerDocument = {
  version: 1,
  blocks: [{ type: "paragraph", children: [{ type: "text", text: "保留的草稿" }] }],
};

async function renderRejected(
  settlement: { status: "not-sent"; reason: string } | { status: "failed"; error: string },
  localeId: string,
) {
  const locale = new LocaleRuntime(embeddedLocaleCatalogs);
  await locale.update({ localeOverride: localeId });
  let id = 0;
  const controller = createComposerController(
    { type: "existing-thread", key: createConversationKey("test", "rejected") },
    { now: Date.now, createId: () => String(++id) },
  );
  controller.dispatch({ type: "set-document", document: draftDocument });
  const intent = controller.createSubmitIntent();
  controller.dispatch({ type: "set-lifecycle", phase: "submitting" });
  assert.equal(controller.settleSubmission(controller.getSnapshot().draft.id, intent, settlement), true);
  assert.equal(
    composerDocumentToPlainText(controller.getSnapshot().draft.document),
    "保留的草稿",
    "settling a rejected send must keep the draft text",
  );
  return renderToStaticMarkup(
    <IntlRuntimeProvider runtime={locale}>
      <OpenCraftComposer
        controller={controller}
        onSubmit={() => false}
        onCancel={() => {}}
        selectionCatalog={selectionCatalog as never}
        effectiveSelections={{ model: "m" }}
        modelSelectionPolicy="session"
      />
    </IntlRuntimeProvider>,
  );
}

test("a definite pre-start rejection leads with a localized not-sent prompt and keeps the reason secondary", async () => {
  const chinese = await renderRejected({ status: "not-sent", reason: "cliUnavailable" }, "zh-CN");
  assert.match(chinese, /消息未发送，可以重新发送。/u);
  assert.match(chinese, /<small>cliUnavailable<\/small>/u);
  assert.match(chinese, /<small>cliUnavailable<\/small>/u);
  assert.ok(
    chinese.indexOf("消息未发送") < chinese.indexOf("cliUnavailable"),
    "the technical reason is secondary to the not-sent headline",
  );

  const english = await renderRejected({ status: "not-sent", reason: "Execution environment unavailable" }, "en-US");
  assert.match(english, /Message not sent\. You can resend it./u);
  assert.match(english, /Execution environment unavailable/u);
});

test("an uncertain or generic failure keeps its existing single raw-error presentation", async () => {
  const html = await renderRejected(
    { status: "failed", error: "Could not confirm whether the host accepted this message." },
    "zh-CN",
  );
  assert.match(html, /Could not confirm whether the host accepted this message\./u);
  assert.doesNotMatch(html, /消息未发送，可以重新发送。|<small>/u);
});
