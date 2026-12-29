import { callbackDeliveries } from "@app/infrastructure/database/database.schema";
import { type SQL, sql } from "drizzle-orm";

/** Earliest pending delivery, including the lease deadline if occupied. */
const EarliestDelivery: SQL<string> = sql<string>`min(max(
  ${callbackDeliveries.nextAttemptAt},
  coalesce(${callbackDeliveries.claimedUntil}, ${callbackDeliveries.nextAttemptAt})
))`;

export { EarliestDelivery };
