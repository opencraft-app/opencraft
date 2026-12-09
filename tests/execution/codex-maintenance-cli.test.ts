import assert from "node:assert/strict";
import test from "node:test";
import { validSplitMaintenanceConfiguration } from "../../apps/codex-core/src/maintenance-cli.js";

const options = {
  endpoint: "/run/opencraft-agent/codex/control.sock",
  appServerEndpoint: "/run/opencraft-agent/codex/app-server.sock",
  proxyPort: 0,
  dataDirectory: "/var/lib/opencraft/codex",
  runtimeDirectory: "/workspace",
  nativeCodexHomeDirectory: "/var/lib/opencraft/native-codex",
  executable: "/opt/opencraft/bin/node",
  authToken: "x".repeat(32),
};

test("split account maintenance accepts the port-0 sentinel used by a bind-0 Core", () => {
  assert.equal(validSplitMaintenanceConfiguration(options), true);
  assert.equal(validSplitMaintenanceConfiguration({ ...options, proxyPort: 45071 }), true);
  assert.equal(validSplitMaintenanceConfiguration({ ...options, proxyPort: -1 }), false);
  assert.equal(validSplitMaintenanceConfiguration({ ...options, proxyPort: 65_536 }), false);
  assert.equal(validSplitMaintenanceConfiguration({ ...options, proxyPort: 1.5 }), false);
  assert.equal(validSplitMaintenanceConfiguration({ ...options, appServerEndpoint: options.endpoint }), false);
  assert.equal(validSplitMaintenanceConfiguration({ ...options, authToken: "short" }), false);
  assert.equal(validSplitMaintenanceConfiguration(options, ["relative/receipt.json"]), false);
  assert.equal(validSplitMaintenanceConfiguration(options, ["/tmp/receipt.json"]), true);
});
