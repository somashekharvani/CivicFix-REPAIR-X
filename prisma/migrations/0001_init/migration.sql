-- Mirrors prisma/schema.prisma. Applied automatically on startup.
CREATE TABLE "User" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "email" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Session" (
  "tokenHash" TEXT NOT NULL PRIMARY KEY,
  "userId" INTEGER NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "RoadSegment" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "landmark" TEXT NOT NULL,
  "surfaceType" TEXT NOT NULL,
  "geometry" JSONB NOT NULL,
  "lengthM" DOUBLE PRECISION NOT NULL
);

CREATE TABLE "Contract" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "contractRef" TEXT NOT NULL UNIQUE,
  "contractorId" INTEGER NOT NULL,
  "segmentId" INTEGER NOT NULL,
  "description" TEXT NOT NULL,
  "value" DOUBLE PRECISION NOT NULL
);

CREATE TABLE "Warranty" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "contractId" INTEGER NOT NULL,
  "contractorId" INTEGER NOT NULL,
  "segmentId" INTEGER NOT NULL,
  "startDate" TIMESTAMP(3) NOT NULL,
  "endDate" TIMESTAMP(3) NOT NULL,
  "conditions" TEXT NOT NULL,
  "coveredRepairTypes" TEXT[] NOT NULL
);

CREATE TABLE "Defect" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL DEFAULT '',
  "citizenId" INTEGER NOT NULL,
  "segmentId" INTEGER,
  "roadName" TEXT NOT NULL,
  "landmark" TEXT NOT NULL,
  "locationText" TEXT NOT NULL,
  "lat" DOUBLE PRECISION NOT NULL,
  "lng" DOUBLE PRECISION NOT NULL,
  "description" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "severity" TEXT NOT NULL,
  "damageBox" JSONB NOT NULL,
  "status" TEXT NOT NULL,
  "contractorId" INTEGER,
  "warrantyId" INTEGER,
  "warrantyNote" TEXT NOT NULL DEFAULT '',
  "reopenCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "RepairJob" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "defectId" INTEGER NOT NULL,
  "contractorId" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "method" TEXT NOT NULL DEFAULT '',
  "notes" TEXT NOT NULL DEFAULT '',
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "acceptedAt" TIMESTAMP(3),
  "submittedAt" TIMESTAMP(3)
);

CREATE TABLE "Evidence" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "defectId" INTEGER NOT NULL,
  "jobId" INTEGER,
  "kind" TEXT NOT NULL,
  "uploaderId" INTEGER NOT NULL,
  "file" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "phash" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "gpsLat" DOUBLE PRECISION,
  "gpsLng" DOUBLE PRECISION,
  "gpsSource" TEXT NOT NULL,
  "captureTime" TIMESTAMP(3),
  "captureSource" TEXT NOT NULL,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Verification" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "defectId" INTEGER NOT NULL,
  "jobId" INTEGER NOT NULL,
  "evidenceId" INTEGER NOT NULL,
  "outcome" TEXT NOT NULL,
  "confidence" DOUBLE PRECISION NOT NULL,
  "checks" JSONB NOT NULL,
  "alignedFile" TEXT,
  "reviewerId" INTEGER,
  "reviewDecision" TEXT,
  "reviewNote" TEXT NOT NULL DEFAULT '',
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Recheck" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "defectId" INTEGER NOT NULL,
  "jobId" INTEGER NOT NULL,
  "day" INTEGER NOT NULL,
  "dueDate" TIMESTAMP(3) NOT NULL,
  "result" TEXT,
  "note" TEXT NOT NULL DEFAULT '',
  "evidenceId" INTEGER,
  "inspectorId" INTEGER,
  "simulated" BOOLEAN NOT NULL DEFAULT false,
  "recordedAt" TIMESTAMP(3),
  "cancelled" BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE "Claim" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "defectId" INTEGER NOT NULL,
  "warrantyId" INTEGER NOT NULL,
  "contractorId" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "claimed" DOUBLE PRECISION NOT NULL,
  "accepted" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "disputed" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "recovered" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "note" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "AuditEvent" (
  "id" SERIAL NOT NULL PRIMARY KEY,
  "actorId" INTEGER,
  "action" TEXT NOT NULL,
  "defectId" INTEGER,
  "details" TEXT NOT NULL,
  "at" TEXT NOT NULL,
  "prevHash" TEXT NOT NULL,
  "hash" TEXT NOT NULL
);

ALTER TABLE "Session" ADD FOREIGN KEY ("userId") REFERENCES "User"("id");

ALTER TABLE "Contract" ADD FOREIGN KEY ("contractorId") REFERENCES "User"("id");

ALTER TABLE "Contract" ADD FOREIGN KEY ("segmentId") REFERENCES "RoadSegment"("id");

ALTER TABLE "Warranty" ADD FOREIGN KEY ("contractId") REFERENCES "Contract"("id");

ALTER TABLE "Defect" ADD FOREIGN KEY ("citizenId") REFERENCES "User"("id");

ALTER TABLE "Defect" ADD FOREIGN KEY ("segmentId") REFERENCES "RoadSegment"("id");

ALTER TABLE "RepairJob" ADD FOREIGN KEY ("defectId") REFERENCES "Defect"("id");

ALTER TABLE "Evidence" ADD FOREIGN KEY ("defectId") REFERENCES "Defect"("id");

ALTER TABLE "Verification" ADD FOREIGN KEY ("defectId") REFERENCES "Defect"("id");

ALTER TABLE "Verification" ADD FOREIGN KEY ("jobId") REFERENCES "RepairJob"("id");

ALTER TABLE "Recheck" ADD FOREIGN KEY ("defectId") REFERENCES "Defect"("id");

ALTER TABLE "Claim" ADD FOREIGN KEY ("defectId") REFERENCES "Defect"("id");

ALTER TABLE "Claim" ADD FOREIGN KEY ("warrantyId") REFERENCES "Warranty"("id");
