/** Image work: decoding, hashes, ORB alignment (OpenCV) and damaged-area comparison.
 *  Thresholds were tuned on generated images and are NOT calibrated on real roads. */
import { createRequire } from "node:module";
import sharp from "sharp";

const require = createRequire(import.meta.url);
let cv: any;
export async function loadCv() {
  if (cv) return;
  let m = require("@techstark/opencv-js");
  if (m instanceof Promise) m = await m;
  else if (!m.Mat) await new Promise<void>((r) => (m.onRuntimeInitialized = () => r()));
  // The module is "thenable"; returning it from an async function would hang.
  delete m.then;
  cv = m;
}

export type Gray = { data: Uint8Array; w: number; h: number };
export type Box = [number, number, number, number];

export async function toGray(input: Buffer | string): Promise<Gray> {
  const { data, info } = await sharp(input).rotate().resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
    .flatten().grayscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(info.width * info.height);
  for (let i = 0; i < out.length; i++) out[i] = data[i * info.channels];
  return { data: out, w: info.width, h: info.height };
}

const small = async (g: Gray, w: number, h: number) => {
  const { data, info } = await sharp(Buffer.from(g.data), { raw: { width: g.w, height: g.h, channels: 1 } })
    .resize(w, h, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  return Array.from({ length: w * h }, (_, i) => data[i * info.channels]);
};
export async function phash(g: Gray) {
  const p = await small(g, 17, 16);
  let bits = "";
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) bits += p[y * 17 + x + 1] > p[y * 17 + x] ? "1" : "0";
  return BigInt("0b" + bits).toString(16).padStart(64, "0");
}
export const hamming = (a: string, b: string) => (BigInt("0x" + a) ^ BigInt("0x" + b)).toString(2).replace(/0/g, "").length;

function correlation(a: ArrayLike<number>, b: ArrayLike<number>, use?: (i: number) => boolean) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < a.length; i++) {
    if (use && !use(i)) continue;
    n++; sa += a[i]; sb += b[i]; saa += a[i] * a[i]; sbb += b[i] * b[i]; sab += a[i] * b[i];
  }
  const va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
  return n < 100 || va < n || vb < n ? 0 : (sab - (sa * sb) / n) / Math.sqrt(va * vb);
}
export async function nearDuplicate(a: Gray, b: Gray) {
  return correlation(await small(a, 96, 96), await small(b, 96, 96)) > 0.985 && hamming(await phash(a), await phash(b)) <= 24;
}

const boxPx = (box: Box, w: number, h: number) => ({
  x: Math.floor(box[0] * w), y: Math.floor(box[1] * h), w: Math.max(8, Math.floor(box[2] * w)), h: Math.max(8, Math.floor(box[3] * h)),
});
const mat = (g: Gray) => { const m = new cv.Mat(g.h, g.w, cv.CV_8UC1); m.data.set(g.data); return m; };

