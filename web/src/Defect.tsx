import { useState } from "react";
import { api, Badge, date, Loaded, stamp, Title, useAction, useLoad, words } from "./lib.tsx";
import { Boxed, photoForm, PhotoPicker, RoadMap, RoadStrip, VIEWS, type Photo } from "./parts.tsx";
import { ClaimCard } from "./pages.tsx";

const SOURCE: Record<string, string> = { EXIF: "from the photo file", BROWSER: "reported by browser", USER_ENTERED: "entered by user", SIMULATED: "simulated (demo)", NONE: "not available" };

export default function Defect({ id, user, demo }: { id: number; user: any; demo: boolean }) {
  const q = useLoad(`/defects/${id}`);
  return (
    <Loaded q={q}>{(d: any) => {
      const job = d.jobs.at(-1), latest = d.verifications[0];
      const open = d.rechecks.find((c: any) => !c.result && !c.cancelled);
      const first = d.evidence.find((e: any) => e.kind === "BEFORE");
      return (
        <div className="space-y-5">
          <Title note={<>{d.category}, {d.locationText}, near {d.landmark}. Reported {stamp(d.createdAt)}.</>}
            action={<div className="flex gap-2"><Badge v={d.status} /><Badge v={d.severity} /></div>}>{d.code} {d.roadName}</Title>
          <RoadStrip defect={d} />
          <section className="panel space-y-3"><h2>Geotagged views from the citizen</h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{d.evidence.filter((e: any) => e.view).map((e: any) => (
              <figure key={e.id}><a href={`/api/evidence/${e.id}/photo`} target="_blank" rel="noreferrer"><img src={`/api/evidence/${e.id}/photo`} alt={VIEWS[e.view as keyof typeof VIEWS]} className="rounded" /></a>
                <figcaption className="mt-1 text-sm"><b>{VIEWS[e.view as keyof typeof VIEWS]}</b><br />{e.gpsLat.toFixed(5)}, {e.gpsLng.toFixed(5)}{e.accuracyM != null && ` (±${Math.round(e.accuracyM)} m)`}<br />{SOURCE[e.gpsSource]}, {stamp(e.captureTime)}</figcaption></figure>))}</div>
            <ul className="space-y-1">{d.reportChecks.map((c: any) => <li key={c.name} className="flex flex-wrap items-center gap-2"><Badge v={c.state} /><b>{c.name}</b><span>{c.detail}</span></li>)}</ul>
            <p className="text-sm text-slate-600">These checks make a false complaint harder. They cannot prove one is genuine: a phone's location can be faked.</p>
            {user.role === "ADMIN" && d.status === "REPORTED" && <Dismiss d={d} done={q.reload} />}
          </section>
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="panel space-y-2"><h2>What was reported</h2>
              <p>{d.description}</p>
              {first && <Boxed src={`/api/evidence/${first.id}/photo`} box={d.damageBox} alt="Damage before repair, marked area highlighted" />}
            </section>
            <section className="panel space-y-3"><h2>Warranty and repair</h2>
              <p className={d.warrantyId ? "rounded bg-green-soft p-3" : "rounded bg-ground p-3"}>{d.warrantyNote}</p>
              <p>Contractor: <b>{d.contractor ?? "not assigned yet"}</b></p>
              {d.reopenCount > 0 && <p className="font-semibold text-red">Reopened {d.reopenCount} time(s). Earlier history is kept below.</p>}
              <RoadMap height={220} pins={[{ lat: d.lat, lng: d.lng, label: d.code }]} />
              {user.role === "ADMIN" && ["REPORTED", "REOPENED"].includes(d.status) && <Assign d={d} done={q.reload} />}
            </section>
          </div>
          {user.role === "CONTRACTOR" && job && <ContractorPanel d={d} job={job} demo={demo} done={q.reload} />}
          {latest && <Result v={latest} d={d} />}
          {user.role === "INSPECTOR" && latest && d.status === "MANUAL_REVIEW" && <Review v={latest} done={q.reload} />}
          {d.rechecks.length > 0 && <section className="panel"><h2 className="mb-2">Survival watch</h2>
            <p className="mb-3 text-sm">{demo ? "Demonstration schedule. A recheck recorded before its date is marked simulated and is not real monitoring." : "Scheduled rechecks."}</p>
            <ul className="space-y-1">{d.rechecks.map((c: any) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2"><b>Day {c.day}</b><span>due {date(c.dueDate)}</span>
                {c.result ? <><Badge v={c.result} />{c.simulated && <Badge v="Simulated" />}<span>{c.note}</span></> : <Badge v={c.cancelled ? "Cancelled" : "Waiting"} />}</li>))}</ul>
          </section>}
          {user.role === "INSPECTOR" && open && <RecheckForm d={d} check={open} demo={demo} done={q.reload} />}
          {d.claims.map((c: any) => <ClaimCard key={c.id} c={c} role={user.role} done={q.reload} />)}
          <section className="panel overflow-x-auto"><h2 className="mb-2">Evidence history</h2>
            <table className="w-full text-sm"><thead><tr><th>Photo</th><th>Uploaded</th><th>Position</th><th>Capture time</th><th>SHA-256 of original</th></tr></thead>
              <tbody>{d.evidence.map((e: any) => (
                <tr key={e.id}><td><a href={`/api/evidence/${e.id}/photo`} target="_blank" rel="noreferrer" className="block w-24"><img src={`/api/evidence/${e.id}/photo`} alt="" className="rounded" />{words(e.kind)}</a></td>
                  <td>{stamp(e.uploadedAt)}<br />{e.uploader}</td>
                  <td>{e.gpsLat ? `${e.gpsLat.toFixed(5)}, ${e.gpsLng.toFixed(5)}` : "none"}<br />{SOURCE[e.gpsSource]}</td>
                  <td>{e.captureTime ? stamp(e.captureTime) : "none"}<br />{SOURCE[e.captureSource]}</td>
                  <td className="max-w-40 break-all font-mono text-xs">{e.sha256}</td></tr>))}</tbody></table>
          </section>
          <section className="panel"><h2 className="mb-2">Audit trail</h2>
            <ol className="space-y-2 border-l-4 border-navy-soft pl-4">{d.timeline.map((e: any) => (
              <li key={e.id}><b>{e.action}</b> <span className="text-sm text-slate-600">{stamp(e.at)}{e.by && `, ${e.by}`}, hash {e.hash}</span></li>))}</ol>
          </section>
        </div>
      );
    }}</Loaded>
  );
}

