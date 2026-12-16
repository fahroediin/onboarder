import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export type DbSchema = typeof schema;
export type DbClient = NodePgDatabase<DbSchema> & {
  $client: pg.Pool;
};

/**
 * Creates a Drizzle ORM client backed by a PostgreSQL connection pool.
 */
export function createDb(databaseUrl: string): DbClient {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  return drizzle(pool, { schema });
}

/**
 * Checks whether PostgreSQL responds to a trivial SELECT 1 probe.
 */
export async function pingDatabase(db: DbClient): Promise<boolean> {
  try {
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}
