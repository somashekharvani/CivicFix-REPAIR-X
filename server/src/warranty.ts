import { db } from "./db.ts";
import { metres } from "./verify.ts";

/** Matches a defect to a warranty and says why, condition by condition. */
export async function matchWarranty(d: { id: number; segmentId: number | null; category: string; lat: number; lng: number; createdAt: Date }) {
  if (!d.segmentId) return { warranty: null, recurring: false, note: "No match: the location is not on a recorded road segment." };
  const earlier = (await db.defect.findMany({ where: { segmentId: d.segmentId, id: { lt: d.id }, status: { not: "DISMISSED" } } }))
    .filter((o) => metres(o.lat, o.lng, d.lat, d.lng) <= 10);
  const recurring = earlier.length > 0;
  const history = recurring ? `Recurring: ${earlier.map((o) => o.code).join(", ")} recorded within 10 m.` : "First defect recorded at this spot.";
  const all = await db.warranty.findMany({ where: { segmentId: d.segmentId }, orderBy: { startDate: "desc" } });
  if (!all.length) return { warranty: null, recurring, note: `No match: this road segment has no warranty record. ${history}` };
  const day = d.createdAt.toISOString().slice(0, 10), iso = (x: Date) => x.toISOString().slice(0, 10);
  const live = all.filter((w) => iso(w.startDate) <= day && day <= iso(w.endDate));
  if (!live.length) return { warranty: null, recurring, note: `No match: the latest warranty ended on ${iso(all[0].endDate)}, before this report. ${history}` };
  const warranty = live.find((w) => w.coveredRepairTypes.includes(d.category));
  if (!warranty) return { warranty: null, recurring, note: `No match: the live warranty does not cover "${d.category}" (it covers ${live[0].coveredRepairTypes.join(", ")}). ${history}` };
  const contract = await db.contract.findUnique({ where: { id: warranty.contractId } });
  return {
    warranty, recurring,
    note: `Match: contract ${contract?.contractRef} covers "${d.category}" on this segment from ${iso(warranty.startDate)} to ${iso(warranty.endDate)}; reported ${day}. ${history} Conditions to check: ${warranty.conditions}`,
  };
}
