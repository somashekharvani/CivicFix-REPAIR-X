import { createHash } from "node:crypto";
import { db } from "./db.ts";

const GENESIS = "0".repeat(64);
const digest = (e: { prevHash: string; actorId: number | null; action: string; defectId: number | null; details: string; at: string }) =>
  createHash("sha256").update(JSON.stringify([e.prevHash, e.actorId, e.action, e.defectId, e.details, e.at])).digest("hex");

let queue: Promise<unknown> = Promise.resolve(); // one writer at a time keeps the chain linear

export function audit(actorId: number | null, action: string, defectId: number | null, details: object = {}) {
  const next = queue.then(async () => {
    const last = await db.auditEvent.findFirst({ orderBy: { id: "desc" } });
    const e = { actorId, action, defectId, details: JSON.stringify(details), at: new Date().toISOString(), prevHash: last?.hash ?? GENESIS };
    await db.auditEvent.create({ data: { ...e, hash: digest(e) } });
  });
  queue = next.catch(() => {});
  return next;
}

/** Finds edited or removed entries. Removal of the newest entries shows only if the head hash was noted elsewhere. */
export async function verifyChain() {
  const rows = await db.auditEvent.findMany({ orderBy: { id: "asc" } });
  let prev = GENESIS;
  for (const r of rows) {
    if (r.prevHash !== prev || digest(r) !== r.hash) return { intact: false, entries: rows.length, brokenAt: r.id, head: null };
    prev = r.hash;
  }
  return { intact: true, entries: rows.length, brokenAt: null, head: prev };
}
