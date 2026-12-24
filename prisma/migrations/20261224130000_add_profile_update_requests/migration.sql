-- Add profile avatar and bank account details to employees
ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "avatarUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "bankName" TEXT,
  ADD COLUMN IF NOT EXISTS "bankBranch" TEXT,
  ADD COLUMN IF NOT EXISTS "bankAccountName" TEXT,
  ADD COLUMN IF NOT EXISTS "bankAccountNumber" TEXT;

-- Create enum for profile update request status
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProfileUpdateRequestStatus') THEN
    CREATE TYPE "ProfileUpdateRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
  END IF;
END $$;

-- Create HR-reviewed profile update requests table
CREATE TABLE IF NOT EXISTS "employee_profile_update_requests" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "status" "ProfileUpdateRequestStatus" NOT NULL DEFAULT 'PENDING',
  "requestedFirstName" TEXT,
  "requestedLastName" TEXT,
  "requestedEmail" TEXT,
  "requestedPhone" TEXT,
  "requestedAvatarUrl" TEXT,
  "requestedBankName" TEXT,
  "requestedBankBranch" TEXT,
  "requestedBankAccountName" TEXT,
  "requestedBankAccountNumber" TEXT,
  "employeeNote" TEXT,
  "reviewedById" TEXT,
  "reviewedByName" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "employee_profile_update_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "employee_profile_update_requests_employeeId_status_idx"
  ON "employee_profile_update_requests"("employeeId", "status");

CREATE INDEX IF NOT EXISTS "employee_profile_update_requests_status_createdAt_idx"
  ON "employee_profile_update_requests"("status", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employee_profile_update_requests_employeeId_fkey'
  ) THEN
    ALTER TABLE "employee_profile_update_requests"
      ADD CONSTRAINT "employee_profile_update_requests_employeeId_fkey"
      FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
