import { useMemo, useState } from "react";
import { api, Badge, date, go, Loaded, rupees, stamp, Table, Title, useAction, useLoad, words } from "./lib.tsx";
import { Bars, Boxed, photoMeta, PhotoSlot, RoadMap, samplePhoto, VIEWS, type Photo, type View } from "./parts.tsx";

const link = (d: { id?: number; defectId?: number; code: string }) => <a className="font-extrabold text-green underline" href={`#/defect/${d.defectId ?? d.id}`}>{d.code}</a>;

export function Defects({ role }: { role: string }) {
  const q = useLoad<any[]>("/defects");
  const [text, setText] = useState(""), [status, setStatus] = useState(""), [severity, setSeverity] = useState("");
  const rows = (q.data ?? []).filter((d) => (!status || d.status === status) && (!severity || d.severity === severity) &&
    `${d.code} ${d.roadName} ${d.landmark} ${d.contractor ?? ""}`.toLowerCase().includes(text.toLowerCase()));
  const pins = useMemo(() => rows.map((d) => ({ lat: d.lat, lng: d.lng, label: `${d.code} ${words(d.status)}`, href: `/defect/${d.id}`,
    color: ["VERIFIED", "CLOSED"].includes(d.status) ? "#156c47" : d.status === "MANUAL_REVIEW" ? "#d99a1e" : "#a92318" })), [JSON.stringify(rows.map((d) => [d.id, d.status]))]);
  const titles: Record<string, [string, string]> = {
    CITIZEN: ["My reports", "Follow each report until the repair is verified and has lasted."],
    CONTRACTOR: ["My jobs", "Accept assignments, then submit evidence of each repair."],
    INSPECTOR: ["All defects", "Open a case to see its evidence and history."], ADMIN: ["Defects", "Assign contractors and follow every case."],
  };
  return (
    <>
      <Title note={titles[role][1]} action={role === "CITIZEN" && <a className="btn" href="#/report">Report damage</a>}>{titles[role][0]}</Title>
      <Loaded q={q}>{() => (
        <div className="space-y-4">
          <RoadMap pins={pins} height={240} />
          <div className="grid gap-2 sm:grid-cols-3">
            <input aria-label="Search" placeholder="Search by ID, road or contractor" value={text} onChange={(e) => setText(e.target.value)} />
            <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>
              {["REPORTED", "ASSIGNED", "IN_PROGRESS", "MANUAL_REVIEW", "VERIFIED", "REOPENED", "CLOSED", "DISMISSED"].map((s) => <option key={s} value={s}>{words(s)}</option>)}</select>
            <select aria-label="Filter by severity" value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">All severities</option><option>High</option><option>Medium</option><option>Low</option></select>
          </div>
          <Table empty={q.data!.length ? "Nothing matches these filters." : "No cases yet."} head={["ID", "Road", "Damage", "Severity", "Status", "Contractor", "Reported"]}
            rows={rows.map((d) => [link(d), <>{d.roadName}<div className="text-sm text-slate-600">{d.landmark}</div></>, d.category, <Badge v={d.severity} />, <Badge v={d.status} />, d.contractor ?? "Not assigned", date(d.createdAt)])} />
        </div>
      )}</Loaded>
    </>
  );
}

const SIM_SPOT = { lat: 12.93535, lng: 77.6925 };

