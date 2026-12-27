import { connect, disconnect } from "./db.ts";
import { config } from "./config.ts";
import { loadCv } from "./vision.ts";
import { createApp } from "./app.ts";
import { seed } from "./seed.ts";

console.log("Starting CivicFix REPAIR-X (first start takes about a minute)...");
await loadCv();
await connect();
if (config.demo) await seed();
createApp().listen(config.port, config.host, () => console.log(`Ready: http://localhost:${config.port}  (demo mode: ${config.demo})`));

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, async () => { await disconnect(); process.exit(0); });
