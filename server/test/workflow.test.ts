import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "repairx-test-"));
chmodSync(process.env.DATA_DIR, 0o755); // lets the database user in when tests run as root
process.env.DEMO_MODE = "true";
process.env.EMBEDDED_PG_PORT = "5499";
delete process.env.DATABASE_URL;

const dbm = await import("../src/db.ts");
const { connect, disconnect } = dbm;
const { loadCv } = await import("../src/vision.ts");
const { createApp } = await import("../src/app.ts");
const { seed } = await import("../src/seed.ts");

const photos = path.resolve("server/demo-photos");
const box = JSON.parse(readFileSync(path.join(photos, "manifest.json"), "utf8")).live;
let base = "";

async function client(email?: string) {
  let cookie = "";
  const call = async (url: string, body?: unknown) => {
    const form = body instanceof FormData;
    const res = await fetch(base + url, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-repairx": "1", cookie, ...(body && !form ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
    return { status: res.status, data: data as any };
  };
  if (email) assert.equal((await call("/api/auth/login", { email, password: "Demo@1234" })).status, 200);
  return call;
}
function form(photo: string, fields: Record<string, string> = {}, spot = { lat: "12.93535", lng: "77.6925" }) {
  const f = new FormData();
  f.set("photo", new Blob([readFileSync(path.join(photos, photo + ".jpg"))], { type: "image/jpeg" }), "p.jpg");
  for (const [k, v] of Object.entries({ ...spot, gpsSource: "SIMULATED", captureSource: "SIMULATED", ...fields })) f.set(k, v);
  return f;
}

test("REPAIR-X workflow and permissions", { timeout: 300_000 }, async (t) => {
  await loadCv();
  await connect();
  await seed();
  const server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  t.after(async () => { server.close(); await disconnect(); rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); });

  const citizen = await client("citizen@demo.in"), other = await client("citizen2@demo.in"), admin = await client("admin@demo.in");
  const con = await client("contractor@demo.in"), con2 = await client("contractor2@demo.in"), insp = await client("inspector@demo.in");
  const anon = await client();
  let id = 0, jobId = 0;
  const detail = async () => (await admin(`/api/defects/${id}`)).data;

  const spot = { lat: 12.93535, lng: 77.6925, gpsSource: "SIMULATED", captureSource: "SIMULATED" };
  const names: Record<string, string> = { CLOSE: "before", LEFT: "viewleft", RIGHT: "viewright", FAR: "viewfar" };
  const complaint = (set: string, change: (view: string, meta: any) => any = (_v, m) => m, files: Record<string, string> = names) => {
    const f = new FormData(), meta: any = {};
    for (const [view, name] of Object.entries(files)) {
      f.set(`photo_${view}`, new Blob([readFileSync(path.join(photos, `${set}-${name}.jpg`))], { type: "image/jpeg" }), "p.jpg");
      meta[view] = change(view, { ...spot });
    }
    for (const [k, v] of Object.entries({ roadName: "Lake Gate Road", landmark: "Gate 3", locationText: "Campus", description: "Pothole", category: "Pothole", severity: "High", damageBox: JSON.stringify(box), meta: JSON.stringify(meta) })) f.set(k, v);
    return f;
  };

  await t.test("wrong complaints are stopped", async () => {
    const now = new Date().toISOString();
    const device = (extra: object) => ({ lat: spot.lat, lng: spot.lng, accuracy: 8, gpsSource: "BROWSER", captureSource: "BROWSER", capturedAt: now, ...extra });
    const cases: [string, FormData, RegExp][] = [
      ["no geotag", complaint("live2", (v, m) => (v === "LEFT" ? {} : m)), /no geotag/],
      ["typed location", complaint("live2", (_v, m) => ({ ...m, gpsSource: "USER_ENTERED" })), /no geotag/],
      ["rough location", complaint("live2", () => device({ accuracy: 900 })), /too rough/],
      ["a view missing", complaint("live2", undefined, { CLOSE: "before" }), /Missing/],
      ["same picture twice", complaint("live2", undefined, { ...names, LEFT: "before" }), /same picture/],
      ["photos far apart", complaint("live2", (v) => device(v === "FAR" ? { lat: spot.lat + 0.002 } : {})), /apart/],
      ["old photos", complaint("live2", () => device({ capturedAt: new Date(Date.now() - 3 * 3600_000).toISOString() })), /last 30 minutes/],
    ];
    for (const [label, body, message] of cases) {
      const r = await citizen("/api/defects", body);
      assert.equal(r.status, 400, label);
      assert.match(r.data.error, message, label);
    }
  });

  await t.test("administrator can dismiss a wrong complaint", async () => {
    const r = await citizen("/api/defects", complaint("live3"));
    assert.equal(r.status, 200, r.data?.error);
    const url = `/api/defects/${r.data.id}/dismiss`;
    assert.equal((await con(url, { reason: "Not a road defect" })).status, 403);
    assert.equal((await admin(url, { reason: "Not a road defect" })).status, 200);
    assert.equal((await admin(`/api/defects/${r.data.id}`)).data.status, "DISMISSED");
    assert.equal((await admin(`/api/defects/${r.data.id}/assign`, {})).status, 400);
  });

  await t.test("1. citizen reports a pothole", async () => {
    const r = await citizen("/api/defects", complaint("live"));
    assert.equal(r.status, 200, r.data?.error);
    id = r.data.id;
    const d = await detail();
    assert.match(d.code, /^RX-\d{4}$/);
    assert.ok(d.segmentId);
    assert.match(d.warrantyNote, /^Match:/);
    assert.equal(d.evidence.filter((e: any) => e.view && e.gpsLat).length, 4);
  });

  await t.test("permissions are enforced on the server", async () => {
    assert.equal((await anon("/api/defects")).status, 401);
    assert.equal((await other(`/api/defects/${id}`)).status, 404);
    assert.equal((await con2(`/api/defects/${id}`)).status, 404);
    assert.equal((await citizen(`/api/defects/${id}/assign`, {})).status, 403);
    assert.equal((await con(`/api/defects/${id}/assign`, {})).status, 403);
    assert.equal((await con("/api/dashboard")).status, 403);
    assert.equal((await citizen("/api/claims")).status, 403);
    assert.equal((await insp(`/api/claims/1`, { action: "recover" })).status, 403);
    const evidence = (await detail()).evidence[0].id;
    assert.equal((await other(`/api/evidence/${evidence}/photo`)).status, 404);
    assert.equal((await citizen(`/api/evidence/${evidence}/photo`)).status, 200);
    assert.equal((await fetch(base + "/api/auth/logout", { method: "POST" })).status, 403);
  });

  await t.test("2. administrator assigns; another contractor cannot touch the job", async () => {
    assert.equal((await admin(`/api/defects/${id}/assign`, {})).status, 200);
    jobId = (await detail()).jobs.at(-1).id;
    assert.equal((await con2(`/api/jobs/${jobId}/accept`, {})).status, 404);
    assert.equal((await con(`/api/jobs/${jobId}/accept`, {})).status, 200);
    assert.equal((await con2(`/api/jobs/${jobId}/submit`, form("live-good", { method: "Patch" }))).status, 404);
  });

  await t.test("3-5. bad evidence is rejected with reasons", async () => {
    for (const [photo, check] of [["live-unrepaired", "Damaged area comparison"], ["live-elsewhere", "Same location in photos"], ["live-before", "File hash (SHA-256)"]]) {
      const r = await con(`/api/jobs/${jobId}/submit`, form(photo, { method: "Hot mix" }));
      assert.equal(r.data.outcome, "REJECTED", photo);
      assert.equal((await detail()).verifications[0].checks.find((c: any) => c.name === check).state, "FAIL", photo);
    }
  });

  await t.test("5-6. uncertain repair goes to the inspector; contractor cannot approve", async () => {
    assert.equal((await con(`/api/jobs/${jobId}/submit`, form("live-half", { method: "Hot mix" }))).data.outcome, "MANUAL_REVIEW");
    const v = (await detail()).verifications[0].id;
    const body = { decision: "VERIFIED", note: "Looks fine", checklist: { sameSpot: true, filledLevel: true, edgesSealed: true } };
    assert.equal((await con(`/api/verifications/${v}/review`, body)).status, 403);
    assert.equal((await insp(`/api/verifications/${v}/review`, { decision: "REJECTED", note: "Half the hole is open." })).status, 200);
  });

  await t.test("good repair is verified, warranty matched, claim recorded", async () => {
    assert.equal((await con(`/api/jobs/${jobId}/submit`, form("live-good", { method: "Hot mix" }))).data.outcome, "VERIFIED");
    const d = await detail();
    assert.equal(d.status, "VERIFIED");
    assert.equal(d.rechecks.length, 3);
    const claim = d.claims[0];
    assert.equal(claim.status, "DRAFT"); // evidence alone never raises a claim to anyone
    const act = (who: typeof admin, action: string, extra = {}) => who(`/api/claims/${claim.id}`, { action, ...extra });
    assert.equal((await act(con, "submit")).status, 404);
    assert.equal((await act(admin, "submit")).status, 200);
    assert.equal((await act(con2, "respond")).status, 404);
    assert.equal((await act(con, "respond", { amount: 10000, note: "Rate is too high" })).status, 200);
    assert.equal((await act(con, "recover")).status, 403);
    assert.equal((await act(admin, "settle", { amount: 12000 })).status, 200);
    assert.equal((await act(admin, "recover", { amount: 99999 })).status, 400);
    assert.equal((await act(admin, "recover")).status, 200);
    assert.equal((await detail()).claims[0].recovered, 12000);
  });

  await t.test("9-10. simulated recheck fails and the same record reopens with history", async () => {
    const before = await detail();
    const [day7, day30] = before.rechecks;
    const fields = { result: "FAILED", note: "Patch has broken up." };
    assert.equal((await insp(`/api/rechecks/${day30.id}`, form("live-failed", fields))).status, 400);
    assert.equal((await con(`/api/rechecks/${day7.id}`, form("live-failed", fields))).status, 403);
    assert.equal((await insp(`/api/rechecks/${day7.id}`, form("live-failed", fields))).status, 200);
    const d = await detail();
    assert.equal(d.status, "REOPENED");
    assert.equal(d.reopenCount, 1);
    assert.equal(d.rechecks[0].simulated, true);
    assert.equal(d.jobs[0].status, "FAILED_LATER");
    assert.ok(d.evidence.length > before.evidence.length && d.verifications.length === before.verifications.length);
    assert.equal(d.claims.length, 2);
    assert.equal((await admin(`/api/defects/${id}/assign`, {})).status, 200);
    assert.equal((await detail()).jobs.length, 2);
  });

  await t.test("dashboard, passport and audit chain", async () => {
    assert.ok((await admin("/api/dashboard")).data.totals["Reported defects"] >= 5);
    assert.ok((await insp(`/api/roads/1/passport`)).data.repairs.length >= 3);
    assert.equal((await admin("/api/audit")).data.chain.intact, true);
    await dbm.db.auditEvent.update({ where: { id: 3 }, data: { action: "Edited" } });
    const chain = (await admin("/api/audit")).data.chain;
    assert.deepEqual([chain.intact, chain.brokenAt], [false, 3]);
  });
});
