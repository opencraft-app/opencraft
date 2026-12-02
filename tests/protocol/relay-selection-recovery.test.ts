import assert from 'node:assert/strict';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openServerPresentation } from '../../apps/relay-server/src/selection-presentation';
import { selectorFixture, waitFor } from '../fixtures/server-selector';

const state = (html: string) => JSON.parse(/<script id="server-selection-state" type="application\/json">([^<]*)<\/script>/u.exec(html)![1]!);
test('server discovery distinguishes transient target failure from explicit denied admission', async t => {
  let fault: number | undefined = 503;
  const fixture = await selectorFixture({ admissionFault: id => id === 'join' ? fault : undefined });
  t.after(() => fixture.close());
  const cookie = await fixture.login('alice');
  const get = () => fixture.get('/servers', {cookie,accept:'text/html'}).then(r => r.text());
  let html = await get();
  assert.equal(state(html).pending, true);
  assert.match(html, /data-server-row="join" data-status="offline"/u, 'a first visit includes disconnected configured servers');
  assert.doesNotMatch(html, /data-server="join"/u);
  assert.match(html, /data-server="lighthouse"/u);
  fault = undefined;
  html = await get();
  assert.equal(state(html).pending, false);
  assert.match(html, /data-server="join"/u);
  fault = 503;
  html = await get();
  assert.equal(state(html).pending, true);
  assert.match(html, /data-server-row="join" data-status="offline"/u);
  assert.match(html, />离线中</u);
  assert.doesNotMatch(html, /data-server="join"/u);
  const other = await fixture.login('carol');
  const otherHtml = await fixture.get('/servers', {cookie:other,accept:'text/html'}).then(r => r.text());
  assert.notEqual(state(otherHtml).key, state(html).key);
  assert.match(otherHtml, /data-server-row="join" data-status="offline"/u);
  assert.doesNotMatch(otherHtml, /data-server="join"/u);
  fault = undefined;
  fixture.stores[0]!.set(fixture.principals.alice!, 'admin', false, 'fixture-administrator');
  html = await get();
  assert.equal(state(html).pending, false, 'explicit membership denial has no retry loop');
  assert.doesNotMatch(html, /data-server-row="join"/u);
  assert.equal((await fixture.get('/servers/join/__opencraft_access/session', { cookie })).status, 403);
  for (const status of [401,403]) {
    fault = status;
    assert.equal(state(await get()).pending, false);
  }
  for (const status of [500,502,503]) {
    fault = status;
    const deniedThenOffline = await get();
    assert.equal(state(deniedThenOffline).pending, true);
    assert.match(deniedThenOffline, /data-server-row="join" data-status="offline"/u);
    assert.doesNotMatch(deniedThenOffline, /data-server="join"/u);
  }
});

test('a known server retains its maintenance label and configured logo after disconnecting', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'server-presentation-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const file = join(directory, 'servers.json');
  const logoUrl = 'https://assets.example.test/servers/entry.webp';
  async function setMaintenance(maintenance: boolean) {
    await writeFile(file + '.new', JSON.stringify({ join: { maintenance, logoUrl } }), { mode: 0o600 });
    await rename(file + '.new', file);
  }
  await setMaintenance(false);
  const fixture = await selectorFixture({ serverPresentation: await openServerPresentation(file) });
  t.after(() => fixture.close());
  const cookie = await fixture.login('alice');
  const get = () => fixture.get('/servers', { cookie, 'accept-language': 'en-US' }).then(r => r.text());
  assert.match(await get(), /data-server-row="join" data-status="online"/u);
  await setMaintenance(true);
  for (const disconnect of [false, true]) {
    if (disconnect) {
      fixture.clients[0]!.close();
      await waitFor(() => !fixture.relay.connected('join'));
    }
    const html = await get();
    assert.match(html, /data-server-row="join" data-status="maintenance"/u);
    assert.match(html, />Under maintenance</u);
    assert.match(html, /data-logo-source="https:\/\/assets\.example\.test\/servers\/entry\.webp"/u);
    assert.doesNotMatch(html, /data-server="join"/u);
    assert.equal(state(html).pending, false);
  }
  await setMaintenance(false);
  const html = await get();
  assert.match(html, /data-server-row="join" data-status="offline"/u);
  assert.equal(state(html).pending, true);
});
