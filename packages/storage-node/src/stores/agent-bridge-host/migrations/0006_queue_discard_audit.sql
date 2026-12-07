CREATE TABLE `queue_discard_audit` (
	`queue_row_id` text PRIMARY KEY NOT NULL,
	`route` text NOT NULL,
	`operation` text NOT NULL,
	`subject_kind` text NOT NULL,
	`subject_id` text,
	`source` text NOT NULL,
	`request_id` text NOT NULL,
	`occurred_at_ms` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `commands_queue_delete_fence` ON `commands` (`route`) WHERE method='session/delete' AND state IN ('registered','dispatching','accepted');