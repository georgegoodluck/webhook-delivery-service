import { fileURLToPath } from "node:url";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = NodePgDatabase<typeof schema>;

export function connectDb(url: string, options: { max?: number; ca?: string } = {}) {
  const pool = new pg.Pool({
    connectionString: url,
    max: options.max ?? 10,
    ...(options.ca ? { ssl: { ca: options.ca, rejectUnauthorized: true } } : {}),
  });
  // An idle connection dropped by the server must not crash the process.
  pool.on("error", (err) => console.error("postgres pool error", err.message));
  return { db: drizzle(pool, { schema }), pool, close: () => pool.end() };
}

const defaultFolder = fileURLToPath(new URL("../../migrations", import.meta.url));

export async function runMigrations(db: Db, folder = process.env.MIGRATIONS_DIR ?? defaultFolder) {
  await migrate(db, { migrationsFolder: folder });
}
