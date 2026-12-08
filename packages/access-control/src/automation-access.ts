import type {
  AutomationAccess,
  AutomationGeneralAccess,
  AutomationRole,
} from "@opencraft/appserver-protocol/collaboration";
import { AutomationError, automationFields, automationRecord, automationText, type Automation } from "./automation.js";

export const automationRoleRank = { viewer: 1, editor: 2, owner: 3 } as const;

export function automationAccess(value: Automation): AutomationAccess {
  return (
    value.access ?? {
      generalAccess: { mode: "all-members", role: "editor" },
      members: value.creatorActorId ? [{ actorId: value.creatorActorId, role: "owner" }] : [],
    }
  );
}

export function automationRole(access: AutomationAccess, actorId: string): AutomationRole | undefined {
  const explicit = access.members.find((member) => member.actorId === actorId)?.role;
  const general = access.generalAccess.mode === "all-members" ? access.generalAccess.role : undefined;
  return general && (!explicit || automationRoleRank[general] > automationRoleRank[explicit]) ? general : explicit;
}

function generalAccess(input: unknown): AutomationGeneralAccess {
  const access = automationRecord(input);
  if (access.mode === "added-members") {
    automationFields(access, ["mode"]);
    return { mode: access.mode };
  }
  automationFields(access, ["mode", "role"]);
  if (access.mode === "all-members" && (access.role === "viewer" || access.role === "editor"))
    return { mode: access.mode, role: access.role };
  throw new AutomationError("invalid_automation_general_access");
}

export function changeAutomationAccess(
  access: AutomationAccess,
  command: string,
  body: Record<string, unknown>,
  isMember: (actorId: string) => boolean,
): AutomationAccess {
  if (command === "access.set-general") {
    automationFields(body, ["id", "generalAccess"]);
    const general = generalAccess(body.generalAccess);
    if (general.mode === "added-members" && !access.members.some((member) => member.role === "owner"))
      throw new AutomationError("automation_owner_required", 409);
    return { ...access, generalAccess: general };
  }
  automationFields(body, command === "access.remove-member" ? ["id", "actorId"] : ["id", "actorId", "role"]);
  const actorId = automationText(body.actorId);
  const member = access.members.find((member) => member.actorId === actorId);
  if (command === "access.add-member" && member) throw new AutomationError("automation_member_exists", 409);
  if (command !== "access.add-member" && !member) throw new AutomationError("automation_member_unavailable", 404);
  let members = access.members.filter((member) => member.actorId !== actorId);
  if (command !== "access.remove-member") {
    const { role } = body;
    if (role !== "viewer" && role !== "editor" && role !== "owner")
      throw new AutomationError("invalid_automation_role");
    if (!isMember(actorId)) throw new AutomationError("automation_member_unavailable", 404);
    const entry: AutomationAccess["members"][number] = { actorId, role };
    members = member
      ? access.members.map((candidate) => (candidate.actorId === actorId ? entry : candidate))
      : [...members, entry];
  }
  if (member?.role === "owner" && !members.some((member) => member.role === "owner"))
    throw new AutomationError("automation_owner_required", 409);
  return { ...access, members };
}
