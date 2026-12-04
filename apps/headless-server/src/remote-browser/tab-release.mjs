import { conversationScopes, sessionError, sessionLink } from "../remote-browser-state-file.mjs";
import { invokeWithReceipt } from "./operation-receipts.mjs";

const denied = () =>
  Object.assign(sessionError("TAB_ACCESS_DENIED", "Browser tab is outside the admitted conversation"), {
    outcome: "not-dispatched",
  });

/** A retained release receipt belongs to its admitted invocation even after
 * the logical tab is gone. Fresh effects still require the current tab link. */
export async function releaseRemoteTab(service, binding, { tabId }, options = {}) {
  if (!binding?.callId || typeof tabId !== "string" || !tabId) throw denied();
  const { ownerId, hostId, threadId } = binding;
  await invokeWithReceipt(service, binding, "release", { tabId }, options, async () => {
    const tabs = await service.conversationTabs(ownerId, hostId, threadId, binding.authorize);
    const [tab, duplicate] = tabs.filter((candidate) => candidate.tabId === tabId);
    if (!tab || duplicate) throw denied();
    const key = JSON.stringify([ownerId, tab.lease]);
    const page = service.pages.get(key);
    if (!page) throw denied();
    await service.suspendPage(page, {
      authorize() {
        options.signal?.throwIfAborted();
        binding.authorize();
        const state = service.store.account(ownerId).states[0]?.[1];
        const link = sessionLink(state, tab.lease);
        if (
          link?.tabId !== tabId ||
          link.hostId !== hostId ||
          !conversationScopes(state, hostId, threadId).has(link.scopeId)
        )
          throw denied();
        service.assertConversation(ownerId, key);
      },
    });
  });
  return { tabId, suspended: true };
}
