-- CreateEnum
CREATE TYPE "EmployeeFeedbackSurveyStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CLOSED');

-- CreateTable
CREATE TABLE "employee_feedback_surveys" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "EmployeeFeedbackSurveyStatus" NOT NULL DEFAULT 'DRAFT',
    "createdBy" TEXT,
    "publishedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_feedback_surveys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "employee_feedback_surveys_slug_key" ON "employee_feedback_surveys"("slug");
CREATE INDEX "employee_feedback_surveys_status_createdAt_idx" ON "employee_feedback_surveys"("status", "createdAt");

-- Seed default survey so existing questions, submissions, and viewers attach cleanly
INSERT INTO "employee_feedback_surveys" ("id", "slug", "title", "description", "status", "publishedAt", "updatedAt")
VALUES (
    'sv_default_basilissa',
    'basilissa-staff-voice',
    'Basilissa Staff Voice',
    'At Basilissa, our people come first. We want to hear honestly how things are going for you. This form is anonymous. Your name is not required, and no one at your branch will see your answers.',
    'PUBLISHED',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
)
ON CONFLICT ("slug") DO NOTHING;

-- Add nullable surveyId columns first
ALTER TABLE "employee_feedback_questions" ADD COLUMN "surveyId" TEXT;
ALTER TABLE "employee_feedback_submissions" ADD COLUMN "surveyId" TEXT;
ALTER TABLE "employee_feedback_viewers" ADD COLUMN "surveyId" TEXT;

-- Backfill existing rows to the default survey
UPDATE "employee_feedback_questions" SET "surveyId" = 'sv_default_basilissa' WHERE "surveyId" IS NULL;
UPDATE "employee_feedback_submissions" SET "surveyId" = 'sv_default_basilissa' WHERE "surveyId" IS NULL;
UPDATE "employee_feedback_viewers" SET "surveyId" = 'sv_default_basilissa' WHERE "surveyId" IS NULL;

-- Make surveyId NOT NULL
ALTER TABLE "employee_feedback_questions" ALTER COLUMN "surveyId" SET NOT NULL;
ALTER TABLE "employee_feedback_submissions" ALTER COLUMN "surveyId" SET NOT NULL;
ALTER TABLE "employee_feedback_viewers" ALTER COLUMN "surveyId" SET NOT NULL;

-- Drop old single-survey unique/indexes
DROP INDEX IF EXISTS "employee_feedback_questions_isActive_order_idx";
DROP INDEX IF EXISTS "employee_feedback_viewers_userId_key";

-- Create new per-survey indexes & unique constraints
CREATE INDEX "employee_feedback_questions_surveyId_isActive_order_idx" ON "employee_feedback_questions"("surveyId", "isActive", "order");
CREATE INDEX "employee_feedback_submissions_surveyId_submittedAt_idx" ON "employee_feedback_submissions"("surveyId", "submittedAt");
CREATE UNIQUE INDEX "employee_feedback_viewers_surveyId_userId_key" ON "employee_feedback_viewers"("surveyId", "userId");
CREATE INDEX "employee_feedback_viewers_userId_idx" ON "employee_feedback_viewers"("userId");

-- AddForeignKeys
ALTER TABLE "employee_feedback_questions" ADD CONSTRAINT "employee_feedback_questions_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "employee_feedback_surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "employee_feedback_submissions" ADD CONSTRAINT "employee_feedback_submissions_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "employee_feedback_surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "employee_feedback_viewers" ADD CONSTRAINT "employee_feedback_viewers_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "employee_feedback_surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
