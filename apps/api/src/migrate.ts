import { connectDb, loadConfig, runMigrations } from "@webhooks/core";

const config = loadConfig();
const { db, close } = connectDb(config.DATABASE_URL, { max: 1, ca: config.databaseCa });
await runMigrations(db);
await close();
console.log("Database is up to date");
