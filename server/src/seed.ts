/** SAMPLE data only. Demo records are produced by running the real workflow on generated photos. */
import { readFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { db } from "./db.ts";
import { ROOT } from "./config.ts";
import * as S from "./service.ts";

export const PASSWORD = "Demo@1234";
const PHOTOS = path.join(ROOT, "server/demo-photos");
const manifest = () => JSON.parse(readFileSync(path.join(PHOTOS, "manifest.json"), "utf8"));
const file = (name: string) => readFileSync(path.join(PHOTOS, name));

export async function seed() {
  if (await db.user.findFirst()) return;
  const passwordHash = await bcrypt.hash(PASSWORD, 11);
  const user = async (email: string, name: string, role: string) => {
    const u = await db.user.create({ data: { email, name, role, passwordHash } });
    return { id: u.id, name, role };
  };
  const admin = await user("admin@demo.in", "Sample Admin (Ravi)", "ADMIN");
  const citizen = await user("citizen@demo.in", "Sample Citizen (Asha)", "CITIZEN");
  await user("citizen2@demo.in", "Sample Citizen (Imran)", "CITIZEN");
  const c1 = await user("contractor@demo.in", "Sample Infra Works", "CONTRACTOR");
  const c2 = await user("contractor2@demo.in", "Sample Roadlines", "CONTRACTOR");
  const inspector = await user("inspector@demo.in", "Sample Inspector (Meena)", "INSPECTOR");

  const days = (n: number) => new Date(Date.now() + n * 86_400_000);
  const roads: [string, string, string, [number, number][], number, number, number, string][] = [
    ["RD-001", "Lake Gate Road", "Lake main gate", [[12.9352, 77.689], [12.9353, 77.6912], [12.9358, 77.6931]], c1.id, -210, 520, "WO/2026/014"],
    ["RD-002", "Orchard Avenue", "Orchard block B", [[12.9335, 77.6895], [12.9334, 77.6925]], c2.id, -300, 65, "WO/2025/102"],
    ["RD-003", "Service Lane East", "Utility yard", [[12.9358, 77.6931], [12.9335, 77.693]], c2.id, -1100, -735, "WO/2023/077"],
  ];
  for (const [code, name, landmark, geometry, contractorId, start, end, ref] of roads) {
    const lengthM = Math.round(geometry.slice(1).reduce((a, p, i) => a + Math.hypot((p[0] - geometry[i][0]) * 110_540, (p[1] - geometry[i][1]) * 108_500), 0));
    const s = await db.roadSegment.create({ data: { code, name, landmark, surfaceType: "Bituminous concrete", geometry, lengthM } });
    const k = await db.contract.create({ data: { contractRef: ref, contractorId, segmentId: s.id, value: 900000, description: `SAMPLE resurfacing of ${name}` } });
    await db.warranty.create({
      data: {
        contractId: k.id, contractorId, segmentId: s.id, startDate: days(start), endDate: days(end),
        conditions: "Sample terms: contractor redoes surface failures at own cost; damage from utility digging is excluded.",
        coveredRepairTypes: ["Pothole", "Surface cracking", "Patch failure", "Edge break"],
      },
    });
  }

  const m = manifest();
  const sim = (name: string, lat: number, lng: number): S.Upload =>
    ({ buffer: file(name), lat, lng, gpsSource: "SIMULATED", captureSource: "SIMULATED" });
  const report = async (key: string, lat: number, lng: number, severity: string, description: string, landmark: string) =>
    S.reportDefect(citizen, { roadName: "Unrecorded road", landmark, locationText: "Sample campus, Bengaluru", description, category: "Pothole", severity, damageBox: m[key] },
      { CLOSE: sim(`${key}-before.jpg`, lat, lng), LEFT: sim(`${key}-viewleft.jpg`, lat, lng), RIGHT: sim(`${key}-viewright.jpg`, lat, lng), FAR: sim(`${key}-viewfar.jpg`, lat, lng) });
  const job = async (defectId: number) => (await db.repairJob.findFirst({ where: { defectId }, orderBy: { id: "desc" } }))!;
  const repair = async (defectId: number, contractor: S.Actor, key: string, photo: string, lat: number, lng: number) => {
    await S.assign(admin, defectId, contractor.id);
    const j = await job(defectId);
    await S.acceptJob(contractor, j.id);
    await S.submitRepair(contractor, j.id, "Hot-mix patch", "SAMPLE job", sim(`${key}-${photo}.jpg`, lat, lng));
  };

  const a = await report("a", 12.93525, 77.6896, "High", "Deep pothole near the lake gate.", "Lake main gate");
  await repair(a, c1, "a", "good", 12.93525, 77.6896); // verified
  const claim = (await db.claim.findFirst({ where: { defectId: a } }))!;
  await S.claimAction(admin, claim.id, "submit", null, "");
  await S.claimAction(c1, claim.id, "respond", null, "");
  await S.claimAction(admin, claim.id, "recover", 9000, "");
  const first = (await db.recheck.findFirst({ where: { defectId: a, day: 7 } }))!;
  await S.recordRecheck(inspector, first.id, "INTACT", "SAMPLE simulated visit", sim("a-intact.jpg", 12.93525, 77.6896));
  const b = await report("b", 12.93529, 77.6906, "Medium", "Broken surface beside the drain.", "Drain near gate 2");
  await repair(b, c1, "b", "half", 12.93529, 77.6906); // manual review
  const c = await report("c", 12.93541, 77.6918, "Medium", "Pothole in the left lane.", "Bus bay");
  await S.assign(admin, c, c1.id);
  await report("d", 12.93345, 77.6908, "Low", "Small pothole forming at the edge.", "Orchard block B");
}
