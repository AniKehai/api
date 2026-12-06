import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import type { Bindings } from "../env";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(env: Bindings) {
    const connectionString =
        env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
    const client = new Client({ connectionString });
    client.connect();
    const db = drizzle(client, { schema });
    return { db, client };
}

export async function withDb<T>(
    env: Bindings,
    fn: (db: Db) => Promise<T>,
): Promise<T> {
    const { db, client } = createDb(env);
    try {
        return await fn(db);
    } finally {
        await client.end();
    }
}

export { schema };
