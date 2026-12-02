/** No stored selection must not keep the previous user's full (`never`) or other policy. */
export function codexClearedPermissionStart(): { permissions: null; approvalPolicy: "on-request" } {
  return { permissions: null, approvalPolicy: "on-request" };
}

export function codexInitiatorPermissionSelection(context: { permissionSelection?: string; executionPrincipal?: object } | null | undefined): string {
  const selection = context?.permissionSelection ?? (context?.executionPrincipal as { permissionSelection?: unknown } | undefined)?.permissionSelection;
  return typeof selection === "string" ? selection : "";
}
