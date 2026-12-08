import type { AutomationCommand, ConversationArchiveAction, ConversationArchiveResult, ConversationRef, CollaborationReadCommandMap, ConversationReceipt, ConversationLookup, ConversationCreateTarget, ConversationCreation, ConversationCreationLookup } from '@opencraft/appserver-protocol/collaboration';
import { COLLABORATION_METHOD } from '@opencraft/appserver-protocol/collaboration';
import { JsonRpcAppServerClient } from './client';
import type { DuplexTransport } from './transport';
import type { ActiveThreadList } from '@opencraft/appserver-protocol/collaboration';

export class UnsupportedCollaborationCapability extends Error {
  readonly code = 'UNSUPPORTED_CAPABILITY';
  constructor(readonly capability: string) { super('Host does not support ' + capability); }
}
export type { ConversationDirectory } from '@opencraft/appserver-protocol/collaboration';
/** No DOM, routing registry, execution owner or retry loop. */
export class CollaborationClient {
  readonly connection: JsonRpcAppServerClient;
  private capabilities: Record<string, unknown> = {};
  constructor(transport: DuplexTransport) {
    this.connection = new JsonRpcAppServerClient({ hostId: 'collaboration', transport, requestTimeoutMs: 15_000 });
  }
  async connect() {
    const initialized = await this.connection.connect({ clientInfo: { name: 'opencraft-cli', version: '1' }, capabilities: { experimentalApi: true } });
    const extensions = initialized.capabilities?.extensions as Record<string, unknown> | undefined;
    const capability = extensions?.[COLLABORATION_METHOD];
    this.capabilities = capability && typeof capability === 'object' ? capability as Record<string, unknown> : {};
  }
  require(capability: string) {
    if (this.capabilities.version !== 1 || this.capabilities[capability] !== true) throw new UnsupportedCollaborationCapability(capability);
  }
  async command<T>(capability: string, params: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
    this.require(capability);
    return await this.connection.request(COLLABORATION_METHOD, params, { timeoutMs }) as T;
  }
  private readCommand<Action extends keyof CollaborationReadCommandMap>(capability: string,
    params: CollaborationReadCommandMap[Action]['request'], timeoutMs?: number): Promise<CollaborationReadCommandMap[Action]['result']> {
    return this.command(capability, { ...params }, timeoutMs);
  }
  servers() { return this.readCommand<'servers'>('servers', { action: 'servers' }); }
  projects(serverId: string, cursor?: string) {
    return this.readCommand<'projects'>('projectDiscovery', { action: 'projects', serverId, ...(cursor ? { cursor } : {}) });
  }
  models(serverId: string, cursor?: string) {
    return this.readCommand<'models'>('modelDiscovery', { action: 'models', serverId, ...(cursor ? { cursor } : {}) });
  }
  options(ref: ConversationRef) {
    return this.readCommand<'options'>('executionOptions', { action: 'options', reference: ref });
  }
  activeThreads(filters: ActiveThreadList) {
    return this.readCommand<'activeThreads'>('activeThreadList', { action: 'activeThreads', ...filters });
  }
  metadata(ref: ConversationRef, timeoutMs?: number) { return this.readCommand<'metadata'>('metadata', { action: 'metadata', reference: ref }, timeoutMs); }
  discover(serverId: string, cursor?: string, includeTitle = false, filters: { projectId?: string; cwd?: string } = {}) {
    if (filters.projectId !== undefined || filters.cwd !== undefined) this.require('discoverFilters');
    return this.readCommand<'discover'>('metadataDiscovery',
      { action: 'discover', metadataOnly: true, serverId, ...(cursor ? { cursor } : {}), includeTitle, ...filters });
  }
  read(ref: ConversationRef, cursor?: string) {
    return this.readCommand<'read'>('boundedRead',
      { action: 'read', reference: ref, bounded: true, ...(cursor ? { cursor } : {}) });
  }
  tail(ref: ConversationRef, limit: number) {
    return this.readCommand<'read'>('tailRead', { action: 'read', reference: ref, bounded: true, tail: limit });
  }
  setArchived(ref: ConversationRef, action: ConversationArchiveAction) {
    return this.command<ConversationArchiveResult>(action, { action, reference: ref }, 40_000);
  }
  send(ref: ConversationRef, content: string, operationKey: string, execution: { mode: 'queue' } | { mode: 'steer'; expectedTurnId: string }) {
    return this.command<{ messageId: string; requestId: string; replayed: boolean }>(execution.mode,
      { action: 'send', reference: ref, content, idempotencyKey: operationKey, execution });
  }
  delivery(ref: ConversationRef, requestId: string, timeoutMs = 15_000) {
    this.require('deliveryMetadata');
    return this.connection.requestRaw<ConversationReceipt>('opencraft/collaboration', { action: 'delivery', reference: ref, requestId, metadataOnly: true }, { timeoutMs });
  }
  lookup(ref: ConversationRef, operationKey: string) {
    return this.command<ConversationLookup>('lookup', { action: 'lookup', reference: ref, idempotencyKey: operationKey });
  }
  create(target: ConversationCreateTarget, content: string, operationKey: string) {
    if (target.initialPermissionMode !== undefined) this.require('initialPermissionMode');
    if (target.model !== undefined) this.require('createModel');
    return this.command<ConversationCreation>('create', { action: 'create', ...target, content, operationKey }, 90_000);
  }
  lookupCreation(serverId: string, operationKey: string) {
    return this.command<ConversationCreationLookup>('createLookup', { action: 'createLookup', serverId, operationKey });
  }
  automation(command: AutomationCommand) {
    if (command.command === 'create' && command.arguments.target.kind === 'new-conversation') this.require('automationNewConversation');
    if (command.command === 'access.take-over' || command.command === 'targets')
      return this.command<Record<string, unknown>>('automationExecutor', { action: 'automation', ...command });
    if (command.command.startsWith('access.'))
      return this.command<Record<string, unknown>>('automationAccess', { action: 'automation', ...command });
    const lifecycle = ['update', 'pause', 'resume', 'run', 'delete', 'review'].includes(command.command)
      || command.command === 'list' && command.arguments.reference !== undefined;
    return this.command<Record<string, unknown>>(lifecycle ? 'automationLifecycle' : 'automation', { action: 'automation', ...command });
  }
  close() { return this.connection.close(); }
}

export * from './actor-inbox.js';
