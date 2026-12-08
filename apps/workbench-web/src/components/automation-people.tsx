import { AvatarImage, useIdentityAvatarUrl } from "@opencraft/extension-react";
import type { ChannelPerson } from "@opencraft/appserver-protocol/channels";
import type { AutomationManagementPort } from "../runtime/automation-management";

export interface AutomationPeople {
  actorId: string;
  canManageScripts: boolean;
  people: Map<string, ChannelPerson>;
}

export async function readAutomationPeople(
  port: AutomationManagementPort,
  signal: AbortSignal,
): Promise<AutomationPeople> {
  const people = new Map<string, ChannelPerson>();
  let after: string | undefined;
  do {
    signal.throwIfAborted();
    const page = (await port.command({ command: "people", arguments: { after } })) as unknown as {
      actorId: string;
      canManageScripts: boolean;
      people: ChannelPerson[];
      next: string | null;
    };
    for (const person of page.people) {
      if (person.kind === "human") people.set(person.actorId, person);
    }
    if (!page.next) return { actorId: page.actorId, canManageScripts: page.canManageScripts, people };
    if (page.next === after) throw new Error("People cursor did not advance");
    after = page.next;
  } while (true);
}

export function AutomationAvatar({ person, label }: { person?: ChannelPerson; label?: string }) {
  const photo = useIdentityAvatarUrl(person?.avatar?.kind ?? "", person?.avatar?.name);
  const initial = person?.displayName.trim().match(/[\p{L}\p{N}]/u)?.[0]?.toLocaleUpperCase();
  return (
    <span
      className="automation-management__avatar"
      data-unavailable={!person || undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label}
    >
      {/* The shared photo component hides its image while loading. Keep the initial
          underneath so an unreachable employee-photo host cannot leave an empty circle. */}
      {initial ? <span className="automation-management__avatar-initial" aria-hidden="true">{initial}</span> : null}
      <AvatarImage src={photo} fallback={null} />
    </span>
  );
}
