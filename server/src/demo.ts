import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { config, ROOT } from "./config.ts";

export const DEMO = path.join(ROOT, "server/demo-photos");
export const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** File name to hash. Only these exact files may carry a simulated geotag. */
export const demoHash = new Map(config.demo && existsSync(DEMO) ? readdirSync(DEMO).filter((f) => f.endsWith(".jpg")).map((f) => [f, sha(readFileSync(path.join(DEMO, f)))]) : []);
export const isDemoPhoto = (hash: string) => [...demoHash.values()].includes(hash);
