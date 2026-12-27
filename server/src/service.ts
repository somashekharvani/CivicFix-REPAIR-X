/** Workflow rules. Every state change goes through here and is audited. */
import { createHash, randomBytes } from "node:crypto";
import sharp, { type Metadata } from "sharp";
import exifr from "exifr";
import { db } from "./db.ts";
import { config } from "./config.ts";
import { loadFile, saveFile } from "./storage.ts";
import { audit } from "./audit.ts";
import { fail } from "./errors.ts";
import { isDemoPhoto } from "./demo.ts";
import { matchWarranty } from "./warranty.ts";
import { metres, verifyRepair } from "./verify.ts";
import { nearDuplicate, phash, toGray, type Box, type Gray } from "./vision.ts";

export type Actor = { id: number; role: string; name: string };
export const CATEGORIES = ["Pothole", "Surface cracking", "Edge break", "Trench settlement", "Patch failure"];
export const SEVERITIES = ["Low", "Medium", "High"];
const RATE: Record<string, number> = { Low: 2500, Medium: 6000, High: 14000 }; // sample rate card in rupees

export const VIEWS = { CLOSE: "Close-up of the damage", LEFT: "From the left side", RIGHT: "From the right side", FAR: "Far view with surroundings" } as const;
export type View = keyof typeof VIEWS;
export const MAX_ACCURACY_M = 50, MAX_SPREAD_M = 25;
const MAX_AGE_MIN = 30, MAX_SET_MIN = 10;

export type Upload = {
  buffer: Buffer; lat?: number | null; lng?: number | null; accuracy?: number | null; gpsSource?: string; capturedAt?: string | null; captureSource?: string;
};

// ---------- evidence ----------
async function readPhoto(u: Upload) {
  let meta: Metadata;
  try { meta = await sharp(u.buffer).metadata(); } catch { fail("That file is not a readable JPG or PNG photo."); }
  if (!["jpeg", "png"].includes(meta!.format!)) fail("Only JPG or PNG photos are accepted.");
  if (Math.min(meta!.width!, meta!.height!) < 240 || meta!.width! * meta!.height! > 40_000_000)
    fail("Photo must be at least 240 pixels on each side and under 40 megapixels.");
  const exif: any = await exifr.parse(u.buffer, { gps: true, exif: true, tiff: true }).catch(() => null);

  // Every photo must be geotagged by a device. A typed or map-pinned position is never accepted.
  const hash = createHash("sha256").update(u.buffer).digest("hex");
  let gps: { lat: number; lng: number; source: string; accuracy: number | null } | null = null;
  if (typeof exif?.latitude === "number") gps = { lat: exif.latitude, lng: exif.longitude, source: "EXIF", accuracy: null };
  else if (u.lat != null && u.lng != null && Math.abs(u.lat) <= 90 && Math.abs(u.lng) <= 180) {
    if (u.gpsSource === "BROWSER") {
      if (u.accuracy == null || !(u.accuracy >= 0 && u.accuracy <= MAX_ACCURACY_M))
        fail(`Location is too rough (needs ${MAX_ACCURACY_M} m or better). Switch on GPS, go outdoors and take the photo again.`);
      gps = { lat: u.lat, lng: u.lng, source: "BROWSER", accuracy: u.accuracy! };
    } else if (u.gpsSource === "SIMULATED" && config.demo && isDemoPhoto(hash)) gps = { lat: u.lat, lng: u.lng, source: "SIMULATED", accuracy: null };
  }
  if (!gps) fail("This photo has no geotag. Take it with the in-app camera with location switched on.");
  let capture = { time: null as Date | null, source: "NONE" };
  if (exif?.DateTimeOriginal instanceof Date) capture = { time: exif.DateTimeOriginal, source: "EXIF" };
  else if (u.captureSource === "SIMULATED" && config.demo) capture = { time: new Date(), source: "SIMULATED" };
  else if (u.captureSource === "BROWSER" && u.capturedAt && !isNaN(Date.parse(u.capturedAt))) capture = { time: new Date(u.capturedAt), source: "BROWSER" };
  return { gps: gps!, capture, gray: await toGray(u.buffer), sha256: hash };
}

