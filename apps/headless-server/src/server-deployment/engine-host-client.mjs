import { isAbsolute, resolve } from 'node:path';
import { descriptorReader, fencedRead, hostRequest, privateHostWebsocket } from './dsh-host-client.mjs';

/** The Host's control routes: a separate loopback URL, or (Unix socket mode) the same
 * private socket as its websocket. */
function controlBase(d) {
  if (d.controlUrl === undefined) return d.websocketUrl;
  const control = new URL(d.controlUrl);
  if (control.protocol !== 'http:' || control.hostname !== '127.0.0.1' || control.pathname !== '/' || control.search
    || control.hash || control.username || control.password) throw new Error('Invalid Engine Host control URL');
  return d.controlUrl;
}

/** A gateway attachment has no execution or storage ownership. Re-read the
 * private descriptor (file or resolved endpoint) on reconnect; never fall back to an
 * in-process engine. */
export async function attachEngineHost(source, dataDirectory, machineId, engines, defaultEngine, { defer = false, proxySource } = {}) {
  const descriptor = descriptorReader(source);
  let last;
  const read = async (readDescriptor = descriptor) => {
    const d = await readDescriptor();
    let base;
    try { privateHostWebsocket(d.websocketUrl); base = controlBase(d); } catch { base = undefined; }
    if (
      !base ||
      d.schemaVersion !== 1 ||
      !isAbsolute(d.dataDirectory ?? '') ||
      resolve(d.dataDirectory) !== resolve(dataDirectory) ||
      d.machineId !== machineId ||
      !Number.isSafeInteger(d.pid) ||
      d.pid < 1 ||
      typeof d.token !== 'string' ||
      !d.token ||
      !Array.isArray(d.engines) ||
      [...d.engines].sort().join() !== [...engines].sort().join() ||
      d.defaultEngine !== defaultEngine
    )
      throw new Error('Engine Host descriptor is incompatible with this deployment');
    const response = await hostRequest(base, '/health', { headers: { authorization: `Bearer ${d.token}` } });
    const health = await response.json();
    if (
      !response.ok ||
      health.ok !== true ||
      health.protocolVersion !== 1 ||
      health.pid !== d.pid ||
      health.machineId !== machineId ||
      health.defaultEngine !== defaultEngine ||
      !Array.isArray(health.engines) ||
      [...health.engines].sort().join() !== [...engines].sort().join()
    )
      throw new Error('Independent execution Host is unavailable');
    const current = { descriptor: d, health, base };
    last = current;
    return current;
  };
  const input = async (action, threadId, fields = {}) => {
    const { descriptor: d, base } = await read();
    const response = await hostRequest(base, '/host-inputs', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ action, threadId, ...fields }),
      timeoutMs: 35000,
    });
    if (!response.ok) throw new Error('Execution Host input outcome unknown');
    const { receipt, policy } = await response.json();
    if (action === "policy") return policy;
    if (
      receipt !== null &&
      (!receipt ||
        !['delivered', 'discarded', 'unknown'].includes(receipt.state) ||
        (receipt.turnId !== null && typeof receipt.turnId !== 'string'))
    )
      throw new Error('Invalid execution Host input receipt');
    return receipt;
  };
  if (!defer) await read();
  return {
    websocketUrl: last?.descriptor.websocketUrl ?? null,
    get storageOutcomes() { return last?.health.storage; },
    inputs: {
      policy: threadId => input('policy', threadId).catch(() => undefined),
      receipt: (threadId, inputId, includeCompletion) => input('receipt', threadId, { inputId, includeCompletion }),
      settleMaintenance: (threadId, inputId) => input('settle', threadId, { inputId }),
      submit: async (threadId, inputId, text, canAdmit, permissionSnapshot, releaseSmoke, maintenanceTurnId) =>
        (await canAdmit()) ? input('submit', threadId, { inputId, text, permissionSnapshot, ...(releaseSmoke ? { releaseSmoke } : {}), ...(maintenanceTurnId ? { maintenanceTurnId } : {}) }) : null,
    },
    resolveWebsocketUrl: async () => (await read()).descriptor.websocketUrl,
    ...(proxySource ? { resolveProxyWebsocketUrl: async () => (await read(proxySource)).descriptor.websocketUrl } : {}),
    /** The process holding the Thread's execution as the owner reports it: its PID (the
     * owner's namespace) and incarnation (attested by the owner). Never resolved locally. */
    getExecutionIdentity: async threadId => {
      if (typeof threadId !== 'string' || !threadId || threadId.length > 512) throw new Error('Execution Thread required');
      const result = await fencedRead(source, async () => {
        const { descriptor: d, base } = await read();
        const response = await hostRequest(base, `/execution-origin?threadId=${encodeURIComponent(threadId)}`, { headers: {authorization: `Bearer ${d.token}`} });
        if (!response.ok) throw new Error('Execution process unavailable');
        return response.json();
      });
      if (result.threadId !== threadId || result.pid !== null && (!Number.isSafeInteger(result.pid) || result.pid < 1)
        || (result.pid === null ? result.incarnation !== undefined && result.incarnation !== null
          : typeof result.incarnation !== 'string' || !result.incarnation || result.incarnation.length > 512))
        throw new Error('Execution process unavailable');
      if (result.turn !== undefined && result.turn !== null && (typeof result.turn.id !== 'string'
        || typeof result.turn.status !== 'string' || result.turn.inputId !== null && typeof result.turn.inputId !== 'string')) throw new Error('Invalid execution observation');
      return {pid:result.pid,incarnation:result.pid === null ? null : result.incarnation,...(result.turn === undefined ? {} : {turn:result.turn})};
    },
    getIdentity: async () => {
      const { health } = await read();
      return { pid: health.pid };
    },
    async close() {},
  };
}

export async function readEngineHostIdentity(source) {
  const descriptor = await descriptorReader(source)();
  const attachment = await attachEngineHost(
    source,
    descriptor.dataDirectory,
    descriptor.machineId,
    descriptor.engines,
    descriptor.defaultEngine,
    { defer: true },
  );
  return attachment.getIdentity();
}

/** Authenticated owner resolves the physical native generation; never use a
 * wrapper environment incarnation or the routing Host PID for remote ACP. */
export async function readEngineExecutionIdentity(source, threadId) {
  const d = await descriptorReader(source)();
  const attachment = await attachEngineHost(source, d.dataDirectory, d.machineId, d.engines, d.defaultEngine);
  return attachment.getExecutionIdentity(threadId);
}
