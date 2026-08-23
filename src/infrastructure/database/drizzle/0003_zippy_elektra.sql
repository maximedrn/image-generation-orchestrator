CREATE TABLE `inputs` (
	`created_at` text NOT NULL,
	`height` integer NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`mime_type` text NOT NULL,
	`path` text NOT NULL,
	`sha256` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`width` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_inputs_created` ON `inputs` (`created_at`);--> statement-breakpoint
CREATE TABLE `job_inputs` (
	`image_id` text NOT NULL,
	`job_id` text NOT NULL,
	PRIMARY KEY(`job_id`, `image_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_job_inputs_image` ON `job_inputs` (`image_id`);