export function Report({ meta }: { meta: any }) {
  const roads = useLoad<any[]>("/roads"), a = useAction(), sets = useLoad<any[]>(meta.demo ? "/demo/samples" : "/config");
  const [photos, setPhotos] = useState<Partial<Record<View, Photo>>>({}), [box, setBox] = useState<any>(null);
  const [f, setF] = useState({ roadName: "", landmark: "", locationText: "", description: "", category: meta.categories[0], severity: "Medium" });
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => setF({ ...f, [k]: e.target.value }) });
  const views = Object.keys(VIEWS) as View[], close = photos.CLOSE;
  const useSet = (set: any) => a.run(async () => {
    const entries = await Promise.all(views.map(async (v) => [v, await samplePhoto(set.photos[v])] as const));
    setPhotos(Object.fromEntries(entries)); setBox(set.box);
    setF((v) => ({ ...v, roadName: v.roadName || "Lake Gate Road", landmark: v.landmark || "Gate 3", locationText: v.locationText || "Sample campus", description: v.description || "Pothole in the road." }));
  });
  const spot = close?.sample ? SIM_SPOT : close?.geo;
  const pins = useMemo(() => (spot ? [{ lat: spot.lat, lng: spot.lng, label: "Geotag of the close-up" }] : []), [spot?.lat, spot?.lng]);
  return (
    <>
      <Title note="Stand at the damage and take four photos. Each one is geotagged, and all must be taken now, at the same spot.">Report road damage</Title>
      <form className="grid gap-5 lg:grid-cols-2" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
        const missing = views.filter((v) => !photos[v]);
        if (missing.length) throw new Error(`Still needed: ${missing.map((v) => VIEWS[v].toLowerCase()).join(", ")}.`);
        if (!box || box[2] < 0.03 || box[3] < 0.03) throw new Error("Drag a box around the damage on the close-up photo.");
        const form = new FormData();
        for (const v of views) form.set(`photo_${v}`, photos[v]!.file);
        for (const [k, v] of Object.entries(f)) form.set(k, v);
        form.set("damageBox", JSON.stringify(box));
        form.set("meta", JSON.stringify(Object.fromEntries(views.map((v) => [v, photoMeta(photos[v]!, SIM_SPOT)]))));
        const r = await api("/defects", form);
        go(`/defect/${r.id}`);
      }); }}>
        <section className="panel space-y-3"><h2>Four geotagged photos</h2>
          {meta.demo && Array.isArray(sets.data) && <div className="rounded border border-dashed border-line p-3">
            <p className="mb-2 text-sm">Demo mode: fill all four with generated samples. Their geotags are simulated.</p>
            <div className="flex flex-wrap gap-2">{sets.data.map((s) => <button type="button" key={s.label} className="btn alt" disabled={a.busy} onClick={() => useSet(s)}>{s.label}{s.used && " (used)"}</button>)}</div></div>}
          {views.map((v) => (
            <div key={v} className="space-y-2">
              <PhotoSlot label={VIEWS[v]} value={photos[v] ?? null} onPick={(p) => { setPhotos((all) => ({ ...all, [v]: p })); if (v === "CLOSE") setBox(null); }} />
              {photos[v] && (v === "CLOSE"
                ? <><p className="text-sm">Drag on the photo to mark the damaged area.</p><Boxed src={photos[v]!.url} box={box} onBox={setBox} alt={VIEWS[v]} /></>
                : <img src={photos[v]!.url} alt={VIEWS[v]} className="rounded" />)}
            </div>))}
        </section>
        <section className="panel space-y-3 self-start"><h2>Details</h2>
          <RoadMap roads={roads.data ?? []} pins={pins} height={220} />
          <p className="text-sm">The location comes only from the photo geotag. It cannot be typed or moved.</p>
          <label className="block"><span>Road name</span><input required minLength={2} {...field("roadName")} /></label>
          <label className="block"><span>Landmark</span><input required minLength={2} {...field("landmark")} /></label>
          <label className="block"><span>Location (area or address)</span><input required minLength={2} {...field("locationText")} /></label>
          <label className="block"><span>Damage category</span><select {...field("category")}>{meta.categories.map((c: string) => <option key={c}>{c}</option>)}</select></label>
          <label className="block"><span>Severity</span><select {...field("severity")}>{meta.severities.map((c: string) => <option key={c}>{c}</option>)}</select></label>
          <label className="block"><span>Description</span><textarea required minLength={3} rows={4} {...field("description")} /></label>
          <button className="btn w-full" disabled={a.busy}>{a.busy ? "Checking photos…" : "Submit report"}</button>{a.error}
        </section>
      </form>
    </>
  );
}

