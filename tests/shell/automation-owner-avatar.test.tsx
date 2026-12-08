import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChannelPerson } from "@opencraft/appserver-protocol/channels";
import { IdentityAvatarContext } from "../../packages/extension-react/src/identity-avatar";
import { AutomationAvatar } from "../../apps/workbench-web/src/components/automation-people";

// The root tsx harness uses classic JSX; the application Vite target uses automatic JSX.
Object.defineProperty(globalThis, "React", { configurable: true, value: React });

const owner: ChannelPerson = {
  actorId: "human://server/owner",
  displayName: "join-smoke-mason",
  kind: "human",
  canMessage: false,
  avatar: { kind: "employee", name: "join-smoke-mason" },
};
const avatars = {
  id: "fixture.identity",
  resolve: (kind: string, name: string) => (kind === "employee" ? `https://rhrc.woa.com/photo/150/${name}.png` : null),
};
const render = (person?: ChannelPerson, label?: string) =>
  renderToStaticMarkup(
    createElement(
      IdentityAvatarContext.Provider,
      { value: avatars },
      createElement(AutomationAvatar, { person, label }),
    ),
  );

test("a pending owner portrait keeps the initial visible instead of an empty circle", () => {
  const markup = render(owner, "所有者：join-smoke-mason");
  assert.match(markup, /class="automation-management__avatar-initial"[^>]*>J</u);
  assert.match(markup, /src="https:\/\/rhrc\.woa\.com\/photo\/150\/join-smoke-mason\.png"/u);
  assert.match(
    markup,
    /style="visibility:hidden"/u,
    "the photo is still allowed to paint over the initial after loading",
  );
  assert.match(markup, /title="所有者：join-smoke-mason"/u);
  assert.doesNotMatch(markup, /data-unavailable/u);
});

test("an owner without a portrait keeps the initial and does not render an image", () => {
  const markup = render({ ...owner, avatar: undefined }, "所有者：join-smoke-mason");
  assert.match(markup, /class="automation-management__avatar-initial"[^>]*>J</u);
  assert.doesNotMatch(markup, /<img/u);
  assert.doesNotMatch(markup, /data-unavailable/u);
});

test("an unavailable owner keeps the dashed empty circle", () => {
  const markup = render(undefined, "所有者不可用");
  assert.match(markup, /data-unavailable="true"/u);
  assert.doesNotMatch(markup, /automation-management__avatar-initial/u);
  assert.doesNotMatch(markup, /<img/u);
  assert.match(markup, /title="所有者不可用"/u);
});
