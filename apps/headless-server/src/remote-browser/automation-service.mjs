import { sessionError, sessionLink, conversationScopes } from '../remote-browser-state-file.mjs';

import { invokeWithReceipt } from './operation-receipts.mjs';
import { trackPageOperation } from './page-lifecycle.mjs';

const readOnly = new Set(['inspect', 'readContext', 'wait', 'capture', 'activate']);
const navigation = new Set(['navigate', 'back', 'forward', 'reload', 'stop']);
const methods = new Set([...readOnly, ...navigation, 'click', 'fill', 'press', 'scroll', 'release']);
const denied = () => Object.assign(sessionError('TAB_ACCESS_DENIED', 'Browser tab is outside the admitted conversation'), { outcome: 'not-dispatched' });

/** Host-only invocation on an existing native tab. The composition supplies
 * authenticated account/scope/host identity and a live authorization guard.
 * Missing native pages recover through the same lifecycle as viewer attachment.
 * No viewer, media subscription or second native owner is created.
 */
export async function invokeRemoteAutomation(service, binding, method, input, { signal, requirePresentation = false } = {}) {
  if (!methods.has(method)) throw sessionError('INVALID_ARGUMENT', 'Unsupported browser automation method');
  if (method === 'navigate') {
    let url; try { url = new URL(input?.url); } catch {}
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw Object.assign(sessionError('INVALID_ARGUMENT', 'Navigation requires an absolute http(s) URL'), { outcome: 'not-dispatched' });
  }
  if (!binding || typeof binding.authorize !== 'function'
    || ['ownerId', 'lease', 'scopeId', 'hostId'].some(key => typeof binding[key] !== 'string' || !binding[key])) throw denied();
  const { ownerId, lease, scopeId, hostId, authorize } = binding;
  signal?.throwIfAborted(); authorize(); await service.load();
  const key = JSON.stringify([ownerId, lease]);
  const checkScope = () => {
    authorize();
    const state = service.store.account(ownerId).states[0]?.[1];
    const link = sessionLink(state, lease);
    if (service.closed || !link || link.scopeId !== scopeId || link.hostId !== hostId) throw denied();
    if (binding.threadId !== undefined && !conversationScopes(state, hostId, binding.threadId).has(scopeId)) throw denied();
  };
  const checkPresentation = () => {
    if (requirePresentation && !service.presentationAvailable(ownerId))
      throw Object.assign(sessionError('PRESENTATION_UNAVAILABLE', 'No connected workbench can present this browser tab'), { outcome: 'not-dispatched' });
  };
  const authorizeOperation = () => {
    signal?.throwIfAborted(); checkScope(); service.assertConversation(ownerId, key);
  };
  signal?.throwIfAborted(); checkScope();
  if (method === 'release') {
    const page = service.pages.get(key);
    if (!page) throw denied();
    return invokeWithReceipt(service, binding, method, input, { signal }, async () => {
      await service.suspendPage(page, { authorize: authorizeOperation });
      return { suspended: true };
    });
  }
  let unlock = await service.acquirePageActivation(key), settleOperation;
  try {
    signal?.throwIfAborted(); checkScope();
    return await invokeWithReceipt(service, binding, method, input, { signal }, async () => {
      authorizeOperation(); checkPresentation(); await service.start(); authorizeOperation(); checkPresentation();
      if (service.ownerConnector && service.child?.automationCancellation !== 1)
        throw Object.assign(sessionError('BROWSER_OWNER_INCOMPATIBLE', 'Close retained browser tabs before upgrading their owner for service automation'), { outcome: 'not-dispatched' });
      if (navigation.has(method) && service.ownerConnector && service.child?.automationNavigation !== 1)
        throw Object.assign(sessionError('BROWSER_OWNER_INCOMPATIBLE', 'Retained browser runtime does not support cancellable service navigation; close its tabs before upgrading'), { outcome: 'not-dispatched' });
      if (!service.pages.get(key)?.live || service.store.accounts.page(key)?.runtime?.suspended)
        await service.activatePage({ ownerId, key, input: { metadataRequired: true }, authorize: authorizeOperation });
      authorizeOperation();
      const page = service.pages.get(key);
      if (!page?.live || page.closing || !page.document)
        throw Object.assign(sessionError('BROWSER_UNAVAILABLE', 'Browser tab has no live native document'), { outcome: 'not-dispatched' });
      settleOperation = trackPageOperation(page);
      unlock(); unlock = null;
      if (method === 'activate') {
        page.lastAgentUseAt = Date.now();
        return { active: true };
      }
      return runRemoteAutomation(service, page, method, input, { signal, checkScope, checkPresentation });
    });
  } finally { settleOperation?.(); unlock?.(); }
}

async function runRemoteAutomation(service, page, method, input, { signal, checkScope, checkPresentation }) {
  const { key } = page;
  const document = page.document, epoch = page.runtimeEpoch ?? 0, native = service.child;
  const controller = new AbortController(), participant = Object.freeze({ kind: 'service-agent' });
  let token, finished = false, dispatched = false;
  const current = () => !finished && !controller.signal.aborted && !service.closed && !page.closing && page.live
    && service.pages.get(key) === page && service.child === native && (page.runtimeEpoch ?? 0) === epoch
    && (navigation.has(method) || page.document === document)
    && (token === undefined || page.controller === participant && page.controlToken === token);
  const validate = () => { checkScope(); if (!current()) throw sessionError('DOCUMENT_CHANGED', 'Browser invocation expired'); };
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  // Authorization can expire while Chromium is awaiting a selector or layout.
  const watcher = setInterval(() => { try { validate(); } catch { abort(); } }, 100); watcher.unref();
  try {
    validate();
    if (!readOnly.has(method)) {
      const grant = await service.changeControl(page, participant, { action: 'agent' }, validate, current);
      token = grant.token; validate();
    }
    checkPresentation();
    dispatched = true;
    page.lastAgentUseAt = Date.now();
    const result = await service.request(page.id, 'automation', { method, input }, token, document, { signal: controller.signal });
    validate();
    if (token && (page.controller !== participant || page.controlToken !== token)) throw sessionError('CONTROL_LOST', 'Browser control changed');
    return result;
  } catch (error) {
    if (!dispatched && error.outcome === undefined) Object.assign(error, { outcome: 'not-dispatched' });
    throw error;
  } finally {
    clearInterval(watcher); signal?.removeEventListener('abort', abort); finished = true;
    if (token && page.controller === participant && page.controlToken === token)
      await service.changeControl(page, participant, { action: 'release', token }, () => {},
        () => !service.closed && !page.closing && service.pages.get(key) === page).catch(error => {
          throw Object.assign(error, { retryable: false, outcome: 'unknown' });
        });
  }
}
