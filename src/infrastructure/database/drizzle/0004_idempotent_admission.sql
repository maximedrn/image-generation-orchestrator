CREATE TABLE `idempotency_keys` (
	`created_at` text NOT NULL,
	`job_id` text NOT NULL,
	`key` text PRIMARY KEY NOT NULL,
	`request_hash` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_idempotency_job` ON `idempotency_keys` (`job_id`);