/** Maps `after` onto `before` using landmarks outside the damaged area. */
export function align(before: Gray, after: Gray, box: Box): { inliers: number; aligned?: Gray; valid?: Uint8Array } {
  const made: any[] = [];
  const keep = <T,>(o: T) => (made.push(o), o);
  try {
    const g1 = keep(mat(before)), g2 = keep(mat(after));
    const mask = keep(new cv.Mat(before.h, before.w, cv.CV_8UC1, new cv.Scalar(255)));
    const b = boxPx(box, before.w, before.h);
    for (let y = Math.max(0, b.y - 6); y < Math.min(before.h, b.y + b.h + 6); y++)
      mask.data.fill(0, y * before.w + Math.max(0, b.x - 6), y * before.w + Math.min(before.w, b.x + b.w + 6));
    const orb = keep(new cv.ORB(4000)), none = keep(new cv.Mat());
    const k1 = keep(new cv.KeyPointVector()), k2 = keep(new cv.KeyPointVector()), d1 = keep(new cv.Mat()), d2 = keep(new cv.Mat());
    orb.detectAndCompute(g1, mask, k1, d1);
    orb.detectAndCompute(g2, none, k2, d2);
    if (k1.size() < 8 || k2.size() < 8) return { inliers: 0 };
    const matcher = keep(new cv.BFMatcher(cv.NORM_HAMMING, false)), pairs = keep(new cv.DMatchVectorVector());
    matcher.knnMatch(d1, d2, pairs, 2);
    const src: number[] = [], dst: number[] = [];
    for (let i = 0; i < pairs.size(); i++) {
      const p = pairs.get(i);
      if (p.size() === 2) {
        const a = p.get(0);
        if (a.distance < 0.78 * p.get(1).distance) {
          const s = k2.get(a.trainIdx).pt, d = k1.get(a.queryIdx).pt;
          src.push(s.x, s.y); dst.push(d.x, d.y);
        }
      }
      p.delete?.();
    }
    const n = src.length / 2;
    if (n < 8) return { inliers: n };
    const S = keep(cv.matFromArray(n, 1, cv.CV_32FC2, src)), D = keep(cv.matFromArray(n, 1, cv.CV_32FC2, dst)), inl = keep(new cv.Mat());
    const H = keep(cv.findHomography(S, D, cv.RANSAC, 4.0, inl));
    if (H.empty()) return { inliers: 0 };
    const v = H.data64F, scale = Math.sqrt(Math.abs(v[0] * v[4] - v[1] * v[3]));
    if (!(scale > 0.4 && scale < 2.5)) return { inliers: 0 };
    const size = new cv.Size(before.w, before.h);
    const out = keep(new cv.Mat()), white = keep(new cv.Mat(after.h, after.w, cv.CV_8UC1, new cv.Scalar(255))), seen = keep(new cv.Mat());
    cv.warpPerspective(g2, out, H, size);
    cv.warpPerspective(white, seen, H, size);
    const valid = new Uint8Array(before.w * before.h);
    for (let i = 0; i < valid.length; i++) valid[i] = seen.data[i] > 250 ? 1 : 0;
    let count = 0;
    for (let i = 0; i < inl.rows; i++) count += inl.data[i] ? 1 : 0;
    return { inliers: count, aligned: { data: new Uint8Array(out.data), w: before.w, h: before.h }, valid };
  } finally {
    for (const o of made) o.delete?.();
  }
}

function filtered(g: Gray) {
  const src = mat(g), blur = new cv.Mat(), edges = new cv.Mat();
  cv.GaussianBlur(src, blur, new cv.Size(5, 5), 0);
  cv.Canny(blur, edges, 60, 140);
  const r = { blur: new Uint8Array(blur.data), edges: new Uint8Array(edges.data) };
  src.delete(); blur.delete(); edges.delete();
  return r;
}

/** Correlation of everything around the damage once aligned. */
export function surroundings(before: Gray, aligned: Gray, box: Box, valid: Uint8Array) {
  const b = boxPx(box, before.w, before.h);
  const inside = (i: number) => { const x = i % before.w, y = (i / before.w) | 0; return x >= b.x - 10 && x < b.x + b.w + 10 && y >= b.y - 10 && y < b.y + b.h + 10; };
  return correlation(filtered(before).blur, filtered(aligned).blur, (i) => valid[i] === 1 && !inside(i));
}

/** How much the marked area differs from the road around it: extra dark pixels and hard edges. */
export function anomaly(g: Gray, box: Box, valid?: Uint8Array) {
  const { blur, edges } = filtered(g), b = boxPx(box, g.w, g.h), mx = Math.floor(b.w * 0.6), my = Math.floor(b.h * 0.6);
  const inner: number[] = [], outer: number[] = [];
  for (let y = Math.max(0, b.y - my); y < Math.min(g.h, b.y + b.h + my); y++)
    for (let x = Math.max(0, b.x - mx); x < Math.min(g.w, b.x + b.w + mx); x++) {
      const i = y * g.w + x;
      if (valid && !valid[i]) continue;
      (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h ? inner : outer).push(i);
    }
  if (inner.length < 50 || outer.length < 50) return 0;
  const sorted = outer.map((i) => blur[i]).sort((p, q) => p - q), road = sorted[sorted.length >> 1];
  const share = (ids: number[], f: (i: number) => boolean) => ids.filter(f).length / ids.length;
  const dark = (i: number) => blur[i] < road * 0.62, edge = (i: number) => edges[i] > 0;
  return Math.max(0, share(inner, dark) - share(outer, dark)) + 1.5 * Math.max(0, share(inner, edge) - share(outer, edge));
}

export function coverage(before: Gray, box: Box, valid: Uint8Array) {
  const b = boxPx(box, before.w, before.h);
  let n = 0, ok = 0;
  for (let y = b.y; y < Math.min(before.h, b.y + b.h); y++) for (let x = b.x; x < Math.min(before.w, b.x + b.w); x++) { n++; ok += valid[y * before.w + x]; }
  return n ? ok / n : 0;
}
