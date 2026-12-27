import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/client.ts";
import { config, DATA, ROOT } from "./config.ts";

export let db: PrismaClient;
let embedded: any = null;

async function reachable(url: string) {
  const c = new pg.Client({ connectionString: url });
  try { await c.connect(); await c.end(); return true; } catch { return false; }
}

/** Uses DATABASE_URL when set. Otherwise runs a private PostgreSQL inside the data folder. */
async function databaseUrl() {
  if (config.databaseUrl) return config.databaseUrl;
  const port = config.embeddedPgPort;
  const base = `postgresql://repairx:repairx-local@127.0.0.1:${port}`;
  if (!(await reachable(`${base}/postgres`))) {
    const { default: EmbeddedPostgres } = await import("embedded-postgres");
    const dir = path.join(DATA, "postgres");
    embedded = new EmbeddedPostgres({
      databaseDir: dir, user: "repairx", password: "repairx-local", port, persistent: true,
      createPostgresUser: process.platform === "linux" && process.getuid?.() === 0,
      initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {}, onError: (e: unknown) => process.env.PG_DEBUG && console.error(e),
    });
    if (!existsSync(path.join(dir, "PG_VERSION"))) await embedded.initialise();
    await embedded.start();
  }
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  if (!(await admin.query("SELECT 1 FROM pg_database WHERE datname='repairx'")).rowCount) await admin.query("CREATE DATABASE repairx");
  await admin.end();
  return `${base}/repairx`;
}

async function migrate(url: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query("CREATE TABLE IF NOT EXISTS _app_migrations(name TEXT PRIMARY KEY)");
  const dir = path.join(ROOT, "prisma/migrations");
  for (const name of readdirSync(dir).filter((n) => !n.includes(".")).sort()) {
    if ((await c.query("SELECT 1 FROM _app_migrations WHERE name=$1", [name])).rowCount) continue;
    await c.query("BEGIN");
    await c.query(readFileSync(path.join(dir, name, "migration.sql"), "utf8"));
    await c.query("INSERT INTO _app_migrations VALUES($1)", [name]);
    await c.query("COMMIT");
  }
  await c.end();
}

export async function connect() {
  const url = await databaseUrl();
  await migrate(url);
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  return db;
}
export async function disconnect() {
  await db?.$disconnect();
  if (embedded) await embedded.stop();
  embedded = null;
}
