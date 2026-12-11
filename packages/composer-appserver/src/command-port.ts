import { isWorkspacePlacement, type WorkspacePlacement } from '@opencraft/chat-core';
import { assertComposerPlacement } from '@opencraft/composer-core';
import { parseInputDeliveryReceipt } from "@opencraft/appserver-protocol";
import { AppServerClientError, AppServerRpcError, type AppServerClient, type AppServerClientRequestOptions } from "@opencraft/appserver-client";
import { ContinuationCommandError, SubmissionNotDispatchedError, SubmissionOutcomeUnknownError, SubmissionRejectedError } from "@opencraft/chat-runtime";
import type {
  AppServerMethod,
  AppServerMethodResult,
  AppServerThread,
  ThreadForkParams,
} from "@opencraft/appserver-protocol";
import type {
  DynamicToolSpec,
  UserInput,
} from "@opencraft/appserver-protocol/generated/v2";
import {
  asTurnId,
  type ConversationKey,
  type HostId,
  type TurnId,
} from "@opencraft/chat-core";
import type {
  ConversationCommandPort,
  InteractionResponse,
  TurnInterruptProvenance,
} from "@opencraft/chat-runtime";
import type { ModelSelectionPolicy, SubmissionReceipt, SubmitIntent } from "@opencraft/composer-core";

import type {
  compileSubmitIntent,
  SubmitCompileDiagnostic,
  SubmitCompilerOptions,
} from "./compiler";
import { SubmitCompileError } from "./compile-error";

export interface InteractionResponsePort {
  respond(key: ConversationKey, response: InteractionResponse): Promise<void>;
}

export interface AppServerConversationCommandPortConfig {
  readonly hostId: HostId;
  readonly client: Pick<AppServerClient, "hostId" | "request">;
  readonly interactions: InteractionResponsePort;
  /** Only a Host with one queue-to-active-Turn operation may consume a queued steer. */
  readonly queueAtomicSteer?: boolean;
  readonly queueUnconfirmedSteerDiscard?: boolean;
  /** Read current authenticated Host capability; absent is unsupported. */
  readonly supportsWorkspacePlacement?: () => boolean;
  readonly supportsTerminalDraftScope?: () => boolean;
  /** Install the acknowledged Thread's live projection before its first Turn can emit events. */
  readonly withFirstTurnProjection?: (
    thread: AppServerThread, start: () => Promise<AppServerMethodResult<"turn/start">>,
  ) => Promise<AppServerMethodResult<"turn/start">>;
  readonly queueUnconfirmedDeliveryRetry?: boolean;
  readonly canRequest?: (method: AppServerMethod) => boolean;
  readonly compiler?: SubmitCompilerOptions;
  /** Host defaults supersede persisted Composer model and effort choices. */
  readonly modelSelectionPolicy?: ModelSelectionPolicy;
  readonly resolveCompilerOptions?: (intent: SubmitIntent) => Promise<SubmitCompilerOptions>;
  /** Product-owned tools installed on every newly-created Thread. */
  readonly dynamicTools?: readonly DynamicToolSpec[];
  readonly now?: () => number;
  readonly createCommandId?: () => string;
  readonly createClientMessageId?: () => string;
  readonly onDiagnostic?: (
    diagnostic: SubmitCompileDiagnostic,
    intent: SubmitIntent,
  ) => void;
  readonly onInterrupt?: (event: {
    readonly hostId: HostId;
    readonly threadId: string;
    readonly turnId: TurnId;
    readonly provenance: TurnInterruptProvenance;
  }) => void;
}

export class AppServerConversationCommandError extends Error {
  readonly code: "HOST_MISMATCH" | "UNSUPPORTED_PLACEMENT";

  constructor(
    code: AppServerConversationCommandError["code"],
    message: string,
  ) {
    super(message);
    this.name = "AppServerConversationCommandError";
    this.code = code;
  }
}

function targetHostId(intent: SubmitIntent): HostId {
  return intent.target.type === "new-thread"
    ? intent.target.execution.hostId
    : intent.target.key.hostId;
}

