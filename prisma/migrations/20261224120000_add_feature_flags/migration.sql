-- Create dynamic feature_flags table for Admin Dashboard toggles
CREATE TABLE IF NOT EXISTS "feature_flags" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "feature_flags_key_key" ON "feature_flags"("key");

-- Seed the two built-in mobile self-service flags (OFF by default)
INSERT INTO "feature_flags" ("id", "key", "name", "description", "enabled", "createdAt", "updatedAt")
VALUES
  ('ff_payslips', 'payslips', 'Mobile Payslips (Odoo)', 'Show My Payslips self-service screen in the mobile app Profile tab.', false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('ff_self_service_profile', 'self_service_profile', 'Self-Service Profile Update', 'Allow staff to update their contact email from the mobile app Profile tab.', false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
