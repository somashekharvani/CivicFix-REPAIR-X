# REST API
All paths start with `/api`. Sign-in sets an httpOnly cookie. Every POST needs the header `x-repairx: 1`. Errors: `{"error":"message"}` with 400, 401, 403, 404, 413, 429 or 500.

| Method and path | Who | Body |
|---|---|---|
| GET /config | anyone | |
| POST /auth/register | anyone (creates citizen) | name, email, password (8+) |
| POST /auth/login, /auth/logout | anyone | email, password |
| GET /auth/me | signed in | |
| GET /roads | signed in (contract details: admin, inspector) | |
| GET /roads/:id/passport | admin, inspector | |
| GET /defects, /defects/:id | signed in; citizen sees own, contractor sees assigned | |
| POST /defects | citizen | multipart: photo_CLOSE, photo_LEFT, photo_RIGHT, photo_FAR, roadName, landmark, locationText, description, category, severity, damageBox `[x,y,w,h]` as fractions, meta (JSON per view: lat, lng, accuracy, gpsSource, captureSource, capturedAt) |
| POST /defects/:id/dismiss | admin | reason |
| GET /evidence/:id/photo, /verifications/:id/aligned | those who may see the case | |
| POST /defects/:id/assign | admin | contractorId (ignored when under warranty) |
| POST /jobs/:id/accept | that contractor | |
| POST /jobs/:id/submit | that contractor | multipart: photo, method, notes, lat, lng, gpsSource, captureSource, capturedAt |
| POST /verifications/:id/review | inspector | decision `VERIFIED` or `REJECTED`, note, checklist {sameSpot, filledLevel, edgesSealed} |
| GET /rechecks | inspector, admin | |
| POST /rechecks/:id | inspector | multipart: photo, result `INTACT` or `FAILED`, note |
| GET /claims | admin, contractor (own, once sent) | |
| POST /claims/:id | admin: `submit`, `settle`, `recover`; contractor: `respond` | action, amount, note |
| GET /contractors, /dashboard?segmentId=, /audit | admin | |
| GET /demo/samples, /demo/photos/:name | signed in, demo mode only | |
