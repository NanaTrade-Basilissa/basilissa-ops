-- CreateEnum
CREATE TYPE "EmployeeFeedbackQuestionType" AS ENUM ('RATING', 'TEXT');

-- CreateTable
CREATE TABLE "employee_feedback_questions" (
    "id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "shortLabel" TEXT,
    "type" "EmployeeFeedbackQuestionType" NOT NULL DEFAULT 'RATING',
    "order" INTEGER NOT NULL,
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_feedback_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_feedback_submissions" (
    "id" TEXT NOT NULL,
    "submissionToken" TEXT NOT NULL,
    "branchId" TEXT,
    "staffRole" TEXT NOT NULL,
    "overallScore" DOUBLE PRECISION NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_feedback_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_feedback_answers" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "score" INTEGER,
    "textResponse" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_feedback_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_feedback_viewers" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "addedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_feedback_viewers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_feedback_questions_isActive_order_idx" ON "employee_feedback_questions"("isActive", "order");

-- CreateIndex
CREATE UNIQUE INDEX "employee_feedback_submissions_submissionToken_key" ON "employee_feedback_submissions"("submissionToken");

-- CreateIndex
CREATE INDEX "employee_feedback_submissions_branchId_idx" ON "employee_feedback_submissions"("branchId");

-- CreateIndex
CREATE INDEX "employee_feedback_submissions_staffRole_idx" ON "employee_feedback_submissions"("staffRole");

-- CreateIndex
CREATE INDEX "employee_feedback_submissions_submittedAt_idx" ON "employee_feedback_submissions"("submittedAt");

-- CreateIndex
CREATE INDEX "employee_feedback_answers_questionId_idx" ON "employee_feedback_answers"("questionId");

-- CreateIndex
CREATE UNIQUE INDEX "employee_feedback_answers_submissionId_questionId_key" ON "employee_feedback_answers"("submissionId", "questionId");

-- CreateIndex
CREATE UNIQUE INDEX "employee_feedback_viewers_userId_key" ON "employee_feedback_viewers"("userId");

-- AddForeignKey
ALTER TABLE "employee_feedback_submissions" ADD CONSTRAINT "employee_feedback_submissions_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_feedback_answers" ADD CONSTRAINT "employee_feedback_answers_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "employee_feedback_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_feedback_answers" ADD CONSTRAINT "employee_feedback_answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "employee_feedback_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_feedback_viewers" ADD CONSTRAINT "employee_feedback_viewers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