async function findCopies(p: { sha256: string; gray: Gray }) {
  const exact = await db.evidence.findFirst({ where: { sha256: p.sha256 } });
  const name = async (e: { defectId: number; kind: string }) => `the ${e.kind.toLowerCase()} photo of defect ${(await db.defect.findUnique({ where: { id: e.defectId } }))?.code}`;
  if (exact) return { exactCopy: `This exact file was already uploaded as ${await name(exact)}.`, lookalike: null };
  for (const e of await db.evidence.findMany()) {
    const buf = await loadFile(e.file);
    const old = buf ? await toGray(buf).catch(() => null) : null;
    if (old && (await nearDuplicate(p.gray, old))) return { exactCopy: null, lookalike: `Nearly the same picture as ${await name(e)}.` };
  }
  return { exactCopy: null, lookalike: null };
}

async function storeEvidence(defectId: number, jobId: number | null, kind: string, actor: Actor, u: Upload, p: Awaited<ReturnType<typeof readPhoto>>, view = "") {
  const file = randomBytes(16).toString("hex") + ".jpg";
  // Re-encoding strips metadata and anything hidden in the original file. The hash is of the original.
  const encoded = await sharp(u.buffer).rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  await saveFile(file, encoded);
  const ev = await db.evidence.create({
    data: {
      defectId, jobId, kind, view, accuracyM: p.gps.accuracy, uploaderId: actor.id, file, sha256: p.sha256, phash: await phash(p.gray), sizeBytes: u.buffer.length,
      gpsLat: p.gps.lat, gpsLng: p.gps.lng, gpsSource: p.gps.source, captureTime: p.capture.time, captureSource: p.capture.source,
    },
  });
  await audit(actor.id, "Evidence uploaded", defectId, { evidenceId: ev.id, kind, sha256: p.sha256, gpsSource: p.gps.source, captureSource: p.capture.source });
  return ev;
}

// ---------- roads ----------
export async function locate(lat: number, lng: number) {
  const k = Math.cos((lat * Math.PI) / 180) * 111_320;
  let best: { d: number; id: number } | null = null;
  for (const s of await db.roadSegment.findMany()) {
    const line = s.geometry as [number, number][];
    for (let i = 1; i < line.length; i++) {
      const ax = (line[i - 1][1] - lng) * k, ay = (line[i - 1][0] - lat) * 110_540;
      const dx = (line[i][1] - line[i - 1][1]) * k, dy = (line[i][0] - line[i - 1][0]) * 110_540;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d <= 40 && (!best || d < best.d)) best = { d, id: s.id };
    }
  }
  return best ? db.roadSegment.findUnique({ where: { id: best.id } }) : null;
}

export async function getDefect(id: number) {
  const d = Number.isInteger(id) ? await db.defect.findUnique({ where: { id } }) : null;
  return d ?? fail("Defect not found.", 404);
}
const currentJob = (defectId: number) => db.repairJob.findFirst({ where: { defectId }, orderBy: { id: "desc" } });
const setStatus = (id: number, status: string, extra: object = {}) => db.defect.update({ where: { id }, data: { status, ...extra } });

