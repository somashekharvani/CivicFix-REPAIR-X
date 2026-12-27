import "dotenv/config";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
export const UPLOADS = path.join(DATA, "uploads");
if (!process.env.DATABASE_URL) mkdirSync(UPLOADS, { recursive: true });

function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  mkdirSync(DATA, { recursive: true });
  const f = path.join(DATA, "session.secret");
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString("hex"), { mode: 0o600 });
  return readFileSync(f, "utf8").trim();
}

export const config = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || (process.env.RENDER ? "0.0.0.0" : "127.0.0.1"),
  databaseUrl: process.env.DATABASE_URL || "",
  embeddedPgPort: Number(process.env.EMBEDDED_PG_PORT || 5433),
  demo: (process.env.DEMO_MODE ?? "true") === "true",
  secureCookies: process.env.SECURE_COOKIES === "true",
  secret: secret(),
};
