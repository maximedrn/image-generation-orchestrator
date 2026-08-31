-- SQLite cannot widen a primary key in place, so the table is rebuilt. Existing
-- rows are carried over under a sentinel scope: they were written before the
-- ledger had one, and inventing a credential digest for them would be a lie.
CREATE TABLE `idempotency_keys_scoped` (
	`created_at` text NOT NULL,
	`job_id` text NOT NULL,
	`key` text NOT NULL,
	`request_hash` text NOT NULL,
	`scope` text NOT NULL,
	PRIMARY KEY(`scope`, `key`)
);
--> statement-breakpoint
INSERT INTO `idempotency_keys_scoped` (`created_at`, `job_id`, `key`, `request_hash`, `scope`)
SELECT `created_at`, `job_id`, `key`, `request_hash`, 'unscoped' FROM `idempotency_keys`;
--> statement-breakpoint
DROP TABLE `idempotency_keys`;
--> statement-breakpoint
ALTER TABLE `idempotency_keys_scoped` RENAME TO `idempotency_keys`;
