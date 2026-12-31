import { readFileSync } from "node:fs";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  /** Path to a CA bundle. Set for RDS, where the connection must be verified TLS. */
  DATABASE_CA_FILE: z.string().optional(),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  /** 32 random bytes, base64. Encrypts endpoint signing secrets at rest. */
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64 encoded"),
  /** Base URL that workers use to reach the built-in demo receiver. */
  RECEIVER_BASE_URL: z.url().default("http://localhost:4000"),
  /** Only for local work: lets endpoints use http and private addresses. */
  ALLOW_PRIVATE_TARGETS: z.stringbool().default(false),
  PORT: z.coerce.number().int().default(4000),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(25),
});

export type Config = z.infer<typeof schema> & { databaseCa?: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid configuration\n${z.prettifyError(parsed.error)}`);
  const { DATABASE_CA_FILE: file } = parsed.data;
  return { ...parsed.data, ...(file ? { databaseCa: readFileSync(file, "utf8") } : {}) };
}