export function Dashboard() {
  const [road, setRoad] = useState("");
  const q = useLoad(`/dashboard${road ? `?segmentId=${road}` : ""}`), roads = useLoad<any[]>("/roads");
  return (
    <>
      <Title note="Every number comes from the records. Recheck dates are a demonstration schedule."
        action={<select aria-label="Filter by road" className="!w-56" value={road} onChange={(e) => setRoad(e.target.value)}><option value="">All roads</option>{roads.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}>Overview</Title>
      <Loaded q={q}>{(d: any) => (
        <div className="space-y-5">
          <section className="rounded-md bg-navy p-5 text-white">
            <div className="flex flex-wrap items-baseline justify-between gap-2"><h2>Money recovered</h2><a className="underline" href="#/claims">Open the ledger</a></div>
            <p className="mt-1 text-5xl font-extrabold tabular-nums">{rupees(d.money.recovered)}</p>
            <p className="mt-1">of {rupees(d.money.claimed)} claimed, with {rupees(d.money.outstanding)} outstanding and {rupees(d.money.disputed)} disputed</p>
          </section>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line md:grid-cols-4">
            {Object.entries(d.totals as Record<string, number>).map(([k, v]) => <div key={k} className="bg-white p-4"><dt className="text-sm">{k}</dt><dd className="text-3xl font-extrabold tabular-nums">{v}</dd></div>)}
          </dl>
          <div className="grid gap-5 lg:grid-cols-2">
            <Bars title="Defects by status" data={d.byStatus} />
            <Bars title="Verification results" data={d.byOutcome} color="bg-green" />
            <Bars title="Defects by road" data={d.byRoad} />
            <Bars title="Defects by severity" data={d.bySeverity} color="bg-green" />
          </div>
          <h2>Upcoming simulated rechecks</h2>
          <Table empty="No rechecks waiting." head={["Case", "Check", "Demonstration due date"]} rows={d.upcoming.map((c: any) => [link(c), `Day ${c.day}`, date(c.dueDate)])} />
        </div>
      )}</Loaded>
    </>
  );
}

export function ReviewQueue() {
  const q = useLoad<any[]>("/defects");
  return (
    <>
      <Title note="Cases the evidence engine could not decide. You make the call.">Review queue</Title>
      <Loaded q={q}>{(all) => <Table empty="No cases are waiting for you." head={["ID", "Road", "Damage", "Contractor", ""]}
        rows={all.filter((d) => d.status === "MANUAL_REVIEW").map((d) => [link(d), d.roadName, d.category, d.contractor, <a className="btn" href={`#/defect/${d.id}`}>Review evidence</a>])} />}</Loaded>
    </>
  );
}

export function Watch() {
  const q = useLoad<any[]>("/rechecks");
  return (
    <>
      <Title note="Demonstration schedule at 7, 30 and 90 days after a verified repair. Results recorded early are marked simulated; this is not real-world monitoring.">Survival watch</Title>
      <Loaded q={q}>{(rows) => <Table empty="No rechecks waiting. Verified repairs appear here." head={["Case", "Road", "Check", "Due date", ""]}
        rows={rows.map((c) => [link(c), c.roadName, `Day ${c.day}`, date(c.dueDate), <a className="underline" href={`#/defect/${c.defectId}`}>Record result</a>])} />}</Loaded>
    </>
  );
}

export function ClaimCard({ c, role, done }: { c: any; role: string; done: () => unknown }) {
  const a = useAction(), [amount, setAmount] = useState(""), [note, setNote] = useState("");
  const act = (action: string) => a.run(async () => { await api(`/claims/${c.id}`, { action, amount: amount === "" ? null : Number(amount), note }); setAmount(""); await done(); });
  const can = role === "ADMIN" ? { DRAFT: ["submit", "Send claim to contractor", "Amount (blank keeps sample rate)"], DISPUTED: ["settle", "Settle dispute", "Agreed amount"], ACCEPTED: ["recover", "Confirm money received", "Amount received (blank for all)"] }[c.status as string]
    : role === "CONTRACTOR" && c.status === "SUBMITTED" ? ["respond", "Send response", "Amount you accept (blank for all)"] : undefined;
  return (
    <section className="panel space-y-2">
      <div className="flex flex-wrap items-center gap-3"><h2>Claim {c.id}{c.code && <> for {link({ defectId: c.defectId, code: c.code })}</>}</h2><Badge v={c.status} />{c.contractor && <span>{c.contractor}</span>}</div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">{[["Claimed", c.claimed], ["Accepted", c.accepted], ["Disputed", c.disputed], ["Recovered", c.recovered], ["Outstanding", c.status === "DRAFT" ? 0 : c.claimed - c.recovered]].map(([k, v]) => (
        <div key={k}><dt className="text-sm text-slate-600">{k}</dt><dd className="text-xl font-extrabold tabular-nums">{rupees(v as number)}</dd></div>))}</dl>
      {c.note && <p>Contractor’s note: {c.note}</p>}
      {can && <div className="flex flex-wrap items-end gap-2">
        <label className="w-64"><span>{can[2]}</span><input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        {can[0] === "respond" && <label className="min-w-56 flex-1"><span>Reason, if disputing part</span><input value={note} onChange={(e) => setNote(e.target.value)} /></label>}
        <button className="btn" disabled={a.busy} onClick={() => act(can[0])}>{can[1]}</button>
      </div>}{a.error}
    </section>
  );
}

export function Claims({ role }: { role: string }) {
  const q = useLoad<any[]>("/claims"), [status, setStatus] = useState("");
  return (
    <>
      <Title note={role === "ADMIN" ? "Only an administrator can confirm money received. Amounts use a sample rate card." : "Claims sent to you under warranty."}
        action={<select aria-label="Filter claims" className="!w-48" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All claims</option>{["DRAFT", "SUBMITTED", "ACCEPTED", "DISPUTED", "RECOVERED"].map((s) => <option key={s} value={s}>{words(s)}</option>)}</select>}>Recovery ledger</Title>
      <Loaded q={q}>{(rows) => {
        const list = rows.filter((c) => !status || c.status === status);
        return <div className="space-y-4">{!list.length && <p className="panel">No claims to show.</p>}{list.map((c) => <ClaimCard key={c.id} c={c} role={role} done={q.reload} />)}</div>;
      }}</Loaded>
    </>
  );
}

