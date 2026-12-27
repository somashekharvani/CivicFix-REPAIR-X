/** Turns evidence into exactly one of VERIFIED, REJECTED or MANUAL_REVIEW, with a reason for every check. */
import { align, anomaly, coverage, surroundings, type Box, type Gray } from "./vision.ts";

export type Check = { name: string; state: "PASS" | "FAIL" | "UNSURE"; detail: string };
export type Outcome = "VERIFIED" | "REJECTED" | "MANUAL_REVIEW";
export const MAX_GPS_M = 30;

export function metres(a: number, b: number, c: number, d: number) {
  const x = (((d - b) * Math.PI) / 180) * Math.cos((((a + c) / 2) * Math.PI) / 180), y = ((c - a) * Math.PI) / 180;
  return Math.hypot(x, y) * 6_371_000;
}

const SOURCE: Record<string, string> = {
  EXIF: "read from the photo file", BROWSER: "reported by the browser, not the camera", USER_ENTERED: "typed or pinned by the user",
  SIMULATED: "simulated for the demo", NONE: "not available",
};

export function verifyRepair(input: {
  before: Gray; after: Gray; box: Box; exactCopy: string | null; lookalike: string | null;
  gps: { metres: number | null; source: string }; capture: { time: Date | null; source: string }; reportedAt: Date; uploadedAt: Date;
}) {
  const checks: Check[] = [];
  const add = (name: string, state: Check["state"], detail: string) => checks.push({ name, state, detail });

  add("File hash (SHA-256)", input.exactCopy ? "FAIL" : "PASS", input.exactCopy ?? "This exact file has not been uploaded before.");
  add("Perceptual similarity", input.lookalike ? "FAIL" : "PASS", input.lookalike ?? "Not a re-saved copy of an earlier photo.");

  const { metres: m, source } = input.gps, how = `Position ${SOURCE[source]}.`;
  if (m === null) add("GPS consistency", "UNSURE", "No GPS position for this photo.");
  else if (m > MAX_GPS_M) add("GPS consistency", "FAIL", `${m.toFixed(0)} m from the defect (limit ${MAX_GPS_M} m). ${how}`);
  else if (source === "USER_ENTERED") add("GPS consistency", "UNSURE", `${m.toFixed(0)} m from the defect, but entered by the user, not measured.`);
  else add("GPS consistency", "PASS", `${m.toFixed(0)} m from the defect. ${how} This does not prove the photo is genuine.`);

  const t = input.capture.time;
  if (!t) add("Capture and upload time", "UNSURE", "The photo has no capture time.");
  else if (t.getTime() < input.reportedAt.getTime() - 5 * 60_000) add("Capture and upload time", "FAIL", "Captured before the defect was reported.");
  else if (t.getTime() > input.uploadedAt.getTime() + 5 * 60_000) add("Capture and upload time", "FAIL", "Capture time is later than the upload.");
  else if (input.uploadedAt.getTime() - t.getTime() > 24 * 3600_000) add("Capture and upload time", "UNSURE", "Uploaded more than a day after capture.");
  else add("Capture and upload time", "PASS", `Capture time ${SOURCE[input.capture.source]}, consistent with the upload.`);

  const r = align(input.before, input.after, input.box);
  let match = Math.min(1, Math.max(0, (r.inliers - 8) / 52)), change = 0, aligned: Gray | undefined;
  if (!r.aligned || r.inliers < 10) {
    add("Same location in photos", "FAIL", `Only ${r.inliers} landmarks line up. This looks like a different spot.`);
    add("Damaged area comparison", "UNSURE", "Cannot compare until the photos line up.");
  } else {
    aligned = r.aligned;
    const similar = Math.max(0, surroundings(input.before, aligned, input.box, r.valid!));
    match = Math.min(match, similar);
    const detail = `${r.inliers} landmarks line up, surroundings ${(similar * 100).toFixed(0)}% alike.`;
    if (similar < 0.35) add("Same location in photos", "FAIL", `${detail} This looks like a different spot.`);
    else if (r.inliers < 25 || similar < 0.75) add("Same location in photos", "UNSURE", `${detail} A person should confirm.`);
    else add("Same location in photos", "PASS", detail);

    const was = anomaly(input.before, input.box);
    if (coverage(input.before, input.box, r.valid!) < 0.9) add("Damaged area comparison", "UNSURE", "The marked area is partly outside the new photo.");
    else if (was < 0.04) add("Damaged area comparison", "UNSURE", "The damage is too faint in the first photo to measure.");
    else {
      change = Math.min(1, Math.max(0, 1 - anomaly(aligned, input.box, r.valid) / was));
      const pct = `${(change * 100).toFixed(0)}%`;
      if (change >= 0.7) add("Damaged area comparison", "PASS", `Visible damage signal in the marked area fell by ${pct}.`);
      else if (change <= 0.3) add("Damaged area comparison", "FAIL", `Damage is still visible (signal fell only ${pct}).`);
      else add("Damaged area comparison", "UNSURE", `Damage signal fell ${pct}. A person should look.`);
    }
  }
  const outcome: Outcome = checks.some((c) => c.state === "FAIL") ? "REJECTED" : checks.some((c) => c.state === "UNSURE") ? "MANUAL_REVIEW" : "VERIFIED";
  return { outcome, confidence: Math.round((match + change) * 50) / 100, checks, aligned };
}
