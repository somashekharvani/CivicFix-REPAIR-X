# CivicFix REPAIR-X
Road Evidence, Accountability, Prediction and Inspection. A contractor saying "done" is treated as a claim that needs evidence.

## Run it
You need **Node.js 22.12 or newer** and about 1 GB of free disk space. PostgreSQL is **not** needed: a private copy runs from `./data`.

```
npm install
npm start
```
Open http://localhost:4000. The first start takes longer while the database and sample data are created.

On Windows: use a normal PowerShell window, **not** "Run as administrator" (PostgreSQL refuses to start with admin rights), and keep the folder outside OneDrive (for example `C:\repairx` or `D:\repairx`).

## Demo logins (password `Demo@1234`)
| Role | Email |
|---|---|
| Citizen | citizen@demo.in (also citizen2@demo.in) |
| Administrator | admin@demo.in |
| Contractor | contractor@demo.in (also contractor2@demo.in) |
| Inspector | inspector@demo.in |

## Judge walkthrough
1. **Citizen** > Report damage > press "Sample set 1" (fills all four views) > Submit.
2. **Administrator** > Defects > open it > Assign to warranty contractor.
3. **Contractor** > open it > Accept job > pick "Not repaired" > Submit: **Rejected**.
4. Pick "Half filled" > Submit: **Manual review**.
5. **Inspector** > Review queue > give a reason > Reject.
6. **Contractor** > pick "Proper repair" > Submit: **Verified**.
7. **Inspector** > open it > pick "Broken again" > Result "failed" > the original record reopens.
8. **Administrator** > Recovery ledger > Send claim. **Contractor** > Claims > respond. Money can be confirmed only while the repair is verified, so reassign and verify again first, or use seeded claim RX-0001.
9. **Administrator** > Audit trail shows the hash chain check.

Each sample photo can be used once (reuse is detected). Three sample sets are provided. To start over, stop the app and delete `./data`.

## Geotag rules for complaints
A citizen must send four photos: close-up, left side, right side and a far view. The server refuses the complaint unless:
- every photo has a device geotag (from the in-app camera or stored in the file). A typed or map-pinned location is not accepted;
- browser location is accurate to 50 m or better;
- all four are within 25 m of each other, taken within 10 minutes of each other and within the last 30 minutes;
- no photo matches an earlier upload or another view.

An administrator can dismiss a wrong complaint, with a reason. Contractor and inspector photos also need a geotag.

**This reduces false complaints but cannot stop them all.** A fake-GPS app or a modified request can forge a location, and the app does not check that the pictures really show a pothole.

**On a phone:** browsers open the camera and share location only on `https://` or `localhost`. Opening `http://<your-laptop-ip>:4000` from a phone will not work; host it with HTTPS to use it in the field.

## The evidence engine
| Check | What it does |
|---|---|
| SHA-256 | Fails an exact file already uploaded |
| Perceptual similarity | Fails a re-saved or resized copy |
| GPS | Compulsory. Fails beyond 30 m from the defect |
| Capture time | Fails photos taken before the report or "after" their upload |
| Same location (OpenCV ORB + homography) | Lines the after photo up with the before photo |
| Damaged area | Compares dark pixels and edges inside the marked box |

Any failed check: **Rejected**. Otherwise any uncertain check: **Manual review**. Otherwise **Verified**. The confidence score is shown but decides nothing.

## Limitations (please say these openly)
- Image thresholds were tuned on **generated** road images. Accuracy on real roads has not been measured. Night, rain, shadows and very different angles will cause errors.
- Photo metadata and browser location can be faked. They are labelled by source and are not proof.
- Rechecks and recovered money in the demo are simulated. There is no payment or government integration.
- The audit chain detects edits; it does not prevent them. Removing the newest entries shows only if the latest hash was recorded elsewhere.
- Roads, contracts and warranties come from sample data. There is no screen to add them yet.
- Photos are stored on the server's disk. There is no password reset or notification.
- "Prediction" is recurring-spot detection only. There is no forecasting model.
- Duplicate checking compares against every stored photo, which will be slow with many thousands.

## Real use and deployment
1. Set `DEMO_MODE=false`, a long `SESSION_SECRET`, and `DATABASE_URL` for a managed PostgreSQL. Tables are created on start.
2. `npm run create-user -- ADMIN you@example.org "Your Name" "a-long-password"`
3. On a server: `npm ci && npm start` with `HOST=0.0.0.0` behind an HTTPS proxy, `SECURE_COOKIES=true`, and a backed-up disk for `DATA_DIR`.

Deployment to a hosting service has not been tried.

## Other commands
`npm test` (workflow and permission tests), `npm run typecheck`, `npm run build`.

Layout: `server/src` (API, workflow, evidence engine), `web/src` (React screens), `prisma/` (schema and SQL). `prisma/migrations/0001_init/migration.sql` was written by hand to match `schema.prisma`.

API reference: [API.md](API.md). Test results: [TEST_RESULTS.md](TEST_RESULTS.md).
