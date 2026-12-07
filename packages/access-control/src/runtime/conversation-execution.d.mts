import type { AppHostServer } from '@opencraft/app-host-server';
import type { ConversationExecutionPort } from '../collaboration.js';
type ReadProjects = (params: import('@opencraft/appserver-protocol/generated/v2').ProjectListParams) => Promise<unknown>;
export function createConversationExecution(getAppHost: () => AppHostServer, options: {serverId: string;hostId: string;engine?: string;modelCatalog?:boolean;readProjects?:ReadProjects}): ConversationExecutionPort;

export function createRoutedConversationExecution(getAppHost: () => AppHostServer, options: {machineId:string;engines:string[];agentHostId?:string;modelCatalog?:boolean;getInputs?: (engine:string)=>Promise<unknown>;readProjects?:ReadProjects}): ConversationExecutionPort;
export function callConversationHost(appHost: AppHostServer, binding: {hostId:string;threadId:string}, requestId:string, method:string,
  params:Record<string,unknown>, submissionContext?: import('@opencraft/appserver-client/transport').TransportSubmissionContext, timeoutMs?:number): Promise<any>;
