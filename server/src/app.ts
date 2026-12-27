import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import multer from "multer";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "./db.ts";
import { config, ROOT } from "./config.ts";
import { loadFile } from "./storage.ts";
import { audit, verifyChain } from "./audit.ts";
import { fail, HttpError } from "./errors.ts";
import * as S from "./service.ts";
import { DEMO, demoHash } from "./demo.ts";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } }).single("photo");
const uploadViews = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 4 } }).fields(Object.keys(S.VIEWS).map((v) => ({ name: `photo_${v}`, maxCount: 1 })));
const tokenHash = (t: string) => createHmac("sha256", config.secret).update(t).digest("hex");
const num = z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().finite().nullable());
const text = (max: number) => z.string().trim().max(max);
const geo = z.object({ lat: num.optional(), lng: num.optional(), accuracy: num.optional(), gpsSource: z.string().max(20).optional(), capturedAt: z.string().max(40).optional(), captureSource: z.string().max(20).optional() });

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data ?? {});
  if (!r.success) fail(`Check this field: ${r.error.issues[0].path.join(".") || "request"}.`);
  return r.data!;
}
function photo(req: Request): S.Upload | null {
  return req.file ? { buffer: req.file.buffer, ...parse(geo, req.body) } : null;
}

type Authed = Request & { user: S.Actor & { email: string } };
const auth = (...roles: string[]) => async (req: Request, _res: Response, next: NextFunction) => {
  const t = req.cookies?.rx_session;
  const s = t ? await db.session.findUnique({ where: { tokenHash: tokenHash(t) } }) : null;
  const u = s && s.expiresAt > new Date() ? await db.user.findUnique({ where: { id: s.userId } }) : null;
  if (!u) return next(new HttpError(401, "Please sign in."));
  if (roles.length && !roles.includes(u.role)) return next(new HttpError(403, "Your role cannot do this."));
  (req as Authed).user = { id: u.id, role: u.role, name: u.name, email: u.email };
  next();
};

/** Which defects a user may see. Enforced for lists, details and photos. */
async function visibility(u: S.Actor) {
  if (u.role === "CITIZEN") return { citizenId: u.id };
  if (u.role === "CONTRACTOR") return { id: { in: (await db.repairJob.findMany({ where: { contractorId: u.id } })).map((j) => j.defectId) } };
  return {};
}
async function canSee(u: S.Actor, defectId: number) {
  const w = await visibility(u);
  return Number.isInteger(defectId) && !!(await db.defect.findFirst({ where: { AND: [{ id: defectId }, w] } }));
}
const names = async () => new Map((await db.user.findMany()).map((u) => [u.id, u.name]));

