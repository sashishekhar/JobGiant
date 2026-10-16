-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "eligibility" TEXT,
ADD COLUMN     "prescore" DOUBLE PRECISION,
ADD COLUMN     "rankedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedHash" TEXT,
ADD COLUMN     "score" DOUBLE PRECISION,
ADD COLUMN     "stipendInrMonth" DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "Job_score_idx" ON "Job"("score");

