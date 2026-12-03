CREATE TABLE `default_space_enrollments` (
	`actor_id` text PRIMARY KEY NOT NULL,
	`space_id` text NOT NULL,
	`automatic` integer NOT NULL,
	CONSTRAINT "default_space_automatic" CHECK(automatic IN (0,1))
) STRICT;
