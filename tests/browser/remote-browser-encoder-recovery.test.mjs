import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const plain = (value) => JSON.parse(JSON.stringify(value));
const source = readFileSync(
  new URL("../../apps/headless-server/src/remote-browser/worker.cjs", import.meta.url),
  "utf8",
);

function fixture() {
  let epochs = 0,
    invalidations = 0,
    navigations = 0;
  const sent = [],
    messages = [],
    rejected = [];
  const encoder = {
    contents: undefined,
    fail() {
      throw new Error("unexpected encoder failure");
    },
  };
  const pages = new Map(),
    iconDecodes = new Map();
  const context = vm.createContext({
    performance: { now: () => 0 },
    setTimeout: () => 1,
    clearTimeout() {},
    diffArea: () => 100,
    encoder,
    pages,
    iconDecodes,
    recoveringEncoder: false,
    send: (message) => messages.push(message),
    randomUUID: () => `epoch-${++epochs}`,
  });
  vm.runInContext(source.slice(source.indexOf("function stream("), source.indexOf("function navigation(")), context);
  const image = { toBitmap: () => new Uint8Array(40000) };
  const page = (id, visible) => ({
    id,
    width: 100,
    height: 100,
    epoch: `${id}-epoch`,
    document: `${id}-document`,
    visible,
    interactive: true,
    closed: false,
    latest: image,
    productionStats: { captured: 1, bitmap: 0, encoded: 0, fast: 0, slow: 0 },
    productionPlan: {
      fast: { allowed: true, fps: 30, bitrate: 2000000 },
      slow: { allowed: true, fps: 15, bitrate: 700000 },
    },
    productionExpires: 1000,
    window: {
      webContents: {
        invalidate() {
          invalidations++;
        },
        setFrameRate() {},
        loadURL() {
          navigations++;
        },
        reload() {
          navigations++;
        },
      },
    },
  });
  iconDecodes.set("icon", { timer: 1, reject: (error) => rejected.push(error.message) });
  return {
    context,
    encoder,
    pages,
    sent,
    messages,
    rejected,
    page,
    get invalidations() {
      return invalidations;
    },
    get navigations() {
      return navigations;
    },
    connect() {
      encoder.contents = { send: (...x) => sent.push(x) };
    },
  };
}

test("a replacement encoder resumes key frames on the same live document", () => {
  const f = fixture();
  const visible = f.page("visible", true),
    hidden = f.page("hidden", false);
  f.pages.set(visible.id, visible);
  f.pages.set(hidden.id, hidden);
  f.context.stream(visible, "fast").inFlight = true;

  f.context.encoderLost();
  assert.deepEqual(plain(f.messages), [{ type: "encoder-lost" }]);
  assert.deepEqual(f.rejected, ["Icon decoder unavailable"]);
  assert.equal(visible.document, "visible-document");
  assert.notEqual(visible.epoch, "visible-epoch");
  const lostEpoch = visible.epoch;
  assert.equal(f.context.stream(visible, "fast").inFlight, false);

  f.connect();
  f.context.encoderRecovered();
  assert.deepEqual(plain(f.messages), [{ type: "encoder-lost" }, { type: "encoder-recovered" }]);
  const frames = f.sent.filter(([channel]) => channel === "encode-frame").map(([, frame]) => frame);
  assert.deepEqual(plain(frames.map((frame) => [frame.page, frame.bucket, frame.key, frame.epoch])), [
    ["visible", "fast", true, lostEpoch],
    ["visible", "slow", true, lostEpoch],
  ]);
  assert.equal(visible.document, "visible-document");
  assert.equal(f.navigations, 0);
  assert.ok(f.invalidations >= 2);
});

test("initial encoder readiness does not announce a recovery", () => {
  const f = fixture();
  f.connect();
  f.context.encoderRecovered();
  assert.deepEqual(plain(f.messages), []);
});
