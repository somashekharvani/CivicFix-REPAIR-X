# Test results (27 December 2026, Linux, Node 22, PostgreSQL 17)

## Automated: `npm test`, 11 of 11 passed
0. Wrong complaints refused: no geotag, typed location, rough location, missing view, same picture twice, photos far apart, old photos. Administrator can dismiss a complaint
1. Citizen reports a pothole with four geotagged views; ID, road segment and warranty match assigned
2. Server-side permissions: signed-out, other citizen, other contractor, wrong role, private photos, missing request header
3. Administrator assigns; another contractor cannot accept or submit
4. Unrepaired, different-spot and reused photos are rejected, each with the failing check
5. Half repair goes to manual review; contractor cannot approve; inspector rejects
6. Good repair verified; claim submitted, disputed, settled, recovered; only admin confirms money
7. Simulated day 7 failure reopens the same record; history kept; second claim drafted
8. Dashboard and road passport
9. Editing one audit row is detected at that entry

## Browser run (headless Chromium)
With a simulated camera and location, a rough location was refused and a good one was stamped on the photo.
The report, assign, reject, review, verify, fail and reopen flow was completed through the screens, and the ledger, overview, road, audit and phone-width pages were opened.

## Other
`npm run typecheck` and `npm run build` passed. A fresh unzip passed `npm install` and `npm test`. The test environment blocks `binaries.prisma.sh`, so Prisma's unused migration-engine download was skipped with `PRISMA_SCHEMA_ENGINE_BINARY`; a normal computer downloads it during install.

## Not tested
Windows or macOS, real road photos, a phone camera or real GPS, map background tiles (blocked in the test environment), an external PostgreSQL server, or hosting.

## Dependency audit
`npm audit` reports 4 high-severity advisories in packages pulled in by the Prisma command-line tool (including `effect` and `mysql2`). The app does not use MySQL. Recheck before any real deployment.