// ---------- 1. report ----------
export async function reportDefect(actor: Actor, f: {
  roadName: string; landmark: string; locationText: string; description: string; category: string; severity: string; damageBox: Box;
}, uploads: Partial<Record<View, Upload>>) {
  const views = Object.keys(VIEWS) as View[];
  const missing = views.filter((v) => !uploads[v]);
  if (missing.length) fail(`Add all four photos. Missing: ${missing.map((v) => VIEWS[v].toLowerCase()).join(", ")}.`);
  const set: { view: View; u: Upload; p: Awaited<ReturnType<typeof readPhoto>> }[] = [];
  for (const view of views) {
    const p = await readPhoto(uploads[view]!);
    const copies = await findCopies(p);
    if (copies.exactCopy || copies.lookalike) fail(`${VIEWS[view]}: this photo was uploaded before. Take a new one at the spot.`);
    for (const o of set)
      if (o.p.sha256 === p.sha256 || (await nearDuplicate(o.p.gray, p.gray))) fail(`${VIEWS[view]} is the same picture as ${VIEWS[o.view].toLowerCase()}. Move and take a different view.`);
    set.push({ view, u: uploads[view]!, p });
  }
  const { lat, lng } = set[0].p.gps;
  const spread = Math.max(...set.map((x) => metres(x.p.gps.lat, x.p.gps.lng, lat, lng)));
  if (spread > MAX_SPREAD_M) fail(`The photos were taken ${spread.toFixed(0)} m apart. Take all four at the damaged spot (within ${MAX_SPREAD_M} m).`);
  const times = set.map((x) => x.p.capture.time?.getTime() ?? fail(`${VIEWS[x.view]} has no capture time. Use the in-app camera.`));
  const now = Date.now();
  if (Math.min(...times) < now - MAX_AGE_MIN * 60_000 || Math.max(...times) > now + 5 * 60_000) fail(`Photos must be taken within the last ${MAX_AGE_MIN} minutes. Old photos are not accepted.`);
  if (Math.max(...times) - Math.min(...times) > MAX_SET_MIN * 60_000) fail(`Take all four photos within ${MAX_SET_MIN} minutes of each other.`);

  const seg = await locate(lat, lng);
  const simulated = set.some((x) => x.p.gps.source === "SIMULATED");
  const reportChecks = [
    { name: "Geotag on every photo", state: "PASS", detail: simulated ? "Simulated for the demo." : "All four photos carry a device location." },
    { name: "Same spot", state: "PASS", detail: `Photos are within ${spread.toFixed(0)} m of each other.` },
    { name: "Taken now", state: "PASS", detail: simulated ? "Capture time simulated for the demo." : "Taken recently and together." },
    { name: "Not reused", state: "PASS", detail: "No photo matches an earlier upload or another view." },
    { name: "On a recorded road", state: seg ? "PASS" : "UNSURE", detail: seg ? `${seg.code} ${seg.name}.` : "Not on a recorded road segment. Check before assigning." },
  ];
  const d = await db.defect.create({ data: { ...f, lat, lng, reportChecks, roadName: seg?.name ?? f.roadName, citizenId: actor.id, segmentId: seg?.id ?? null, status: "REPORTED" } });
  const code = `RX-${String(d.id).padStart(4, "0")}`;
  await db.defect.update({ where: { id: d.id }, data: { code } });
  for (const x of set) await storeEvidence(d.id, null, x.view === "CLOSE" ? "BEFORE" : "VIEW", actor, x.u, x.p, x.view);
  await audit(actor.id, "Report created", d.id, { code, segment: seg?.code ?? null, lat, lng });
  const m = await matchWarranty({ ...d, createdAt: d.createdAt });
  await db.defect.update({ where: { id: d.id }, data: { warrantyNote: m.note, warrantyId: m.warranty?.id ?? null } });
  if (m.warranty) await audit(null, "Warranty matched", d.id, { warrantyId: m.warranty.id, recurring: m.recurring });
  return d.id;
}

/** An administrator closes a wrong complaint. The record and its photos are kept. */
export async function dismiss(actor: Actor, defectId: number, reason: string) {
  const d = await getDefect(defectId);
  if (d.status !== "REPORTED") fail("Only a new, unassigned report can be dismissed.");
  if (reason.trim().length < 5) fail("Write why this complaint is wrong.");
  await setStatus(defectId, "DISMISSED");
  await audit(actor.id, "Report dismissed", defectId, { reason });
}

