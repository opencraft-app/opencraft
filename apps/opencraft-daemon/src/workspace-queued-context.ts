import type { TransportSubmissionContext } from '@opencraft/appserver-client/transport';
import type { ActorStore } from '@opencraft/access-control/actors';
import type { ActorContext } from '@opencraft/identity-core/actors';
import type { ExecutionSubmission } from './execution-lease-store';

/** Restore an existing delegation, never create one or renew its expiry. Only
 * trusted queue provenance and the authority store participate in this lookup. */
export async function restoreWorkspaceQueuedContext(threadId: string, inputId: string,
  submission: ExecutionSubmission | undefined, dependencies: {
    actors: Pick<ActorStore, 'isCurrent' | 'bindings'>;
    executionContext(threadId: string, execution: {inputId: string}): Promise<{
      context: ActorContext;
      authorityId: string;
      executionPrincipal?: { provider: string; subject: string };
    }>;
    authority(threadId: string, inputId: string): {authorizer: string; expiresAt: number; authorityId?: string};
    selectIdentity?: (
      context: ActorContext,
      actors: Pick<ActorStore, 'isCurrent' | 'bindings'>,
    ) => { principal: { provider: string; subject: string }; assertCurrent(): void };
  }, recoverAdmittedHuman = false): Promise<TransportSubmissionContext> {
  if ((!submission || submission.ownership !== 'human' || !submission.principal) && !recoverAdmittedHuman)
    throw Error('Workspace queued execution identity unavailable');
  const stored = await dependencies.executionContext(threadId, {inputId});
  const actorContext = Object.freeze({...stored.context});
  let original = submission?.principal;
  let selected: { principal: { provider: string; subject: string }; assertCurrent(): void } | undefined;
  if (!submission && recoverAdmittedHuman && inputId.startsWith('actor-input:')
    && actorContext.actorId.startsWith('human://') && actorContext.credentialId === null) {
    const recorded = stored.executionPrincipal;
    if (recorded && typeof recorded.provider === 'string' && recorded.provider
      && typeof recorded.subject === 'string' && recorded.subject) {
      original = { provider: recorded.provider, subject: recorded.subject, actorId: actorContext.actorId, actorGeneration: actorContext.generation };
    } else {
      if (dependencies.selectIdentity) {
        let candidate: { principal: { provider: string; subject: string }; assertCurrent(): void } | undefined;
        try {
          candidate = dependencies.selectIdentity(actorContext, dependencies.actors);
        } catch {
          candidate = undefined;
        }
        if (candidate && typeof candidate.assertCurrent === 'function'
          && typeof candidate.principal?.provider === 'string' && candidate.principal.provider
          && typeof candidate.principal?.subject === 'string' && candidate.principal.subject) {
          selected = candidate;
          original = { provider: candidate.principal.provider, subject: candidate.principal.subject, actorId: actorContext.actorId, actorGeneration: actorContext.generation };
        }
      }
      if (!original) {
        const bindings = dependencies.actors.bindings(actorContext.actorId);
        if (bindings.length === 1) original = { ...bindings[0]!, actorId: actorContext.actorId, actorGeneration: actorContext.generation };
      }
    }
  }
  if (!original || (submission && submission.ownership !== 'human'))
    throw Error('Workspace queued execution identity unavailable');
  const principal = Object.freeze({...original});
  if ((principal.actorId && principal.actorId !== actorContext.actorId)
    || (principal.actorGeneration !== undefined && principal.actorGeneration !== actorContext.generation))
    throw Error('Workspace queued execution authority changed');
  const authorityId = stored.authorityId;
  const assertCurrent = () => {
    const authority = dependencies.authority(threadId, inputId);
    const bindings = dependencies.actors.bindings(actorContext.actorId).filter(b => b.provider === principal.provider);
    if (!authorityId || authority.authorityId !== authorityId || authority.authorizer !== actorContext.actorId
      || authority.expiresAt !== actorContext.expiresAt || actorContext.expiresAt <= Date.now()
      || !dependencies.actors.isCurrent(actorContext) || bindings.length !== 1 || bindings[0]!.subject !== principal.subject)
      throw Error('Workspace queued execution authority changed');
    selected?.assertCurrent();
  };
  assertCurrent();
  return Object.freeze({sender: null, executionPrincipal: principal, actorContext,
    validUntil: actorContext.expiresAt,
    resourceOwner: Object.freeze({id: actorContext.actorId, assertCurrent})});
}