function Assign({ d, done }: any) {
  const q = useLoad("/contractors"), a = useAction(), [who, setWho] = useState("");
  return (
    <div>
      {!d.warrantyId && <label className="mb-2 block"><span>Contractor</span>
        <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose…</option>{q.data?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <button className="btn" disabled={a.busy} onClick={() => a.run(async () => { await api(`/defects/${d.id}/assign`, { contractorId: who ? Number(who) : null }); await done(); })}>
        {d.warrantyId ? "Assign to warranty contractor" : "Assign contractor"}</button>{a.error}
    </div>
  );
}

function Dismiss({ d, done }: any) {
  const a = useAction(), [reason, setReason] = useState("");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-64 flex-1"><span>Wrong complaint? Say why</span><input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button className="btn danger" disabled={a.busy} onClick={() => a.run(async () => { await api(`/defects/${d.id}/dismiss`, { reason }); await done(); })}>Dismiss complaint</button>{a.error}
    </div>
  );
}

function ContractorPanel({ d, job, demo, done }: any) {
  const a = useAction(), [photo, setPhoto] = useState<Photo | null>(null), [method, setMethod] = useState("Hot-mix patch"), [notes, setNotes] = useState("");
  if (job.status === "ASSIGNED") return <section className="panel"><h2 className="mb-2">New assignment</h2>
    <button className="btn" disabled={a.busy} onClick={() => a.run(async () => { await api(`/jobs/${job.id}/accept`, {}); await done(); })}>Accept job</button>{a.error}</section>;
  if (!["ACCEPTED", "REJECTED"].includes(job.status)) return <p className="panel">Your repair is <b>{words(job.status).toLowerCase()}</b>. You cannot approve your own work.</p>;
  return (
    <form className="panel space-y-3" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
      if (!photo) throw new Error("Add the after-repair photograph.");
      await api(`/jobs/${job.id}/submit`, photoForm(photo, { lat: d.lat, lng: d.lng }, { method, notes }));
      setPhoto(null); await done();
    }); }}>
      <h2>Submit repair completion</h2>
      <p>This is a claim that the work is done. Photograph the same spot from a similar angle, with kerbs or markings visible.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <label className="block"><span>Repair method</span><input value={method} onChange={(e) => setMethod(e.target.value)} required /></label>
          <label className="block"><span>Notes</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} /></label>
        </div>
        <div><PhotoPicker value={photo} onPick={setPhoto} samples={demo ? `?defectId=${d.id}` : undefined} />
          {photo && <img src={photo.url} alt="Selected after-repair photograph" className="mt-2 rounded" />}</div>
      </div>
      <button className="btn" disabled={a.busy}>{a.busy ? "Checking evidence…" : "Submit repair"}</button>{a.error}
    </form>
  );
}

