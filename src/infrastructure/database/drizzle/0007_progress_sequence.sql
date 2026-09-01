-- Every job already in the queue starts from zero, which is where a subscriber
-- starts too: the first durable change after this migration produces the first
-- frame any of them will accept. Backfilling a higher number would only make
-- the platform claim events it never sent.
ALTER TABLE `jobs` ADD `progress_sequence` integer DEFAULT 0 NOT NULL;