export function Roads({ role }: { role: string }) {
  const q = useLoad<any[]>("/roads"), [text, setText] = useState("");
  const staff = role === "ADMIN" || role === "INSPECTOR";
  return (
    <>
      <Title note="Green roads are under warranty today.">Road passports</Title>
      <Loaded q={q}>{(roads) => (
        <div className="space-y-4">
          <RoadMap roads={roads} onRoad={staff ? (id) => go(`/road/${id}`) : undefined} />
          <input aria-label="Search roads" placeholder="Search roads" value={text} onChange={(e) => setText(e.target.value)} />
          <Table empty="No road matches." head={["Road ID", "Name", "Surface", "Length", "Warranty"]}
            rows={roads.filter((r) => `${r.code} ${r.name}`.toLowerCase().includes(text.toLowerCase())).map((r) => [
              staff ? <a className="font-extrabold text-green underline" href={`#/road/${r.id}`}>{r.code}</a> : r.code, r.name, r.surfaceType, `${r.lengthM} m`, <Badge v={r.underWarranty ? "VERIFIED" : "Expired"} />])} />
        </div>
      )}</Loaded>
    </>
  );
}

export function Passport({ id }: { id: number }) {
  const q = useLoad(`/roads/${id}/passport`), roads = useLoad<any[]>("/roads");
  return (
    <Loaded q={q}>{(p: any) => {
      const road = roads.data?.find((r) => r.id === id);
      return (
        <div className="space-y-5">
          <Title note={`${p.segment.surfaceType}, ${p.segment.lengthM} m, near ${p.segment.landmark}.`}>{p.segment.code} {p.segment.name}</Title>
          <RoadMap roads={road ? [road] : []} pins={p.defects.map((d: any) => ({ lat: d.lat, lng: d.lng, label: d.code, href: `/defect/${d.id}` }))} height={240} />
          <h2>Contracts and warranties</h2>
          {road?.contracts?.map((c: any) => (
            <section key={c.id} className="panel"><p><b>{c.contractRef}</b>, {c.contractor}, {rupees(c.value)}</p>
              {c.warranty && <p>Warranty W-{c.warranty.id}: {date(c.warranty.startDate)} to {date(c.warranty.endDate)}. Covers {c.warranty.coveredRepairTypes.join(", ")}. {c.warranty.conditions}</p>}</section>))}
          <h2>Reported defects</h2>
          <Table empty="No defects recorded." head={["ID", "Damage", "Status", "Reported"]} rows={p.defects.map((d: any) => [link(d), d.category, <Badge v={d.status} />, date(d.createdAt)])} />
          <h2>Repair history</h2>
          <Table empty="No repairs yet." head={["Case", "Contractor", "Method", "Result", "Assigned"]} rows={p.repairs.map((j: any) => [link(j), j.contractor, j.method || "Not submitted", <Badge v={j.status} />, date(j.assignedAt)])} />
          <h2>Inspection history</h2>
          <Table empty="No inspections yet." head={["Case", "Type", "Result", "When"]} rows={p.inspections.map((x: any) => [link(x), x.type, <Badge v={x.result} />, stamp(x.at)])} />
        </div>
      );
    }}</Loaded>
  );
}

export function Audit() {
  const q = useLoad("/audit");
  return (
    <>
      <Title note="Each entry carries the hash of the one before it, so edits can be detected. This is tamper-evident, not tamper-proof." action={<button className="btn alt" onClick={q.reload}>Check again</button>}>Audit trail</Title>
      <Loaded q={q}>{(a: any) => (
        <div className="space-y-4">
          <p className={`panel font-semibold ${a.chain.intact ? "border-green text-green" : "border-red text-red"}`}>
            {a.chain.intact ? <>Chain intact across {a.chain.entries} entries. Latest hash <span className="break-all font-mono text-sm">{a.chain.head}</span></> : `Chain broken at entry ${a.chain.brokenAt}. A record was changed.`}</p>
          <Table empty="No events yet." head={["#", "When", "Who", "Event", "Case", "Hash"]}
            rows={a.events.map((e: any) => [e.id, stamp(e.at), e.by, e.action, e.defectId ? <a className="underline" href={`#/defect/${e.defectId}`}>Open</a> : "", <span className="font-mono text-xs">{e.hash.slice(0, 16)}</span>])} />
        </div>
      )}</Loaded>
    </>
  );
}
