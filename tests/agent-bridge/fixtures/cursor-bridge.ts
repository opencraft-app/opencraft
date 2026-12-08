import { CursorError } from "../../../apps/cursor-bridge/src/cursor.js";
import { InputFiles } from "../../../apps/cursor-bridge/src/input.js";
import { appendFileSync } from "node:fs";
import { access, appendFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { runCursorStdio } from "../../../apps/cursor-bridge/src/main.js";
import type { CursorRun } from "../../../apps/cursor-bridge/src/types.js";
import type { RunResult } from "@cursor/sdk";
const outcome = process.env.CURSOR_FIXTURE_OUTCOME;
const nativeLog = process.env.CURSOR_FIXTURE_LOG;
async function waitForSignal(suffix: string, stopped = () => false) {
  while (!stopped() && !await access(nativeLog + suffix).then(() => true, () => false)) await delay(5);
}
let unblockPreparation: (() => void) | undefined;
let preparations = 0;
const prepare = InputFiles.prototype.prepare;
InputFiles.prototype.prepare = async function () {
  if (outcome === "preparing-cleanup" && ++preparations > 1) {
    const blocked = new Promise<void>((resolve) => { unblockPreparation = resolve; });
    await appendFile(nativeLog!, "steer-preparing\n");
    await blocked;
  }
  if (process.env.CURSOR_FIXTURE_OUTCOME === "start-preparation-retry" && ++preparations === 1) {
    await prepare.call(this);
    throw Error("fixture attachment staging failed");
  }
  if (outcome === "start-stop-before-send") {
    const prepared = await prepare.call(this);
    await appendFile(nativeLog!, "preparing\n");
    await waitForSignal(".start-release");
    return prepared;
  }
  return prepare.call(this);
};
const dispose = InputFiles.prototype.dispose;
InputFiles.prototype.dispose = async function () {
  if (["cleanup-retry", "preparing-cleanup"].includes(process.env.CURSOR_FIXTURE_OUTCOME ?? "")) {
    try { await access(process.env.CURSOR_FIXTURE_LOG + ".cleanup-ok"); } catch { throw Error("fixture cleanup blocked"); }
  }
  await dispose.call(this);
};
let closes = 0;
let count = 0;
let creates = 0;
const shutdownLog = process.env.CURSOR_FIXTURE_OUTCOME === "stdio-shutdown" ? process.env.CURSOR_FIXTURE_LOG : undefined;
if (shutdownLog) process.on("SIGTERM", () => appendFileSync(shutdownLog, "signal\n"));
runCursorStdio({ hasCredentials: async () => process.env.CURSOR_FIXTURE_AUTH !== "missing", models: async () => [{ id: "fixture", name: "Fixture" }], create: async () => {
  if (process.env.CURSOR_FIXTURE_OUTCOME === "create-retry" && creates++ === 0) throw new CursorError("invalid", "Check the requested model");
  return ({
  agentId: "fixture-agent", close: async () => {
    if (process.env.CURSOR_FIXTURE_OUTCOME === "close-retry" && closes++ === 0) throw Error("fixture close blocked");
    if (shutdownLog) await appendFile(shutdownLog, "closed\n");
  }, send: async () => {
    const id = `fixture-run-${++count}`;
    if (nativeLog) await appendFile(nativeLog, "send\n");
    if (outcome === "start-stop-during-send") await waitForSignal(".start-release");
    let resolve!: (r: RunResult) => void;
    const terminal = new Promise<RunResult>((r) => { resolve = r; });
    let cancelled = false;
    // Host tests release completion after exercising the active turn.
    // Shutdown and stop scenarios only complete through native cancellation.
    if (!shutdownLog && outcome !== "start-stop-during-send" && outcome !== "preparing-cleanup") {
      void waitForSignal(".finish", () => cancelled).then(() => {
        if (!cancelled) resolve({ id, status: "finished" });
      });
    }
    const run: CursorRun = {
      id, steer: async () => {
        if (process.env.CURSOR_FIXTURE_LOG) await appendFile(process.env.CURSOR_FIXTURE_LOG, "steer\n");
        if (process.env.CURSOR_FIXTURE_OUTCOME === "unknown") throw Error("SDK response lost");
        return process.env.CURSOR_FIXTURE_OUTCOME === "followup" ? "revert_to_followup" : "complete_delivered";
      },
      async *stream() {
        yield { type: "tool_call", agent_id: "fixture-agent", run_id: id, call_id: `tool-${count}`, name: "shell", status: "running" };
        await terminal;
        yield { type: "tool_call", agent_id: "fixture-agent", run_id: id, call_id: `tool-${count}`, name: "shell", status: "completed" };
      },
      wait: () => terminal, cancel: async () => {
        cancelled = true;
        unblockPreparation?.();
        if (shutdownLog) {
          await appendFile(shutdownLog, "cancel\n");
          await waitForSignal(".release");
        }
        resolve({ id, status: "cancelled" });
      },
    };
    return run;
  },
}); } });
