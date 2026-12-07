// Server-to-owner audit metadata. Never accept this from AppServer params.
export type QueueDiscardSource = "web-ui" | "cli" | "automation" | "maintenance" | "api";
export type QueueDiscardOrigin = {
  readonly subjectKind: "human" | "actor" | "system" | "unknown";
  readonly subjectId: string | null;
  readonly source: QueueDiscardSource;
  readonly requestId: string | number;
};
