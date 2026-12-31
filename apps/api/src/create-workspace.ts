import { connectDb, loadConfig } from "@webhooks/core";
import { createWorkspace } from "./workspaces.ts";

const name = process.argv[2];
if (!name) {
  console.error('Usage: pnpm workspace:create "My workspace"');
  process.exit(1);
}
const config = loadConfig();
const { db, close } = connectDb(config.DATABASE_URL, { max: 1, ca: config.databaseCa });
const { workspace, apiKey } = await db.transaction((tx) => createWorkspace(tx, { name }));
await close();
console.log(`Created ${workspace.id}\nAPI key (shown once): ${apiKey}`);