// ---------- 2. assign ----------
async function draftClaim(actorId: number | null, d: { id: number; severity: string; warrantyId: number | null }) {
  if (!d.warrantyId || (await db.claim.findFirst({ where: { defectId: d.id, status: { not: "RECOVERED" } } }))) return;
  const w = (await db.warranty.findUnique({ where: { id: d.warrantyId } }))!;
  const c = await db.claim.create({ data: { defectId: d.id, warrantyId: w.id, contractorId: w.contractorId, status: "DRAFT", claimed: RATE[d.severity] } });
  await audit(actorId, "Claim created", d.id, { claimId: c.id, amount: c.claimed });
}

export async function assign(actor: Actor, defectId: number, contractorId: number | null) {
  const d = await getDefect(defectId);
  if (!["REPORTED", "REOPENED"].includes(d.status)) fail("This defect is not waiting for assignment.");
  const w = d.warrantyId ? await db.warranty.findUnique({ where: { id: d.warrantyId } }) : null;
  const who = w ? w.contractorId : contractorId;
  if (!who || !(await db.user.findFirst({ where: { id: who, role: "CONTRACTOR" } }))) fail("No warranty covers this defect. Choose a contractor.");
  await db.repairJob.create({ data: { defectId, contractorId: who!, status: "ASSIGNED" } });
  await setStatus(defectId, "ASSIGNED", { contractorId: who });
  await audit(actor.id, "Contractor assigned", defectId, { contractorId: who, warranty: !!w });
  if (w) await draftClaim(actor.id, d);
}

async function ownJob(actor: Actor, jobId: number) {
  const j = Number.isInteger(jobId) ? await db.repairJob.findUnique({ where: { id: jobId } }) : null;
  if (!j || j.contractorId !== actor.id) fail("Job not found.", 404);
  return j!;
}
export async function acceptJob(actor: Actor, jobId: number) {
  const j = await ownJob(actor, jobId);
  if (j.status !== "ASSIGNED") fail("This job cannot be accepted now.");
  await db.repairJob.update({ where: { id: j.id }, data: { status: "ACCEPTED", acceptedAt: new Date() } });
  await setStatus(j.defectId, "IN_PROGRESS");
  await audit(actor.id, "Assignment accepted", j.defectId, { jobId });
}

// ---------- 3 to 5. submit and verify ----------
export async function submitRepair(actor: Actor, jobId: number, method: string, notes: string, u: Upload) {
  const j = await ownJob(actor, jobId);
  if (!["ACCEPTED", "REJECTED"].includes(j.status)) fail("Accept the job before submitting a repair.");
  if ((await currentJob(j.defectId))!.id !== j.id) fail("This job has been replaced.");
  if (method.trim().length < 3) fail("Enter the repair method.");
  const d = await getDefect(j.defectId);
  const p = await readPhoto(u);
  const copies = await findCopies(p);
  const first = (await db.evidence.findFirst({ where: { defectId: d.id, kind: "BEFORE" } }))!;
  const beforeBuf = await loadFile(first.file);
  if (!beforeBuf) fail("Original photo could not be read.", 500);
  const before = await toGray(beforeBuf!);
  const ev = await storeEvidence(d.id, j.id, "AFTER", actor, u, p);
  await db.repairJob.update({ where: { id: j.id }, data: { method: method.slice(0, 120), notes: notes.slice(0, 500), submittedAt: new Date() } });
  await audit(actor.id, "Repair submitted", d.id, { jobId, method });
  const res = verifyRepair({
    before, after: p.gray, box: d.damageBox as Box, ...copies,
    gps: { metres: metres(p.gps.lat, p.gps.lng, d.lat, d.lng), source: p.gps.source },
    capture: p.capture, reportedAt: d.createdAt, uploadedAt: ev.uploadedAt,
  });
  let alignedFile: string | null = null;
  if (res.aligned) {
    alignedFile = randomBytes(16).toString("hex") + ".jpg";
    const alignedBuf = await sharp(Buffer.from(res.aligned.data), { raw: { width: res.aligned.w, height: res.aligned.h, channels: 1 } }).jpeg().toBuffer();
    await saveFile(alignedFile, alignedBuf);
  }
  const v = await db.verification.create({
    data: { defectId: d.id, jobId, evidenceId: ev.id, outcome: res.outcome, confidence: res.confidence, checks: res.checks, alignedFile },
  });
  await audit(null, "Verification decision", d.id, { verificationId: v.id, outcome: res.outcome, confidence: res.confidence });
  if (res.outcome === "VERIFIED") await markVerified(d.id, jobId);
  else {
    await db.repairJob.update({ where: { id: jobId }, data: { status: res.outcome } });
    await setStatus(d.id, res.outcome === "REJECTED" ? "IN_PROGRESS" : "MANUAL_REVIEW");
  }
  return v;
}

