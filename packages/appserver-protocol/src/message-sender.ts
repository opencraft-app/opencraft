/** OpenCraft-owned provenance, never native model input or an authorization grant. */
export interface MessageSender {
  readonly kind: "employee";
  readonly loginName: string;
}

/** Verified Human creation provenance. The name is a presentation snapshot. */
export interface HumanThreadCreator {
  readonly actorId: string;
  readonly displayName: string;
}

export function parseHumanThreadCreator(value: unknown): HumanThreadCreator | null {
  if (!value || typeof value !== "object" || !("actorId" in value) || !("displayName" in value)) return null;
  const { actorId, displayName } = value;
  if (typeof actorId !== "string" || !/^human:\/\/[A-Za-z0-9.-]{1,128}\/[A-Za-z0-9._-]{1,128}$/u.test(actorId)
    || typeof displayName !== "string" || !displayName.trim() || displayName.length > 256 || /[\x00-\x1f\x7f]/u.test(displayName)) return null;
  return { actorId, displayName };
}
