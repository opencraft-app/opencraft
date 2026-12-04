import { sessionError } from '../remote-browser-state-file.mjs';

const checkpointUrl = url => url === 'about:blank' || url === '' ? null : url;
const unavailable = () => Object.assign(sessionError('BROWSER_UNAVAILABLE', 'Browser runtime changed; reconnecting', true), { outcome: 'unknown' });

/** Activation, suspension and retirement share the logical page slot.
 * Native work never holds the durable state writer queue. */
export async function acquirePageActivation(service, key) {
  const previous = service.attachments.get(key);
  let unlock;
  const attachment = new Promise(resolve => { unlock = resolve; });
  service.attachments.set(key, attachment);
  await previous;
  return () => { unlock(); if (service.attachments.get(key) === attachment) service.attachments.delete(key); };
}

/** Register admitted work before releasing the lifecycle slot. Viewer work
 * registers synchronously after checking the suspension fence. */
export function trackPageOperation(page) {
  const operations = page.operations ??= new Set();
  const { promise, resolve } = Promise.withResolvers();
  operations.add(promise);
  return () => { operations.delete(promise); resolve(); };
}

function reconnectPageViewers(service, page, archived = false) {
  for (const ws of service.viewers(page).keys()) {
    service.detach(page, ws);
    ws.close(archived ? 1000 : 4010, archived ? 'Conversation archived' : 'Browser residency changed');
  }
}

/** Explicit release waits for already admitted work. Reclaim callers may
 * supply eligibility checks, evaluated in the slot and again after draining. */
export async function suspendRemotePage(service, page, { authorize = () => {}, eligible = () => true, archive = false } = {}) {
  const unlock = await service.acquirePageActivation(page.key);
  let accepted = false, publishing = false;
  const changed = new Error("Browser suspension eligibility changed");
  const record = () => service.store.accounts.page(page.key);
  const validate = () => {
    authorize();
    if (service.closed || service.pages.get(page.key) !== page || page.closing || record()?.lifecycle !== 'open')
      throw sessionError('SESSION_CLOSED', 'Browser tab is closed');
  };
  try {
    if (!eligible(page)) return false;
    if (archive && (page.closing || record()?.lifecycle !== 'open')) return false;
    validate();
    if (!archive && page.controlKind === 'human')
      throw sessionError('CONTROL_BUSY', 'Browser is controlled by another operation', true);
    page.suspending = true;
    await Promise.all(page.operations ?? []);
    await page.controlQueue;
    validate();
    if (!eligible(page)) return false;
    if (!archive && page.controller)
      throw Object.assign(sessionError('CONTROL_BUSY', 'Browser is controlled by another operation', true), { outcome: 'not-dispatched' });
    const absent = record().runtime?.kind === 'absent' && !page.live;
    if (absent && archive) { reconnectPageViewers(service, page, true); return true; }
    if (absent && record().runtime.suspended) return true;
    if (!absent) await service.start();
    validate();
    const native = service.child;
    let epoch = page.runtimeEpoch ?? 0;
    const current = () => !service.closed && service.pages.get(page.key) === page
      && service.child === native && (page.runtimeEpoch ?? 0) === epoch;
    const requireCurrent = () => { if (!current()) throw unavailable(); };
    if (page.live && !archive) {
      // getURL in the native snapshot is the committed document even when
      // its load has not finished. Persist that URL in the suspension intent.
      const { navigation } = await service.request(page.id, 'snapshot');
      validate(); requireCurrent();
      if (typeof navigation?.url === 'string') page.url = checkpointUrl(navigation.url);
    }
    // Persist intentional suspension before close so reconnects after an
    // uncertain close or gateway restart cannot re-create the native page.
    if (!eligible(page)) return false;
    publishing = true;
    await service.runtimeState(page, absent ? 'absent' : 'stopping', epoch, {
      suspended: archive ? undefined : true, checkpoint: true, guard: () => {
        validate(); requireCurrent();
        if (!eligible(page)) throw changed;
      },
    });
    accepted = true; requireCurrent();
    service.resetVisibility(page);
    epoch = page.runtimeEpoch;
    if (!absent) {
      const checkpoint = await service.request(page.id, 'close', archive ? undefined : { checkpoint: true });
      if (!current()) {
        // A renderer-exit notification can itself confirm absence.
        await service.store.tail;
        if (record()?.runtime?.kind === 'absent' && !page.live) return true;
        throw unavailable();
      }
      page.live = false;
      if (typeof checkpoint?.url === 'string') page.url = checkpointUrl(checkpoint.url);
      await service.runtimeState(page, 'absent', epoch, { checkpoint: true, guard: requireCurrent });
    }
    return true;
  } catch (error) {
    if (error === changed) return false;
    accepted ||= publishing && record()?.runtime?.kind === 'stopping' && (archive || record().runtime.suspended === true);
    if (accepted) {
      page.live = false;
      // Renderer exit can reject the close request while its absence commit
      // is queued. Preserve that confirmation over the interrupted reply.
      await service.store.tail;
      if (record()?.runtime?.kind === 'absent') return true;
      await service.runtimeState(page, 'unknown', page.runtimeEpoch, {
        guard: () => { if (record()?.runtime?.kind === 'absent') throw unavailable(); },
      }).catch(() => {});
      if (record()?.runtime?.kind === 'absent') return true;
      Object.assign(error, { outcome: 'unknown', retryable: false });
    } else if (error.outcome === undefined) error.outcome = 'not-dispatched';
    throw error;
  } finally {
    if (accepted) {
      page.document = undefined;
      page.controller = null; page.controlToken = null; page.controlKind = null;
      clearTimeout(page.keyTimer); clearTimeout(page.slowKeyTimer);
      page.keyTimer = page.slowKeyTimer = null;
      reconnectPageViewers(service, page, archive);
    }
    page.suspending = false;
    unlock();
  }
}

