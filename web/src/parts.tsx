import { useEffect, useRef, useState, type PointerEvent } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "./lib.tsx";

type Box = [number, number, number, number];

export function Boxed({ src, box, alt, onBox }: { src: string; box?: Box | null; alt: string; onBox?: (b: Box) => void }) {
  const start = useRef<[number, number] | null>(null);
  const at = (e: PointerEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect(), c = (n: number) => Math.max(0, Math.min(1, n));
    return [c((e.clientX - r.left) / r.width), c((e.clientY - r.top) / r.height)];
  };
  return (
    <div className={`relative select-none overflow-hidden rounded ${onBox ? "cursor-crosshair touch-none" : ""}`}
      onPointerDown={onBox && ((e) => { start.current = at(e); e.currentTarget.setPointerCapture(e.pointerId); })}
      onPointerMove={onBox && ((e) => { if (!start.current) return; const [x, y] = at(e), [a, b] = start.current; onBox([Math.min(a, x), Math.min(b, y), Math.abs(x - a), Math.abs(y - b)]); })}
      onPointerUp={() => (start.current = null)}>
      <img src={src} alt={alt} draggable={false} className="block w-full" />
      {box && <div className="pointer-events-none absolute border-2 border-[#f4c542] shadow-[0_0_0_1px_#12233f]"
        style={{ left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${box[2] * 100}%`, height: `${box[3] * 100}%` }} />}
    </div>
  );
}

export type Geo = { lat: number; lng: number; accuracy: number };
export type Photo = { file: File; url: string; sample: boolean; geo?: Geo; at?: string };
export const VIEWS = { CLOSE: "Close-up of the damage", LEFT: "From the left side", RIGHT: "From the right side", FAR: "Far view with surroundings" } as const;
export type View = keyof typeof VIEWS;
const MAX_ACCURACY = 50;

export const samplePhoto = async (name: string): Promise<Photo> => {
  const blob = await (await fetch(`/api/demo/photos/${name}`)).blob();
  return { file: new File([blob], name, { type: "image/jpeg" }), url: URL.createObjectURL(blob), sample: true };
};

export const geoText = (p: Photo) => p.sample ? "Geotag: simulated for demo"
  : p.geo ? `Geotag ${p.geo.lat.toFixed(5)}, ${p.geo.lng.toFixed(5)} (±${Math.round(p.geo.accuracy)} m), ${new Date(p.at!).toLocaleTimeString("en-IN")}`
  : "Geotag will be read from the photo file";

/** Live camera. The location is read at the moment the photo is taken. */
function Camera({ onShot, onClose }: { onShot: (p: Photo) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  useEffect(() => {
    let stream: MediaStream | null = null, closed = false;
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 } } }).then(
      (s) => { if (closed) return s.getTracks().forEach((t) => t.stop()); stream = s; video.current!.srcObject = s; },
      () => setError("The camera could not open. Allow camera access and try again."));
    if (!navigator.mediaDevices) setError("The camera needs a secure (https) address or localhost.");
    return () => { closed = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  const shoot = () => {
    setBusy(true); setError("");
    const stop = (m: string) => { setError(m); setBusy(false); };
    if (!navigator.geolocation) return stop("This browser cannot give a location, so the photo cannot be used.");
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude: lat, longitude: lng, accuracy } = pos.coords, v = video.current;
      if (!v) return;
      if (accuracy > MAX_ACCURACY) return stop(`Location is only accurate to ${Math.round(accuracy)} m. It must be ${MAX_ACCURACY} m or better. Go outdoors and try again.`);
      const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d")!.drawImage(v, 0, 0);
      c.toBlob((blob) => {
        if (!blob) return stop("The photo could not be saved. Try again.");
        onShot({ file: new File([blob], "camera.jpg", { type: "image/jpeg" }), url: URL.createObjectURL(blob), sample: false, geo: { lat, lng, accuracy }, at: new Date().toISOString() });
        onClose();
      }, "image/jpeg", 0.92);
    }, () => stop("Location is off or blocked. The geotag is compulsory, so switch location on and try again."), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };
  return (
    <div className="space-y-2">
      <video ref={video} autoPlay playsInline muted onPlaying={() => setReady(true)} className="w-full rounded bg-black" aria-label="Camera preview" />
      <div className="flex gap-2"><button type="button" className="btn" disabled={busy || !ready} onClick={shoot}>{busy ? "Getting location…" : "Take photo"}</button>
        <button type="button" className="btn alt" onClick={onClose}>Close camera</button></div>
      {error && <p role="alert" className="font-semibold text-red">{error}</p>}
    </div>
  );
}

/** One geotagged photo: in-app camera, or a file that already carries a geotag. */
export function PhotoSlot({ label, value, onPick }: { label: string; value: Photo | null; onPick: (p: Photo) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <fieldset className="space-y-2 rounded border border-line p-3">
      <legend className="px-1 text-sm font-extrabold">{label}</legend>
      {open ? <Camera onShot={onPick} onClose={() => setOpen(false)} /> : <>
        <button type="button" className="btn w-full" aria-label={`Open camera: ${label}`} onClick={() => setOpen(true)}>{value ? "Take again" : "Open camera"}</button>
        <label className="block text-sm"><span>Or choose a photo that already has a geotag</span>
          <input type="file" accept="image/jpeg" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick({ file: f, url: URL.createObjectURL(f), sample: false }); }} />
        </label></>}
      {value && !open && <p className="text-sm font-semibold text-green">{geoText(value)}</p>}
    </fieldset>
  );
}

/** Single photo for contractor and inspector, with sample photos in demo mode. */
export function PhotoPicker({ value, onPick, samples }: { value: Photo | null; onPick: (p: Photo) => void; samples?: string }) {
  const [list, setList] = useState<{ name: string; label: string; used: boolean }[]>([]);
  useEffect(() => { if (samples !== undefined) api(`/demo/samples${samples}`).then(setList, () => setList([])); }, [samples, value]);
  return (
    <div className="space-y-3">
      <PhotoSlot label="Geotagged photograph" value={value} onPick={onPick} />
      {list.length > 0 && (
        <div className="rounded border border-dashed border-line p-3">
          <p className="mb-2 text-sm">Demo mode: or pick a generated sample photo. Its geotag and capture time are simulated.</p>
          <div className="flex flex-wrap gap-2">
            {list.map((s) => (
              <button type="button" key={s.name} onClick={async () => onPick(await samplePhoto(s.name))} aria-pressed={value?.file.name === s.name}
                className={`w-28 cursor-pointer rounded border-2 p-1 text-sm ${value?.file.name === s.name ? "border-green" : "border-line"}`}>
                <img src={`/api/demo/photos/${s.name}`} alt="" className="rounded" />{s.label}{s.used && " (used)"}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Geotag and time for one photo. A chosen file sends none: the server reads them from the file itself. */
export function photoMeta(p: Photo, sim: { lat: number; lng: number }) {
  if (p.sample) return { ...sim, gpsSource: "SIMULATED", captureSource: "SIMULATED" };
  return p.geo ? { ...p.geo, gpsSource: "BROWSER", captureSource: "BROWSER", capturedAt: p.at } : {};
}
export function photoForm(p: Photo, sim: { lat: number; lng: number }, fields: Record<string, string> = {}) {
  const f = new FormData();
  f.set("photo", p.file);
  for (const [k, v] of Object.entries({ ...photoMeta(p, sim), ...fields })) if (v != null) f.set(k, String(v));
  return f;
}

export function RoadMap({ roads = [], pins = [], onPick, onRoad, height = 320 }: {
  roads?: any[]; pins?: { lat: number; lng: number; label: string; color?: string; href?: string }[];
  onPick?: (lat: number, lng: number) => void; onRoad?: (id: number) => void; height?: number;
}) {
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map | null>(null), layer = useRef<L.LayerGroup | null>(null), fitted = useRef(false);
  const pick = useRef(onPick); pick.current = onPick;
  useEffect(() => {
    const m = (map.current = L.map(el.current!, { scrollWheelZoom: false, zoomAnimation: false }).setView([12.9346, 77.691], 17));
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    m.on("click", (e) => pick.current?.(e.latlng.lat, e.latlng.lng));
    return () => { m.remove(); fitted.current = false; };
  }, []);
  useEffect(() => {
    const g = layer.current!; g.clearLayers();
    const all: L.LatLngExpression[] = [];
    for (const r of roads) {
      const line = L.polyline(r.geometry, { color: r.underWarranty ? "#156c47" : "#6b778c", weight: 9, opacity: 0.85 }).addTo(g);
      line.bindTooltip(`${r.name} (${r.underWarranty ? "under warranty" : "no live warranty"})`);
      if (onRoad) line.on("click", () => onRoad(r.id));
      all.push(...r.geometry);
    }
    for (const p of pins) {
      const c = L.circleMarker([p.lat, p.lng], { radius: 8, color: "#fff", weight: 2, fillColor: p.color ?? "#a92318", fillOpacity: 1 }).addTo(g);
      c.bindTooltip(p.label);
      if (p.href) c.on("click", () => (location.hash = p.href!));
      all.push([p.lat, p.lng]);
    }
    if (!fitted.current && all.length > 1) { map.current!.fitBounds(L.latLngBounds(all).pad(0.15), { animate: false }); fitted.current = true; }
  }, [roads, pins, onRoad]);
  return <div ref={el} style={{ height }} className="w-full rounded-md border border-line" role="region" aria-label="Road location map" />;
}

/** The life of a repair drawn as a stretch of road. */
export function RoadStrip({ defect }: { defect: any }) {
  const s = defect.status, checks = defect.rechecks.filter((c: any) => !c.cancelled).slice(-3);
  const order = ["DISMISSED", "REPORTED", "ASSIGNED", "IN_PROGRESS", "MANUAL_REVIEW", "VERIFIED", "CLOSED"];
  const past = (n: string) => s !== "REOPENED" && order.indexOf(s) >= order.indexOf(n);
  const stops = [
    { label: s === "REOPENED" ? "Reopened" : s === "DISMISSED" ? "Dismissed" : "Reported", done: true, bad: s === "REOPENED" || s === "DISMISSED" },
    { label: "Assigned", done: past("ASSIGNED") }, { label: "Repair verified", done: past("VERIFIED") },
    ...[7, 30, 90].map((day) => { const c = checks.find((x: any) => x.day === day); return { label: `Day ${day} check`, done: past("VERIFIED") && c?.result === "INTACT", bad: false }; }),
  ];
  return (
    <ol className="relative flex overflow-x-auto rounded-md bg-navy px-2 py-4 text-white" aria-label="Repair progress">
      <span aria-hidden className="lane absolute inset-x-3 top-[1.9rem] h-0.5 opacity-70" />
      {stops.map((x) => (
        <li key={x.label} className="relative flex min-w-20 flex-1 flex-col items-center gap-2 text-center text-sm">
          <span aria-hidden className={`grid size-8 place-items-center rounded-full border-2 font-extrabold ${x.bad ? "border-white bg-red" : x.done ? "border-white bg-green" : "border-slate-400 bg-navy"}`}>{x.bad ? "!" : x.done ? "✓" : ""}</span>
          <span className={x.done || x.bad ? "font-semibold" : "text-slate-300"}>{x.label}<span className="sr-only">{x.done ? " complete" : " pending"}</span></span>
        </li>
      ))}
    </ol>
  );
}

export function Bars({ title, data, format = String, color = "bg-navy" }: { title: string; data: Record<string, number>; format?: (n: number) => string; color?: string }) {
  const rows = Object.entries(data), max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <section className="panel"><h2 className="mb-3">{title}</h2>
      {!rows.length && <p>Nothing to show yet.</p>}
      <dl className="space-y-2">{rows.map(([k, v]) => (
        <div key={k}>
          <div className="flex justify-between text-sm"><dt>{k[0] + k.slice(1).replaceAll("_", " ").replace(/^[A-Z ]+$/, (t) => t.toLowerCase())}</dt><dd className="font-semibold tabular-nums">{format(v)}</dd></div>
          <div className="h-2.5 rounded-sm bg-ground"><div className={`h-full rounded-sm ${color}`} style={{ width: `${(v / max) * 100}%` }} /></div>
        </div>))}
      </dl>
    </section>
  );
}
