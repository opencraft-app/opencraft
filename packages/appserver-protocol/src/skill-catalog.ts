import type { SkillsListParams, SkillsListResponse } from "./generated/v2";

/** Negotiated Host routing; native skills/list retains its upstream wire shape. */
export const SCOPED_SKILL_CATALOG_EXTENSION = "opencraft/scoped-skill-catalog";
export const SCOPED_SKILL_CATALOG_METHOD = "opencraft/skills/list";
export interface ScopedSkillsListParams extends SkillsListParams {
  /** Existing conversations use their immutable engine owner. */
  readonly threadId?: string;
  /** New drafts use the selected model, or the Host default when absent. */
  readonly model?: string;
}
export interface SkillCatalogMethodMap {
  "opencraft/skills/list": { params: ScopedSkillsListParams; result: SkillsListResponse };
}

/** Choose the skill catalog advertised by this Host. */
export function skillCatalogMethod(
  extensions: Readonly<Record<string, unknown>> | null | undefined,
): typeof SCOPED_SKILL_CATALOG_METHOD | "skills/list" {
  const scoped = extensions?.[SCOPED_SKILL_CATALOG_EXTENSION] as { version?: unknown } | undefined;
  if (scoped?.version === 1) return SCOPED_SKILL_CATALOG_METHOD;

  const engines = extensions?.["opencraft/execution-engines"] as {
    version?: unknown;
    defaultEngine?: unknown;
    providers?: readonly { id?: unknown }[];
  } | null | undefined;
  // Codex Bridge changes thread ownership but shares the native Codex skill catalog.
  const singleCodex = engines?.version === 1 && engines.defaultEngine === "codex"
    && Array.isArray(engines.providers) && (engines.providers.length === 0
      || (engines.providers.length === 1 && engines.providers[0]?.id === "codex-bridge"));
  if (engines !== undefined && !singleCodex) {
    throw new Error("This Host requires an update for engine-scoped Skill discovery");
  }
  return "skills/list";
}
