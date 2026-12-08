import { useState } from "react";
import { CloseIcon, LockIcon, PersonIcon, RefreshIcon } from "@opencraft/design-system-web/action-icons";
import { SettingsButton, SettingsIconButton, SettingsNotice, SettingsSelect } from "@opencraft/extension-react";
import { useIntl } from "@opencraft/i18n/react";
import type {
  AutomationAccessCommand,
  AutomationAccessResult,
  AutomationRole,
} from "@opencraft/appserver-protocol/collaboration";
import { automationMessages as messages } from "./automation-management-messages";
import { AutomationAvatar, type AutomationPeople } from "./automation-people";

type AccessMutation = Exclude<AutomationAccessCommand, { command: "access.read" }>;

export function AutomationSharing({
  access,
  people,
  pending,
  privateTarget,
  peopleError,
  retryPeople,
  change,
}: {
  access: AutomationAccessResult;
  people?: AutomationPeople;
  pending: boolean;
  privateTarget?: boolean;
  peopleError: boolean;
  retryPeople(): void;
  change(command: AccessMutation, done?: () => void): void;
}) {
  const intl = useIntl();
  const t = (key: keyof typeof messages) => intl.formatMessage(messages[key]);
  const [candidate, setCandidate] = useState("");
  const [draftRole, setRole] = useState<AutomationRole>();
  const [generalRole, setGeneralRole] = useState(
    access.generalAccess.mode === "all-members" ? access.generalAccess.role : "editor",
  );
  const { id, generalAccess, members } = access;
  const options = [...(people?.people.values() ?? [])]
    .filter((person) => !members.some((member) => member.actorId === person.actorId))
    .sort((a, b) => a.displayName.localeCompare(b.displayName, intl.locale));
  const owners = members.filter((member) => member.role === "owner").length;
  const floor = generalAccess.mode === "all-members" ? generalAccess.role : "viewer";
  const effective = (role: AutomationRole) => (role === "viewer" ? floor : role);
  const addRole = effective(draftRole ?? (owners === 0 ? "owner" : floor));
  const setGeneral = (next: AutomationAccessResult["generalAccess"], done?: () => void) =>
    change({ command: "access.set-general", arguments: { id, generalAccess: next }, idempotencyKey: "" }, done);
  const roleOptions = (roles: AutomationRole[], forMember = false) =>
    roles.map((item) => {
      const actual = forMember ? effective(item) : item;
      return (
        <option key={item} value={item} disabled={actual !== item}>
          {actual === item
            ? t(item)
            : intl.formatMessage(messages.roleWithEffective, { role: t(item), effective: t(actual) })}
        </option>
      );
    });

  return (
    <div className="automation-management automation-sharing" aria-busy={pending}>
      <section className="automation-sharing__section">
        <h3>{t("generalAccess")}</h3>
        <div className="automation-sharing__row automation-sharing__general">
          <span className="automation-management__avatar" aria-hidden="true">
            {generalAccess.mode === "added-members" ? <LockIcon size={16} /> : <PersonIcon size={16} />}
          </span>
          <SettingsSelect
            aria-label={t("generalAccess")}
            value={generalAccess.mode}
            disabled={pending || privateTarget}
            onChange={(event) =>
              setGeneral(
                event.target.value === "added-members"
                  ? { mode: "added-members" }
                  : { mode: "all-members", role: generalRole },
              )
            }
          >
            <option value="all-members">{t("allMembers")}</option>
            <option value="added-members" disabled={owners === 0}>
              {t("addedMembers")}
            </option>
          </SettingsSelect>
          {generalAccess.mode === "all-members" ? (
            <SettingsSelect
              aria-label={t("generalRole")}
              disabled={pending}
              value={generalAccess.role}
              onChange={(event) => {
                const value = event.target.value === "viewer" ? "viewer" : "editor";
                setGeneral({ mode: "all-members", role: value }, () => setGeneralRole(value));
              }}
            >
              {roleOptions(["viewer", "editor"])}
            </SettingsSelect>
          ) : null}
        </div>
        {owners === 0 && !privateTarget ? <SettingsNotice>{t("ownerRequired")}</SettingsNotice> : null}
      </section>
      <section className="automation-sharing__section">
        <h3>{t("members")}</h3>
        <ul className="automation-sharing__members" role="list">
          {members.map((member) => {
            const name = people?.people.get(member.actorId)?.displayName || t("unavailableMember");
            const label = intl.formatMessage(messages.memberRole, { name });
            const lastOwner = member.role === "owner" && owners === 1;
            return (
              <li className="automation-sharing__row" key={member.actorId}>
                <AutomationAvatar name={people?.people.get(member.actorId)?.displayName} />
                <span className="automation-sharing__name">{name}</span>
                {lastOwner || privateTarget ? (
                  <span className="automation-sharing__role">{t(member.role)}</span>
                ) : (
                  <>
                    <SettingsSelect
                      aria-label={label}
                      value={member.role}
                      disabled={pending}
                      onChange={(event) =>
                        change({
                          command: "access.set-role",
                          arguments: { id, actorId: member.actorId, role: event.target.value as AutomationRole },
                          idempotencyKey: "",
                        })
                      }
                    >
                      {roleOptions(["viewer", "editor", "owner"], true)}
                    </SettingsSelect>
                    <SettingsIconButton
                      label={intl.formatMessage(
                        generalAccess.mode === "all-members" ? messages.removeKeepsGeneral : messages.removeMember,
                        { name },
                      )}
                      disabled={pending}
                      onClick={() =>
                        change({
                          command: "access.remove-member",
                          arguments: { id, actorId: member.actorId },
                          idempotencyKey: "",
                        })
                      }
                    >
                      <CloseIcon size={16} aria-hidden="true" />
                    </SettingsIconButton>
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {peopleError && !privateTarget ? (
          <SettingsNotice>
            {t("peopleUnavailable")}
            <SettingsIconButton label={t("retry")} onClick={retryPeople}>
              <RefreshIcon size={16} aria-hidden="true" />
            </SettingsIconButton>
          </SettingsNotice>
        ) : null}
        {privateTarget ? (
          <SettingsNotice>{t("privateTarget")}</SettingsNotice>
        ) : options.length ? (
          <form
            className="automation-sharing__add"
            onSubmit={(event) => {
              event.preventDefault();
              if (pending || !options.some((person) => person.actorId === candidate)) return;
              change(
                {
                  command: "access.add-member",
                  arguments: { id, actorId: candidate, role: addRole },
                  idempotencyKey: "",
                },
                () => {
                  setCandidate("");
                  setRole(undefined);
                },
              );
            }}
          >
            <SettingsSelect
              aria-label={t("pickMember")}
              value={options.some((person) => person.actorId === candidate) ? candidate : ""}
              onChange={(event) => setCandidate(event.target.value)}
              disabled={pending}
              required
            >
              <option value="" disabled>
                {t("pickMember")}
              </option>
              {options.map((person) => (
                <option key={person.actorId} value={person.actorId}>
                  {person.displayName}
                </option>
              ))}
            </SettingsSelect>
            <SettingsSelect
              aria-label={t("newMemberRole")}
              value={addRole}
              disabled={pending}
              onChange={(event) => setRole(event.target.value as AutomationRole)}
            >
              {roleOptions(["viewer", "editor", "owner"], true)}
            </SettingsSelect>
            <SettingsButton type="submit" variant="secondary" disabled={pending || !candidate}>
              {t("addMember")}
            </SettingsButton>
          </form>
        ) : null}
      </section>
    </div>
  );
}
