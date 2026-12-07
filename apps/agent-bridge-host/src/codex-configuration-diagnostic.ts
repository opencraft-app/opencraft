const stages = [
  "begin",
  "initial-read",
  "initial-history",
  "materialize",
  "verify-rollout",
  "verify-installed",
  "wait-for-idle",
  "read-thread",
  "check-idle",
  "wait-for-unload",
  "capture-settings",
  "preserve-permissions",
  "unsubscribe",
  "apply-tools",
  "restore-settings",
] as const;
type NativeConfigurationStage = (typeof stages)[number];

export function nativeConfigurationStatus(value: unknown) {
  switch (value) {
    case "idle":
    case "active":
    case "notLoaded":
    case "systemError":
      return value;
    default:
      return "unknown";
  }
}

const categories = [
  "deadline",
  "native-busy",
  "invalid-native-state",
  "ephemeral",
  "unverified-initial-configuration",
  "permissions-unavailable",
  "retirement-pending",
  "rpc-timeout",
  "rpc-rejected",
  "connection-unavailable",
  "rpc-capacity",
  "environment-rejected",
  "unsupported",
  "unexpected",
] as const;
export type NativeConfigurationCategory = (typeof categories)[number];

export type NativeConfigurationDiagnostic = {
  stage: NativeConfigurationStage;
  nativeStatus: ReturnType<typeof nativeConfigurationStatus> | "not-observed";
  category: NativeConfigurationCategory;
};

// Reconstruct the diagnostic at the provider wire boundary. Do not keep any raw error fields.
export function readNativeConfigurationDiagnostic(value: unknown): NativeConfigurationDiagnostic | undefined {
  if (!value || typeof value !== "object") return;
  const { stage, nativeStatus, category } = value as Record<string, unknown>;
  const knownStage = stages.find((candidate) => candidate === stage);
  const knownCategory = categories.find((candidate) => candidate === category);
  if (!knownStage || !knownCategory) return;
  return {
    stage: knownStage,
    nativeStatus: nativeStatus === "not-observed" ? nativeStatus : nativeConfigurationStatus(nativeStatus),
    category: knownCategory,
  };
}
