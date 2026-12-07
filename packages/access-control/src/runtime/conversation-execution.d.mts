import type { AppHostServer } from '@opencraft/app-host-server';
import type { ConversationExecutionPort } from '../collaboration.js';
import type { ConversationInitialPermissionMode } from '@opencraft/appserver-protocol/collaboration';
export function createConversationExecution(getAppHost: () => AppHostServer, options: {serverId: string;hostId: string;engine?: string;modelCatalog?:boolean}): ConversationExecutionPort;

export function createRoutedConversationExecution(getAppHost: () => AppHostServer, options: {machineId:string;engines:string[];agentHostId?:string;modelCatalog?:boolean;getInputs?: (engine:string)=>Promise<unknown>}): ConversationExecutionPort;
export function callConversationHost(appHost: AppHostServer, binding: {hostId:string;threadId:string}, requestId:string, method:string,
  params:Record<string,unknown>, submissionContext?: import('@opencraft/appserver-client/transport').TransportSubmissionContext, timeoutMs?:number): Promise<any>;
export function readConversationAutomationMode(appHost: AppHostServer, binding: {hostId:string;threadId:string},
  submissionContext: import('@opencraft/appserver-client/transport').TransportSubmissionContext, engine: string,
  timeoutMs?: number): Promise<ConversationInitialPermissionMode | undefined>;
