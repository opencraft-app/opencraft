import assert from "node:assert/strict";
import test from "node:test";
import { MANUAL_WORKBENCH_PORT, workbenchServerPort } from "../../apps/workbench-web/server-port.js";

test("manual Workbench starts keep 10000 while automation can bind port 0", () => {
  assert.deepEqual(workbenchServerPort(undefined), { port: MANUAL_WORKBENCH_PORT, strictPort: true });
  assert.deepEqual(workbenchServerPort(""), { port: MANUAL_WORKBENCH_PORT, strictPort: true });
  assert.deepEqual(workbenchServerPort("   "), { port: MANUAL_WORKBENCH_PORT, strictPort: true });
  assert.deepEqual(workbenchServerPort("0"), { port: 0, strictPort: false });
  assert.deepEqual(workbenchServerPort("12345"), { port: 12345, strictPort: true });
  for (const invalid of ["nope", "-1", "65536", "1.5", "0x10"]) {
    assert.throws(() => workbenchServerPort(invalid), /OPENCRAFT_WORKBENCH_PORT/u, invalid);
  }
});
