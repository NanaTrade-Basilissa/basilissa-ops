-- Add branch Wi-Fi router BSSIDs (MAC addresses) for Android proximity fallback
ALTER TABLE "branches"
  ADD COLUMN IF NOT EXISTS "wifiBssids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Track each employee's most recent successful mobile app login (server-side only)
ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "lastMobileLoginAt" TIMESTAMP(3);

-- Create short-lived single-use peer vouch table for QR + BLE colleague verification
CREATE TABLE IF NOT EXISTS "attendance_peer_vouches" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "bleNonce" TEXT NOT NULL,
  "voucherEmployeeId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "workDate" DATE NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "redeemedAt" TIMESTAMP(3),
  "redeemedByEmployeeId" TEXT,
  "bleVerified" BOOLEAN NOT NULL DEFAULT false,
  "bleRssi" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "attendance_peer_vouches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_peer_vouches_tokenHash_key"
  ON "attendance_peer_vouches"("tokenHash");

CREATE INDEX IF NOT EXISTS "attendance_peer_vouches_voucherEmployeeId_workDate_idx"
  ON "attendance_peer_vouches"("voucherEmployeeId", "workDate");

CREATE INDEX IF NOT EXISTS "attendance_peer_vouches_branchId_workDate_idx"
  ON "attendance_peer_vouches"("branchId", "workDate");

CREATE INDEX IF NOT EXISTS "attendance_peer_vouches_expiresAt_idx"
  ON "attendance_peer_vouches"("expiresAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'attendance_peer_vouches_voucherEmployeeId_fkey'
  ) THEN
    ALTER TABLE "attendance_peer_vouches"
      ADD CONSTRAINT "attendance_peer_vouches_voucherEmployeeId_fkey"
      FOREIGN KEY ("voucherEmployeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'attendance_peer_vouches_redeemedByEmployeeId_fkey'
  ) THEN
    ALTER TABLE "attendance_peer_vouches"
      ADD CONSTRAINT "attendance_peer_vouches_redeemedByEmployeeId_fkey"
      FOREIGN KEY ("redeemedByEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'attendance_peer_vouches_branchId_fkey'
  ) THEN
    ALTER TABLE "attendance_peer_vouches"
      ADD CONSTRAINT "attendance_peer_vouches_branchId_fkey"
      FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