async function markVerified(defectId: number, jobId: number) {
  await db.repairJob.update({ where: { id: jobId }, data: { status: "VERIFIED" } });
  await setStatus(defectId, "VERIFIED");
  for (const day of [7, 30, 90])
    await db.recheck.create({ data: { defectId, jobId, day, dueDate: new Date(Date.now() + day * 86_400_000) } });
}

// ---------- 6. manual review ----------
export async function review(actor: Actor, verificationId: number, decision: string, note: string, checklist: Record<string, boolean>) {
  const v = Number.isInteger(verificationId) ? await db.verification.findUnique({ where: { id: verificationId } }) : null;
  if (!v) fail("Verification not found.", 404);
  if (v!.outcome !== "MANUAL_REVIEW" || v!.reviewedAt || (await getDefect(v!.defectId)).status !== "MANUAL_REVIEW") fail("This case is not waiting for review.");
  if (!["VERIFIED", "REJECTED"].includes(decision)) fail("Choose verified or rejected.");
  if (decision === "VERIFIED" && !["sameSpot", "filledLevel", "edgesSealed"].every((k) => checklist?.[k] === true)) fail("Confirm every checklist item to verify.");
  if (note.trim().length < 5) fail("Write a short reason for your decision.");
  await db.verification.update({ where: { id: v!.id }, data: { reviewerId: actor.id, reviewDecision: decision, reviewNote: note.slice(0, 500), reviewedAt: new Date() } });
  await audit(actor.id, "Verification decision", v!.defectId, { verificationId, outcome: decision, by: "inspector", note });
  if (decision === "VERIFIED") await markVerified(v!.defectId, v!.jobId);
  else {
    await db.repairJob.update({ where: { id: v!.jobId }, data: { status: "REJECTED" } });
    await setStatus(v!.defectId, "IN_PROGRESS");
  }
}

