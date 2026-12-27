/** Stores uploaded and aligned photos in PostgreSQL so deployments need no persistent disk. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { db } from "./db.ts";
import { UPLOADS } from "./config.ts";

export async function saveFile(name: string, data: Buffer, contentType = "image/jpeg") {
  await db.storedFile.upsert({
    where: { name },
    create: { name, data: new Uint8Array(data), contentType },
    update: { data: new Uint8Array(data), contentType },
  });
}

export async function loadFile(name: string): Promise<Buffer | null> {
  const row = await db.storedFile.findUnique({ where: { name } });
  if (row) return Buffer.from(row.data);
  const disk = path.join(UPLOADS, name);
  if (existsSync(disk)) return readFile(disk).catch(() => null);
  return null;
}