export function createApp() {
  const app = express();
  const attempts = new Map<string, number[]>();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" });
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("x-repairx") !== "1") return next(new HttpError(403, "Request blocked."));
    next();
  });
  app.use(express.json({ limit: "100kb" }), cookieParser());

  const login = async (res: Response, userId: number) => {
    const t = randomBytes(32).toString("hex");
    await db.session.create({ data: { tokenHash: tokenHash(t), userId, expiresAt: new Date(Date.now() + 12 * 3600_000) } });
    res.cookie("rx_session", t, { httpOnly: true, sameSite: "strict", secure: config.secureCookies, maxAge: 12 * 3600_000 });
  };

  app.get("/api/health", (_q, res) => { res.json({ ok: true }); });
  app.get("/api/config", (_q, res) => { res.json({ demo: config.demo, categories: S.CATEGORIES, severities: S.SEVERITIES }); });
  app.post("/api/auth/register", async (req, res) => {
    const b = parse(z.object({ name: text(80).min(2), email: z.email(), password: z.string().min(8).max(100) }), req.body);
    const email = b.email.toLowerCase();
    if (await db.user.findUnique({ where: { email } })) fail("That email already has an account.");
    const u = await db.user.create({ data: { name: b.name, email, role: "CITIZEN", passwordHash: await bcrypt.hash(b.password, 11) } });
    await login(res, u.id);
    res.json({ ok: true });
  });
  app.post("/api/auth/login", async (req, res) => {
    const b = parse(z.object({ email: text(200), password: z.string().max(100) }), req.body);
    const key = `${req.ip}|${b.email.toLowerCase()}`;
    const recent = (attempts.get(key) ?? []).filter((t) => t > Date.now() - 300_000);
    if (recent.length >= 8) fail("Too many tries. Wait five minutes.", 429);
    const u = await db.user.findUnique({ where: { email: b.email.toLowerCase() } });
    if (!u || !(await bcrypt.compare(b.password, u.passwordHash))) { attempts.set(key, [...recent, Date.now()]); fail("Email or password is wrong.", 401); }
    attempts.delete(key);
    await login(res, u!.id);
    res.json({ ok: true });
  });
  app.post("/api/auth/logout", async (req, res) => {
    if (req.cookies?.rx_session) await db.session.deleteMany({ where: { tokenHash: tokenHash(req.cookies.rx_session) } });
    res.clearCookie("rx_session").json({ ok: true });
  });
  app.get("/api/auth/me", auth(), (req, res) => { res.json((req as Authed).user); });

  app.get("/api/roads", auth(), async (req, res) => {
    const u = (req as Authed).user;
    const [segments, contracts, warranties, who] = await Promise.all([db.roadSegment.findMany({ orderBy: { id: "asc" } }), db.contract.findMany(), db.warranty.findMany(), names()]);
    const staff = ["ADMIN", "INSPECTOR"].includes(u.role);
    const today = new Date().toISOString().slice(0, 10);
    res.json(segments.map((s) => ({
      ...s,
      underWarranty: warranties.some((w) => w.segmentId === s.id && w.startDate.toISOString().slice(0, 10) <= today && today <= w.endDate.toISOString().slice(0, 10)),
      contracts: staff ? contracts.filter((c) => c.segmentId === s.id).map((c) => ({ ...c, contractor: who.get(c.contractorId), warranty: warranties.find((w) => w.contractId === c.id) })) : undefined,
    })));
  });

  app.get("/api/roads/:id/passport", auth("ADMIN", "INSPECTOR"), async (req, res) => {
    const id = Number(req.params.id);
    const segment = Number.isInteger(id) ? await db.roadSegment.findUnique({ where: { id } }) : null;
    if (!segment) fail("Road not found.", 404);
    const defects = await db.defect.findMany({ where: { segmentId: id }, orderBy: { id: "asc" } });
    const ids = defects.map((d) => d.id), who = await names();
    const [jobs, rechecks, verifications] = await Promise.all([
      db.repairJob.findMany({ where: { defectId: { in: ids } }, orderBy: { id: "asc" } }),
      db.recheck.findMany({ where: { defectId: { in: ids }, result: { not: null } }, orderBy: { id: "asc" } }),
      db.verification.findMany({ where: { defectId: { in: ids } }, orderBy: { id: "asc" } }),
    ]);
    const code = new Map(defects.map((d) => [d.id, d.code]));
    res.json({
      segment, defects,
      repairs: jobs.map((j) => ({ ...j, code: code.get(j.defectId), contractor: who.get(j.contractorId) })),
      inspections: [
        ...verifications.map((v) => ({ code: code.get(v.defectId), defectId: v.defectId, type: v.reviewedAt ? "Inspector review" : "Evidence engine", result: v.reviewDecision ?? v.outcome, at: v.reviewedAt ?? v.createdAt })),
        ...rechecks.map((c) => ({ code: code.get(c.defectId), defectId: c.defectId, type: `Day ${c.day} recheck${c.simulated ? " (simulated)" : ""}`, result: c.result, at: c.recordedAt })),
      ],
    });
  });

  app.get("/api/defects", auth(), async (req, res) => {
    const who = await names();
    const rows = await db.defect.findMany({ where: await visibility((req as Authed).user), orderBy: { id: "desc" } });
    res.json(rows.map((d) => ({ ...d, contractor: d.contractorId ? who.get(d.contractorId) : null })));
  });
  app.post("/api/defects", auth("CITIZEN"), uploadViews, async (req, res) => {
    const b = parse(z.object({
      roadName: text(80).min(2), landmark: text(120).min(2), locationText: text(160).min(2), description: text(500).min(3),
      category: z.enum(S.CATEGORIES as [string, ...string[]]), severity: z.enum(S.SEVERITIES as [string, ...string[]]),
    }), req.body);
    let box: unknown, meta: any;
    try { box = JSON.parse(req.body.damageBox); } catch { fail("Mark the damaged area on the close-up photo."); }
    try { meta = JSON.parse(req.body.meta ?? "{}"); } catch { fail("The photo details were not readable."); }
    const [x, y, w, h] = parse(z.tuple([z.number(), z.number(), z.number(), z.number()]), box);
    if (!(x >= 0 && y >= 0 && w >= 0.03 && h >= 0.03 && x + w <= 1.02 && y + h <= 1.02)) fail("Mark the damaged area on the close-up photo.");
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const uploads: Partial<Record<S.View, S.Upload>> = {};
    for (const v of Object.keys(S.VIEWS) as S.View[]) {
      const file = files[`photo_${v}`]?.[0];
      if (file) uploads[v] = { buffer: file.buffer, ...parse(geo, meta?.[v]) };
    }
    res.json({ id: await S.reportDefect((req as Authed).user, { ...b, damageBox: [x, y, w, h] }, uploads) });
  });

  app.post("/api/defects/:id/dismiss", auth("ADMIN"), async (req, res) => {
    const b = parse(z.object({ reason: text(300) }), req.body);
    await S.dismiss((req as Authed).user, Number(req.params.id), b.reason);
    res.json({ ok: true });
  });

  app.get("/api/defects/:id", auth(), async (req, res) => {
    const u = (req as Authed).user, id = Number(req.params.id);
    if (!(await canSee(u, id))) fail("Defect not found.", 404);
    const d = await S.getDefect(id), who = await names();
    const citizen = u.role === "CITIZEN", contractor = u.role === "CONTRACTOR";
    let jobs = await db.repairJob.findMany({ where: { defectId: id }, orderBy: { id: "asc" } });
    // A contractor sees only their own jobs, and the evidence that belongs to them.
    if (contractor) jobs = jobs.filter((j) => j.contractorId === u.id);
    const jobIds = new Set(jobs.map((j) => j.id));
    const mine = <T extends { jobId: number | null }>(rows: T[]) => (contractor ? rows.filter((r) => r.jobId === null || jobIds.has(r.jobId)) : rows);
    const [evidence, verifications, rechecks, claims, events] = await Promise.all([
      db.evidence.findMany({ where: { defectId: id }, orderBy: { id: "asc" } }),
      db.verification.findMany({ where: { defectId: id }, orderBy: { id: "desc" } }),
      db.recheck.findMany({ where: { defectId: id }, orderBy: { id: "asc" } }),
      db.claim.findMany({ where: { defectId: id, ...(contractor ? { contractorId: u.id, status: { not: "DRAFT" } } : {}) } }),
      db.auditEvent.findMany({ where: { defectId: id }, orderBy: { id: "asc" } }),
    ]);
    res.json({
      ...d, warrantyNote: d.warrantyNote, contractor: d.contractorId ? who.get(d.contractorId) : null,
      jobs: jobs.map((j) => ({ ...j, contractor: who.get(j.contractorId) })),
      evidence: mine(evidence).map(({ file, uploaderId, ...e }) => ({ ...e, uploader: citizen ? undefined : who.get(uploaderId) })),
      verifications: mine(verifications).map(({ alignedFile, reviewerId, ...v }) => ({ ...v, hasAligned: !!alignedFile, reviewer: reviewerId ? who.get(reviewerId) : null })),
      rechecks: mine(rechecks), claims: citizen ? [] : claims,
      timeline: events.filter((e) => !(citizen && e.action.startsWith("Claim")) && !(contractor && e.action.startsWith("Claim") && !claims.length))
        .map((e) => ({ id: e.id, action: e.action, at: e.at, by: e.actorId ? (citizen ? "" : who.get(e.actorId)) : "System", hash: e.hash.slice(0, 12) })),
    });
  });

  const sendPhoto = async (req: Request, res: Response, defectId: number | undefined, jobId: number | null | undefined, file?: string | null) => {
    const u = (req as Authed).user;
    let ok = !!file && !!defectId && (await canSee(u, defectId));
    if (ok && u.role === "CONTRACTOR" && jobId) ok = !!(await db.repairJob.findFirst({ where: { id: jobId, contractorId: u.id } }));
    if (!ok) fail("Photo not found.", 404);
    const buf = await loadFile(file!);
    if (!buf) fail("Photo not found.", 404);
    res.set({ "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" }).send(buf);
  };
  app.get("/api/evidence/:id/photo", auth(), async (req, res) => {
    const e = await db.evidence.findUnique({ where: { id: Number(req.params.id) || 0 } });
    await sendPhoto(req, res, e?.defectId, e?.jobId, e?.file);
  });
  app.get("/api/verifications/:id/aligned", auth(), async (req, res) => {
    const v = await db.verification.findUnique({ where: { id: Number(req.params.id) || 0 } });
    await sendPhoto(req, res, v?.defectId, v?.jobId, v?.alignedFile);
  });

  app.post("/api/defects/:id/assign", auth("ADMIN"), async (req, res) => {
    const b = parse(z.object({ contractorId: z.number().int().nullable().optional() }), req.body);
    await S.assign((req as Authed).user, Number(req.params.id), b.contractorId ?? null);
    res.json({ ok: true });
  });
  app.post("/api/jobs/:id/accept", auth("CONTRACTOR"), async (req, res) => { await S.acceptJob((req as Authed).user, Number(req.params.id)); res.json({ ok: true }); });
  app.post("/api/jobs/:id/submit", auth("CONTRACTOR"), upload, async (req, res) => {
    const b = parse(z.object({ method: text(120), notes: text(500).default("") }), req.body);
    const v = await S.submitRepair((req as Authed).user, Number(req.params.id), b.method, b.notes, photo(req) ?? fail("Add the after-repair photograph."));
    res.json({ outcome: v.outcome });
  });
  app.post("/api/verifications/:id/review", auth("INSPECTOR"), async (req, res) => {
    const b = parse(z.object({ decision: text(20), note: text(500), checklist: z.record(z.string(), z.boolean()).default({}) }), req.body);
    await S.review((req as Authed).user, Number(req.params.id), b.decision, b.note, b.checklist);
    res.json({ ok: true });
  });
  app.post("/api/rechecks/:id", auth("INSPECTOR"), upload, async (req, res) => {
    const b = parse(z.object({ result: text(10), note: text(300).default("") }), req.body);
    await S.recordRecheck((req as Authed).user, Number(req.params.id), b.result, b.note, photo(req));
    res.json({ ok: true });
  });
  app.get("/api/rechecks", auth("INSPECTOR", "ADMIN"), async (_req, res) => {
    const rows = await db.recheck.findMany({ where: { result: null, cancelled: false }, orderBy: { dueDate: "asc" } });
    const code = new Map((await db.defect.findMany()).map((d) => [d.id, d]));
    res.json(rows.map((r) => ({ ...r, code: code.get(r.defectId)?.code, roadName: code.get(r.defectId)?.roadName })));
  });

  app.get("/api/claims", auth("ADMIN", "CONTRACTOR"), async (req, res) => {
    const u = (req as Authed).user, who = await names();
    const rows = await db.claim.findMany({ where: u.role === "CONTRACTOR" ? { contractorId: u.id, status: { not: "DRAFT" } } : {}, orderBy: { id: "desc" } });
    const code = new Map((await db.defect.findMany()).map((d) => [d.id, d.code]));
    res.json(rows.map((c) => ({ ...c, code: code.get(c.defectId), contractor: who.get(c.contractorId), outstanding: c.status === "DRAFT" ? 0 : c.claimed - c.recovered })));
  });
  app.post("/api/claims/:id", auth("ADMIN", "CONTRACTOR"), async (req, res) => {
    const b = parse(z.object({ action: text(20), amount: z.number().nullable().optional(), note: text(300).default("") }), req.body);
    await S.claimAction((req as Authed).user, Number(req.params.id), b.action, b.amount ?? null, b.note);
    res.json({ ok: true });
  });

  app.get("/api/contractors", auth("ADMIN"), async (_req, res) => {
    res.json((await db.user.findMany({ where: { role: "CONTRACTOR" }, orderBy: { id: "asc" } })).map((u) => ({ id: u.id, name: u.name })));
  });

  app.get("/api/dashboard", auth("ADMIN"), async (req, res) => {
    const road = Number(req.query.segmentId) || 0;
    const defects = await db.defect.findMany({ where: road ? { segmentId: road } : {} });
    const where = { defectId: { in: defects.map((d) => d.id) } };
    const [jobs, verifications, warranties, claims, rechecks] = await Promise.all([
      db.repairJob.findMany({ where }), db.verification.findMany({ where }), db.warranty.findMany({ where: road ? { segmentId: road } : {} }),
      db.claim.findMany({ where }),
      db.recheck.findMany({ where: { ...where, result: null, cancelled: false }, orderBy: { dueDate: "asc" } }),
    ]);
    const decision = (v: (typeof verifications)[number]) => v.reviewDecision ?? v.outcome;
    const count = <T,>(rows: T[], key: (r: T) => string) => rows.reduce<Record<string, number>>((m, r) => ((m[key(r)] = (m[key(r)] ?? 0) + 1), m), {});
    const sum = (f: (c: (typeof claims)[number]) => number) => claims.filter((c) => c.status !== "DRAFT").reduce((a, c) => a + f(c), 0);
    const today = new Date();
    res.json({
      totals: {
        "Reported defects": defects.length, "Repairs assigned": jobs.length, "Repairs submitted": jobs.filter((j) => j.submittedAt).length,
        "Verified repairs": verifications.filter((v) => decision(v) === "VERIFIED").length,
        "Rejected repairs": verifications.filter((v) => decision(v) === "REJECTED").length,
        "Manual reviews waiting": defects.filter((d) => d.status === "MANUAL_REVIEW").length,
        "Active warranties": warranties.filter((w) => w.startDate <= today && w.endDate >= today).length,
        "Claims pending": claims.filter((c) => c.status !== "RECOVERED").length,
      },
      money: { claimed: sum((c) => c.claimed), accepted: sum((c) => c.accepted), disputed: sum((c) => c.disputed), recovered: sum((c) => c.recovered), outstanding: sum((c) => c.claimed - c.recovered) },
      byStatus: count(defects, (d) => d.status), bySeverity: count(defects, (d) => d.severity), byRoad: count(defects, (d) => d.roadName),
      byOutcome: count(verifications, decision),
      upcoming: rechecks.slice(0, 6).map((r) => ({ ...r, code: defects.find((d) => d.id === r.defectId)?.code })),
    });
  });

  app.get("/api/audit", auth("ADMIN"), async (_req, res) => {
    const who = await names();
    const events = await db.auditEvent.findMany({ orderBy: { id: "desc" }, take: 200 });
    res.json({ chain: await verifyChain(), events: events.map((e) => ({ ...e, by: e.actorId ? who.get(e.actorId) : "System" })) });
  });

  // Demo mode only: generated road photos, so the workflow can be tried without a real pothole.
  const LABELS: Record<string, string> = { good: "Proper repair", unrepaired: "Not repaired", half: "Half filled", elsewhere: "Different spot", intact: "Still intact", failed: "Broken again" };
  app.get("/api/demo/samples", auth(), async (req, res) => {
    if (!config.demo) fail("Not found.", 404);
    const used = new Set((await db.evidence.findMany()).map((e) => e.sha256));
    let names = [...demoHash.keys()];
    const defectId = Number(req.query.defectId);
    if (req.query.defectId) {
      if (!(await canSee((req as Authed).user, defectId))) fail("Defect not found.", 404);
      const first = await db.evidence.findFirst({ where: { defectId, kind: "BEFORE" } });
      const set = names.find((n) => demoHash.get(n) === first?.sha256)?.split("-")[0];
      const kinds = req.query.kind === "recheck" ? ["intact", "failed"] : ["good", "half", "unrepaired", "elsewhere"];
      names = set ? kinds.map((k) => `${set}-${k}.jpg`) : [];
    } else {
      // Unused four-view sets for a new report.
      const boxes = JSON.parse(readFileSync(path.join(DEMO, "manifest.json"), "utf8"));
      return void res.json(["live", "live2", "live3"].map((set, i) => ({
        label: `Sample set ${i + 1}`, box: boxes[set], used: used.has(demoHash.get(`${set}-before.jpg`)!),
        photos: { CLOSE: `${set}-before.jpg`, LEFT: `${set}-viewleft.jpg`, RIGHT: `${set}-viewright.jpg`, FAR: `${set}-viewfar.jpg` },
      })));
    }
    res.json(names.map((n) => ({ name: n, label: LABELS[n.split("-")[1].replace(".jpg", "")], used: used.has(demoHash.get(n)!) })));
  });
  app.get("/api/demo/photos/:name", auth(), (req, res) => {
    const name = String(req.params.name);
    if (!demoHash.has(name)) fail("Not found.", 404);
    res.sendFile(path.join(DEMO, name));
  });

  app.use("/api", (_req, _res, next) => next(new HttpError(404, "Not found.")));
  const dist = path.join(ROOT, "web/dist");
  if (existsSync(dist)) app.use(express.static(dist));

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof multer.MulterError) return void res.status(413).json({ error: "Upload one photo of up to 8 MB." });
    if (err?.type === "entity.parse.failed") return void res.status(400).json({ error: "That request was not valid." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong on the server. Try again." });
  });
  return app;
}
export { audit };
