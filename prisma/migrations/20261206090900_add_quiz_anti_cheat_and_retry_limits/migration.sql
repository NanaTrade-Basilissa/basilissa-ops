-- AlterTable
ALTER TABLE "assessments"
  ADD COLUMN "secondsPerQuestion" INTEGER,
  ADD COLUMN "oneQuestionAtATime" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "shuffleQuestions" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "shuffleOptions" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "drawCount" INTEGER,
  ADD COLUMN "enforceAppSwitchLimit" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "blockCopySelect" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "assessment_responses"
  ADD COLUMN "questionOrder" JSONB,
  ADD COLUMN "optionOrders" JSONB,
  ADD COLUMN "currentQuestionIndex" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "currentQuestionStartedAt" TIMESTAMP(3),
  ADD COLUMN "integrityEvents" JSONB,
  ADD COLUMN "autoSubmitReason" TEXT;

-- AlterTable
ALTER TABLE "training_courses"
  ADD COLUMN "maxQuizAttempts" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "quizCooldownHours" INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN "requireMaterialsReviewOnFail" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "training_assignments"
  ADD COLUMN "quizAttemptsCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastQuizFailedAt" TIMESTAMP(3),
  ADD COLUMN "nextQuizAllowedAt" TIMESTAMP(3),
  ADD COLUMN "quizLockedAt" TIMESTAMP(3),
  ADD COLUMN "quizResetAt" TIMESTAMP(3),
  ADD COLUMN "quizResetById" TEXT;
