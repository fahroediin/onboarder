import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./client.ts";

/**
 * Resolves the migrations folder relative to this module and applies pending SQL migrations.
 */
export async function runMigrations(dbUrl: string): Promise<void> {
  const migrationsFolder = path.resolve(
    import.meta.dirname,
    "../../../drizzle",
  );
  const db = createDb(dbUrl);
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await db.$client.end();
  }
}