// ---------- 9 and 10. survival watch ----------
export async function recordRecheck(actor: Actor, recheckId: number, result: string, note: string, u: Upload | null) {
  const c = Number.isInteger(recheckId) ? await db.recheck.findUnique({ where: { id: recheckId } }) : null;
  if (!c || c.cancelled || c.result) fail("This recheck is not open.");
  const next = await db.recheck.findFirst({ where: { defectId: c!.defectId, result: null, cancelled: false }, orderBy: { day: "asc" } });
  if (next!.id !== c!.id) fail(`Record the day ${next!.day} recheck first.`);
  if (!["INTACT", "FAILED"].includes(result)) fail("Choose intact or failed.");
  const early = c!.dueDate.getTime() > Date.now();
  if (early && !config.demo) fail("This recheck is not due yet.");
  if (result === "FAILED" && note.trim().length < 5) fail("Describe what failed.");
  if (!u) fail("Add a photo from the recheck.");
  const p = await readPhoto(u!);
  const copies = await findCopies(p);
  if (copies.exactCopy || copies.lookalike) fail("That photo was already used. Take a new one.");
  const ev = await storeEvidence(c!.defectId, c!.jobId, "RECHECK", actor, u!, p);
  await db.recheck.update({ where: { id: c!.id }, data: { result, note: note.slice(0, 300), evidenceId: ev.id, inspectorId: actor.id, simulated: early, recordedAt: new Date() } });
  await audit(actor.id, "Recheck completed", c!.defectId, { day: c!.day, result, simulated: early });
  if (result === "INTACT") {
    if (c!.day === 90) await setStatus(c!.defectId, "CLOSED");
    return;
  }
  // Reopen the original record. Earlier jobs, evidence and checks all stay.
  await db.recheck.updateMany({ where: { defectId: c!.defectId, result: null }, data: { cancelled: true } });
  await db.repairJob.update({ where: { id: c!.jobId }, data: { status: "FAILED_LATER" } });
  const d = await db.defect.update({ where: { id: c!.defectId }, data: { status: "REOPENED", reopenCount: { increment: 1 } } });
  await audit(actor.id, "Defect reopened", d.id, { afterDay: c!.day });
  const m = await matchWarranty({ ...d, createdAt: new Date() });
  if (m.warranty) {
    const note2 = `Recurring failure of this repair at day ${c!.day}. ${m.note.replace(" First defect recorded at this spot.", "")}`;
    await db.defect.update({ where: { id: d.id }, data: { warrantyId: m.warranty.id, warrantyNote: note2 } });
    await audit(null, "Warranty matched", d.id, { warrantyId: m.warranty.id, recurring: true });
    await draftClaim(actor.id, { ...d, warrantyId: m.warranty.id });
  }
}

// ---------- 8. recovery ledger ----------
export async function claimAction(actor: Actor, claimId: number, action: string, amount: number | null, note: string) {
  const c = Number.isInteger(claimId) ? await db.claim.findUnique({ where: { id: claimId } }) : null;
  if (!c || (actor.role === "CONTRACTOR" && (c.contractorId !== actor.id || c.status === "DRAFT"))) fail("Claim not found.", 404);
  if (amount !== null && !(Number.isFinite(amount) && amount >= 0 && amount <= 10_000_000)) fail("Enter an amount from 0 to 1,00,00,000.");
  let data: Record<string, unknown>;
  if (action === "submit" && actor.role === "ADMIN" && c!.status === "DRAFT") {
    if (amount === 0) fail("A claim must be above zero.");
    data = { status: "SUBMITTED", claimed: amount ?? c!.claimed };
  } else if (action === "respond" && actor.role === "CONTRACTOR" && c!.status === "SUBMITTED") {
    const accepted = amount ?? c!.claimed;
    if (accepted > c!.claimed) fail("You cannot accept more than was claimed.");
    const disputed = c!.claimed - accepted;
    if (disputed > 0 && note.trim().length < 5) fail("Explain why you dispute part of the claim.");
    data = { status: disputed > 0 ? "DISPUTED" : "ACCEPTED", accepted, disputed, note: note.slice(0, 300) };
  } else if (action === "settle" && actor.role === "ADMIN" && c!.status === "DISPUTED") {
    const agreed = amount ?? c!.accepted;
    if (agreed > c!.claimed) fail("Agreed amount cannot exceed the claim.");
    data = { status: "ACCEPTED", accepted: agreed, disputed: 0 };
  } else if (action === "recover" && actor.role === "ADMIN" && c!.status === "ACCEPTED") {
    const d = await getDefect(c!.defectId);
    if (!["VERIFIED", "CLOSED"].includes(d.status)) fail("Recovery can be confirmed only while the repair is verified.");
    const value = amount ?? c!.accepted - c!.recovered;
    if (value <= 0 || c!.recovered + value > c!.accepted) fail("Recovered total cannot exceed the accepted amount.");
    const total = c!.recovered + value;
    data = { recovered: total, status: total >= c!.accepted ? "RECOVERED" : "ACCEPTED" };
  } else fail("That action is not available to you for this claim.", 403);
  await db.claim.update({ where: { id: c!.id }, data: data! });
  await audit(actor.id, "Claim updated", c!.defectId, { claimId, action, ...data! });
}
