import assert from "node:assert/strict";
import test from "node:test";
import { executionCliInstructions, type ExecutionCliLease } from "../../packages/session-capabilities/src/execution-cli";
import { scheduledTaskHelp, THREAD_CLI_INSTRUCTION_OPEN, stripExecutionCliInstruction, threadCliFreeText, threadCliLabel } from "../../packages/session-capabilities/src/thread-cli-instruction";
import { SessionCapabilities } from "../../packages/session-capabilities/src/index";

const lease = (launcher: string): ExecutionCliLease => ({ environment: { OPENCRAFT_THREAD_CLI: launcher }, async revoke() {} });

test("the generated thread CLI note carries a stable marker and is removed as a whole block", () => {
  const note = executionCliInstructions(lease("/tmp/opencraft runtime/thread cli/opencraft"));
  assert.ok(note.startsWith(THREAD_CLI_INSTRUCTION_OPEN));
  assert.match(note, /OpenCraft execution-scoped thread CLI: '\/tmp\/opencraft runtime\/thread cli\/opencraft'/u);
  assert.match(note, /automation create-new .*--cron '0 9 \* \* \*' --timezone Asia\/Shanghai/u);
  assert.equal(stripExecutionCliInstruction(note), "");
  assert.equal(threadCliFreeText(note), null);
});

test("the native session tool catalog points an Agent to OpenCraft schedules and the real CLI commands", async () => {
  const capabilities = new SessionCapabilities();
  capabilities.register(scheduledTaskHelp());
  const session = { serverId: "server", threadId: "thread", execution: { inputId: "input" } };
  const [tool] = capabilities.tools(session);
  assert.match(tool!.description, /daily\/weekly.*automation --help/u);
  const guide = await capabilities.call(session, tool!.name, {}, new AbortController().signal);
  const [content] = guide.contentItems;
  assert.equal(content?.type, "inputText");
  if (content?.type === "inputText")
    assert.match(content.text, /automation create-new .*--cron '0 9 \* \* \*' --timezone Asia\/Shanghai/u);
  await assert.rejects(capabilities.call(session, tool!.name, { command: "create" }, new AbortController().signal));
});

test("only the complete generated note is removed; user text and near-matches survive", () => {
  const note = executionCliInstructions(lease("/tmp/opencraft-thread-cli/opencraft"));
  assert.equal(stripExecutionCliInstruction(`查一下旧会话\n${note}`), "查一下旧会话");
  assert.equal(stripExecutionCliInstruction(`user text\n\n${note}`), "user text\n");
  assert.equal(stripExecutionCliInstruction(`${THREAD_CLI_INSTRUCTION_OPEN}\nI copied the marker, not the note.`),
    `${THREAD_CLI_INSTRUCTION_OPEN}\nI copied the marker, not the note.`);
  assert.equal(stripExecutionCliInstruction("OpenCraft execution-scoped thread CLI: '/tmp/launcher'."),
    "OpenCraft execution-scoped thread CLI: '/tmp/launcher'.");
  assert.equal(threadCliFreeText("  "), null);
});

test("pre-marker native records are still removed without fuzzy matching", () => {
  const legacy = "OpenCraft execution-scoped thread CLI: '/tmp/opencraft runtime/thread cli/opencraft'. Use this exact executable in place of opencraft for thread commands. It is authorized only for this input and its initiating person. A conversation reference does not grant access. This launcher uses a loopback connection; if your Agent sandbox blocks it, request approval through its existing permission flow. Read referenced history with thread output; follow history.nextCursor with --cursor when needed.";
  assert.equal(stripExecutionCliInstruction(legacy), "");
  assert.equal(stripExecutionCliInstruction(`用户问题\n${legacy}`), "用户问题");
  assert.equal(stripExecutionCliInstruction(`${legacy} trailing user text`), `${legacy} trailing user text`);
});

test("truncated native labels keep the user text and lose the generated path", () => {
  const truncated = "Remember this unique verification passphrase: HANDOFF-4148F7808CE63489. Reply exactly STORED. Do not use tools or change files.\nOpenCraft execution-scoped thread CLI: '/data/code/opencraft/.runtime/ma";
  assert.equal(threadCliLabel(truncated), "Remember this unique verification passphrase: HANDOFF-4148F7808CE63489. Reply exactly STORED. Do not use tools or change files.");
  assert.equal(threadCliLabel("用户自己的标题"), "用户自己的标题");
  assert.equal(threadCliLabel(`${THREAD_CLI_INSTRUCTION_OPEN}\nOpenCraft execution-scoped thread CLI: '/data/code/opencraft/.runtime/ma`), "");
});

test("ACP space-joined previews drop the marker and the pre-marker note", () => {
  const marked = 'Reply with exactly the text produced by concatenating "OK" and "-CODEX-279". Do not use tools or change files. [opencraft:thread-cli:v1] OpenCraft execution-sco';
  assert.equal(threadCliLabel(marked), 'Reply with exactly the text produced by concatenating "OK" and "-CODEX-279". Do not use tools or change files.');
  const legacy = "Remember this unique verification passphrase: HANDOFF-85FB16F1E758B23A. Reply exactly STORED. Do not use tools or change files. OpenCraft execution-scoped threa";
  assert.equal(threadCliLabel(legacy), "Remember this unique verification passphrase: HANDOFF-85FB16F1E758B23A. Reply exactly STORED. Do not use tools or change files.");
  assert.equal(threadCliLabel("用户自己的标题 OpenCraft 使用说明"), "用户自己的标题 OpenCraft 使用说明");
});