function Result({ v, d }: any) {
  const after = d.evidence.find((e: any) => e.id === v.evidenceId), first = d.evidence.find((e: any) => e.kind === "BEFORE");
  const [view, setView] = useState("aligned");
  const final = v.reviewDecision ?? v.outcome;
  return (
    <section className="panel space-y-3">
      <div className="flex flex-wrap items-center gap-3"><h2>Evidence check</h2><Badge v={final} />
        <span className="text-sm">Confidence {Math.round(v.confidence * 100)}%. The score alone never approves a claim.</span></div>
      {v.reviewDecision && <p className="rounded bg-ground p-3">The engine asked for a person. <b>{v.reviewer}</b> decided {words(v.reviewDecision).toLowerCase()}: {v.reviewNote}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <figure><figcaption className="mb-1 text-sm font-semibold">Before</figcaption><Boxed src={`/api/evidence/${first.id}/photo`} box={d.damageBox} alt="Before repair" /></figure>
        <figure><figcaption className="mb-1 flex gap-3 text-sm font-semibold">After
          {v.hasAligned && ["aligned", "original"].map((m) => <button key={m} className={`cursor-pointer ${view === m ? "underline" : "font-normal"}`} onClick={() => setView(m)}>{m === "aligned" ? "lined up" : "as uploaded"}</button>)}</figcaption>
          {after && <Boxed alt="After repair" src={v.hasAligned && view === "aligned" ? `/api/verifications/${v.id}/aligned` : `/api/evidence/${after.id}/photo`} box={v.hasAligned && view === "aligned" ? d.damageBox : null} />}</figure>
      </div>
      <ul className="divide-y divide-line">{v.checks.map((c: any) => (
        <li key={c.name} className="grid gap-1 py-2 sm:grid-cols-[6rem_14rem_1fr]"><span><Badge v={c.state} /></span><b>{c.name}</b><span>{c.detail}</span></li>))}</ul>
    </section>
  );
}

function Review({ v, done }: any) {
  const a = useAction(), [note, setNote] = useState(""), [ticks, setTicks] = useState<Record<string, boolean>>({});
  const decide = (decision: string) => a.run(async () => { await api(`/verifications/${v.id}/review`, { decision, note, checklist: ticks }); await done(); });
  return (
    <section className="panel space-y-3 border-2 border-[#d99a1e]"><h2>Your decision</h2>
      {[["sameSpot", "Both photos show the same spot"], ["filledLevel", "The damage is filled and level"], ["edgesSealed", "The patch edges are sealed"]].map(([k, t]) => (
        <label key={k} className="flex items-center gap-2"><input type="checkbox" className="size-5" checked={!!ticks[k]} onChange={(e) => setTicks({ ...ticks, [k]: e.target.checked })} />{t}</label>))}
      <label className="block"><span>Reason</span><textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} /></label>
      <div className="flex gap-2"><button className="btn" disabled={a.busy} onClick={() => decide("VERIFIED")}>Verify repair</button>
        <button className="btn danger" disabled={a.busy} onClick={() => decide("REJECTED")}>Reject repair</button></div>{a.error}
    </section>
  );
}

function RecheckForm({ d, check, demo, done }: any) {
  const a = useAction(), [photo, setPhoto] = useState<Photo | null>(null), [result, setResult] = useState("INTACT"), [note, setNote] = useState("");
  return (
    <form className="panel space-y-3" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
      if (!photo) throw new Error("Add a photo from the recheck.");
      await api(`/rechecks/${check.id}`, photoForm(photo, { lat: d.lat, lng: d.lng }, { result, note }));
      setPhoto(null); setNote(""); await done();
    }); }}>
      <h2>Record the day {check.day} recheck {demo && new Date(check.dueDate) > new Date() && <Badge v="Simulated" />}</h2>
      <PhotoPicker value={photo} onPick={setPhoto} samples={demo ? `?defectId=${d.id}&kind=recheck` : undefined} />
      <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
        <label><span>Result</span><select value={result} onChange={(e) => setResult(e.target.value)}><option value="INTACT">Repair is intact</option><option value="FAILED">Repair has failed</option></select></label>
        <label><span>What you saw</span><input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <button className={result === "FAILED" ? "btn danger" : "btn"} disabled={a.busy}>{result === "FAILED" ? "Record failure and reopen" : "Save recheck"}</button>{a.error}
    </form>
  );
}
