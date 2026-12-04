import { sessionError, sessionLink, conversationScopes } from '../remote-browser-state-file.mjs';

import { invokeWithReceipt } from './operation-receipts.mjs';
import { trackPageOperation } from './page-lifecycle.mjs';
import { confirmRemoteDocument, requireDocumentConfirmation } from './tab-confirmation.mjs';

const readOnly = new Set(['inspect', 'readContext', 'wait', 'capture', 'activate']);
const navigation = new Set(['navigate', 'back', 'forward', 'reload', 'stop']);
const confirmationMethods = new Set(['requestConfirmation', 'resolveConfirmation']);
const methods = new Set([...readOnly, ...navigation, ...confirmationMethods, 'click', 'fill', 'press', 'scroll']);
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
  const initialState = service.store.account(ownerId).states[0]?.[1];
  const tabId = binding.tabId ?? sessionLink(initialState, lease)?.tabId;
  const documentBinding = { ...binding, tabId };
  const checkScope = () => {
    authorize();
    const state = service.store.account(ownerId).states[0]?.[1];
    const link = sessionLink(state, lease);
    if (service.closed || !link || link.scopeId !== scopeId || link.hostId !== hostId || link.tabId !== tabId) throw denied();
    if (binding.threadId !== undefined && !conversationScopes(state, hostId, binding.threadId).has(scopeId)) throw denied();
  };
  const checkPresentation = () => {
    if (requirePresentation && !service.presentationAvailable(ownerId))
      throw Object.assign(sessionError('PRESENTATION_UNAVAILABLE', 'No connected workbench can present this browser tab'), { outcome: 'not-dispatched' });
  };
  const authorizeOperation = () => {
    signal?.throwIfAborted(); checkScope(); service.assertConversation(ownerId, key);
  };
  authorizeOperation();
  const unqueue = service.retention.queue(key);
  let unlock, settleOperation;
  try {
    unlock = await service.acquirePageActivation(key);
    authorizeOperation();
    if (confirmationMethods.has(method)) {
      if (process.platform !== 'linux' || !binding.threadId || !binding.turnId || !binding.callId) throw denied();
      return await confirmRemoteDocument(service, service.pages.get(key), documentBinding, method, input ?? {}, authorizeOperation);
    }
    return await invokeWithReceipt(service, binding, method, input, { signal }, async () => {
      authorizeOperation(); checkPresentation(); await service.start(); authorizeOperation(); checkPresentation();
      if (service.ownerConnector && service.child?.automationCancellation !== 1)
        throw Object.assign(sessionError('BROWSER_OWNER_INCOMPATIBLE', 'Close retained browser tabs before upgrading their owner for service automation'), { outcome: 'not-dispatched' });
      if (navigation.has(method) && service.ownerConnector && service.child?.automationNavigation !== 1)
        throw Object.assign(sessionError('BROWSER_OWNER_INCOMPATIBLE', 'Retained browser runtime does not support cancellable service navigation; close its tabs before upgrading'), { outcome: 'not-dispatched' });
      const { confirmationId, ...nativeInput } = input ?? {};
      const confirmation = !readOnly.has(method)
        ? requireDocumentConfirmation(service.pages.get(key), documentBinding, method, confirmationId)
        : undefined;
      if (!service.pages.get(key)?.live || service.store.accounts.page(key)?.runtime?.suspended)
        await service.activatePage({ ownerId, key, input: { metadataRequired: true }, authorize: authorizeOperation });
      authorizeOperation();
      const page = service.pages.get(key);
      if (!page?.live || page.closing || !page.document)
        throw Object.assign(sessionError('BROWSER_UNAVAILABLE', 'Browser tab has no live native document'), { outcome: 'not-dispatched' });
      settleOperation = trackPageOperation(page);
      unlock(); unlock = null;
      if (method === 'activate') {
        service.retention.use(page, binding);
        return { active: true };
      }
      const dispatch = () => {
        const current = !readOnly.has(method) ? requireDocumentConfirmation(page, documentBinding, method, confirmationId) : undefined;
        if (current !== confirmation) throw denied();
        service.retention.use(page, binding);
        if (current) current.status = 'submitting';
        return current;
      };
      return runRemoteAutomation(service, page, method, nativeInput, { signal, checkScope, checkPresentation, dispatch });
    });
  } finally { settleOperation?.(); unlock?.(); unqueue(); }
}

async function runRemoteAutomation(service, page, method, input, { signal, checkScope, checkPresentation, dispatch }) {
  const { key } = page;
  const document = page.document, epoch = page.runtimeEpoch ?? 0, native = service.child;
  const controller = new AbortController(), participant = Object.freeze({ kind: 'service-agent' });
  let token, confirmation, finished = false, dispatched = false;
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
    confirmation = dispatch();
    dispatched = true;
    const result = await service.request(page.id, 'automation', { method, input }, token, document, { signal: controller.signal });
    if (confirmation) confirmation.status = 'consumed';
    validate();
    if (token && (page.controller !== participant || page.controlToken !== token)) throw sessionError('CONTROL_LOST', 'Browser control changed');
    return method === 'inspect' && process.platform === 'linux' ? { ...result, documentToken: document } : result;
  } catch (error) {
    if (confirmation?.status === 'submitting') {
      confirmation.status = error.outcome === 'not-dispatched' ? 'approved' : 'uncertain';
      error.outcome ??= 'unknown';
    }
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
