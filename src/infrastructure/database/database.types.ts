import type { Database } from "bun:sqlite";
import type * as schema from "@app/infrastructure/database/database.schema";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";

/** Typed Drizzle database bound to the platform schema. */
type PlatformDatabase = BunSQLiteDatabase<typeof schema>;

/**
 * The handle inside `database.transaction`.
 *
 * Named because helpers that run within one transaction have to take it rather
 * than the database: taking the database would silently run them on their own
 * connection, outside the transaction whose atomicity is the point.
 */
type PlatformTransaction = Parameters<
  Parameters<PlatformDatabase["transaction"]>[0]
>[0];

/** Internal database adapter exposed only to repository implementations. */
interface DatabaseServiceShape {
  /** Raw handle, used only to close the connection when the scope ends. */
  readonly client: Database;
  readonly database: PlatformDatabase;
}

export type { DatabaseServiceShape, PlatformDatabase, PlatformTransaction };
