import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { HISTORY_PAGE_BYTE_BUDGET, HISTORY_ITEM_CHUNK_BYTES } from '@opencraft/appserver-protocol';
import { CodexTranscriptHistory } from '../../apps/opencraft-daemon/src/codex-transcript-history.js';

async function fixture(t: test.TestContext, count: number, large: boolean) {
  const root = await mkdtemp(join(tmpdir(), 'history-byte-budget-')), home = join(root, 'native');
  await mkdir(home);
  const path = join(home, 'rollout.jsonl');
  await writeFile(path, '{}\n');
  const db = new DatabaseSync(join(home, 'thread_history_1.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT);
    CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,item_type TEXT,rollout_ordinal INTEGER,item_json TEXT);
    INSERT INTO thread_turns VALUES('thread','turn'); BEGIN`);
  const put = db.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)');
  const payload = large ? '图😀\\\"'.repeat(1024 * 1024) : 'a'.repeat(Math.floor(2.7 * 1024 * 1024));
  let total = 0;
  for (let n = 0; n < count; n++) {
    const item = n < (large ? 1 : 47)
      ? { id: `image-${n}`, type: 'imageGeneration', status: 'completed', result: payload }
      : { id: `answer-${n}`, type: 'agentMessage', text: `Answer ${n}` };
    const json = JSON.stringify(item); total += Buffer.byteLength(json);
    put.run('thread', 'turn', item.id, item.type, n, json);
  }
  db.exec('COMMIT'); db.close();
  let calls = 0;
  const create = () => new CodexTranscriptHistory(root, () => home, async (method, params) => {
    calls++;
    if (method === 'thread/read') { assert.notEqual(params.includeTurns, true); return { thread: { id: 'thread', path } }; }
    assert.equal(method, 'thread/turns/list', 'large bodies are read locally, never sent as a native RPC frame');
    assert.equal(params.itemsView, 'notLoaded');
    return { data: [{ id: 'turn', status: 'completed', items: [], itemsView: 'notLoaded' }], nextCursor: null };
  });
  let history = create();
  t.after(async () => { await history.close(); await rm(root, { recursive: true, force: true }); });
  const read = async (params: Record<string, unknown> = {}) => {
    const result = await history.request('thread/turns/list', { threadId: 'thread', limit: 1, itemsView: 'presentation', ...params }) as any;
    assert.ok(Buffer.byteLength(JSON.stringify(result)) < HISTORY_PAGE_BYTE_BUDGET);
    return result;
  };
  return { root, home, payload, total, read, get history() { return history; }, get calls() { return calls; },
    async restart() { await history.close(); history = create(); } };
}

test('125MiB completed Turn with 252 Items opens, pages Items by bytes and restores each 2.7MiB image', async t => {
  const f = await fixture(t, 252, false);
  assert.ok(f.total >= 125 * 1024 * 1024);
  const page = await f.read();
  assert.equal(page.data[0].items.length, 252);
  assert.ok(page.data[0].items[0].historyDetail);
  const detail = await f.read({ cursor: page.data[0].items[0].historyDetail.cursor, detailItemId: 'image-0', itemsView: 'full' });
  assert.equal(detail.data[0].items[0].result, f.payload);
  assert.equal(detail.data[0].items.length, 1);
  let cursor = null, found = 0, pages = 0;
  do {
    const items = await f.history.request('thread/items/list', { threadId: 'thread', turnId: 'turn', limit: 100, cursor, sortDirection: 'asc' }) as any;
    assert.ok(Buffer.byteLength(JSON.stringify(items)) < HISTORY_PAGE_BYTE_BUDGET);
    found += items.data.length; pages++; cursor = items.nextCursor;
  } while (cursor !== null);
  assert.equal(found, 252); assert.ok(pages > 20, 'byte budget splits pages before the requested count');
  const full = await f.history.request('thread/read', { threadId: 'thread', includeTurns: true }) as any;
  assert.equal(full.thread.turns[0].items.length, 252);
  assert.ok(Buffer.byteLength(JSON.stringify(full)) < HISTORY_PAGE_BYTE_BUDGET);
  await f.restart();
  assert.equal((await f.read()).data[0].items.length, 252);
  for (const name of await readdir(f.history.cache.directory)) if (name.endsWith('.items')) await rm(join(f.history.cache.directory, name), { recursive: true });
  assert.equal((await f.read()).data[0].items.length, 252, 'old schema-2 projection rebuilds its disposable Item offsets');
  await rm(f.history.cache.directory, { recursive: true });
  assert.equal((await f.read()).data[0].items.length, 252, 'missing cache rebuilds through bounded local hydration');
});

test('single oversized Unicode Item remains readable through bounded byte ranges across restart', async t => {
  const f = await fixture(t, 2, true), page = await f.read();
  assert.ok(f.total > HISTORY_PAGE_BYTE_BUDGET);
  const item = page.data[0].items[0], detail = item.historyDetail;
  assert.equal(item.id, 'image-0'); assert.ok(detail.byteLength > HISTORY_PAGE_BYTE_BUDGET);
  assert.equal(page.data[0].items[1].text, 'Answer 1', 'oversized sibling does not fail the page');
  await f.restart();
  for (const name of await readdir(f.history.cache.directory)) if (name.endsWith('.items')) await rm(join(f.history.cache.directory, name), { recursive: true });
  assert.equal((await f.read()).data[0].items[0].historyDetail.sha256, detail.sha256, 'existing oversized schema-2 record is indexed without loading its body');
  const buffers: Buffer[] = []; let offset = 0;
  do {
    const result = await f.read({ cursor: detail.cursor, detailItemId: item.id, detailItemRange: { offset, maxBytes: HISTORY_ITEM_CHUNK_BYTES }, itemsView: 'full' });
    const chunk = result.data[0].items[0].historyContentChunk;
    assert.equal(chunk.offset, offset); assert.equal(chunk.sha256, detail.sha256);
    const bytes = Buffer.from(chunk.data, 'base64'); assert.ok(bytes.length <= HISTORY_ITEM_CHUNK_BYTES);
    buffers.push(bytes); offset = chunk.nextOffset;
  } while (offset !== null);
  const body = Buffer.concat(buffers);
  assert.equal(body.length, detail.byteLength);
  assert.equal(createHash('sha256').update(body).digest('hex'), detail.sha256);
  assert.deepEqual(JSON.parse(body.toString('utf8')), { id: 'image-0', type: 'imageGeneration', status: 'completed', result: f.payload });
  await assert.rejects(f.read({ detailItemId: 'image-0', detailItemRange: { offset: -1, maxBytes: 1 } }), { code: -32602 });
});
