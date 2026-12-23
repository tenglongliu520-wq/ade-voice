CREATE TABLE `ade_chat_host` (
	`id` integer PRIMARY KEY NOT NULL,
	`peer` text NOT NULL,
	`seen` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ade_chat_job` (
	`id` text PRIMARY KEY NOT NULL,
	`host` text NOT NULL,
	`peer` text NOT NULL,
	`payload` text NOT NULL,
	`state` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ade_chat_rate` (
	`id` text PRIMARY KEY NOT NULL,
	`hits` integer NOT NULL,
	`expires` integer NOT NULL
);
