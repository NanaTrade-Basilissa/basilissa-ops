-- AlterEnum
ALTER TYPE "TrainingMaterialType" ADD VALUE IF NOT EXISTS 'ASSESSMENT';

-- AlterTable
ALTER TABLE "training_materials"
  ALTER COLUMN "fileUrl" SET DEFAULT '',
  ALTER COLUMN "fileKey" SET DEFAULT '',
  ADD COLUMN "assessmentId" TEXT,
  ADD COLUMN "passScorePercent" INTEGER;

-- AddForeignKey
ALTER TABLE "training_materials"
  ADD CONSTRAINT "training_materials_assessmentId_fkey"
  FOREIGN KEY ("assessmentId") REFERENCES "assessments"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
