import { randomUUID } from "node:crypto";
import { sessionError } from "../remote-browser-state-file.mjs";

const confirmationRetentionMs = 5 * 60_000;
const fail = (code, message) => Object.assign(sessionError(code, message), { outcome: "not-dispatched" });
const stale = () =>
  fail(
    "CONFIRMATION_DOCUMENT_CHANGED",
    "The confirmed document is unavailable. Inspect the tab again and obtain a new confirmation before submitting.",
  );
const used = () =>
  fail("CONFIRMATION_USED", "This confirmation already admitted an input. Inspect before taking another action.");

function sameBinding(confirmation, binding) {
  return (
    confirmation?.hostId === binding.hostId &&
    confirmation?.threadId === binding.threadId &&
    confirmation?.scopeId === binding.scopeId &&
    confirmation?.tabId === binding.tabId
  );
}

export async function confirmRemoteDocument(service, page, binding, method, input, authorize) {
  const confirmation = page?.confirmation;
  if (method === "resolveConfirmation") {
    if (typeof input.approved !== "boolean")
      throw fail("INVALID_ARGUMENT", "An explicit confirmation answer is required");
    if (!sameBinding(confirmation, binding) || confirmation.id !== input.confirmationId) throw stale();
  }

  if (!page?.live || page.closing || service.store.accounts.page(page.key)?.runtime?.kind !== "live") throw stale();
  const expected = method === "requestConfirmation" ? input.documentToken : confirmation.document;
  if (typeof expected !== "string" || page.document !== expected) throw stale();
  await Promise.all(page.operations ?? []);
  authorize();
  // Observe the native document without restoring it or sending browser input.
  const { document } = await service.request(page.id, "snapshot");
  authorize();
  if (!page.live || page.document !== expected || document !== expected) throw stale();

  if (method === "resolveConfirmation") {
    if (["submitting", "consumed", "uncertain"].includes(confirmation.status)) throw used();
    if (confirmation.status === "declined" && input.approved)
      throw fail("CONFIRMATION_DECLINED", "This confirmation was declined");
    confirmation.status = input.approved ? "approved" : "declined";
    if (input.approved) service.retention.use(page, binding);
    return { confirmationId: confirmation.id, status: confirmation.status };
  }

  if (
    sameBinding(confirmation, binding) &&
    confirmation.document === expected &&
    confirmation.turnId === binding.turnId &&
    confirmation.callId === binding.callId
  ) {
    return { confirmationId: confirmation.id, status: confirmation.status, expiresAt: confirmation.expiresAt };
  }
  service.retention.use(page, binding);
  page.confirmation = {
    id: randomUUID(),
    hostId: binding.hostId,
    threadId: binding.threadId,
    scopeId: binding.scopeId,
    tabId: binding.tabId,
    turnId: binding.turnId,
    callId: binding.callId,
    document,
    status: "waiting",
    expiresAt: service.retention.now() + confirmationRetentionMs,
  };
  service.retention.track(page);
  return { confirmationId: page.confirmation.id, status: "waiting", expiresAt: page.confirmation.expiresAt };
}

/** Resolve and dispatch are separate calls. The native request still carries
 * the same document guard as an ordinary service action. */
export function requireDocumentConfirmation(page, binding, method, { confirmationId: id, documentToken }) {
  if (!["click", "press"].includes(method)) {
    if (id !== undefined || documentToken !== undefined)
      throw fail("INVALID_ARGUMENT", "Browser input document and confirmation tokens apply to click or press");
    return;
  }
  if (documentToken !== undefined && (!page?.live || page.document !== documentToken))
    throw fail("DOCUMENT_CHANGED", "Inspect the current browser document before issuing input");
  const confirmation = page?.confirmation;
  if (!sameBinding(confirmation, binding)) {
    if (id === undefined) return;
    throw stale();
  }
  const settled = ["consumed", "declined"].includes(confirmation.status);
  if (id === undefined && settled && documentToken !== undefined) return;
  if (!page.live || page.document !== confirmation.document) {
    if (id === undefined && settled)
      throw fail(
        "CONFIRMATION_DOCUMENT_CHANGED",
        "Inspect the replacement document. An independent click or press needs the fresh document token. A submission that needs approval requires a new confirmation.",
      );
    throw stale();
  }
  if (id === undefined && settled) return;
  if (["submitting", "consumed", "uncertain"].includes(confirmation.status)) throw used();
  if (id !== confirmation.id || confirmation.status !== "approved")
    throw fail(
      "CONFIRMATION_REQUIRED",
      "Resolve the confirmation before issuing a separate click or press with its ID",
    );
  return confirmation;
}
