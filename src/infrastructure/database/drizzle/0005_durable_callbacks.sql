CREATE TABLE `callback_deliveries` (
	`attempt` integer DEFAULT 0 NOT NULL,
	`claimed_until` text,
	`created_at` text NOT NULL,
	`event_id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`last_error` text,
	`next_attempt_at` text NOT NULL,
	`payload_json` text NOT NULL,
	`state` text NOT NULL,
	`updated_at` text NOT NULL,
	`url` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_callbacks_due` ON `callback_deliveries` (`state`,`next_attempt_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_callbacks_job` ON `callback_deliveries` (`job_id`);
--> statement-breakpoint
ALTER TABLE `jobs` ADD `callback_url` text;
--> statement-breakpoint
-- Created by 0004 but never declared in the schema and never read by any
-- query, so it only cost a write on every admission. Dropping it also stops
-- `drizzle-kit generate` emitting a spurious drop the next time it runs.
DROP INDEX `idx_idempotency_job`;
