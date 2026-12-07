import { createHash } from "node:crypto";
import type { HostInputPort, HostInputReceipt } from "@opencraft/appserver-protocol/host-inputs";
import { fileStateDocumentStore } from "@opencraft/document-storage/state-file";

const discarded: HostInputReceipt = { state: "discarded", turnId: null };
const fenceKey = (threadId: string, inputId: string) =>
  `closed-maintenance-input-${createHash("sha256")
    .update(JSON.stringify([threadId, inputId]))
    .digest("hex")}.json`;

/** Only the Host that can admit the exact input can prove that it did not.
 * A late HTTP request must see the same decision, even after Host handoff. */
export function fenceMaintenanceHostInputs(
  directory: string,
  inputs: HostInputPort,
): HostInputPort & Required<Pick<HostInputPort, "settleMaintenance">> {
  const store = fileStateDocumentStore(directory, { private: { maxBytes: 4096 } });
  const lanes = new Map<string, Promise<unknown>>();
  const serialize = <T>(key: string, run: () => Promise<T>) => {
    const next = (lanes.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
    lanes.set(key, next);
    void next
      .finally(() => {
        if (lanes.get(key) === next) lanes.delete(key);
      })
      .catch(() => {});
    return next;
  };
  return {
    ...inputs,
    submit(...args) {
      const [threadId, inputId, , , , , maintenanceTurnId] = args;
      if (maintenanceTurnId === undefined) return inputs.submit(...args);
      const key = fenceKey(threadId, inputId);
      return serialize(key, async () => ((await store.read(key)) === null ? inputs.submit(...args) : discarded));
    },
    settleMaintenance(threadId, inputId) {
      const key = fenceKey(threadId, inputId);
      return serialize(key, async () => {
        if ((await store.read(key)) !== null) return discarded;
        const receipt = await inputs.receipt(threadId, inputId);
        if (receipt !== null) return receipt;
        await store.update(key, () => ({ result: undefined, next: { version: 1 } }));
        return discarded;
      });
    },
  };
}