function forkOptions(
  options: ReturnType<typeof compileSubmitIntent>["threadOptions"],
): Omit<ThreadForkParams, "threadId"> {
  return {
    ...(options.model === undefined ? {} : { model: options.model }),
    ...(options.modelProvider === undefined
      ? {}
      : { modelProvider: options.modelProvider }),
    ...(options.serviceTier === undefined
      ? {}
      : { serviceTier: options.serviceTier }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.runtimeWorkspaceRoots === undefined
      ? {}
      : { runtimeWorkspaceRoots: options.runtimeWorkspaceRoots }),
    ...(options.approvalPolicy === undefined
      ? {}
      : { approvalPolicy: options.approvalPolicy }),
    ...(options.approvalsReviewer === undefined
      ? {}
      : { approvalsReviewer: options.approvalsReviewer }),
    ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    ...(options.permissions === undefined
      ? {}
      : { permissions: options.permissions }),
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.baseInstructions === undefined
      ? {}
      : { baseInstructions: options.baseInstructions }),
    ...(options.developerInstructions === undefined
      ? {}
      : { developerInstructions: options.developerInstructions }),
  };
}

export function createAppServerConversationCommandPort(
  config: AppServerConversationCommandPortConfig,
): ConversationCommandPort {
  const compile = async (intent: SubmitIntent) => {
    if (config.modelSelectionPolicy === "host-default"
      || (config.modelSelectionPolicy === "session" && intent.selections.model === undefined)) {
      const { model: _model, effort: _effort, ...selections } = intent.selections;
      intent = { ...intent, selections };
    }
    let resolved: SubmitCompilerOptions | undefined;
    let capabilityTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      resolved = await Promise.race([
        config.resolveCompilerOptions?.(intent),
        new Promise<SubmitCompilerOptions>(resolve => { capabilityTimer = setTimeout(() => resolve({ reasoning: undefined }), 2000); }),
      ]);
    }
    catch (cause) {
      if (cause instanceof AppServerClientError && cause.code === "NOT_DISPATCHED") throw cause;
      if (cause instanceof SubmitCompileError) throw cause;
      // Catalog availability is advisory; the Host validates model and effort.
      resolved = { reasoning: undefined };
    } finally {
      clearTimeout(capabilityTimer);
    }
    // Null explicitly clears a previously selected tier. It does not require a
    // selectable tier in the catalog, including when a new model has no Fast.
    if (intent.selections.serviceTier != null && !resolved?.serviceTiers?.includes(intent.selections.serviceTier)) {
      const { serviceTier: _serviceTier, ...selections } = intent.selections;
      intent = { ...intent, selections };
    }
    const { compileSubmitIntent } = await import("./compiler");
    return compileSubmitIntent(intent, { ...config.compiler, ...resolved });
  };
  const now = config.now ?? Date.now;
  const createCommandId =
    config.createCommandId ?? (() => `continue-command-${crypto.randomUUID()}`);
  const createClientMessageId =
    config.createClientMessageId ?? (() => `continue-message-${crypto.randomUUID()}`);

  const assertConversationHost = (key: ConversationKey): void => {
    if (
      key.hostId !== config.hostId ||
      config.client.hostId !== config.hostId
    ) {
      throw new AppServerConversationCommandError(
        "HOST_MISMATCH",
        `Conversation host ${key.hostId} cannot be sent through AppServer host ${config.hostId}`,
      );
    }
  };

  const actualTurnIdFromMismatch = (error: unknown): string | null => {
    if (!(error instanceof AppServerRpcError)) return null;
    const data = error.data as { code?: unknown; actualTurnId?: unknown } | undefined;
    return data?.code === "EXPECTED_TURN_MISMATCH" && typeof data.actualTurnId === "string"
      ? data.actualTurnId
      : null;
  };

  const steer = async (
    threadId: string,
    expectedTurnId: string,
    clientUserMessageId: string,
    input: readonly UserInput[],
    additionalContext?: NonNullable<ReturnType<typeof compileSubmitIntent>["additionalContext"]>,
    requestOptions?: AppServerClientRequestOptions,
  ) => {
    const request = (turnId: string) => config.client.request("turn/steer", {
      threadId,
      expectedTurnId: turnId,
      clientUserMessageId,
      input: [...input],
      ...(additionalContext === undefined ? {} : { additionalContext }),
    }, requestOptions);
    try {
      return await request(expectedTurnId);
    } catch (error) {
      const actualTurnId = actualTurnIdFromMismatch(error);
      if (actualTurnId === null) throw error;
      return await request(actualTurnId);
    }
  };

  const placementFor = (intent: SubmitIntent): WorkspacePlacement | undefined => {
    if (intent.target.type !== 'new-thread') return undefined;
    const execution = intent.target.execution;
    assertComposerPlacement(execution);
    if (execution.environment === undefined && execution.workspace.source === undefined) return undefined;
    if (!config.supportsWorkspacePlacement?.() || execution.environment === undefined)
      throw new AppServerConversationCommandError('UNSUPPORTED_PLACEMENT', '此连接尚不支持所选运行环境或资料来源');
    const placement = {version:1 as const,intentId:String(intent.commandId),environment:execution.environment,
      ...(execution.workspace.source === undefined ? {} : {source:execution.workspace.source})};
    if (!isWorkspacePlacement(placement)) throw Error('Invalid workspace placement');
    return structuredClone(placement);
  };
  const assertPlacementCurrent = (placement: WorkspacePlacement | undefined) => {
    if (placement && !config.supportsWorkspacePlacement?.())
      throw new AppServerConversationCommandError('UNSUPPORTED_PLACEMENT', '运行环境能力已变更，请重新连接后重试');
  };

  const execute = async (
    intent: SubmitIntent,
    options?: { readonly canDispatch: () => boolean },
    onAdmission?: () => void,
    onCreationAccepted?: () => void,
  ): Promise<SubmissionReceipt> => {
    const method = intent.target.type === "enqueue-follow-up" ? "thread/queue/add"
      : intent.target.type === "steer-active-turn" ? "turn/steer" : "turn/start";
    if (config.canRequest?.(method) === false) throw new Error("此连接暂不支持该操作");
    const hostId = targetHostId(intent);
    if (hostId !== config.hostId || config.client.hostId !== config.hostId) {
      throw new AppServerConversationCommandError(
        "HOST_MISMATCH",
        `SubmitIntent host ${hostId} cannot be sent through AppServer host ${config.hostId}`,
      );
    }
    const placement = placementFor(intent);
    const compiled = await compile(intent);
    const requestOptions = options || placement ? { beforeSend: () => {
      assertPlacementCurrent(placement);
      if (options && !options.canDispatch()) throw new SubmissionNotDispatchedError();
      onAdmission?.();
    } } : undefined;
    if (options?.canDispatch() === false) throw new SubmissionNotDispatchedError();
    for (const diagnostic of compiled.diagnostics)
      config.onDiagnostic?.(diagnostic, intent);
    let threadId: string;
    let turnId: string | null;
    let queuedSubmissionId: string | undefined;
    let disposition: SubmissionReceipt["disposition"];
    let sender: SubmissionReceipt["sender"];
    let inputDelivery: SubmissionReceipt["inputDelivery"];
    const observeSender = (response: unknown) => {
      const proof = (response as { __opencraftSubmissionSender?: {clientMessageId?: unknown; sender?: unknown} })?.__opencraftSubmissionSender;
      if (proof?.clientMessageId !== intent.clientMessageId) return;
      const value = proof.sender as {kind?: unknown; loginName?: unknown} | null;
      if (value === null) sender = null;
      else if (value?.kind === "employee" && typeof value.loginName === "string" && /^[A-Za-z0-9._-]{1,128}$/u.test(value.loginName))
        sender = {kind: "employee", loginName: value.loginName};
    };

    switch (intent.target.type) {
      case "new-thread": {
        const started = await config.client.request("thread/start", {
          ...compiled.threadOptions,
          ...(config.supportsTerminalDraftScope?.() ? { draftScopeId: intent.target.draftId } : {}),
          ...(placement ? {workspacePlacement:placement} : {}),
          ...(intent.target.type==="new-thread"&&intent.target.execution.collaborationSpaceId!==undefined?{collaborationSpaceId:intent.target.execution.collaborationSpaceId}:{}),
          ...(config.dynamicTools === undefined
            ? {}
            : { dynamicTools: [...config.dynamicTools] }),
          ...(intent.target.execution.workspace.cwd === null
            ? {}
            : { cwd: intent.target.execution.workspace.cwd }),
          runtimeWorkspaceRoots: [
            ...intent.target.execution.workspace.runtimeWorkspaceRoots,
          ],
          ...(intent.target.execution.workspace.projectId == null
            ? {}
            : { projectId: intent.target.execution.workspace.projectId }),
        }, requestOptions);
        onAdmission?.();
        onCreationAccepted?.();
        threadId = started.thread.id;
        const start = () => config.client.request("turn/start", {
          threadId,
          clientUserMessageId: intent.clientMessageId,
          input: [...compiled.input],
          ...(compiled.additionalContext === null
            ? {}
            : { additionalContext: compiled.additionalContext }),
          ...compiled.turnOptions,
        });
        const turn = await (config.withFirstTurnProjection?.(started.thread, start) ?? start());
        observeSender(turn);
        turnId = turn.turn.id;
        break;
      }
      case "fork-thread": {
        const forked = await config.client.request("thread/fork", {
          threadId: intent.target.key.threadId,
          lastTurnId: intent.target.fromTurnId,
          ...forkOptions(compiled.threadOptions),
        }, requestOptions);
        onAdmission?.();
        onCreationAccepted?.();
        threadId = forked.thread.id;
        const turn = await config.client.request("turn/start", {
          threadId,
          clientUserMessageId: intent.clientMessageId,
          input: [...compiled.input],
          ...(compiled.additionalContext === null
            ? {}
            : { additionalContext: compiled.additionalContext }),
          ...compiled.turnOptions,
        });
        observeSender(turn);
        turnId = turn.turn.id;
        break;
      }
      case "existing-thread": {
        threadId = intent.target.key.threadId;
        const turn = await config.client.request("turn/start", {
          threadId,
          clientUserMessageId: intent.clientMessageId,
          input: [...compiled.input],
          ...(compiled.additionalContext === null
            ? {}
            : { additionalContext: compiled.additionalContext }),
          ...compiled.turnOptions,
        }, requestOptions);
        observeSender(turn);
        turnId = turn.turn.id;
        break;
      }
      case "steer-active-turn": {
        threadId = intent.target.key.threadId;
        const turn = await steer(
          threadId,
          intent.target.turnId,
          intent.clientMessageId,
          compiled.input,
          compiled.additionalContext ?? undefined,
          requestOptions,
        );
        observeSender(turn);
        inputDelivery = parseInputDeliveryReceipt(turn.delivery);
        disposition = turn.disposition === "queued" ? "queue" : undefined;
        turnId = disposition === "queue" ? null : turn.turnId;
        break;
      }
      case "enqueue-follow-up": {
        threadId = intent.target.key.threadId;
        const added = await config.client.request("thread/queue/add", {
          threadId,
          input: [...compiled.input],
          clientUserMessageId: intent.clientMessageId,
        }, requestOptions);
        // Older peers can acknowledge admission without returning queue custody.
        // Keep that success; a subsequent queue baseline supplies the exact ID.
        observeSender(added);
        queuedSubmissionId = added.queuedSubmission?.id;
        turnId = null;
        break;
      }
    }

    const receipt: SubmissionReceipt = {
      ...(sender === undefined ? {} : { sender }),
      ...(inputDelivery === undefined ? {} : { inputDelivery }),
      ...(queuedSubmissionId === undefined ? {} : { queuedSubmissionId }),
      commandId: intent.commandId,
      clientMessageId: intent.clientMessageId,
      hostId,
      threadId,
      turnId,
      acceptedAt: now(),
      replayed: false,
      ...(disposition === undefined ? {} : { disposition }),
    };
    return receipt;
  };

  const createThread = async (intent: SubmitIntent): Promise<SubmissionReceipt> => {
    if (intent.target.type !== "new-thread") {
      throw new Error("Only a New Thread intent can create a Thread");
    }
    const hostId = targetHostId(intent);
    if (hostId !== config.hostId || config.client.hostId !== config.hostId) {
      throw new AppServerConversationCommandError(
        "HOST_MISMATCH",
        `SubmitIntent host ${hostId} cannot be sent through AppServer host ${config.hostId}`,
      );
    }
    const placement = placementFor(intent);
    const compiled = await compile(intent);
    for (const diagnostic of compiled.diagnostics)
      config.onDiagnostic?.(diagnostic, intent);
    const started = await config.client.request("thread/start", {
      ...compiled.threadOptions,
      ...(config.supportsTerminalDraftScope?.() ? { draftScopeId: intent.target.draftId } : {}),
      ...(placement ? {workspacePlacement:placement} : {}),
          ...(intent.target.type==="new-thread"&&intent.target.execution.collaborationSpaceId!==undefined?{collaborationSpaceId:intent.target.execution.collaborationSpaceId}:{}),
      ...(config.dynamicTools === undefined
        ? {}
        : { dynamicTools: [...config.dynamicTools] }),
      ...(intent.target.execution.workspace.cwd === null
        ? {}
        : { cwd: intent.target.execution.workspace.cwd }),
      runtimeWorkspaceRoots: [
        ...intent.target.execution.workspace.runtimeWorkspaceRoots,
      ],
      ...(intent.target.execution.workspace.projectId == null
        ? {}
        : { projectId: intent.target.execution.workspace.projectId }),
    }, placement ? {beforeSend:()=>assertPlacementCurrent(placement)} : undefined);
    return {
      commandId: intent.commandId,
      clientMessageId: intent.clientMessageId,
      hostId,
      threadId: started.thread.id,
      turnId: null,
      acceptedAt: now(),
      replayed: false,
    };
  };

  return {
    createThread,
    async submit(intent, options) {
      let admitted = false;
      let creationAccepted = false;
      try { return await execute(intent, options, () => { admitted = true; }, () => { creationAccepted = true; }); }
      catch (cause) {
        const rpcData = cause instanceof AppServerRpcError
          ? cause.data as { code?: unknown; hermesCode?: unknown; submissionOutcome?: unknown; retryable?: unknown } | null
          : null;
        if ((intent.target.type === "existing-thread" || intent.target.type === "enqueue-follow-up")
          && rpcData !== null) {
          // A structured rejection proves the original input never reached the
          // engine. Only the existing outbox may transfer it to the Host queue.
          if (rpcData.submissionOutcome === "rejected" && rpcData.retryable === true
            && ["SESSION_TOOLS_UNAVAILABLE", "SESSION_TOOLS_RECOVERING", "QUEUE_NOT_READY", "site_maintenance"].includes(String(rpcData.code)))
            throw new SubmissionNotDispatchedError(1_000, { cause });
        }
        if (cause instanceof AppServerClientError && cause.code === "NOT_DISPATCHED") {
          if (creationAccepted) throw new SubmissionOutcomeUnknownError({ cause });
          throw new SubmissionNotDispatchedError(undefined, { cause });
        }
        if (cause instanceof AppServerClientError && cause.code === "NOT_CONNECTED") {
          // A later RPC may be unsent after an earlier creation already committed.
          if (admitted) throw new SubmissionOutcomeUnknownError({ cause });
          if (options) throw new SubmissionNotDispatchedError(undefined, { cause });
        }
        if ((cause instanceof AppServerClientError && ["TIMEOUT", "TRANSPORT_ERROR", "ABORTED"].includes(cause.code))
          || ["timeout", "disconnected", "disposed"].includes(String(rpcData?.hermesCode))
          || rpcData?.submissionOutcome === "unknown") {
          throw new SubmissionOutcomeUnknownError({ cause });
        }
        // A definite pre-start rejection of a direct send proves the message
        // never reached the engine. Keep the technical reason for diagnosis
        // while letting presentation offer a safe resend; queued targets keep
        // their own outbox/queue recovery path above.
        if (intent.target.type === "existing-thread" && cause instanceof AppServerRpcError
          && rpcData?.submissionOutcome === "rejected")
          throw new SubmissionRejectedError(cause.message, { cause });
        throw cause;
      }
    },
    async interrupt(key, turnId, provenance, options) {
      const assertCurrent = () => {
        assertConversationHost(key);
        if (config.canRequest?.("turn/interrupt") === false) throw new Error("此连接暂不支持该操作");
        if (options?.canDispatch() === false) throw new AppServerClientError("ABORTED", "Stop request was cancelled before sending");
      };
      assertCurrent();
      config.onInterrupt?.({
        hostId: key.hostId,
        threadId: key.threadId,
        turnId,
        provenance: provenance ?? {
          source: "unknown",
          trigger: "programmatic",
          isTrusted: null,
          occurredAt: now(),
        },
      });
      await config.client.request("turn/interrupt", {
        threadId: key.threadId,
        turnId,
      }, { beforeSend: assertCurrent });
    },
    async continueTurn(key) {
      assertConversationHost(key);
      const commandId = createCommandId();
      const clientMessageId = createClientMessageId();
      const result = await config.client.request("turn/start", {
        threadId: key.threadId,
        input: [],
        clientUserMessageId: clientMessageId,
      }).catch((cause: unknown) => {
        const rejected = cause instanceof AppServerRpcError;
        throw new ContinuationCommandError(
          rejected ? "rejected" : "unknown",
          rejected ? cause.message : "Could not confirm continuation. Wait for the host to reconnect before sending again.",
          { cause },
        );
      });
      return {
        commandId, clientMessageId, hostId: key.hostId,
        threadId: key.threadId, turnId: result.turn.id,
        acceptedAt: now(), replayed: false,
      };
    },
    respond: (key, response) => config.interactions.respond(key, response),
    async updateQueuedSubmission(
      key,
      queuedSubmissionId,
      input: readonly UserInput[],
    ) {
      assertConversationHost(key);
      const response = await config.client.request("thread/queue/update", {
        threadId: key.threadId,
        queuedSubmissionId,
        input: [...input],
      });
      return response.queuedSubmission;
    },
    async deleteQueuedSubmission(key, queuedSubmissionId) {
      assertConversationHost(key);
      const response = await config.client.request("thread/queue/delete", {
        threadId: key.threadId,
        queuedSubmissionId,
      });
      return response.deleted;
    },
    async retryUnconfirmedSteer(key, queuedSubmissionId, expectedTurnId) {
      assertConversationHost(key);
      if (config.queueUnconfirmedDeliveryRetry !== true || config.canRequest?.("thread/queue/retry") === false) throw new Error("Message retry is unavailable on this Host");
      await config.client.request("thread/queue/retry", { threadId: key.threadId, queuedSubmissionId, expectedTurnId });
    },
    async discardUnconfirmedSteer(key, queuedSubmissionId, expectedTurnId) {
      assertConversationHost(key);
      if (config.queueUnconfirmedSteerDiscard !== true)
        throw new Error("This Host cannot discard a native steering claim");
      const response = await config.client.request("thread/queue/delete", {
        threadId: key.threadId,
        queuedSubmissionId,
        expectedTurnId,
        acknowledgeUnknownDelivery: true,
      });
      return response.deleted;
    },
    async reorderQueuedSubmissions(key, queuedSubmissionIds) {
      assertConversationHost(key);
      await config.client.request("thread/queue/reorder", {
        threadId: key.threadId,
        queuedSubmissionIds: [...queuedSubmissionIds],
      });
    },
    async startQueuedSubmission(key, queuedSubmissionId) {
      assertConversationHost(key);
      const response = await config.client.request("thread/queue/start", {
        threadId: key.threadId,
        ...(queuedSubmissionId === undefined ? {} : { queuedSubmissionId }),
      });
      return asTurnId(response.turn.id);
    },
    async steerQueuedSubmission(key, queuedSubmission, activeTurnId) {
      assertConversationHost(key);
      if (config.queueAtomicSteer !== true) {
        throw new Error("This Host does not support atomic steering of queued messages");
      }
      const request = (expectedTurnId: string) => config.client.request("thread/queue/steer", {
        threadId: key.threadId,
        queuedSubmissionId: queuedSubmission.id,
        expectedTurnId,
      });
      try {
        const response = await request(activeTurnId);
        return asTurnId(response.turnId);
      } catch (error) {
        const actualTurnId = actualTurnIdFromMismatch(error);
        if (actualTurnId === null) throw error;
        const response = await request(actualTurnId);
        return asTurnId(response.turnId);
      }
    },
  };
}
