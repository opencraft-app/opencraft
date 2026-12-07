/** Trusted Host admission, independent of a browser connection. No second queue:
 * waiting means no native input was attempted; unknown must never be replayed. */
export interface HostInputReceipt {
  state: "delivered" | "unknown" | "discarded";
  turnId: string | null;
  reason?: "steer_unavailable";
  completion?: "completed" | "failed" | "interrupted" | "unknown";
}
export interface HostInputPolicy {
  profile: string;
  snapshot: string;
  /** Legacy product mode bound by the Host to this exact native profile. */
  legacyPermissionAlias?: string;
}
export interface HostInputPort {
  policy?(threadId: string, legacyPermission?: string): Promise<HostInputPolicy>;
  receipt(threadId: string, inputId: string, includeCompletion?: boolean): Promise<HostInputReceipt | null>;
  /** Reconcile a lost maintenance send. The Host may return discarded for an unclaimed input only after fencing its admission. */
  settleMaintenance?(threadId: string, inputId: string): Promise<HostInputReceipt | null>;
  submit(threadId: string, inputId: string, text: string, canAdmit: () => boolean | Promise<boolean>, permissionSnapshot?: string, releaseSmoke?: true, maintenanceTurnId?: string): Promise<HostInputReceipt | null>;
}
