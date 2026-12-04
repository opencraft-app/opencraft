import { UnsupportedCollaborationCapability } from '@opencraft/appserver-client/collaboration';

export class CliError extends Error {
  constructor(readonly exitCode: number, readonly code: string, message: string, readonly retryable = false, readonly details?: unknown) { super(message); }
}
export function classify(error: unknown): CliError {
  if (error instanceof CliError) return error;
  if (error instanceof UnsupportedCollaborationCapability) return new CliError(6, error.code, 'Host lacks ' + error.capability + '.');
  const fault = error as { code?: string; data?: { code?: string; status?: number }; message?: string; cause?: { message?: string } };
  const code = fault.data?.code, status = fault.data?.status;
  if (code === 'unsupported_capability') return new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks this capability.');
  if (status === 400 && code === 'model_catalog_unavailable') return new CliError(8, 'MODEL_CATALOG_UNAVAILABLE', 'Models are temporarily unavailable. Try again later with a new operation key.', true);
  if (status === 400) return new CliError(2, (code ?? 'invalid_input').toUpperCase(), 'Invalid input.');
  if (status === 401 || status === 403) return new CliError(4, status === 401 ? 'AUTH_REQUIRED' : 'FORBIDDEN', 'Check your account access.');
  if (status === 404) return new CliError(3, 'UNAVAILABLE', 'Resource unavailable.');
  if (status === 409) {
    const message = new Map([
      ['history_changed', 'History changed. Start a new page.'],
      ['automation_revision_conflict', 'Read the current revision with automation show, then retry with a new key.'],
      ['automation_reconciliation_required', 'Use automation reconcile to check the run, then review it if the outcome remains uncertain.'],
      ['automation_review_conflict', 'Use automation runs to find the current uncertain run key.'],
      ['automation_no_future_occurrence', 'Edit the schedule to a future time before resuming.'],
      ['automation_paused', 'Resume the task before starting a manual run.'],
      ['authorization_required', 'Re-authorize the imported automation before starting it.'],
      ['grant_revoked', 'Re-authorize the automation before resuming.'],
      ['permissions_changed', 'Re-authorize the automation with the current permissions before resuming.'],
      ['target_access_revoked', 'Restore access or edit the target conversation before resuming.'],
    ]).get(code ?? '');
    return new CliError(5, (code ?? 'conflict').toUpperCase(), message ?? 'State conflict.');
  }
  if (code === 'archive_outcome_unknown') return new CliError(7, 'ARCHIVE_OUTCOME_UNKNOWN', 'Inspect the thread before retrying.');
  if (status === 503) return new CliError(8, 'SERVER_UNAVAILABLE', 'Server operation failed.', true);
  if (fault.code === 'TIMEOUT') return new CliError(7, 'TIMEOUT', 'Request timed out.', true);
  if (fault.message?.includes('SSH_AUTH_REQUIRED') || fault.cause?.message?.includes('SSH_AUTH_REQUIRED')) return new CliError(4, 'AUTH_REQUIRED', 'Configure your employee SSH access.');
  return new CliError(7, 'CONNECTION_UNAVAILABLE', 'Connection unavailable.', true);
}
