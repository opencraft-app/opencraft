import type { ReactNode } from "react";
import type { TimelineBlock } from "@opencraft/chat-core";
import { FormattedMessage } from "@opencraft/i18n/react";
import { TextFileIcon } from "@opencraft/design-system-web/action-icons";
import { ActivityDisclosure, useActivityOpen } from "./activity/activity-disclosure";
import { useHistoryItemDetail } from "./render-contexts";

/** Loading a deferred message is an explicit reading action. Mounting a large
 * Turn never starts downloads for every visible placeholder. */
export function HistoryItemDisclosure({
  block,
  children,
  icon,
}: {
  block: TimelineBlock;
  children: ReactNode;
  icon?: ReactNode;
}) {
  const [open, setOpen] = useActivityOpen(false, false, `history-item:${block.id}`);
  useHistoryItemDetail(block, open);
  if (!block.historyDetail) return children;
  return (
    <ActivityDisclosure
      icon={icon ?? <TextFileIcon />}
      summary={<FormattedMessage id="chat.message.showMore" defaultMessage="Show more" />}
      open={open}
      onOpenChange={setOpen}
      running={false}
    >
      {children}
    </ActivityDisclosure>
  );
}
