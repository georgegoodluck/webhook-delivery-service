import { apiKeys, type Db, newApiKey, newId, sha256, workspaces } from "@webhooks/core";

/** Creates a workspace with one API key. The key is returned here and cannot be read again. */
export async function createWorkspace(
  db: Pick<Db, "insert">,
  values: Omit<typeof workspaces.$inferInsert, "id">,
) {
  const [workspace] = await db
    .insert(workspaces)
    .values({ id: newId("ws"), ...values })
    .returning();
  if (!workspace) throw new Error("workspace was not created");
  const apiKey = newApiKey();
  await db
    .insert(apiKeys)
    .values({ id: newId("key"), workspaceId: workspace.id, keyHash: sha256(apiKey) });
  return { workspace, apiKey };
}