/** Caller holds the page activation slot. Presentation hooks belong to the
 * viewer adapter; native identity, recovery and uncertainty belong here. */
export async function activateRemotePage(service, { ownerId, key, input = {}, modern = true, authorize,
  attach = () => {}, detach = () => {}, finish = (page, result) => ({ page, ...result }) }) {
  await service.load(); authorize();
  const retired = await service.store.hasRetirement(key);
  const checkOpen = () => {
    authorize();
    if (service.closed) throw unavailable();
    if (retired || service.store.accounts.page(key)?.lifecycle === 'closing' || service.pages.get(key)?.closing) throw sessionError('SESSION_CLOSED', 'Browser tab is closed');
  };
  checkOpen();
  const existing = service.pages.get(key);
  if (existing?.closing) throw sessionError('SESSION_CLOSING', 'Browser tab is closing');
  await service.start(); checkOpen();
  const runtime = service.store.accounts.page(key)?.runtime;
  const waking = runtime?.suspended === true;
  if (waking && existing && runtime.kind !== 'absent') {
    // A previous suspension or wake may have lost its ACK. Retire that
    // generation first, even when inventory can still see it.
    const native = service.child, epoch = existing.runtimeEpoch ?? 0;
    const requireCurrent = () => {
      checkOpen();
      if (service.child !== native || service.pages.get(key) !== existing || (existing.runtimeEpoch ?? 0) !== epoch) throw unavailable();
    };
    await service.request(existing.id, 'close'); requireCurrent();
    existing.live = false;
    await service.runtimeState(existing, 'absent', epoch, { guard: requireCurrent }); requireCurrent();
  }
  const unknown = service.store.account(ownerId).pages.find(p => p.key === key)?.runtime?.kind === 'unknown';
  if (unknown && existing && !existing.live) {
    const epoch = existing.runtimeEpoch ?? 0, native = service.child;
    const requireCurrent = () => {
      checkOpen();
      if (existing.closing || service.pages.get(key) !== existing || service.child !== native || (existing.runtimeEpoch ?? 0) !== epoch)
        throw unavailable();
    };
    try {
      const config = await service.request(existing.id, 'snapshot'); requireCurrent();
      existing.live = true; existing.document = config.document; await service.runtimeState(existing, 'live', epoch); requireCurrent();
    } catch (error) {
      if (error.message !== 'Browser page closed') throw error;
      requireCurrent();
      await service.request(existing.id, 'close'); requireCurrent();
      await service.runtimeState(existing, 'absent', epoch); requireCurrent();
    }
  }
  // Only a generation-zero logical tab may consume an initial URL. Reattach
  // must preserve an already existing blank document and unsaved native state.
  const firstCreation = !existing || !existing.live && existing.runtime?.generation === 0;
  const reserved = await service.reserve(ownerId, key, input, authorize);
  const page = existing ?? { ...reserved, controller: null, live: false };
  page.runtime = reserved.runtime; checkOpen();
  attach(page); service.pages.set(key, page);
  const resumed = page.live, recoveryUrl = page.url, recoveryZoom = page.zoom;
  page.recovering = !resumed && !!existing;
  const epoch = page.runtimeEpoch ?? 0, native = service.child;
  const currentNative = () => !service.closed && !page.closing && service.pages.get(key) === page
    && (page.runtimeEpoch ?? 0) === epoch && service.child === native;
  const requireNative = () => { checkOpen(); if (!currentNative()) throw unavailable(); };
  let creating;
  try {
    page.creating = creating = resumed && modern ? service.request(page.id, 'snapshot')
      : service.request(page.id, 'create', { ...((modern && existing ? page.viewport : input.viewport) ?? page.viewport
        ?? { deviceProfile: input.defaultDeviceProfile ?? 'desktop' }), productionDemand: true });
    let config = await page.creating; requireNative(); page.live = true;
    page.productionDemand = config.productionDemand === 1 && config.mediaBuckets === 2;
    if ((!resumed || !page.document) && typeof config.document === 'string') page.document = config.document;
    if (!resumed && existing) {
      if (recoveryZoom !== 100) { await service.request(page.id, 'zoom', { percent: recoveryZoom }); requireNative(); }
      if (recoveryUrl) { await service.request(page.id, 'navigate', { url: recoveryUrl }); requireNative(); }
      config = await service.request(page.id, 'snapshot'); requireNative();
      if (recoveryUrl && !checkpointUrl(config.navigation?.url))
        config.navigation = { ...config.navigation, url: recoveryUrl, isLoading: true };
    }
    if (firstCreation && modern && input.initialUrl && (!existing || !recoveryUrl)) {
      await service.visibility(page); requireNative();
      await service.request(page.id, 'navigate', { url: input.initialUrl }); requireNative();
      config = await service.request(page.id, 'snapshot'); requireNative();
      if (!checkpointUrl(config.navigation?.url)) config.navigation = { ...config.navigation, url: input.initialUrl, isLoading: true };
    }
    page.recovering = false; page.url = checkpointUrl(config.navigation?.url) ?? null;
    page.viewport = { width: config.width, height: config.height, deviceProfile: config.deviceProfile };
    await service.runtimeState(page, 'live', epoch, waking ? { suspended: false, guard: requireNative } : undefined);
    requireNative();
    if (waking) reconnectPageViewers(service, page);
    return await finish(page, { config, resumed, restored: !!existing && !resumed, initialized: modern && firstCreation });
  } catch (error) {
    page.recovering = false; detach(page);
    if (page.closing || service.store.accounts.page(key)?.lifecycle === 'closing') throw error;
    if (resumed && currentNative()) {
      page.live = false;
      await service.runtimeState(page, error.message === 'Browser page closed' ? 'absent' : 'unknown', epoch);
    }
    if (!resumed && currentNative()) {
      page.live = false; page.url = recoveryUrl;
      await service.runtimeState(page, 'unknown', epoch, waking ? { suspended: true } : undefined);
      // Transport uncertainty retains its capacity reservation. Only native
      // close acknowledgement permits a subsequent recreation.
      if (currentNative() && error.code !== 'BROWSER_UNAVAILABLE' && error.outcome !== 'unknown') {
        try {
          await service.request(page.id, 'close');
          if (currentNative()) await service.runtimeState(page, 'absent', epoch);
        }
        catch { /* unresolved reservation survives restart */ }
      }
    }
    throw error;
  } finally {
    // A settled create receipt is not an in-flight native operation. Retaining
    // it would make unarchive try to close an already absent, retired owner.
    if (page.creating === creating) page.creating = null;
  }
}
